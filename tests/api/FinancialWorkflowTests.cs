// Purpose: Verify financial workflows, goal expense rollback and automatic budget reclamation against PostgreSQL.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Pumo.BuildingBlocks;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Provides API setup helpers for the scoped Ledger and Planning workflow suites.</summary>
public abstract class LedgerPlanningApiWorkflowTests : PostgresWorkflowTests
{
    /// <summary>Registers and verifies a test user through the existing Identity application API.</summary>
    protected async Task<Guid> RegisterVerifiedUserAsync(string email, string name, string password)
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var code = await verification.RequestCodeAsync(email, name, password, false, default);
        var account = await verification.ConfirmCodeAsync(email, code!.Code, null, false, default);
        return account.Id;
    }

    /// <summary>Creates a Development API host using this fixture's isolated PostgreSQL database.</summary>
    protected WebApplicationFactory<Program> CreateApiFactory(Action<IWebHostBuilder>? configure = null) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("ConnectionStrings:Pumo", testConnection);
            builder.UseSetting("Identity:SigningKey", new string('z', 32));
            builder.UseSetting("Logging:LogLevel:Default", "Warning");
            configure?.Invoke(builder);
        });

    /// <summary>Authenticates an API client and returns its session access token.</summary>
    protected static async Task<string> LoginApiClientAsync(HttpClient client, string email, string password)
    {
        var login = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/identity/login", new { email, password });
        var token = login.GetProperty("accessToken").GetString()!;
        client.DefaultRequestHeaders.Authorization = new("Bearer", token);
        return token;
    }

    /// <summary>Creates a verified user and authenticated API client for a financial workflow.</summary>
    protected async Task<(WebApplicationFactory<Program> Factory, HttpClient Client, Guid UserId)> CreateAuthenticatedApiClientAsync(
        string email, string name)
    {
        const string password = "PumoTest!2026";
        var userId = await RegisterVerifiedUserAsync(email, name, password);
        var factory = CreateApiFactory();
        var client = factory.CreateClient();
        await LoginApiClientAsync(client, email, password);
        return (factory, client, userId);
    }

    /// <summary>Sends a JSON API request, asserts success and reads its response body.</summary>
    protected static async Task<JsonElement> SendJsonAsync(HttpClient client, HttpMethod method, string path, object body)
    {
        using var request = new HttpRequestMessage(method, path) { Content = JsonContent.Create(body) };
        using var response = await client.SendAsync(request);
        Assert.True(response.IsSuccessStatusCode, $"{path}: {await response.Content.ReadAsStringAsync()}");
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }
}

/// <summary>Verifies financial application workflows and cross-module transaction atomicity.</summary>
public sealed class FinancialWorkflowTests : LedgerPlanningApiWorkflowTests
{
    /// <summary>Lists owners by budget period, whether or not they have entries to classify.</summary>
    [PostgresFact]
    public async Task PeriodOwners_IncludeOnlyStartedAndRecentPeriods()
    {
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var wallets = sp.GetRequiredService<Pumo.Ledger.WalletService>();
        var (owner, idle) = (Guid.NewGuid(), Guid.NewGuid());
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        await wallets.CreateWalletAsync(owner, "Tiền mặt", 1_000_000);
        await wallets.CreateWalletAsync(idle, "Tiền mặt", 1_000_000);
        var food = await wallets.CreatePurposeAsync(owner, "Ăn uống");
        await sp.GetRequiredService<Pumo.Planning.PlanningService>().SavePlanAsync(
            owner, new Pumo.Planning.BudgetPlan(today, "week", [new Pumo.Planning.BudgetPlanRule(food.Id, "purpose", 500_000, 1, true)]), today);
        var period = (await sp.GetRequiredService<Pumo.Planning.BudgetPlanProcessor>().ProcessAsync(owner))!;

        var planning = sp.GetRequiredService<Pumo.Planning.IPlanningQueryFacade>();
        var owners = await planning.ListPeriodOwnersAsync(today, today);
        Assert.Contains(owner, owners);
        Assert.DoesNotContain(idle, owners);
        Assert.DoesNotContain(owner, await planning.ListPeriodOwnersAsync(today.AddDays(-1), today.AddDays(-62)));
        Assert.DoesNotContain(owner, await planning.ListPeriodOwnersAsync(today, period.EndOnExclusive));
    }

    /// <summary>Groups entries by Vietnam day in SQL and keeps other owners and transfers out.</summary>
    [PostgresFact]
    public async Task DailySpending_GroupsByVietnamDay()
    {
        await using var scope = services.CreateAsyncScope();
        var wallets = scope.ServiceProvider.GetRequiredService<Pumo.Ledger.WalletService>();
        var ledger = scope.ServiceProvider.GetRequiredService<Pumo.Ledger.LedgerService>();
        var (owner, other) = (Guid.NewGuid(), Guid.NewGuid());
        var cash = await wallets.CreateWalletAsync(owner, "Tiền mặt", 1_000_000);
        var bank = await wallets.CreateWalletAsync(owner, "Ngân hàng", 1_000_000);
        var foreign = await wallets.CreateWalletAsync(other, "Tiền mặt", 1_000_000);
        var food = await wallets.CreatePurposeAsync(owner, "Ăn uống");
        var foreignFood = await wallets.CreatePurposeAsync(other, "Ăn uống");
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        var midnight = new DateTimeOffset(today.ToDateTime(TimeOnly.MinValue), Pumo.Shared.BusinessCalendar.Offset).ToUniversalTime();
        await ledger.RecordAsync(owner, Guid.NewGuid(), cash.Id, food.Id, true, 100, midnight.AddMinutes(-1), "Hôm qua");
        await ledger.RecordAsync(owner, Guid.NewGuid(), cash.Id, food.Id, true, 200, midnight, "Hôm nay");
        await ledger.RecordAsync(owner, Guid.NewGuid(), cash.Id, food.Id, true, 300, midnight, "Hôm nay");
        await ledger.RecordAsync(owner, Guid.NewGuid(), bank.Id, null, false, 400, midnight, "Thu");
        await ledger.RecordAsync(other, Guid.NewGuid(), foreign.Id, foreignFood.Id, true, 999, midnight, "Người khác");

        var rows = await ledger.GetDailySpendingAsync(owner, today.AddDays(-1), today.AddDays(1));
        Assert.Equal(
            [
                new(today.AddDays(-1), cash.Id, food.Id, null, true, 100, 1, 100),
                new(today, cash.Id, food.Id, null, true, 500, 2, 300),
                new(today, bank.Id, null, null, false, 400, 1, 400)
            ],
            rows.OrderBy(r => r.Day).ThenByDescending(r => r.IsExpense).ToArray());
        Assert.Single(await ledger.GetDailySpendingAsync(owner, today.AddDays(-1), today));
    }

