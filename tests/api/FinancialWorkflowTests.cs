// Purpose: Verify financial workflows, goal expense rollback and automatic budget reclamation against PostgreSQL.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Pumo.Identity;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Verifies financial application workflows and cross-module transaction atomicity.</summary>
public sealed class FinancialWorkflowTests : PostgresWorkflowTests
{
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
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var code = await verification.RequestCodeAsync("goals@example.com", "Goals", "PumoTest!2026", false, default);
            await verification.ConfirmCodeAsync(code!.Email, code.Code, null, false, default);
        }
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("ConnectionStrings:Pumo", testConnection);
            builder.UseSetting("Identity:SigningKey", new string('z', 32));
            builder.UseSetting("Logging:LogLevel:Default", "Warning");
        });
        using var client = factory.CreateClient();
        async Task<JsonElement> Send(HttpMethod method, string path, object body)
        {
            using var request = new HttpRequestMessage(method, path) { Content = JsonContent.Create(body) };
            using var response = await client.SendAsync(request);
            Assert.True(response.IsSuccessStatusCode, $"{path}: {await response.Content.ReadAsStringAsync()}");
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        var login = await Send(HttpMethod.Post, "/api/v1/identity/login", new { email = "goals@example.com", password = "PumoTest!2026" });
        client.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());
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
        var schedule = await Send(HttpMethod.Post, "/api/v1/recurring/schedules", new {
            name = "Installment", expectedAmountVnd = 400, isExpense = true, frequency = "monthly",
            firstDueOn = Pumo.Shared.BusinessCalendar.Today(TimeProvider.System), interval = 1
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

    /// <summary>Verifies that pausing a purpose wallet releases only its unspent budget.</summary>
    [PostgresFact]
    public async Task PausingPurposeWalletAutomaticallyReclaimsOpenPeriodRemainingBudget()
    {
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var code = await verification.RequestCodeAsync("pause-reclaim@example.com", "Pause Reclaim", "PumoTest!2026", false, default);
            await verification.ConfirmCodeAsync(code!.Email, code.Code, null, false, default);
        }

        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("ConnectionStrings:Pumo", testConnection);
            builder.UseSetting("Identity:SigningKey", new string('z', 32));
            builder.UseSetting("Logging:LogLevel:Default", "Warning");
        });
        using var client = factory.CreateClient();
        async Task<JsonElement> Send(HttpMethod method, string path, object body)
        {
            using var request = new HttpRequestMessage(method, path) { Content = JsonContent.Create(body) };
            using var response = await client.SendAsync(request);
            Assert.True(response.IsSuccessStatusCode, $"{path}: {await response.Content.ReadAsStringAsync()}");
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }

        var login = await Send(HttpMethod.Post, "/api/v1/identity/login", new { email = "pause-reclaim@example.com", password = "PumoTest!2026" });
        client.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());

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
        await Send(HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = source.GetProperty("id").GetGuid(),
            purposeWalletId = purposeId,
            isExpense = true,
            amountVnd = 400_000,
            occurredAt = DateTimeOffset.UtcNow.AddMinutes(-1),
            note = "Ăn trưa"
        });

        var beforePause = await client.GetFromJsonAsync<JsonElement>($"/api/v1/planning/periods/{periodId}");
        Assert.Equal(3_500_000, beforePause.GetProperty("availableVnd").GetInt64());

        await Send(HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purposeId}", new { isActive = false });

        var afterPause = await client.GetFromJsonAsync<JsonElement>($"/api/v1/planning/periods/{periodId}");
        Assert.Equal(4_600_000, afterPause.GetProperty("availableVnd").GetInt64());
        var line = afterPause.GetProperty("lines").EnumerateArray().Single(x => x.GetProperty("purposeId").GetGuid() == purposeId);
        Assert.Equal(400_000, line.GetProperty("allocatedVnd").GetInt64());
        Assert.Equal(0, line.GetProperty("remainingVnd").GetInt64());
    }

    /// <summary>Verifies source wallet corrections, goal target validation and goal appearance persistence.</summary>
    [PostgresFact]
    public async Task EditingManualTransactionSourceWalletAndGoalAppearancePersistsAtomically()
    {
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var code = await verification.RequestCodeAsync("item6@example.com", "Item 6", "PumoTest!2026", false, default);
            await verification.ConfirmCodeAsync(code!.Email, code.Code, null, false, default);
        }

        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("ConnectionStrings:Pumo", testConnection);
            builder.UseSetting("Identity:SigningKey", new string('z', 32));
            builder.UseSetting("Logging:LogLevel:Default", "Warning");
        });
        using var client = factory.CreateClient();
        async Task<JsonElement> Send(HttpMethod method, string path, object body)
        {
            using var request = new HttpRequestMessage(method, path) { Content = JsonContent.Create(body) };
            using var response = await client.SendAsync(request);
            Assert.True(response.IsSuccessStatusCode, $"{path}: {await response.Content.ReadAsStringAsync()}");
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }

        var login = await Send(HttpMethod.Post, "/api/v1/identity/login", new { email = "item6@example.com", password = "PumoTest!2026" });
        client.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());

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
    }
}
