// Purpose: Verify module migration, transactional delivery and cross-module integration against PostgreSQL.
using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Recurring;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Base fixture creating an isolated PostgreSQL test database and applying all module migrations.</summary>
public abstract class PostgresWorkflowTests : IAsyncLifetime
{
    private readonly string database = "pumo_workflow_test_" + Guid.NewGuid().ToString("N");
    protected readonly TimeProvider clock = TimeProvider.System;
    protected readonly TestSender sender = new();
    protected ServiceProvider services = null!;
    private string admin = "";
    protected string testConnection = "";

    /// <summary>Creates an isolated PostgreSQL test database and applies module migrations.</summary>
    public async Task InitializeAsync()
    {
        admin = Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!;
        await using (var connection = new NpgsqlConnection(admin))
        {
            await connection.OpenAsync();
            await using var create = new NpgsqlCommand($"CREATE DATABASE {database}", connection);
            await create.ExecuteNonQueryAsync();
        }

        var config = new NpgsqlConnectionStringBuilder(admin) { Database = database };
        testConnection = config.ConnectionString;
        var registrations = new ServiceCollection();
        registrations.AddLogging();
        registrations.AddSingleton<TimeProvider>(clock);
        registrations.AddModulePostgres(config.ConnectionString);
        registrations.AddNotificationsModule(new ConfigurationBuilder().Build());
        registrations.AddIdentityModule();
        registrations.AddLedgerModule();
        registrations.AddPlanningModule();
        registrations.AddRecurringModule();
        registrations.AddPumiModule();
        registrations.Replace(ServiceDescriptor.Singleton<IEmailSender>(sender));
        registrations.Replace(ServiceDescriptor.Scoped<IIdentityDirectory, TestRecipients>());
        services = registrations.BuildServiceProvider(new ServiceProviderOptions
        {
            ValidateScopes = true,
            ValidateOnBuild = true
        });

        await using var scope = services.CreateAsyncScope();
        var provider = scope.ServiceProvider;
        await provider.GetRequiredService<IdentityDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<LedgerDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<PlanningDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<NotificationsDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<RecurringDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<PumiDbContext>().Database.MigrateAsync();
    }

    /// <summary>Disposes service scopes and removes only the isolated database created by this test.</summary>
    public async Task DisposeAsync()
    {
        if (services is not null)
        {
            await services.DisposeAsync();
        }

        if (string.IsNullOrEmpty(admin))
        {
            return;
        }

        await using var connection = new NpgsqlConnection(admin);
        await connection.OpenAsync();
        await using var drop = new NpgsqlCommand($"DROP DATABASE IF EXISTS {database} WITH (FORCE)", connection);
        await drop.ExecuteNonQueryAsync();
    }

    /// <summary>Persists a deduplicated notification and optional email in a scoped unit of work.</summary>
    protected async Task PublishAsync(NotificationRequest request)
    {
        await using var scope = services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<INotificationPublisher>().PublishAsync(request, default);
    }

    /// <summary>Creates a notification request owned by the supplied test account.</summary>
    protected static NotificationRequest Request(Guid owner) =>
        new(owner, NotificationKinds.Due, "test:due", "Due", "Rent is due", "occurrence", Guid.NewGuid());

    private sealed class TestRecipients : IIdentityDirectory
    {
        public Task<string?> FindEmailAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<string?>("recipient@example.com");
    }

    protected sealed class TestSender : IEmailSender
    {
        public bool IsConfigured => true;
        public ConcurrentBag<Guid> Sent { get; } = [];

        public Task SendAsync(Guid deliveryId, string recipient, string subject, string message, CancellationToken ct)
        {
            Sent.Add(deliveryId);
            return Task.CompletedTask;
        }
    }
}