    /// <summary>Rejects mismatched planned ranges without side effects and serializes identical period requests.</summary>
    [PostgresFact]
    public async Task CreatePeriodRejectsMismatchedPlanAtomicallyAndConcurrentRetriesReturnSamePeriod()
    {
        // R2-BE-01 (#136)
        var (factory, client, owner) = await CreateAuthenticatedApiClientAsync("period-136@example.com", "Periods");
        await using var api = factory;
        using var http = client;
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        var goal = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/goals", new { name = "Reserve", targetVnd = 5_000_000 });
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Cash", openingBalanceVnd = 500_000 });
        await using var scope = services.CreateAsyncScope();
        var notices = scope.ServiceProvider.GetRequiredService<NotificationService>();
        await notices.SetPreferenceAsync(owner, NotificationKinds.AllocationShortfall, true);
        await SendJsonAsync(http, HttpMethod.Put, "/api/v1/planning/plan", new Pumo.Planning.BudgetPlan(today, "week",
            [new(goal.GetProperty("id").GetGuid(), "goal", 2_000_000, 1, true)]));
        var beforeNotices = await notices.ListAsync(owner, 200, 0);
        var beforeEmails = await notices.DeliveriesAsync(owner);
        foreach (var request in new[] { new { startOn = today, cycle = "monthly" }, new { startOn = today.AddDays(-1), cycle = "weekly" } })
        {
            using var rejected = await http.PostAsJsonAsync("/api/v1/planning/periods", request);
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
            Assert.Empty((await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/periods"))!);
            Assert.Equal(0, Assert.Single((await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/goals"))!).GetProperty("savedVnd").GetInt64());
            Assert.Equal(beforeNotices, await notices.ListAsync(owner, 200, 0));
            Assert.Equal(beforeEmails, await notices.DeliveriesAsync(owner));
            Assert.Empty(sender.Sent);
        }

        // R2-BE-01 (#136): fail the final commit after grants, notifications and delivery rows were staged.
        var db = scope.ServiceProvider.GetRequiredService<Pumo.Planning.PlanningDbContext>();
        await db.Database.ExecuteSqlRawAsync("""
            CREATE FUNCTION planning.reject_test_period() RETURNS trigger LANGUAGE plpgsql AS
            'BEGIN RAISE EXCEPTION ''test period rollback''; END';
            CREATE CONSTRAINT TRIGGER reject_period AFTER INSERT ON planning.budget_periods
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION planning.reject_test_period();
            """);
        using (var failedCommit = await http.PostAsJsonAsync("/api/v1/planning/periods", new { startOn = today, cycle = "weekly" }))
            Assert.Equal(HttpStatusCode.InternalServerError, failedCommit.StatusCode);
        await db.Database.ExecuteSqlRawAsync("DROP TRIGGER reject_period ON planning.budget_periods");
        Assert.Empty((await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/periods"))!);
        Assert.Equal(0, Assert.Single((await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/goals"))!).GetProperty("savedVnd").GetInt64());
        Assert.Equal(beforeNotices, await notices.ListAsync(owner, 200, 0));
        Assert.Equal(beforeEmails, await notices.DeliveriesAsync(owner));
        Assert.Empty(sender.Sent);

        var responses = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ =>
            http.PostAsJsonAsync("/api/v1/planning/periods", new { startOn = today, cycle = "weekly" })));
        using var first = responses[0];
        using var second = responses[1];
        Assert.All(responses, response => Assert.Equal(HttpStatusCode.Created, response.StatusCode));
        Assert.Equal((await first.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid(),
            (await second.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid());
        Assert.Single((await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/periods"))!);
        Assert.Equal(500_000, Assert.Single((await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/goals"))!).GetProperty("savedVnd").GetInt64());
        Assert.Single(await notices.DeliveriesAsync(owner));

        var manualOwner = Guid.NewGuid();
        async Task<Pumo.Planning.PeriodSummary> CreateManual()
        {
            await using var requestScope = services.CreateAsyncScope();
            return await requestScope.ServiceProvider.GetRequiredService<Pumo.Planning.PlanningWorkflow>()
                .CreatePeriodAsync(manualOwner, today, "weekly");
        }
        var manual = await Task.WhenAll(CreateManual(), CreateManual());
        Assert.Equal(manual[0].Id, manual[1].Id);
    }

    /// <summary>Checks the goal creation response and pre-commit financial event under the owner lock.</summary>
    [PostgresFact]
    public async Task CreateGoalReturnsCreatedAndPublishesFinancialChangeUnderOwnerLock()
    {
        const string email = "create-goal@example.com";
        const string password = "PumoTest!2026";
        var owner = await RegisterVerifiedUserAsync(email, "Create Goal", password);
        var probe = new GoalCreationProbe(testConnection);
        await using var factory = CreateApiFactory(builder => builder.ConfigureTestServices(s =>
            s.AddSingleton<IIntegrationEventHandler<FinancialStateChangedEvent>>(probe)));
        using var http = factory.CreateClient();
        await LoginApiClientAsync(http, email, password);

        using var response = await http.PostAsJsonAsync("/api/v1/planning/goals", new
        {
            name = "Laptop", targetVnd = 1_000_000, color = "#0B57D0", icon = "shopping"
        });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var goal = await response.Content.ReadFromJsonAsync<GoalSummary>();
        Assert.NotNull(goal);
        Assert.NotEqual(Guid.Empty, goal.Id);
        Assert.Equal(new GoalSummary(goal.Id, "Laptop", 1_000_000, 0, 0, "active", "#0B57D0", "shopping"), goal);
        Assert.Equal(new FinancialStateChangedEvent(owner), Assert.Single(probe.Events));
    }

    /// <summary>Checks from a separate connection that the event's owner is locked during dispatch.</summary>
    private sealed class GoalCreationProbe(string connectionString) : IIntegrationEventHandler<FinancialStateChangedEvent>
    {
        public List<FinancialStateChangedEvent> Events { get; } = [];

        /// <inheritdoc />
        public async Task HandleAsync(FinancialStateChangedEvent integrationEvent, CancellationToken ct = default)
        {
            await using var connection = new NpgsqlConnection(connectionString);
            await connection.OpenAsync(ct);
            await using var command = new NpgsqlCommand("SELECT pg_try_advisory_xact_lock(hashtextextended(@key, @ns))", connection);
            command.Parameters.AddWithValue("key", integrationEvent.UserId.ToString());
            command.Parameters.AddWithValue("ns", AdvisoryLockNamespaces.Owner);
            Assert.False((bool)(await command.ExecuteScalarAsync(ct))!);
            Events.Add(integrationEvent);
        }
    }

    /// <summary>Checks U307 manual decision rules, interleaved savings/edit refunds, source changes and closed-goal rollback.</summary>
    [PostgresFact]
    public async Task GoalExpenseDecisionTable_InterleavedSavingsEditsSourceChangeAndClosure_PreservesMoneyOverHttp()
    {
        var (factory, client, owner) = await CreateAuthenticatedApiClientAsync("u307@example.com", "U307");
        await using var host = factory;
        using var http = client;
        const string wallets = "/api/v1/ledger/source-wallets";
        const string goals = "/api/v1/planning/goals";
        var cash = await SendJsonAsync(http, HttpMethod.Post, wallets, new { name = "Cash", openingBalanceVnd = 5_000 });
        var bank = await SendJsonAsync(http, HttpMethod.Post, wallets, new { name = "Bank", openingBalanceVnd = 3_000 });
        var cashId = cash.GetProperty("id").GetGuid();
        var bankId = bank.GetProperty("id").GetGuid();
        var period = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/periods",
            new { startOn = BusinessCalendar.Today(clock), cycle = "weekly" });
        var budgetPath = $"/api/v1/planning/periods/{period.GetProperty("id").GetGuid()}";
        var goal = await SendJsonAsync(http, HttpMethod.Post, goals, new { name = "Laptop", targetVnd = 600 });
        var goalId = goal.GetProperty("id").GetGuid();
        var goalPath = $"{goals}/{goalId}";
        await SendJsonAsync(http, HttpMethod.Post, goalPath + "/savings", new { requestId = Guid.NewGuid(), amountVnd = 500 });

        /// <summary>Reads committed money through HTTP and verifies the persisted goal expense split.</summary>
        async Task AssertMoney(long cashBalance, long bankBalance, long saved, long spent, long available,
            long? fromSaved = null, long? topup = null)
        {
            // Issue #119 - TC-061, TC-078..082: check every intermediate state, not only the final refund.
            var sources = (await http.GetFromJsonAsync<WalletSummary[]>(wallets))!;
            Assert.Equal(cashBalance, sources.Single(w => w.Id == cashId).BalanceVnd);
            Assert.Equal(bankBalance, sources.Single(w => w.Id == bankId).BalanceVnd);
            var current = (await http.GetFromJsonAsync<GoalSummary[]>(goals))!.Single(g => g.Id == goalId);
            Assert.Equal(saved, current.SavedVnd);
            Assert.Equal(spent, current.SpentVnd);
            var budget = (await http.GetFromJsonAsync<BudgetSummary>(budgetPath))!;
            Assert.Equal(available, budget.AvailableVnd);
            Assert.Equal(0, budget.ShortfallVnd);
            await using var scope = services.CreateAsyncScope();
            var split = await scope.ServiceProvider.GetRequiredService<PlanningDbContext>().GoalExpenses
                .AsNoTracking().SingleOrDefaultAsync(e => e.GoalId == goalId);
            if (fromSaved is null)
                Assert.Null(split);
            else
            {
                Assert.NotNull(split);
                Assert.Equal(fromSaved.Value, split.FromSavedVnd);
                Assert.Equal(topup!.Value, split.TopupVnd);
            }
        }

        await AssertMoney(5_000, 3_000, 500, 0, 7_500);
        var occurredAt = clock.GetUtcNow().AddMinutes(-1);
        // Issue #119 - TC-080: insufficient source balance leaves savings and ledger untouched.
        using var insufficient = await http.PostAsJsonAsync(goalPath + "/expenses", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = cashId, amountVnd = 5_001, occurredAt
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, insufficient.StatusCode);
        await AssertMoney(5_000, 3_000, 500, 0, 7_500);
        Assert.Empty((await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions"))!);

        // Issue #119 - TC-081: X > R consumes all 500 saved and tops up 200.
        var expense = await SendJsonAsync(http, HttpMethod.Post, goalPath + "/expenses", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = cashId, amountVnd = 700, occurredAt, note = "Clear me"
        });
        var entryId = expense.GetProperty("transactionId").GetGuid();
        var editPath = $"{goalPath}/expenses/{entryId}";
        await AssertMoney(4_300, 3_000, 0, 700, 7_300, 500, 200);
        // Issue #119 - TC-079, CHG-08: appearance edits retain an unchanged target below spending.
        var renamed = await SendJsonAsync(http, HttpMethod.Put, goalPath,
            new { name = "Laptop renamed", color = "#0B57D0", targetVnd = 600 });
        Assert.Equal("Laptop renamed", renamed.GetProperty("name").GetString());
        Assert.Equal("#0B57D0", renamed.GetProperty("color").GetString());
        Assert.Equal(600, renamed.GetProperty("targetVnd").GetInt64());
        await AssertMoney(4_300, 3_000, 0, 700, 7_300, 500, 200);

        await SendJsonAsync(http, HttpMethod.Post, goalPath + "/savings", new { requestId = Guid.NewGuid(), amountVnd = 300 });
        await AssertMoney(4_300, 3_000, 300, 700, 7_000, 500, 200);
        await SendJsonAsync(http, HttpMethod.Put, editPath, new { amountVnd = 1_000, note = "Clear me" });
        await AssertMoney(4_000, 3_000, 0, 1_000, 7_000, 800, 200);
        // Issue #119 - TC-061: reduce TopupVnd first; only the next reduction refunds SavedVnd.
        await SendJsonAsync(http, HttpMethod.Put, editPath, new { amountVnd = 900, note = "Clear me" });
        await AssertMoney(4_100, 3_000, 0, 900, 7_100, 800, 100);
        await SendJsonAsync(http, HttpMethod.Put, editPath, new { amountVnd = 600, note = (string?)null });
        await AssertMoney(4_400, 3_000, 200, 600, 7_200, 600, 0);
        var cleared = (await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions"))!.Single(e => e.Id == entryId);
        Assert.Null(cleared.Note);

        await SendJsonAsync(http, HttpMethod.Put, editPath, new { amountVnd = 600, sourceWalletId = bankId, note = (string?)null });
        await AssertMoney(5_000, 2_400, 200, 600, 7_200, 600, 0);
        var moved = (await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions"))!.Single(e => e.Id == entryId);
        Assert.Equal(bankId, moved.SourceWalletId);
        using var removed = await http.DeleteAsync(editPath);
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        await AssertMoney(5_000, 3_000, 800, 0, 7_200);
        Assert.DoesNotContain((await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions"))!, e => e.Id == entryId);
        await using (var check = services.CreateAsyncScope())
            Assert.True((await check.ServiceProvider.GetRequiredService<LedgerDbContext>().Entries
                .IgnoreQueryFilters().AsNoTracking().SingleAsync(e => e.Id == entryId && e.UserId == owner)).IsDeleted);

        // Issue #119 - TC-080: X <= R uses only saved funds; TC-082: closing freezes the remaining live entry.
        expense = await SendJsonAsync(http, HttpMethod.Post, goalPath + "/expenses", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = cashId, amountVnd = 100, occurredAt
        });
        var closedEntryId = expense.GetProperty("transactionId").GetGuid();
        await AssertMoney(4_900, 3_000, 700, 100, 7_200, 100, 0);
        await SendJsonAsync(http, HttpMethod.Post, goalPath + "/close", new { completed = true });
        await AssertMoney(4_900, 3_000, 0, 100, 7_900, 100, 0);
        foreach (var method in new[] { HttpMethod.Put, HttpMethod.Delete })
        {
            using var request = new HttpRequestMessage(method, $"{goalPath}/expenses/{closedEntryId}");
            if (method == HttpMethod.Put) request.Content = JsonContent.Create(new { amountVnd = 90 });
            using var rejected = await http.SendAsync(request);
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
            await AssertMoney(4_900, 3_000, 0, 100, 7_900, 100, 0);
            Assert.Equal(100, (await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions"))!
                .Single(e => e.Id == closedEntryId).AmountVnd);
        }
    }

    /// <summary>Checks grants, transfers, reclaims and replay immutability, then preserves equal-priority plan order on archive.</summary>
    [PostgresFact]
    public async Task BudgetAllocationTransfersAndReplays_RespectUnspentFunds_AndRebalancePreservesPlanOrder()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("allocation-flow@example.com", "Allocation Flow");
        await using var host = factory;
        using var http = client;
        var cash = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Cash", openingBalanceVnd = 600 });
        var bank = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Bank", openingBalanceVnd = 400 });
        var purposes = new List<Guid>();
        foreach (var name in new[] { "Food", "Travel" })
            purposes.Add((await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name })).GetProperty("id").GetGuid());
        // BUG-19 (#118) - Issue #119: reverse Guid order makes a missing plan-array tiebreaker observable.
        var first = purposes.Max();
        var second = purposes.Min();
        var today = BusinessCalendar.Today(clock);
        await SendJsonAsync(http, HttpMethod.Put, "/api/v1/planning/plan", new BudgetPlan(today, "week",
            [new(first, "purpose", 600, 1, false), new(second, "purpose", 300, 1, false)]));
        var period = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/periods", new { startOn = today, cycle = "weekly" });
        var path = $"/api/v1/planning/periods/{period.GetProperty("id").GetGuid()}";

        /// <summary>Asserts committed allocation and availability through HTTP after each command.</summary>
        async Task AssertBudget(long firstAllocated, long secondAllocated, long spent, long available)
        {
            // Issue #119 - TC-069, TC-071: reservations conserve confirmed money and never consume spent funds.
            var budget = (await http.GetFromJsonAsync<BudgetSummary>(path))!;
            var firstLine = budget.Lines.SingleOrDefault(l => l.PurposeId == first);
            var secondLine = budget.Lines.SingleOrDefault(l => l.PurposeId == second);
            Assert.Equal(firstAllocated, firstLine?.AllocatedVnd ?? 0);
            Assert.Equal(secondAllocated, secondLine?.AllocatedVnd ?? 0);
            Assert.Equal(spent, firstLine?.SpentVnd ?? 0);
            Assert.Equal(firstAllocated - spent, firstLine?.RemainingVnd ?? 0);
            Assert.Equal(secondAllocated, secondLine?.RemainingVnd ?? 0);
            Assert.Equal(available, budget.AvailableVnd);
            Assert.Equal(0, budget.ShortfallVnd);
        }

        foreach (var (purposeId, amountVnd) in new[] { (first, 600), (second, 300) })
        {
            await SendJsonAsync(http, HttpMethod.Post, path + "/allocations",
                new { requestId = Guid.NewGuid(), toPurposeId = purposeId, amountVnd });
            await AssertBudget(600, purposeId == second ? 300 : 0, 0, purposeId == second ? 100 : 400);
        }
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = cash.GetProperty("id").GetGuid(), purposeWalletId = first,
            isExpense = true, amountVnd = 200, occurredAt = clock.GetUtcNow().AddMinutes(-1)
        });
        await AssertBudget(600, 300, 200, 100);

        var transfer = new { requestId = Guid.NewGuid(), fromPurposeId = first, toPurposeId = second, amountVnd = 100 };
        await SendJsonAsync(http, HttpMethod.Post, path + "/allocations", transfer);
        await AssertBudget(500, 400, 200, 100);
        var historyBeforeReplay = (await http.GetFromJsonAsync<AllocationSummary[]>(path + "/allocations"))!;
        await SendJsonAsync(http, HttpMethod.Post, path + "/allocations", transfer);
        await AssertBudget(500, 400, 200, 100);
        var historyAfterReplay = (await http.GetFromJsonAsync<AllocationSummary[]>(path + "/allocations"))!;
        Assert.Equal(historyBeforeReplay.OrderBy(x => x.PurposeId).ThenBy(x => x.AmountVnd),
            historyAfterReplay.OrderBy(x => x.PurposeId).ThenBy(x => x.AmountVnd));
        Assert.Equal(2, historyAfterReplay.Count(x => x.RequestId == transfer.requestId));
        using var changedReplay = await http.PostAsJsonAsync(path + "/allocations", transfer with { amountVnd = 101 });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, changedReplay.StatusCode);

        // Issue #119 - TC-071: both reclaim and transfer reject amounts above the source's 300 unspent funds.
        foreach (var destination in new Guid?[] { null, second })
        {
            using var rejected = await http.PostAsJsonAsync(path + "/allocations", new
            {
                requestId = Guid.NewGuid(), fromPurposeId = first, toPurposeId = destination, amountVnd = 301
            });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
            await AssertBudget(500, 400, 200, 100);
            Assert.Equal(historyAfterReplay.Length, (await http.GetFromJsonAsync<AllocationSummary[]>(path + "/allocations"))!.Length);
        }
        await SendJsonAsync(http, HttpMethod.Post, path + "/allocations", new { requestId = Guid.NewGuid(), fromPurposeId = second, amountVnd = 100 });
        await AssertBudget(500, 300, 200, 200);
        await SendJsonAsync(http, HttpMethod.Post, path + "/allocations", new { requestId = Guid.NewGuid(), toPurposeId = first, amountVnd = 100 });
        await AssertBudget(600, 300, 200, 100);

        // BUG-19 (#118) - Issue #119: archiving 400 leaves exactly enough to keep the first plan item's remainder.
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/ledger/source-wallets/{bank.GetProperty("id").GetGuid()}/archive", new { });
        await AssertBudget(600, 0, 200, 0);
    }

    /// <summary>Verifies that an expired final email delivery attempt is committed as failed.</summary>
    [PostgresFact]
    public async Task EmptyQueueCommitsExpiredFinalAttempt()
    {
        var owner = Guid.NewGuid();
        await using var scope = services.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<NotificationService>();
        await service.SetPreferenceAsync(owner, NotificationKinds.Due, true, default);
        await PublishAsync(Request(owner));
        var db = scope.ServiceProvider.GetRequiredService<NotificationsDbContext>();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE notifications.email_deliveries SET "Status" = 'sending', "Attempts" = 8,
                "LeaseToken" = {Guid.NewGuid()}, "LeaseUntil" = {clock.GetUtcNow().AddMinutes(-1)}
            """);
        Assert.False(await scope.ServiceProvider.GetRequiredService<EmailDeliveryProcessor>().ProcessNextAsync(default));
        Assert.Equal("failed", Assert.Single(await service.DeliveriesAsync(owner, default)).Status);
        Assert.Empty(sender.Sent);
    }

    /// <summary>Verifies expense replay, saved funds refunds, recurring unlink rollback and goal closure.</summary>
    [PostgresFact]
    public async Task GoalExpenseLifecyclePreservesSavingsAndWalletAtomically()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("goals@example.com", "Goals");
        await using var _ = factory;
        using var httpClient = client;
        Task<JsonElement> Send(HttpMethod method, string path, object body) => SendJsonAsync(httpClient, method, path, body);
        const string wallets = "/api/v1/ledger/source-wallets";
        const string goals = "/api/v1/planning/goals";
        var wallet = await Send(HttpMethod.Post, wallets, new { name = "Cash", openingBalanceVnd = 5000 });
        var goal = await Send(HttpMethod.Post, goals, new { name = "Laptop", targetVnd = 1000 });
        var path = $"{goals}/{goal.GetProperty("id").GetGuid()}";
        await Send(HttpMethod.Post, path + "/savings", new { requestId = Guid.NewGuid(), amountVnd = 500 });
        var expense = new { requestId = Guid.NewGuid(), sourceWalletId = wallet.GetProperty("id").GetGuid(), amountVnd = 700, occurredAt = DateTimeOffset.UtcNow.AddMinutes(-1) };
        var recorded = await Send(HttpMethod.Post, path + "/expenses", expense);
        Assert.Equal(500, recorded.GetProperty("fromSavedVnd").GetInt64());
        Assert.Equal(200, recorded.GetProperty("topupVnd").GetInt64());
        var replay = await Send(HttpMethod.Post, path + "/expenses", expense);
        Assert.Equal(recorded.GetProperty("transactionId").GetGuid(), replay.GetProperty("transactionId").GetGuid());
        var editPath = $"{path}/expenses/{recorded.GetProperty("transactionId").GetGuid()}";
        var reduced = await Send(HttpMethod.Put, editPath, new { amountVnd = 600 });
        Assert.Equal(500, reduced.GetProperty("fromSavedVnd").GetInt64());
        Assert.Equal(100, reduced.GetProperty("topupVnd").GetInt64());
        reduced = await Send(HttpMethod.Put, editPath, new { amountVnd = 400 });
        Assert.Equal(400, reduced.GetProperty("fromSavedVnd").GetInt64());
        Assert.Equal(0, reduced.GetProperty("topupVnd").GetInt64());
        Assert.Equal(100, Assert.Single((await client.GetFromJsonAsync<JsonElement[]>(goals))!).GetProperty("savedVnd").GetInt64());
        var entryId = recorded.GetProperty("transactionId").GetGuid();
        var schedule = await Send(HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Installment",
            expectedAmountVnd = 400,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = Pumo.Shared.BusinessCalendar.Today(TimeProvider.System),
            interval = 1
        });
        using var generated = await client.PostAsync("/api/v1/recurring/occurrences/generate", null);
        generated.EnsureSuccessStatusCode();
        const string occurrences = "/api/v1/recurring/occurrences";
        var scheduleId = schedule.GetProperty("id").GetGuid();
        var due = (await client.GetFromJsonAsync<JsonElement[]>(occurrences))!
            .First(x => x.GetProperty("scheduleId").GetGuid() == scheduleId);
        var occurrenceId = due.GetProperty("id").GetGuid();
        await Send(HttpMethod.Put, $"{occurrences}/{occurrenceId}/confirmation", new { transactionId = entryId });

        // A deferred trigger fails after the unlink, when all three modules have written.
        await using var database = new NpgsqlConnection(testConnection);
        await database.OpenAsync();
        await using var failCommit = new NpgsqlCommand("""
            CREATE FUNCTION recurring.reject_test_unlink() RETURNS trigger LANGUAGE plpgsql AS
            'BEGIN RAISE EXCEPTION ''test rollback''; END';
            CREATE CONSTRAINT TRIGGER reject_unlink AFTER UPDATE ON recurring.occurrences
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."TransactionId" IS NULL)
            EXECUTE FUNCTION recurring.reject_test_unlink();
            """, database);
        await failCommit.ExecuteNonQueryAsync();
        using var failure = await client.DeleteAsync(editPath);
        Assert.Equal(HttpStatusCode.InternalServerError, failure.StatusCode);
        var beforeRetry = Assert.Single((await client.GetFromJsonAsync<JsonElement[]>(goals))!);
        Assert.Equal(100, beforeRetry.GetProperty("savedVnd").GetInt64());
        Assert.Equal(400, beforeRetry.GetProperty("spentVnd").GetInt64());
        Assert.Equal(4600, Assert.Single((await client.GetFromJsonAsync<JsonElement[]>(wallets))!).GetProperty("balanceVnd").GetInt64());
        async Task<JsonElement> ReadOccurrence() => (await client.GetFromJsonAsync<JsonElement[]>(occurrences))!
            .Single(x => x.GetProperty("id").GetGuid() == occurrenceId);
        Assert.Equal(entryId, (await ReadOccurrence()).GetProperty("transactionId").GetGuid());
        await using var allowCommit = new NpgsqlCommand("DROP TRIGGER reject_unlink ON recurring.occurrences", database);
        await allowCommit.ExecuteNonQueryAsync();
        using var removed = await client.DeleteAsync(editPath);
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal(JsonValueKind.Null, (await ReadOccurrence()).GetProperty("transactionId").ValueKind);
        var restored = Assert.Single((await client.GetFromJsonAsync<JsonElement[]>(goals))!);
        Assert.Equal(500, restored.GetProperty("savedVnd").GetInt64());
        Assert.Equal(0, restored.GetProperty("spentVnd").GetInt64());
        for (var i = 0; i < 2; i++)
        {
            var closed = await Send(HttpMethod.Post, path + "/close", new { completed = true });
            Assert.Equal("completed", closed.GetProperty("status").GetString());
            Assert.Equal(0, closed.GetProperty("savedVnd").GetInt64());
        }
        using var rejected = await client.PostAsJsonAsync(path + "/expenses", expense with { requestId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        Assert.Equal(5000, Assert.Single((await client.GetFromJsonAsync<JsonElement[]>(wallets))!).GetProperty("balanceVnd").GetInt64());
    }

    /// <summary>Verifies that only cancelled goals can be hidden and that their ledger entries survive deletion.</summary>
    [PostgresFact]
    public async Task DeleteCancelledGoal_IsIdempotentAndPreservesLedgerHistory()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("delete-goal@example.com", "Delete Goal");
        await using var host = factory;
        using var http = client;
        const string goals = "/api/v1/planning/goals";
        var wallet = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets",
            new { name = "Cash", openingBalanceVnd = 5_000 });
        var cancelled = await SendJsonAsync(http, HttpMethod.Post, goals, new { name = "Laptop", targetVnd = 1_000 });
        var cancelledId = cancelled.GetProperty("id").GetGuid();
        var path = $"{goals}/{cancelledId}";
        await SendJsonAsync(http, HttpMethod.Post, path + "/savings", new { requestId = Guid.NewGuid(), amountVnd = 500 });
        var expense = await SendJsonAsync(http, HttpMethod.Post, path + "/expenses", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = wallet.GetProperty("id").GetGuid(),
            amountVnd = 300,
            occurredAt = clock.GetUtcNow().AddMinutes(-1)
        });
        var entryId = expense.GetProperty("transactionId").GetGuid();

        using var activeDelete = await http.DeleteAsync(path);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, activeDelete.StatusCode);
        var completed = await SendJsonAsync(http, HttpMethod.Post, goals, new { name = "Trip", targetVnd = 1_000 });
        var completedId = completed.GetProperty("id").GetGuid();
        await SendJsonAsync(http, HttpMethod.Post, $"{goals}/{completedId}/close", new { completed = true });
        using var completedDelete = await http.DeleteAsync($"{goals}/{completedId}");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, completedDelete.StatusCode);
        using var unknownDelete = await http.DeleteAsync($"{goals}/{Guid.NewGuid()}");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, unknownDelete.StatusCode);

        var closed = await SendJsonAsync(http, HttpMethod.Post, path + "/close", new { completed = false });
        Assert.Equal(0, closed.GetProperty("savedVnd").GetInt64());
        Assert.Contains((await http.GetFromJsonAsync<GoalSummary[]>(goals))!, goal => goal.Id == cancelledId);

        using var deleted = await http.DeleteAsync(path);
        using var retry = await http.DeleteAsync(path);
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, retry.StatusCode);
        Assert.Equal(completedId, Assert.Single((await http.GetFromJsonAsync<GoalSummary[]>(goals))!).Id);
        var entry = Assert.Single((await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions"))!);
        Assert.Equal(entryId, entry.Id);
        Assert.Equal(cancelledId, entry.GoalId);
        Assert.Equal(300, entry.AmountVnd);
    }

    /// <summary>Verifies that pausing a purpose wallet releases only its unspent budget.</summary>
    [PostgresFact]
    public async Task PausingPurposeWalletAutomaticallyReclaimsOpenPeriodRemainingBudget()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("pause-reclaim@example.com", "Pause Reclaim");
        await using var _ = factory;
        using var httpClient = client;
        Task<JsonElement> Send(HttpMethod method, string path, object body) => SendJsonAsync(httpClient, method, path, body);

        var source = await Send(HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Tiền mặt", openingBalanceVnd = 5_000_000 });
        var purpose = await Send(HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Ăn uống" });
        var purposeId = purpose.GetProperty("id").GetGuid();

        var today = Pumo.Shared.BusinessCalendar.Today(TimeProvider.System);
        var period = await Send(HttpMethod.Post, "/api/v1/planning/periods", new { startOn = today, cycle = "monthly" });
        var periodId = period.GetProperty("id").GetGuid();

        await Send(HttpMethod.Post, $"/api/v1/planning/periods/{periodId}/allocations", new
        {
            requestId = Guid.NewGuid(),
            toPurposeId = purposeId,
            amountVnd = 1_500_000
        });
        var expense = await Send(HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = source.GetProperty("id").GetGuid(),
            purposeWalletId = purposeId,
            isExpense = true,
            amountVnd = 400_000,
            occurredAt = DateTimeOffset.UtcNow.AddMinutes(-1),
            note = "Ăn trưa"
        });
        var expenseId = expense.GetProperty("id").GetGuid();

        var beforePause = await client.GetFromJsonAsync<JsonElement>($"/api/v1/planning/periods/{periodId}");
        Assert.Equal(3_500_000, beforePause.GetProperty("availableVnd").GetInt64());

        // R2-BE-08 (#136)
        var plan = new Pumo.Planning.BudgetPlan(today.AddMonths(1), "month", [new(purposeId, "purpose", 100_000, 1, true)]);
        await Send(HttpMethod.Put, "/api/v1/planning/plan", plan);

        await Send(HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purposeId}", new { isActive = false });

        var afterPause = await client.GetFromJsonAsync<JsonElement>($"/api/v1/planning/periods/{periodId}");
        Assert.Equal(4_600_000, afterPause.GetProperty("availableVnd").GetInt64());
        var line = afterPause.GetProperty("lines").EnumerateArray().Single(x => x.GetProperty("purposeId").GetGuid() == purposeId);
        Assert.Equal(400_000, line.GetProperty("allocatedVnd").GetInt64());
        Assert.Equal(0, line.GetProperty("remainingVnd").GetInt64());

        // R2-BE-08 (#136)
        await Send(HttpMethod.Put, "/api/v1/planning/plan", plan);
        var extra = await Send(HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Extra" });
        var extraId = extra.GetProperty("id").GetGuid();
        await Send(HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{extraId}/status", new { isActive = false });
        using var rejected = await client.PutAsJsonAsync("/api/v1/planning/plan",
            plan with { Items = [.. plan.Items, new(extraId, "purpose", 1, 2, true)] });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        using var foreign = await client.PutAsJsonAsync("/api/v1/planning/plan",
            plan with { Items = [new(Guid.NewGuid(), "purpose", 1, 1, true)] });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, foreign.StatusCode);
        var inactiveGoal = await Send(HttpMethod.Post, "/api/v1/planning/goals", new { name = "Closed", targetVnd = 100 });
        var inactiveGoalId = inactiveGoal.GetProperty("id").GetGuid();
        await Send(HttpMethod.Post, $"/api/v1/planning/goals/{inactiveGoalId}/close", new { completed = false });
        using var closedGoal = await client.PutAsJsonAsync("/api/v1/planning/plan",
            plan with { Items = [.. plan.Items, new(inactiveGoalId, "goal", 1, 2, true)] });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, closedGoal.StatusCode);

        var reactivated = await Send(HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purposeId}/status", new { isActive = true });
        Assert.True(reactivated.GetProperty("isActive").GetBoolean());
        var repaused = await Send(HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purposeId}/status", new { isActive = false });
        Assert.False(repaused.GetProperty("isActive").GetBoolean());

        // R2-BE-07 (#136): reactivating, removing the prior expense so RemainingVnd > 0 again, and pausing again must reclaim (not 422).
        await Send(HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purposeId}/status", new { isActive = true });
        using (var deletedExpense = await client.DeleteAsync($"/api/v1/ledger/transactions/{expenseId}"))
            Assert.Equal(HttpStatusCode.NoContent, deletedExpense.StatusCode);
        using (var repausedAfterDelete = await client.PutAsJsonAsync($"/api/v1/ledger/purpose-wallets/{purposeId}/status", new { isActive = false }))
            Assert.True(repausedAfterDelete.StatusCode is HttpStatusCode.OK or HttpStatusCode.NoContent,
                $"Expected 200/204, got {(int)repausedAfterDelete.StatusCode}: {await repausedAfterDelete.Content.ReadAsStringAsync()}");
        var afterSecondPause = await client.GetFromJsonAsync<JsonElement>($"/api/v1/planning/periods/{periodId}");
        Assert.Equal(0, afterSecondPause.GetProperty("lines").EnumerateArray().Single(x => x.GetProperty("purposeId").GetGuid() == purposeId)
            .GetProperty("remainingVnd").GetInt64());

        // R2-BE-07 (#136)
        const long max = Pumo.Shared.Validation.InputRules.MaxVnd;
        await Send(HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Large A", openingBalanceVnd = max });
        await Send(HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Large B", openingBalanceVnd = max });
        await Send(HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purposeId}/status", new { isActive = true });
        for (var chunk = 0; chunk < 2; chunk++)
            await Send(HttpMethod.Post, $"/api/v1/planning/periods/{periodId}/allocations", new
            {
                requestId = Guid.NewGuid(), toPurposeId = purposeId, amountVnd = max
            });
        await Send(HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purposeId}/status", new { isActive = false });
        var reclaimed = await client.GetFromJsonAsync<JsonElement>($"/api/v1/planning/periods/{periodId}");
        Assert.Equal(0, reclaimed.GetProperty("lines").EnumerateArray().Single(x => x.GetProperty("purposeId").GetGuid() == purposeId)
            .GetProperty("remainingVnd").GetInt64());
        await Send(HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purposeId}/status", new { isActive = false });
    }

    /// <summary>Verifies source wallet corrections, goal target validation and goal appearance persistence.</summary>
    [PostgresFact]
    public async Task EditingManualTransactionSourceWalletAndGoalAppearancePersistsAtomically()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("item6@example.com", "Item 6");
        await using var _ = factory;
        using var httpClient = client;
        Task<JsonElement> Send(HttpMethod method, string path, object body) => SendJsonAsync(httpClient, method, path, body);

        var cash = await Send(HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Tiền mặt", openingBalanceVnd = 1_000_000 });
        var bank = await Send(HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "VCB", openingBalanceVnd = 2_000_000, sourceType = "bank" });
        var purpose = await Send(HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Ăn uống" });
        var cashId = cash.GetProperty("id").GetGuid();
        var bankId = bank.GetProperty("id").GetGuid();
        var purposeId = purpose.GetProperty("id").GetGuid();

        var occurredAt = DateTimeOffset.UtcNow.AddMinutes(-5);
        var tx = await Send(HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = cashId,
            purposeWalletId = purposeId,
            isExpense = true,
            amountVnd = 300_000,
            occurredAt,
            note = "Nhầm ví tiền mặt"
        });
        var txId = tx.GetProperty("id").GetGuid();

        var editedTx = await Send(HttpMethod.Put, $"/api/v1/ledger/transactions/{txId}", new
        {
            amountVnd = 400_000,
            sourceWalletId = bankId,
            purposeWalletId = purposeId,
            occurredAt,
            note = "Đã chuyển sang VCB"
        });
        Assert.Equal(bankId, editedTx.GetProperty("sourceWalletId").GetGuid());
        var wallets = (await client.GetFromJsonAsync<JsonElement[]>("/api/v1/ledger/source-wallets"))!;
        Assert.Equal(1_000_000, wallets.Single(x => x.GetProperty("id").GetGuid() == cashId).GetProperty("balanceVnd").GetInt64());
        Assert.Equal(1_600_000, wallets.Single(x => x.GetProperty("id").GetGuid() == bankId).GetProperty("balanceVnd").GetInt64());

        var goal = await Send(HttpMethod.Post, "/api/v1/planning/goals", new
        {
            name = "Chuyến đi Nhật",
            targetVnd = 5_000_000,
            color = "#D92D20",
            icon = "travel"
        });
        var goalId = goal.GetProperty("id").GetGuid();
        await Send(HttpMethod.Post, $"/api/v1/planning/goals/{goalId}/savings", new { requestId = Guid.NewGuid(), amountVnd = 1_200_000 });

        using var tooLow = await client.PutAsJsonAsync($"/api/v1/planning/goals/{goalId}", new { targetVnd = 1_000_000 });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, tooLow.StatusCode);

        await Send(HttpMethod.Put, $"/api/v1/planning/goals/{goalId}", new { color = "#0B57D0", icon = "shopping" });
        var reloadedGoal = Assert.Single((await client.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/goals"))!);
        Assert.Equal("#0B57D0", reloadedGoal.GetProperty("color").GetString());
        Assert.Equal("shopping", reloadedGoal.GetProperty("icon").GetString());

        // Issue #119 - TC-059: reducing/deleting income after spending it must leave both records and money unchanged.
        var small = await Send(HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Income guard", openingBalanceVnd = 0 });
        var smallId = small.GetProperty("id").GetGuid();
        var income = await Send(HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = smallId, isExpense = false,
            amountVnd = 100, occurredAt, note = "Original income"
        });
        await Send(HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = smallId, purposeWalletId = purposeId,
            isExpense = true, amountVnd = 80, occurredAt
        });
        var incomeId = income.GetProperty("id").GetGuid();
        var before = (await client.GetFromJsonAsync<Pumo.Ledger.EntrySummary[]>("/api/v1/ledger/transactions"))!
            .Single(e => e.Id == incomeId);
        foreach (var method in new[] { HttpMethod.Put, HttpMethod.Delete })
        {
            using var request = new HttpRequestMessage(method, $"/api/v1/ledger/transactions/{incomeId}");
            if (method == HttpMethod.Put)
                request.Content = JsonContent.Create(new { amountVnd = 70, occurredAt, note = "Rejected correction" });
            using var response = await client.SendAsync(request);
            Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
            var after = (await client.GetFromJsonAsync<Pumo.Ledger.EntrySummary[]>("/api/v1/ledger/transactions"))!
                .Single(e => e.Id == incomeId);
            Assert.Equal(before, after);
            Assert.Equal(20, (await client.GetFromJsonAsync<Pumo.Ledger.WalletSummary[]>("/api/v1/ledger/source-wallets"))!
                .Single(w => w.Id == smallId).BalanceVnd);
        }
    }

    /// <summary>BUG-10 (#118): early-period spending is covered first and lower priorities receive only what is left after a shortfall.</summary>
    [PostgresFact]
    public async Task ProcessAutomaticGrants_WithEarlyPeriodSpendOnHighPriority_CoversUsedFirstAndZeroesLowerPriorityOnShortfall()
    {
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var wallets = sp.GetRequiredService<Pumo.Ledger.WalletService>();
        var ledger = sp.GetRequiredService<Pumo.Ledger.LedgerService>();
        var workflow = sp.GetRequiredService<Pumo.Planning.PlanningWorkflow>();
        var notices = sp.GetRequiredService<NotificationService>();
        var owner = Guid.NewGuid();
        var today = Pumo.Shared.BusinessCalendar.Today(clock);

        var cash = await wallets.CreateWalletAsync(owner, "Tiền mặt", 1_100_000);
        var p1 = await wallets.CreatePurposeAsync(owner, "Ưu tiên 1");
        var p2 = await wallets.CreatePurposeAsync(owner, "Ưu tiên 2");
        var plan = new Pumo.Planning.BudgetPlan(today, "week",
        [
            new Pumo.Planning.BudgetPlanRule(p1.Id, "purpose", 1_000_000, 1, true),
            new Pumo.Planning.BudgetPlanRule(p2.Id, "purpose", 500_000, 2, true)
        ]);
        await sp.GetRequiredService<Pumo.Planning.PlanningService>().SavePlanAsync(owner, plan, today);
        // Spending on P1 happens before the start-of-period worker runs (balance 1.100.000 -> 700.000).
        await ledger.RecordAsync(owner, Guid.NewGuid(), cash.Id, p1.Id, true, 400_000, clock.GetUtcNow().AddMinutes(-1), "Chi sớm");

        var period = (await sp.GetRequiredService<Pumo.Planning.BudgetPlanProcessor>().ProcessAsync(owner))!;
        var budget = await workflow.ReadBudgetAsync(owner, period.Id);
        var allocated = budget.Lines.ToDictionary(l => l.PurposeId, l => l.AllocatedVnd);
        // P1 is fully funded (its 400.000 spend is covered), P2 receives only the 100.000 that is left.
        // BUG-10 (#118) — Issue #119
        Assert.Equal(1_000_000, allocated[p1.Id]);
        Assert.Equal(100_000, allocated.GetValueOrDefault(p2.Id));
        Assert.Equal(0, budget.AvailableVnd);
        Assert.Contains(await notices.ListAsync(owner, 100, 0), n =>
            n.Kind == NotificationKinds.AllocationShortfall && n.ConditionActive);

        // Topping P2 up to its plan resolves the start-of-period shortfall notice (BUG-13).
        await ledger.RecordAsync(owner, Guid.NewGuid(), cash.Id, null, false, 400_000, clock.GetUtcNow().AddMinutes(-1), "Thu thêm");
        Assert.Contains(await notices.ListAsync(owner, 100, 0), n =>
            n.Kind == NotificationKinds.AllocationShortfall && n.ConditionActive);
        await workflow.ChangeAllocationAsync(owner, period.Id, Guid.NewGuid(), null, p2.Id, 400_000);
        Assert.DoesNotContain(await notices.ListAsync(owner, 100, 0), n =>
            n.Kind == NotificationKinds.AllocationShortfall && n.ConditionActive);

        // Spending can temporarily consume reserved savings: clamp only after adding uncovered spending.
        var overdrawnOwner = Guid.NewGuid();
        var reserve = await sp.GetRequiredService<Pumo.Planning.GoalService>().CreateAsync(overdrawnOwner, "Dự phòng", 2_000_000);
        var overdrawnCash = await wallets.CreateWalletAsync(overdrawnOwner, "Tiền mặt", 1_100_000);
        await workflow.ChangeGoalSavingsAsync(overdrawnOwner, reserve.Id, Guid.NewGuid(), 1_000_000);
        var purpose = await wallets.CreatePurposeAsync(overdrawnOwner, "Chi đầu kỳ");
        await sp.GetRequiredService<Pumo.Planning.PlanningService>().SavePlanAsync(overdrawnOwner,
            new Pumo.Planning.BudgetPlan(today, "week", [new(purpose.Id, "purpose", 500_000, 1, true)]), today);
        await ledger.RecordAsync(overdrawnOwner, Guid.NewGuid(), overdrawnCash.Id, purpose.Id, true, 400_000,
            clock.GetUtcNow().AddMinutes(-1), "Chi vượt quỹ tự do");
        var overdrawnPeriod = (await sp.GetRequiredService<Pumo.Planning.BudgetPlanProcessor>().ProcessAsync(overdrawnOwner))!;
        Assert.Equal(100_000, Assert.Single((await workflow.ReadBudgetAsync(overdrawnOwner, overdrawnPeriod.Id)).Lines).AllocatedVnd);
    }

    /// <summary>BUG-11 (#118): plan amounts accept 0..10^15 and POST /periods never swallows an overlapping request.</summary>
    [PostgresFact]
    public async Task SaveBudgetPlan_AcceptsZeroAndMaxVnd_AndPostPeriodsRejectsOverlappingOpenPeriodWith422()
    {
        var (factory, client, owner) = await CreateAuthenticatedApiClientAsync("plan-boundaries@example.com", "Plan Boundaries");
        await using var host = factory;
        using var http = client;
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var wallets = sp.GetRequiredService<Pumo.Ledger.WalletService>();
        var planning = sp.GetRequiredService<Pumo.Planning.PlanningService>();
        var workflow = sp.GetRequiredService<Pumo.Planning.PlanningWorkflow>();
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        await wallets.CreateWalletAsync(owner, "Tiền mặt", 100_000);
        var unfunded = await wallets.CreatePurposeAsync(owner, "Chưa cấp");
        var large = await wallets.CreatePurposeAsync(owner, "Mức lớn");

        await planning.SavePlanAsync(owner, new Pumo.Planning.BudgetPlan(today, "week",
        [
            new Pumo.Planning.BudgetPlanRule(unfunded.Id, "purpose", 0, 1, false),
            new Pumo.Planning.BudgetPlanRule(large.Id, "purpose", Pumo.Shared.Validation.InputRules.MaxVnd, 2, false)
        ]), today);

        // BUG-11 (#118) - Issue #119: the HTTP contract also persists zero and MaxVnd before the period opens.
        var plan = (await planning.GetPlanAsync(owner, today))!;
        var saved = await SendJsonAsync(http, HttpMethod.Put, "/api/v1/planning/plan", plan);
        Assert.Equal(new long[] { 0, Pumo.Shared.Validation.InputRules.MaxVnd },
            saved.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("amount").GetInt64()));

        // The plan opens [today, today+7). The same start is an idempotent retry...
        var planned = await workflow.CreatePeriodAsync(owner, today, "weekly");
        Assert.Equal(today, planned.StartOn);
        Assert.Equal(planned.Id, (await workflow.CreatePeriodAsync(owner, today, "weekly")).Id);
        await Assert.ThrowsAsync<Pumo.Planning.PlanningRuleException>(() =>
            workflow.CreatePeriodAsync(owner, today, "monthly"));
        // ...but a different overlapping range is rejected instead of silently returning the plan period.
        await Assert.ThrowsAsync<Pumo.Planning.PlanningRuleException>(() =>
            workflow.CreatePeriodAsync(owner, today.AddDays(-1), "weekly"));
        await Assert.ThrowsAsync<Pumo.Planning.PlanningRuleException>(() =>
            workflow.CreatePeriodAsync(owner, today.AddDays(3), "monthly"));
        Assert.Single(await planning.ListPeriodsAsync(owner));

        // BUG-11 (#118) - Issue #119: the HTTP endpoint returns 422 on overlap.
        using var overlap = await http.PostAsJsonAsync("/api/v1/planning/periods", new { startOn = today, cycle = "monthly" });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, overlap.StatusCode);

        // BUG-19 (#118) - Issue #119: manual future periods participate in overlap checks before any plan worker runs.
        var future = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/periods", new { startOn = today.AddDays(30), cycle = "weekly" });
        using var futureOverlap = await http.PostAsJsonAsync("/api/v1/planning/periods", new { startOn = today.AddDays(31), cycle = "weekly" });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, futureOverlap.StatusCode);
        var periods = (await http.GetFromJsonAsync<PeriodSummary[]>("/api/v1/planning/periods"))!;
        Assert.Equal(2, periods.Length);
        Assert.Contains(periods, p => p.Id == future.GetProperty("id").GetGuid() && p.StartOn == today.AddDays(30));
    }

    /// <summary>BUG-13: prior savings and pre-grant deposits do not cover a new period's missing grant; only net later deposits do.</summary>
    [PostgresFact]
    public async Task GoalAllocationShortfallTracksNetSavingsAfterAutomaticGrantAcrossCommittedScopes()
    {
        var owner = Guid.NewGuid();
        Guid goalId;
        Guid periodId;
        await using (var scope = services.CreateAsyncScope())
        {
            var sp = scope.ServiceProvider;
            await sp.GetRequiredService<Pumo.Ledger.WalletService>().CreateWalletAsync(owner, "Tiền mặt", 2_200_000);
            var goal = await sp.GetRequiredService<Pumo.Planning.GoalService>().CreateAsync(owner, "Nhà", 10_000_000);
            goalId = goal.Id;
            var workflow = sp.GetRequiredService<Pumo.Planning.PlanningWorkflow>();
            await workflow.ChangeGoalSavingsAsync(owner, goalId, Guid.NewGuid(), 1_900_000);
            var db = sp.GetRequiredService<Pumo.Planning.PlanningDbContext>();
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE planning.goal_movements SET \"CreatedAt\" = {clock.GetUtcNow().AddMonths(-1)} WHERE \"GoalId\" = {goalId}");
            await workflow.ChangeGoalSavingsAsync(owner, goalId, Guid.NewGuid(), 100_000);
            var today = Pumo.Shared.BusinessCalendar.Today(clock);
            await sp.GetRequiredService<Pumo.Planning.PlanningService>().SavePlanAsync(owner,
                new Pumo.Planning.BudgetPlan(today, "week", [new(goalId, "goal", 1_000_000, 1, true)]), today);
            periodId = (await sp.GetRequiredService<Pumo.Planning.BudgetPlanProcessor>().ProcessAsync(owner))!.Id;
        }

        await using var committedScope = services.CreateAsyncScope();
        var provider = committedScope.ServiceProvider;
        var notices = provider.GetRequiredService<NotificationService>();
        var notice = Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId);
        Assert.Equal(notice.Id, (await provider.GetRequiredService<NotificationsDbContext>().Notifications.AsNoTracking()
            .SingleAsync(n => n.UserId == owner && n.DeduplicationKey == $"allocation:{periodId}")).Id);
        Assert.True(notice.ConditionActive);
        Assert.Equal($"Kỳ này còn thiếu {800_000:N0} đ so với kế hoạch.", notice.Message);
        var wallets = provider.GetRequiredService<Pumo.Ledger.WalletService>();
        await wallets.CreateWalletAsync(owner, "Thu thêm", 1_000_000);
        var workflowAfterCommit = provider.GetRequiredService<Pumo.Planning.PlanningWorkflow>();
        await workflowAfterCommit.ChangeGoalSavingsAsync(owner, goalId, Guid.NewGuid(), 300_000);
        notice = Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId);
        Assert.True(notice.ConditionActive);
        Assert.Equal($"Kỳ này còn thiếu {500_000:N0} đ so với kế hoạch.", notice.Message);
        await workflowAfterCommit.UpdateGoalAsync(owner, goalId, null, 2_600_000);
        Assert.Equal($"Kỳ này còn thiếu {100_000:N0} đ so với kế hoạch.",
            Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).Message);
        await workflowAfterCommit.UpdateGoalAsync(owner, goalId, null, 10_000_000);
        await workflowAfterCommit.ChangeGoalSavingsAsync(owner, goalId, Guid.NewGuid(), -100_000);
        notice = Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId);
        Assert.Equal($"Kỳ này còn thiếu {600_000:N0} đ so với kế hoạch.", notice.Message);
        await workflowAfterCommit.ChangeGoalSavingsAsync(owner, goalId, Guid.NewGuid(), 600_000);
        Assert.False(Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).ConditionActive);
        await workflowAfterCommit.ChangeGoalSavingsAsync(owner, goalId, Guid.NewGuid(), -100_000);
        Assert.True(Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).ConditionActive);

        // R2-BE-07 (#136)
        var expenseSource = await wallets.CreateWalletAsync(owner, "Expense funds", 5_000_000);
        var expense = await workflowAfterCommit.RecordGoalExpenseAsync(owner, goalId, Guid.NewGuid(), expenseSource.Id,
            3_500_000, clock.GetUtcNow(), null);
        Assert.Equal(600_000, expense.TopupVnd);
        Assert.False(Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).ConditionActive);
        var grantTime = (await provider.GetRequiredService<Pumo.Planning.PlanningDbContext>().AutomaticGrants.AsNoTracking()
            .SingleAsync(g => g.PeriodId == periodId && g.TargetId == goalId)).CreatedAt;
        await workflowAfterCommit.UpdateGoalExpenseAsync(owner, goalId, expense.TransactionId, 3_500_000, occurredAt: grantTime.AddSeconds(-1));
        Assert.True(Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).ConditionActive);
        await workflowAfterCommit.UpdateGoalExpenseAsync(owner, goalId, expense.TransactionId, 3_500_000, occurredAt: clock.GetUtcNow());
        Assert.False(Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).ConditionActive);
        await workflowAfterCommit.UpdateGoalExpenseAsync(owner, goalId, expense.TransactionId, 2_900_000);
        Assert.True(Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).ConditionActive);
        await workflowAfterCommit.CloseGoalAsync(owner, goalId, false);
        Assert.False(Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).ConditionActive);
    }

    /// <summary>BUG-13: pausing the only underfunded purpose closes the committed allocation shortfall notice.</summary>
    [PostgresFact]
    public async Task PausingUnderfundedPurposeResolvesAllocationShortfall()
    {
        var owner = Guid.NewGuid();
        Guid purposeId;
        Guid periodId;
        await using (var scope = services.CreateAsyncScope())
        {
            var sp = scope.ServiceProvider;
            var wallets = sp.GetRequiredService<Pumo.Ledger.WalletService>();
            await wallets.CreateWalletAsync(owner, "Tiền mặt", 200_000);
            purposeId = (await wallets.CreatePurposeAsync(owner, "Ăn uống")).Id;
            var today = Pumo.Shared.BusinessCalendar.Today(clock);
            await sp.GetRequiredService<Pumo.Planning.PlanningService>().SavePlanAsync(owner,
                new Pumo.Planning.BudgetPlan(today, "week", [new(purposeId, "purpose", 1_000_000, 1, true)]), today);
            periodId = (await sp.GetRequiredService<Pumo.Planning.BudgetPlanProcessor>().ProcessAsync(owner))!.Id;
        }
        await using var committedScope = services.CreateAsyncScope();
        var provider = committedScope.ServiceProvider;
        var notices = provider.GetRequiredService<NotificationService>();
        Assert.True(Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).ConditionActive);
        await provider.GetRequiredService<Pumo.Ledger.WalletService>().UpdatePurposeAsync(owner, purposeId, null, false, null, null);
        Assert.False(Assert.Single(await notices.ListAsync(owner, 100, 0), n => n.Kind == NotificationKinds.AllocationShortfall && n.TargetId == periodId).ConditionActive);
    }

    /// <summary>Closing a goal through the workflow publishes its owner and goal identifier exactly once, including retries.</summary>
    [PostgresFact]
    public async Task CloseGoalPublishesExactlyOneGoalClosedEvent()
    {
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var events = new RecordingIntegrationEventPublisher();
        var goals = ActivatorUtilities.CreateInstance<Pumo.Planning.GoalService>(sp, events);
        var workflow = ActivatorUtilities.CreateInstance<Pumo.Planning.PlanningWorkflow>(sp, goals);
        var owner = Guid.NewGuid();
        var goal = await goals.CreateAsync(owner, "Máy tính", 1_000_000);
        await workflow.CloseGoalAsync(owner, goal.Id, true);
        await workflow.CloseGoalAsync(owner, goal.Id, true);
        Assert.Equal(new Pumo.Planning.GoalClosedEvent(owner, goal.Id),
            Assert.Single(events.Published.OfType<Pumo.Planning.GoalClosedEvent>()));
    }

    /// <summary>BUG-13 (#118): pausing a partly spent purpose raises no false alert, deleted spend is returned and closed-period notices close.</summary>
    [PostgresFact]
    public async Task PausingPartiallySpentPurpose_SuppressesFalseBudgetExceeded_ReclaimsDeletedSpend_AndResolvesClosedPeriodNotices()
    {
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var wallets = sp.GetRequiredService<Pumo.Ledger.WalletService>();
        var ledger = sp.GetRequiredService<Pumo.Ledger.LedgerService>();
        var planning = sp.GetRequiredService<Pumo.Planning.PlanningService>();
        var workflow = sp.GetRequiredService<Pumo.Planning.PlanningWorkflow>();
        var notices = sp.GetRequiredService<NotificationService>();
        var owner = Guid.NewGuid();
        var today = Pumo.Shared.BusinessCalendar.Today(clock);

        var cash = await wallets.CreateWalletAsync(owner, "Tiền mặt", 5_000_000);
        var food = await wallets.CreatePurposeAsync(owner, "Ăn uống");
        // A period that already ended still holds an active funds notice.
        var closed = await planning.CreatePeriodAsync(owner, today.AddDays(-14), today.AddDays(-7));
        await notices.PublishAsync(new NotificationRequest(owner, NotificationKinds.FundsShortfall, $"funds:{closed.Id}",
            "Số dư không đủ", "Kỳ cũ thiếu tiền.", "budget-period", closed.Id, true));

        var period = await workflow.CreatePeriodAsync(owner, today, "monthly");
        await workflow.ChangeAllocationAsync(owner, period.Id, Guid.NewGuid(), null, food.Id, 1_000_000);
        var spend = await ledger.RecordAsync(owner, Guid.NewGuid(), cash.Id, food.Id, true, 400_000, clock.GetUtcNow().AddMinutes(-1), "Ăn trưa");
        Assert.DoesNotContain(await notices.ListAsync(owner, 100, 0), n => n.TargetId == closed.Id && n.ConditionActive);

        await wallets.UpdatePurposeAsync(owner, food.Id, null, false, null, null);
        var afterPause = await workflow.ReadBudgetAsync(owner, period.Id);
        // BUG-13 (#118) — Issue #119
        Assert.Equal(400_000, afterPause.Lines.Single(l => l.PurposeId == food.Id).AllocatedVnd);
        Assert.DoesNotContain(await notices.ListAsync(owner, 100, 0), n =>
            n.Kind == NotificationKinds.BudgetExceeded && n.TargetId == food.Id && n.ConditionActive);

        // Deleting the old spend must return its budget to free funds instead of locking it on the paused wallet.
        await ledger.ChangeManualAsync(owner, spend.Id, null, null, null, null, true);
        var afterDelete = await workflow.ReadBudgetAsync(owner, period.Id);
        var line = afterDelete.Lines.Single(l => l.PurposeId == food.Id);
        Assert.Equal(0, line.RemainingVnd);
        Assert.Equal(5_000_000, afterDelete.AvailableVnd);
    }
}

/// <summary>Verifies paused-purpose budget reclaim handlers in memory (R2-BE-07).</summary>
public sealed class PurposePauseReclaimHandlerTests
{
    /// <summary>Re-pausing after deleting/reducing prior spending reclaims without colliding on the first pause's RequestId.</summary>
    [Fact]
    public async Task ReclaimOnPurposePaused_SecondPauseAfterSpendRemoved_ReclaimsWithoutRequestIdCollision()
    {
        var now = new DateTimeOffset(2026, 12, 6, 10, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(now);
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        var owner = Guid.NewGuid();
        var purposeId = Guid.NewGuid();
        var period = new Pumo.Planning.PeriodSummary(Guid.NewGuid(), today, today.AddMonths(1));
        var store = new InMemoryPlanningStore(period);
        var ledgerQueries = new MutableLedgerQueryFacade(owner, purposeId, balance: 5_000_000, spent: 400_000, isActive: false);
        var planning = new Pumo.Planning.PlanningService(store, clock, null!);
        var goals = new Pumo.Planning.GoalService(store, clock, new RecordingIntegrationEventPublisher(), ledgerQueries);
        var handler = new Pumo.Planning.ReclaimAllocationOnPurposePausedHandler(planning, goals, ledgerQueries, clock);

        var initialBudget = await planning.SummarizeAsync(period, 5_000_000, 0, new Dictionary<Guid, long> { [purposeId] = 400_000 });
        await planning.ChangeAllocationAsync(initialBudget, Guid.NewGuid(), null, purposeId, 1_500_000);

        // First pause reclaims 1,100,000.
        await handler.HandleAsync(new Pumo.Ledger.PurposeWalletPausedEvent(owner, purposeId));
        var afterFirstPause = await planning.SummarizeAsync(period, 5_000_000, 0, new Dictionary<Guid, long> { [purposeId] = 400_000 });
        Assert.Equal(0, afterFirstPause.Lines.Single(x => x.PurposeId == purposeId).RemainingVnd);

        // Reactivate -> remove spend (RemainingVnd becomes 400,000) -> pause a second time.
        ledgerQueries.Spent = 0;
        await handler.HandleAsync(new Pumo.Ledger.PurposeWalletPausedEvent(owner, purposeId));
        var afterSecondPause = await planning.SummarizeAsync(period, 5_000_000, 0, new Dictionary<Guid, long>());
        Assert.Equal(0, afterSecondPause.Lines.Single(x => x.PurposeId == purposeId).RemainingVnd);
    }

    /// <summary>Reclaiming remaining budget over InputRules.MaxVnd from a paused purpose chunks cleanly.</summary>
    [Fact]
    public async Task ReclaimPausedPurposeRemainder_AboveMaxVnd_ChunksCleanlyToZero()
    {
        const long max = Pumo.Shared.Validation.InputRules.MaxVnd;
        var now = new DateTimeOffset(2026, 12, 6, 10, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(now);
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        var owner = Guid.NewGuid();
        var purposeId = Guid.NewGuid();
        var period = new Pumo.Planning.PeriodSummary(Guid.NewGuid(), today, today.AddMonths(1));
        var store = new InMemoryPlanningStore(period);
        var ledgerQueries = new MutableLedgerQueryFacade(owner, purposeId, balance: max * 2, spent: 0, isActive: false);
        var planning = new Pumo.Planning.PlanningService(store, clock, null!);
        var goals = new Pumo.Planning.GoalService(store, clock, new RecordingIntegrationEventPublisher(), ledgerQueries);
        var handler = new Pumo.Planning.ReclaimPausedPurposeRemainderHandler(planning, goals, ledgerQueries, clock);

        for (var i = 0; i < 2; i++)
        {
            var current = await planning.SummarizeAsync(period, max * 2, 0, new Dictionary<Guid, long>());
            await planning.ChangeAllocationAsync(current, Guid.NewGuid(), null, purposeId, max);
        }

        await handler.HandleAsync(new Pumo.Ledger.FinancialStateChangedEvent(owner));
        var afterReclaim = await planning.SummarizeAsync(period, max * 2, 0, new Dictionary<Guid, long>());
        Assert.Equal(0, afterReclaim.Lines.Single(x => x.PurposeId == purposeId).RemainingVnd);
    }

    /// <summary>Verifies GET /source-wallets exposes confirmedBalanceVnd matching GetConfirmedBalanceAsync and EF ignores the computed property.</summary>
    [Fact]
    public async Task SourceWalletsEndpoint_ConfirmedBalanceMatchesDomainAndGetConfirmedBalance_AndIsIgnoredByEf()
    {
        var linkedAt = new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.Zero);
        var now = linkedAt.AddHours(2);
        var clock = new FakeTimeProvider(now);
        var owner = Guid.NewGuid();
        var store = new SePayOAuthTests.StubLedgerStore { Clock = clock };

        var reconcilingSePay = new Pumo.Ledger.SourceWallet
        {
            Id = Guid.NewGuid(),
            UserId = owner,
            Name = "SePay đối soát",
            NormalizedName = "sepay đối soát"
        };
        reconcilingSePay.Link("sepay", new Pumo.Ledger.LinkedAccount("ACC-RECON", "VCB", 0, linkedAt, HasAuthoritativeBalance: false), "bank", linkedAt, 1_000_000);
        reconcilingSePay.RequireReconciliation();
        // While reconciling, delta incomes are ignored and expenses accumulate in UnappliedExpenseVnd (reducing confirmed balance to 700,000).
        reconcilingSePay.UpdateBalanceFromMovement(new Pumo.Ledger.BankMovement(
            "sepay:inc-1", "ACC-RECON", 500_000, IsExpense: false, 0, linkedAt.AddMinutes(10), "Thu trong lúc đối soát", HasAuthoritativeBalance: false));
        reconcilingSePay.RecordUnappliedMovement(new Pumo.Ledger.BankMovement(
            "sepay:exp-1", "ACC-RECON", 300_000, IsExpense: true, 0, linkedAt.AddMinutes(20), "Chi chưa khấu trừ", HasAuthoritativeBalance: false));

        var manualWallet = new Pumo.Ledger.SourceWallet
        {
            Id = Guid.NewGuid(),
            UserId = owner,
            Name = "Tiền mặt",
            NormalizedName = "tiền mặt"
        };
        manualWallet.ApplyManualBalanceChange(500_000);

        var excludedFutureWallet = new Pumo.Ledger.SourceWallet
        {
            Id = Guid.NewGuid(),
            UserId = owner,
            Name = "Ví tạm loại trừ",
            NormalizedName = "ví tạm loại trừ",
            ExcludeBalanceUntil = now.AddDays(5)
        };
        excludedFutureWallet.ApplyManualBalanceChange(400_000);

        store.Wallets.AddRange([reconcilingSePay, manualWallet, excludedFutureWallet]);

        Assert.Equal(1_000_000, reconcilingSePay.BalanceVnd);
        Assert.Equal(1_000_000, reconcilingSePay.ConfirmedBaselineVnd);
        Assert.Equal(300_000, reconcilingSePay.UnappliedExpenseVnd);
        Assert.Equal(700_000, reconcilingSePay.ConfirmedBalanceVnd);

        await using var app = await SePayOAuthTests.CreateSePayTestServerAsync(clock, store);
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Test-User", owner.ToString());

        using var response = await client.GetAsync("/api/v1/ledger/source-wallets");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var items = await response.Content.ReadFromJsonAsync<List<Pumo.Ledger.WalletSummary>>();
        Assert.NotNull(items);
        var sePaySummary = Assert.Single(items, w => w.Id == reconcilingSePay.Id);
        Assert.Equal(700_000, sePaySummary.ConfirmedBalanceVnd);
        Assert.Equal(1_000_000, sePaySummary.BalanceVnd);

        var summedConfirmed = items
            .Where(w => w.ArchivedAt is null && w.DeletedAt is null && (w.ExcludeBalanceUntil is null || w.ExcludeBalanceUntil <= now))
            .Sum(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd);
        using var scope = app.Services.CreateScope();
        var ledger = scope.ServiceProvider.GetRequiredService<Pumo.Ledger.LedgerService>();
        var totalConfirmed = await ledger.GetConfirmedBalanceAsync(owner);
        Assert.Equal(1_200_000, totalConfirmed);
        Assert.Equal(totalConfirmed, summedConfirmed);

        // Verify EF Core ignores the computed domain property and translates the SQL projection cleanly.
        var dbOptions = new DbContextOptionsBuilder<Pumo.Ledger.LedgerDbContext>()
            .UseNpgsql("Host=localhost;Database=pumo_model_check")
            .Options;
        await using var db = new Pumo.Ledger.LedgerDbContext(dbOptions);
        var entityType = db.Model.FindEntityType(typeof(Pumo.Ledger.SourceWallet));
        Assert.NotNull(entityType);
        Assert.Null(entityType.FindProperty(nameof(Pumo.Ledger.SourceWallet.ConfirmedBalanceVnd)));
        var sql = db.SourceWallets.AsNoTracking()
            .Where(x => x.UserId == owner)
            .OrderBy(x => x.Name)
            .Select(x => new Pumo.Ledger.WalletSummary(
                x.Id, x.Name, x.BalanceVnd, x.Provider, x.AwaitingReconciliation,
                x.ProviderAccountId, x.SourceType, x.Color, x.Icon, x.BalanceConfirmedAt, x.ArchivedAt, x.DeletedAt, x.ExcludeBalanceUntil,
                x.RequiresManualDeltaConfirmation
                    ? Math.Max(0L, Math.Min(x.BalanceVnd, x.ConfirmedBaselineVnd ?? x.BalanceVnd) - x.UnappliedExpenseVnd)
                    : x.BalanceVnd))
            .ToQueryString();
        Assert.DoesNotContain("ConfirmedBalanceVnd", sql, StringComparison.Ordinal);
    }

    /// <summary>Verifies resolving notices for 9 closed weekly periods in 62 days resolves all budget notices in one batch query.</summary>
    [Fact]
    public async Task ResolveClosedPeriodNotices_NineWeeklyPeriodsIn62Days_ResolvesAllInSingleBatchQuery()
    {
        var now = new DateTimeOffset(2026, 12, 6, 10, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(now);
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        var owner = Guid.NewGuid();
        var purposeA = Guid.NewGuid();
        var purposeB = Guid.NewGuid();

        var closedPeriods = Enumerable.Range(1, 9)
            .Select(i => new Pumo.Planning.PeriodSummary(Guid.NewGuid(), today.AddDays(-7 * i), today.AddDays(-7 * (i - 1))))
            .ToList();
        var tooOldPeriod = new Pumo.Planning.PeriodSummary(Guid.NewGuid(), today.AddDays(-70), today.AddDays(-63));
        var store = new InMemoryPlanningStore(openPeriod: null)
        {
            AllPeriods = [.. closedPeriods, tooOldPeriod]
        };

        foreach (var period in closedPeriods)
        {
            await store.AddAllocationsAsync(
            [
                new Pumo.Planning.AllocationEntry { Id = Guid.NewGuid(), PeriodId = period.Id, RequestId = Guid.NewGuid(), PurposeId = purposeA, AmountVnd = 500_000, CreatedAt = now.AddDays(-10) },
                new Pumo.Planning.AllocationEntry { Id = Guid.NewGuid(), PeriodId = period.Id, RequestId = Guid.NewGuid(), PurposeId = purposeA, AmountVnd = 200_000, CreatedAt = now.AddDays(-9) },
                new Pumo.Planning.AllocationEntry { Id = Guid.NewGuid(), PeriodId = period.Id, RequestId = Guid.NewGuid(), PurposeId = purposeB, AmountVnd = 300_000, CreatedAt = now.AddDays(-9) }
            ], CancellationToken.None);
        }

        await store.AddAllocationsAsync(
        [
            new Pumo.Planning.AllocationEntry { Id = Guid.NewGuid(), PeriodId = tooOldPeriod.Id, RequestId = Guid.NewGuid(), PurposeId = purposeA, AmountVnd = 100_000, CreatedAt = now.AddDays(-70) }
        ], CancellationToken.None);

        var ledgerQueries = new MutableLedgerQueryFacade(owner, purposeA, balance: 1_000_000, spent: 0, isActive: true);
        var planning = new Pumo.Planning.PlanningService(store, clock, new NoOpLedgerCommandFacade());
        var goals = new Pumo.Planning.GoalService(store, clock, new RecordingIntegrationEventPublisher(), ledgerQueries);
        var notifications = new RecordingNotificationPublisher();
        var handler = new Pumo.Planning.FinancialNotificationEventHandler(planning, goals, ledgerQueries, notifications, clock);

        await handler.HandleAsync(new Pumo.Ledger.FinancialStateChangedEvent(owner));

        Assert.Equal(1, store.AllocationPurposeBatchCalls);
        Assert.Equal(0, store.ListAllocationsCalls);
        Assert.Equal(0, store.FindPeriodCalls);

        foreach (var period in closedPeriods)
        {
            Assert.Contains(notifications.Published, n => n.DeduplicationKey == $"funds:{period.Id}" && !n.Active);
            Assert.Contains(notifications.Published, n => n.DeduplicationKey == $"allocation:{period.Id}" && !n.Active);
            foreach (var purposeId in new[] { purposeA, purposeB })
            {
                Assert.Single(notifications.Published, n => n.DeduplicationKey == $"budget:{period.Id}:{purposeId}:near" && !n.Active);
                Assert.Single(notifications.Published, n => n.DeduplicationKey == $"budget:{period.Id}:{purposeId}:exceeded" && !n.Active);
            }
        }

        Assert.DoesNotContain(notifications.Published, n => n.DeduplicationKey.Contains(tooOldPeriod.Id.ToString(), StringComparison.Ordinal));
    }

    /// <summary>Verifies monthly plans effective on day 31 clamp short months (Feb/Apr) and restore day 31 on later months.</summary>
    [Theory]
    [InlineData("2026-01-31", "2026-02-15", "2026-01-31", "2026-02-28")]
    [InlineData("2026-01-31", "2026-02-28", "2026-02-28", "2026-03-31")]
    [InlineData("2026-01-31", "2026-04-15", "2026-03-31", "2026-04-30")]
    [InlineData("2026-01-31", "2026-04-30", "2026-04-30", "2026-05-31")]
    [InlineData("2028-01-31", "2028-02-15", "2028-01-31", "2028-02-29")]
    [InlineData("2028-01-31", "2028-02-29", "2028-02-29", "2028-03-31")]
    public async Task BudgetPlanProcessor_Day31MonthlyPlan_ClampsShortMonthsAndRestoresDay31(
        string effectiveFromText,
        string todayText,
        string expectedStartText,
        string expectedEndText)
    {
        var effectiveFrom = DateOnly.Parse(effectiveFromText);
        var today = DateOnly.Parse(todayText);
        var clock = new FakeTimeProvider(Pumo.Shared.BusinessCalendar.StartOfDayUtc(today).AddHours(9));
        var owner = Guid.NewGuid();
        var store = new InMemoryPlanningStore(openPeriod: null)
        {
            PlanVersions =
            [
                new Pumo.Planning.BudgetPlanVersion
                {
                    UserId = owner,
                    EffectiveFrom = effectiveFrom,
                    Cadence = "month",
                    ItemsJson = "[]"
                }
            ]
        };

        using var uow = new InMemoryUnitOfWork();
        var planning = new Pumo.Planning.PlanningService(store, clock, new NoOpLedgerCommandFacade());
        var ledgerQueries = new MutableLedgerQueryFacade(owner, Guid.NewGuid(), balance: 0, spent: 0, isActive: true);
        var goals = new Pumo.Planning.GoalService(store, clock, new RecordingIntegrationEventPublisher(), ledgerQueries);
        var processor = new Pumo.Planning.BudgetPlanProcessor(
            uow, planning, goals, ledgerQueries, clock, new RecordingNotificationPublisher(), new RecordingIntegrationEventPublisher());

        var opened = await processor.ProcessAsync(owner);

        Assert.NotNull(opened);
        Assert.Equal(DateOnly.Parse(expectedStartText), opened.StartOn);
        Assert.Equal(DateOnly.Parse(expectedEndText), opened.EndOnExclusive);
    }

    /// <summary>Verifies an upcoming future plan only truncates the current period when its effective date falls before natural end.</summary>
    [Theory]
    [InlineData("2026-03-15", "2026-02-28")]
    [InlineData("2026-02-28", "2026-02-28")]
    [InlineData("2026-02-20", "2026-02-20")]
    public async Task BudgetPlanProcessor_UpcomingPlanEffectiveFrom_TruncatesOnlyWhenBeforeNaturalEnd(
        string upcomingEffectiveFromText,
        string expectedEndText)
    {
        var today = new DateOnly(2026, 2, 15);
        var clock = new FakeTimeProvider(Pumo.Shared.BusinessCalendar.StartOfDayUtc(today).AddHours(9));
        var owner = Guid.NewGuid();
        var store = new InMemoryPlanningStore(openPeriod: null)
        {
            PlanVersions =
            [
                new Pumo.Planning.BudgetPlanVersion
                {
                    UserId = owner,
                    EffectiveFrom = new DateOnly(2026, 1, 31),
                    Cadence = "month",
                    ItemsJson = "[]"
                },
                new Pumo.Planning.BudgetPlanVersion
                {
                    UserId = owner,
                    EffectiveFrom = DateOnly.Parse(upcomingEffectiveFromText),
                    Cadence = "week",
                    ItemsJson = "[]"
                }
            ]
        };

        using var uow = new InMemoryUnitOfWork();
        var planning = new Pumo.Planning.PlanningService(store, clock, new NoOpLedgerCommandFacade());
        var ledgerQueries = new MutableLedgerQueryFacade(owner, Guid.NewGuid(), balance: 0, spent: 0, isActive: true);
        var goals = new Pumo.Planning.GoalService(store, clock, new RecordingIntegrationEventPublisher(), ledgerQueries);
        var processor = new Pumo.Planning.BudgetPlanProcessor(
            uow, planning, goals, ledgerQueries, clock, new RecordingNotificationPublisher(), new RecordingIntegrationEventPublisher());

        var opened = await processor.ProcessAsync(owner);

        Assert.NotNull(opened);
        Assert.Equal(new DateOnly(2026, 1, 31), opened.StartOn);
        Assert.Equal(DateOnly.Parse(expectedEndText), opened.EndOnExclusive);
    }

    private sealed class NoOpLedgerCommandFacade : Pumo.Ledger.ILedgerCommandFacade
    {
        public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) => Task.CompletedTask;
        public Task<Pumo.Ledger.EntrySummary> RecordManualEntryInTransactionAsync(Pumo.Ledger.RecordManualEntryCommand command, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Pumo.Ledger.EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Pumo.Ledger.EntrySummary> ClassifyInTransactionAsync(Guid userId, Guid entryId, Guid? purposeId, CancellationToken ct = default, string? note = null) => throw new NotImplementedException();
        public Task AdjustManualGoalExpenseInTransactionAsync(Guid userId, Guid entryId, Guid goalId, long amountVnd, bool remove, CancellationToken ct = default, Guid? sourceWalletId = null, DateTimeOffset? occurredAt = null, string? note = null) => throw new NotImplementedException();
    }

    private sealed class MutableLedgerQueryFacade(Guid owner, Guid purposeId, long balance, long spent, bool isActive)
        : StubLedgerQueryFacadeBase
    {
        public long Spent { get; set; } = spent;
        public override Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(userId == owner ? balance : 0L);
        public override Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
            Task.FromResult(Spent > 0 ? new Dictionary<Guid, long> { [purposeId] = Spent } : new Dictionary<Guid, long>());
        public override Task<IReadOnlyList<Pumo.Ledger.PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Pumo.Ledger.PurposeSummary>>([new(purposeId, "Ăn uống", isActive)]);
    }

    private sealed class InMemoryPlanningStore(Pumo.Planning.PeriodSummary? openPeriod) : Pumo.Planning.IPlanningStore
    {
        private readonly List<Pumo.Planning.AllocationEntry> allocations = [];

        /// <summary>Gets or sets the full list of periods returned by ListPeriodsAsync.</summary>
        public List<Pumo.Planning.PeriodSummary> AllPeriods { get; set; } = openPeriod is null ? [] : [openPeriod];

        /// <summary>Gets or sets budget plan versions queried by FindLatestPlanAsync.</summary>
        public List<Pumo.Planning.BudgetPlanVersion> PlanVersions { get; set; } = [];

        public Task<List<Pumo.Planning.PeriodSummary>> ListOpenPeriodsAsync(Guid userId, DateOnly today, CancellationToken ct) =>
            Task.FromResult(openPeriod is null
                ? AllPeriods.Where(p => p.StartOn <= today && p.EndOnExclusive > today).OrderByDescending(p => p.StartOn).ToList()
                : new List<Pumo.Planning.PeriodSummary> { openPeriod });

        /// <summary>Counts the single batch lookup used for closed-period notice resolution.</summary>
        public int AllocationPurposeBatchCalls { get; private set; }

        /// <summary>Counts per-period ListAllocationsAsync calls to verify N+1 elimination.</summary>
        public int ListAllocationsCalls { get; private set; }

        /// <summary>Counts per-period FindPeriodAsync calls to verify redundant lookups are avoided.</summary>
        public int FindPeriodCalls { get; private set; }

        /// <summary>Lists distinct allocated purposes across requested periods.</summary>
        public Task<List<(Guid PeriodId, Guid PurposeId)>> ListAllocationPurposeIdsByPeriodsAsync(IReadOnlyCollection<Guid> periodIds, CancellationToken ct)
        {
            AllocationPurposeBatchCalls++;
            return Task.FromResult(allocations.Where(x => periodIds.Contains(x.PeriodId)).Select(x => (x.PeriodId, x.PurposeId)).Distinct().ToList());
        }
        public Task<List<Pumo.Planning.AllocationSummary>> ListAllocationsAsync(Guid periodId, CancellationToken ct)
        {
            ListAllocationsCalls++;
            return Task.FromResult(allocations.Where(x => x.PeriodId == periodId)
                .Select(x => new Pumo.Planning.AllocationSummary(x.RequestId, x.PurposeId, x.AmountVnd, x.CreatedAt)).ToList());
        }
        public Task<Dictionary<Guid, long>> SumPeriodAllocationsAsync(Guid periodId, CancellationToken ct) =>
            Task.FromResult(allocations.Where(x => x.PeriodId == periodId)
                .GroupBy(x => x.PurposeId).ToDictionary(g => g.Key, g => g.Sum(x => x.AmountVnd)));
        public Task<List<Pumo.Planning.AllocationEntry>> FindAllocationsByRequestAsync(Guid periodId, Guid requestId, CancellationToken ct) =>
            Task.FromResult(allocations.Where(x => x.PeriodId == periodId && x.RequestId == requestId).ToList());
        public Task AddAllocationsAsync(IEnumerable<Pumo.Planning.AllocationEntry> entries, CancellationToken ct)
        {
            allocations.AddRange(entries);
            return Task.CompletedTask;
        }
        public Task<long> SumReservedGoalsAsync(Guid userId, CancellationToken ct) => Task.FromResult(0L);
        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;

        public Task<Pumo.Planning.BudgetPlanVersion?> FindLatestPlanAsync(Guid userId, DateOnly? asOf, CancellationToken ct) =>
            Task.FromResult(PlanVersions
                .Where(x => x.UserId == userId && (!asOf.HasValue || x.EffectiveFrom <= asOf.Value))
                .OrderByDescending(x => x.EffectiveFrom)
                .FirstOrDefault());
        public Task<List<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct) => throw new NotImplementedException();
        public Task<List<Guid>> ListPlanOwnersAsync(DateOnly today, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> HasOverlappingActivePeriodAsync(Guid userId, DateOnly today, DateOnly effectiveFrom, CancellationToken ct) => throw new NotImplementedException();
        public Task UpsertFuturePlanVersionAsync(Guid userId, DateOnly today, DateOnly effectiveFrom, string cadence, string itemsJson, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> HasOverlappingPeriodAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct) =>
            Task.FromResult(AllPeriods.Any(x => x.StartOn < endOnExclusive && x.EndOnExclusive > startOn));
        public Task AddPeriodAsync(Pumo.Planning.BudgetPeriod period, CancellationToken ct)
        {
            AllPeriods.Add(new Pumo.Planning.PeriodSummary(period.Id, period.StartOn, period.EndOnExclusive));
            return Task.CompletedTask;
        }
        public Task<List<Pumo.Planning.PeriodSummary>> ListPeriodsAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(AllPeriods.OrderByDescending(x => x.StartOn).ToList());
        public Task<Pumo.Planning.PeriodSummary?> FindPeriodAsync(Guid userId, Guid periodId, CancellationToken ct)
        {
            FindPeriodCalls++;
            return Task.FromResult<Pumo.Planning.PeriodSummary?>(AllPeriods.SingleOrDefault(p => p.Id == periodId));
        }
        public Task<List<Pumo.Planning.AutomaticGrantSummary>> ListAutomaticGrantsAsync(Guid periodId, CancellationToken ct) => throw new NotImplementedException();
        public Task<List<Pumo.Planning.PeriodAllocationsBundle>> ListPeriodBundlesAsync(Guid userId, CancellationToken ct) => throw new NotImplementedException();
        public Task AddAutomaticGrantAsync(Pumo.Planning.AutomaticGrant grant, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct) => throw new NotImplementedException();
        public Task<List<Pumo.Planning.GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct) => throw new NotImplementedException();
        public Task<Pumo.Planning.Goal?> FindGoalAsync(Guid userId, Guid goalId, CancellationToken ct) => throw new NotImplementedException();
        public Task AddGoalAsync(Pumo.Planning.Goal goal, CancellationToken ct) => throw new NotImplementedException();
        public Task<Pumo.Planning.GoalMovement?> FindGoalMovementByRequestAsync(Guid goalId, Guid requestId, CancellationToken ct) => throw new NotImplementedException();
        public Task<decimal> SumGoalMovementsAsync(Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, Guid excludedRequestId, CancellationToken ct) => throw new NotImplementedException();
        public Task<decimal> SumGoalExpenseTopupsAsync(Guid goalId, IReadOnlyList<Guid> transactionIds, CancellationToken ct) => throw new NotImplementedException();
        public Task AddGoalMovementAsync(Pumo.Planning.GoalMovement movement, CancellationToken ct) => throw new NotImplementedException();
        public Task<Pumo.Planning.GoalExpense?> FindGoalExpenseByTransactionAsync(Guid transactionId, CancellationToken ct) => throw new NotImplementedException();
        public Task<Pumo.Planning.GoalExpense?> FindGoalExpenseAsync(Guid goalId, Guid transactionId, CancellationToken ct) => throw new NotImplementedException();
        public Task AddGoalExpenseAsync(Pumo.Planning.GoalExpense expense, CancellationToken ct) => throw new NotImplementedException();
        public Task RemoveGoalExpenseAsync(Pumo.Planning.GoalExpense expense, CancellationToken ct) => throw new NotImplementedException();
    }
}