/// <summary>Exercises Ledger and Planning owner-lock boundaries through the complete HTTP/PostgreSQL stack.</summary>
public sealed class LedgerPlanningConcurrencyTests : LedgerPlanningApiWorkflowTests
{
    /// <summary>Serializes low-balance expenses, wallet/daily ceilings and concurrent request replays.</summary>
    [PostgresFact]
    public async Task ConcurrentManualExpenses_And_WalletAndDailyQuotaBoundaries_SerializeUnderOwnerLock()
    {
        var (factory, client, owner) = await CreateAuthenticatedApiClientAsync("race-ledger@example.com", "Ledger Race");
        await using var host = factory;
        using var http = client;
        const string wallets = "/api/v1/ledger/source-wallets";
        const string entries = "/api/v1/ledger/transactions";
        var cash = await SendJsonAsync(http, HttpMethod.Post, wallets, new { name = "Cash", openingBalanceVnd = 100_000 });
        var cashId = cash.GetProperty("id").GetGuid();
        var purpose = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Food" });
        var purposeId = purpose.GetProperty("id").GetGuid();
        var now = clock.GetUtcNow();

        // Issue #119 - TC-043: the losing expense must neither debit the wallet nor create a row.
        var expenseCodes = await RaceAsync(2, async _ =>
            await http.PostAsJsonAsync(entries, new
            {
                requestId = Guid.NewGuid(), sourceWalletId = cashId, purposeWalletId = purposeId,
                isExpense = true, amountVnd = 80_000, occurredAt = now.AddMinutes(-1)
            }));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.UnprocessableEntity], expenseCodes.OrderBy(x => (int)x));
        Assert.Equal(20_000, Assert.Single((await http.GetFromJsonAsync<WalletSummary[]>(wallets))!).BalanceVnd);

        // Issue #119 - TC-043: simultaneous identical RequestId values produce one entry and one balance delta.
        var requestId = Guid.NewGuid();
        var replayCodes = await RaceAsync(10, async _ => await http.PostAsJsonAsync(entries, new
        {
            requestId, sourceWalletId = cashId, isExpense = false, amountVnd = 7_000, occurredAt = now.AddMinutes(-1)
        }));
        Assert.All(replayCodes, code => Assert.Equal(HttpStatusCode.OK, code));
        await using (var scope = services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();
            Assert.Equal(1, await db.Entries.CountAsync(x => x.UserId == owner && x.RequestId == requestId));
            Assert.Equal(2, await db.Entries.CountAsync(x => x.UserId == owner));
            Assert.Equal(27_000, (await db.SourceWallets.AsNoTracking().SingleAsync(x => x.Id == cashId)).BalanceVnd);

            var service = scope.ServiceProvider.GetRequiredService<WalletService>();
            for (var i = 1; i < 19; i++)
                await service.CreateWalletAsync(owner, $"Seed wallet {i}", 0);

            // Seed only quota history; both competing writes still traverse real HTTP and owner locks.
            await db.Entries.AddRangeAsync(Enumerable.Range(1, 197).Select(i =>
            {
                var entry = new LedgerEntry(1, now.AddMinutes(-2), $"Quota {i}")
                {
                    Id = Guid.NewGuid(), UserId = owner, SourceWalletId = cashId,
                    CreatedAt = now, RequestId = Guid.NewGuid()
                };
                entry.RecordManualClassification(null, null);
                return entry;
            }));
            await db.SaveChangesAsync();
        }

        // Issue #119 - TC-034: competing creations from 19 source wallets cannot both succeed.
        var walletCodes = await RaceAsync(2, async i => await http.PostAsJsonAsync(wallets,
            new { name = $"Racing wallet {i}", openingBalanceVnd = 0 }));
        Assert.Equal([HttpStatusCode.Created, HttpStatusCode.UnprocessableEntity], walletCodes.OrderBy(x => (int)x));
        Assert.Equal(20, (await http.GetFromJsonAsync<WalletSummary[]>(wallets))!.Length);

        // Issue #119 - TC-043: 199 existing manual rows leave exactly one daily slot.
        var quotaCodes = await RaceAsync(2, async _ => await http.PostAsJsonAsync(entries, new
        {
            requestId = Guid.NewGuid(), sourceWalletId = cashId, isExpense = false,
            amountVnd = 1_000, occurredAt = now.AddMinutes(-1)
        }));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.UnprocessableEntity], quotaCodes.OrderBy(x => (int)x));
        await using var check = services.CreateAsyncScope();
        var finalDb = check.ServiceProvider.GetRequiredService<LedgerDbContext>();
        Assert.Equal(200, await finalDb.Entries.CountAsync(x => x.UserId == owner));
        Assert.Equal(28_000, (await finalDb.SourceWallets.AsNoTracking().SingleAsync(x => x.Id == cashId)).BalanceVnd);
    }

    /// <summary>Uses the same owner lock for competing budget reservations and goal savings.</summary>
    [PostgresFact]
    public async Task ConcurrentBudgetAllocations_And_GoalSavings_NeverOverdrawAvailableVnd()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("race-planning@example.com", "Planning Race");
        await using var host = factory;
        using var http = client;
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Cash", openingBalanceVnd = 100_000 });
        var purpose = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Food" });
        var purposeId = purpose.GetProperty("id").GetGuid();
        var goal = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/goals", new { name = "Laptop", targetVnd = 200_000 });
        var goalId = goal.GetProperty("id").GetGuid();
        var period = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/periods",
            new { startOn = BusinessCalendar.Today(clock), cycle = "weekly" });
        var periodPath = $"/api/v1/planning/periods/{period.GetProperty("id").GetGuid()}";
        var initial = await http.GetFromJsonAsync<BudgetSummary>(periodPath);
        var amountVnd = initial!.AvailableVnd * 6 / 10;

        // Issue #119 - TC-069, TC-078: all ten commands compete for 60% of the same initial free funds.
        var codes = await RaceAsync(10, async i => i % 2 == 0
            ? await http.PostAsJsonAsync(periodPath + "/allocations", new { requestId = Guid.NewGuid(), toPurposeId = purposeId, amountVnd })
            : await http.PostAsJsonAsync($"/api/v1/planning/goals/{goalId}/savings", new { requestId = Guid.NewGuid(), amountVnd }));
        Assert.Equal(1, codes.Count(x => x == HttpStatusCode.OK));
        Assert.Equal(9, codes.Count(x => x == HttpStatusCode.UnprocessableEntity));
        var budget = (await http.GetFromJsonAsync<BudgetSummary>(periodPath))!;
        Assert.Equal(40_000, budget.AvailableVnd);
        Assert.True(budget.AvailableVnd >= 0);
        Assert.Equal(0, budget.ShortfallVnd);
        var saved = Assert.Single((await http.GetFromJsonAsync<GoalSummary[]>("/api/v1/planning/goals"))!).SavedVnd;
        Assert.Equal(60_000, saved + budget.Lines.Sum(x => x.AllocatedVnd));
    }

    /// <summary>Deduplicates simultaneous authenticated SePay deliveries in PostgreSQL and applies their credit once.</summary>
    [PostgresFact]
    public async Task ConcurrentDuplicateSePayWebhooks_RecordSingleEntryAndSingleBalanceDelta()
    {
        var (factory, client, owner) = await CreateAuthenticatedApiClientAsync("race-sepay@example.com", "SePay Race");
        await using var host = factory;
        using var http = client;
        var now = clock.GetUtcNow();
        Guid walletId;
        await using (var scope = services.CreateAsyncScope())
        {
            walletId = (await scope.ServiceProvider.GetRequiredService<BankSynchronization>().LinkAsync(owner, "sepay",
                new LinkedAccount("race-account", "SePay", 0, now, false), initialBalanceVnd: 100_000)).Id;
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();
            db.Set<BankConnection>().Add(new BankConnection
            {
                Id = Guid.NewGuid(), UserId = owner, Provider = "sepay", WebhookSecret = "race-secret",
                ProtectedAccessToken = "unused", ProtectedRefreshToken = "unused",
                AccessTokenExpiresAt = now.AddHours(1), ConnectedAt = now, UpdatedAt = now
            });
            await db.SaveChangesAsync();
        }
        http.DefaultRequestHeaders.Authorization = new("Apikey", "race-secret");
        var occurredAt = clock.GetUtcNow();
        // Issue #119 - TC-051: the production webhook parser, authentication, lock and unique event check all run.
        var codes = await RaceAsync(10, async _ => await http.PostAsJsonAsync($"/api/v1/sepay/webhook/{owner}", new
        {
            id = 119, accountNumber = "race-account", transferType = "in", transferAmount = 25_000,
            transactionDate = occurredAt.ToString("O"), content = "Concurrent credit"
        }));
        Assert.All(codes, code => Assert.Equal(HttpStatusCode.OK, code));
        await using var check = services.CreateAsyncScope();
        var ledger = check.ServiceProvider.GetRequiredService<LedgerDbContext>();
        Assert.Equal(1, await ledger.Entries.CountAsync(x => x.UserId == owner));
        var entry = await ledger.Entries.AsNoTracking().SingleAsync(x => x.UserId == owner);
        Assert.Equal("sepay:119", entry.ProviderEventId);
        Assert.Equal(25_000, entry.AmountVnd);
        var wallet = await ledger.SourceWallets.AsNoTracking().SingleAsync(x => x.Id == walletId);
        Assert.Equal(125_000, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);
    }

    /// <summary>Releases all HTTP requests together and disposes every response after collecting its status.</summary>
    private static async Task<HttpStatusCode[]> RaceAsync(int count, Func<int, Task<HttpResponseMessage>> send)
    {
        var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var tasks = Enumerable.Range(0, count).Select(async i =>
        {
            await start.Task;
            using var response = await send(i);
            return response.StatusCode;
        }).ToArray();
        start.SetResult();
        return await Task.WhenAll(tasks);
    }
}
