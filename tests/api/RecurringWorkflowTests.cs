// Purpose: Verify PostgreSQL occurrence generation, THUC-BUG-03..05 regressions, concurrency races and calendar clamping for Recurring.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Recurring;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>PostgreSQL integration tests for the Recurring bounded context.</summary>
public sealed class RecurringWorkflowTests : LedgerPlanningApiWorkflowTests
{
    /// <summary>Verifies re-running occurrence generation within the 7-day lookahead preserves existing occurrences.</summary>
    [PostgresFact]
    public async Task GenerationKeepsExistingDatesWithinTheLookahead()
    {
        var owner = Guid.NewGuid();
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        Guid id;
        Guid existingId;
        await using (var scope = services.CreateAsyncScope())
        {
            var recurring = scope.ServiceProvider.GetRequiredService<RecurringService>();
            id = await recurring.CreateAsync(owner, "Daily", 100, true, "daily", today, null, null, default, 1, null);
            await recurring.GenerateAsync(owner, default);
            var dates = await recurring.ListAsync(owner, default);
            existingId = dates.Single(x => x.DueOn == today).Id;
            Assert.Equal(8, dates.Count);
            var db = scope.ServiceProvider.GetRequiredService<RecurringDbContext>();
            await db.Database.ExecuteSqlInterpolatedAsync($"""UPDATE recurring.schedules SET "NextDueOn" = {today} WHERE "Id" = {id}""");
        }

        await using var rerun = services.CreateAsyncScope();
        var generator = rerun.ServiceProvider.GetRequiredService<RecurringService>();
        await generator.GenerateAsync(owner, default);
        var repeated = await generator.ListAsync(owner, default);
        Assert.Equal(8, repeated.Count);
        Assert.Equal(existingId, repeated.Single(x => x.DueOn == today).Id);
        Assert.Equal(today.AddDays(8), Assert.Single(await generator.ListSchedulesAsync(owner, default)).NextDueOn);
    }

    /// <summary>Verifies ScheduleStatus persists canonical string codes and enforces deleted as a terminal state.</summary>
    [PostgresFact]
    public async Task ScheduleStatusUsesExistingCodesAndDeletedIsTerminal()
    {
        var owner = Guid.NewGuid();
        await using var scope = services.CreateAsyncScope();
        var recurring = scope.ServiceProvider.GetRequiredService<RecurringService>();
        var db = scope.ServiceProvider.GetRequiredService<RecurringDbContext>();
        var id = await recurring.CreateAsync(owner, "Rent", 100, true, "monthly", Pumo.Shared.BusinessCalendar.Today(clock).AddDays(5),
            null, null, default, 1, null);
        Assert.Equal("active", Assert.Single(await recurring.ListSchedulesAsync(owner, default)).Status);
        await recurring.SetStatusAsync(owner, id, "paused", default);
        Assert.Equal("paused", Assert.Single(await recurring.ListSchedulesAsync(owner, default)).Status);
        Assert.Equal("paused", Assert.Single(await db.Database.SqlQuery<string>(
            $"""SELECT "Status" AS "Value" FROM recurring.schedules WHERE "Id" = {id}""").ToListAsync()));
        await recurring.SetStatusAsync(owner, id, "active", default);
        Assert.Equal("active", Assert.Single(await recurring.ListSchedulesAsync(owner, default)).Status);
        await recurring.SetStatusAsync(owner, id, "deleted", default);
        await recurring.SetStatusAsync(owner, id, "deleted", default);
        Assert.Empty(await recurring.ListSchedulesAsync(owner, default));
        await Assert.ThrowsAsync<RecurringRuleException>(() => recurring.SetStatusAsync(owner, id, "active", default));
    }

    /// <summary>Verifies THUC-BUG-03: archiving a source wallet clears ExpectedSourceId on overdue pending occurrences while preserving confirmed history, and updating a schedule allows retaining a paused SuggestedPurposeId.</summary>
    [PostgresFact]
    public async Task ArchivingSourceClearsOverduePendingOccurrences_AndUpdatingScheduleAllowsRetainingPausedSuggestedPurpose()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("recurring-bug03@example.com", "Recurring Bug03");
        await using var _ = factory;
        using var http = client;

        var today = BusinessCalendar.Today(clock);
        var now = clock.GetUtcNow();

        var source1 = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Ví chính", openingBalanceVnd = 1_000_000L });
        var source1Id = source1.GetProperty("id").GetGuid();
        var purpose1 = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Mục đích A" });
        var purpose1Id = purpose1.GetProperty("id").GetGuid();
        var purpose2 = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Mục đích B" });
        var purpose2Id = purpose2.GetProperty("id").GetGuid();

        var tx = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = source1Id,
            purposeWalletId = purpose1Id,
            isExpense = true,
            amountVnd = 100_000L,
            occurredAt = now.AddMinutes(-5),
            note = "Giữ lịch sử để lưu trữ ví"
        });
        var confirmedTxId = tx.GetProperty("id").GetGuid();

        var createdSchedule = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Hóa đơn Internet",
            expectedAmountVnd = 200_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today.AddDays(2),
            suggestedPurposeId = purpose1Id,
            expectedSourceId = source1Id
        });
        var scheduleId = createdSchedule.GetProperty("id").GetGuid();
        using (var gen = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, gen.StatusCode);
        }

        Guid overduePendingId;
        Guid confirmedPastId;
        await using (var scope = services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecurringDbContext>();
            var overduePending = new Occurrence
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                ScheduleId = scheduleId,
                DueOn = today.AddDays(-5),
                IsExpense = true,
                ExpectedAmountVnd = 200_000L,
                SuggestedPurposeId = purpose1Id,
                ExpectedSourceId = source1Id,
                Name = "Hóa đơn Internet"
            };
            var confirmedPast = new Occurrence
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                ScheduleId = scheduleId,
                DueOn = today.AddDays(-35),
                IsExpense = true,
                ExpectedAmountVnd = 200_000L,
                SuggestedPurposeId = purpose1Id,
                ExpectedSourceId = source1Id,
                Name = "Hóa đơn Internet"
            };
            confirmedPast.Confirm(confirmedTxId, true, null);
            overduePendingId = overduePending.Id;
            confirmedPastId = confirmedPast.Id;
            db.Occurrences.AddRange(overduePending, confirmedPast);
            await db.SaveChangesAsync();
        }

        // Archive source1 -> clears ExpectedSourceId on schedule, future pending AND overdue pending, while preserving confirmedPast!
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/ledger/source-wallets/{source1Id}/archive", new { });

        var schedulesAfterArchive = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/schedules");
        Assert.Equal(JsonValueKind.Null, Assert.Single(schedulesAfterArchive!).GetProperty("expectedSourceId").ValueKind);

        var occsAfterArchive = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        Assert.Equal(
            JsonValueKind.Null,
            occsAfterArchive!.Single(o => o.GetProperty("id").GetGuid() == overduePendingId).GetProperty("expectedSourceId").ValueKind);
        Assert.Equal(
            source1Id,
            occsAfterArchive!.Single(o => o.GetProperty("id").GetGuid() == confirmedPastId).GetProperty("expectedSourceId").GetGuid());

        // Pause both purpose1 (current SuggestedPurposeId) and purpose2 (other paused purpose)
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purpose1Id}/status", new { isActive = false });
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{purpose2Id}/status", new { isActive = false });

        // Retaining existing paused purpose1 while updating amount succeeds (204 NoContent)
        using (var retainResp = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{scheduleId}", new
        {
            name = "Hóa đơn Internet mới",
            expectedAmountVnd = 220_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today.AddDays(2),
            suggestedPurposeId = purpose1Id
        }))
        {
            Assert.Equal(HttpStatusCode.NoContent, retainResp.StatusCode);
        }

        // Switching to a different paused purpose2 is rejected with 422
        using (var switchPausedResp = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{scheduleId}", new
        {
            name = "Hóa đơn Internet mới",
            expectedAmountVnd = 220_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today.AddDays(2),
            suggestedPurposeId = purpose2Id
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, switchPausedResp.StatusCode);
        }
    }

    /// <summary>Verifies THUC-BUG-04: ListOccurrencesAsync always returns all unresolved occurrences even when more than 200 processed rows exist.</summary>
    [PostgresFact]
    public async Task ListOccurrences_AlwaysRetainsUnresolvedOverdueOccurrences_Beyond200ProcessedHistoryRows()
    {
        var owner = Guid.NewGuid();
        var today = BusinessCalendar.Today(clock);
        Guid overduePendingId;

        await using (var scope = services.CreateAsyncScope())
        {
            var recurring = scope.ServiceProvider.GetRequiredService<RecurringService>();
            var db = scope.ServiceProvider.GetRequiredService<RecurringDbContext>();
            var scheduleId = await recurring.CreateAsync(owner, "Lịch ngày", 50_000L, true, "daily", today.AddDays(10), null, null);

            var overdue = new Occurrence
            {
                Id = Guid.NewGuid(),
                UserId = owner,
                ScheduleId = scheduleId,
                DueOn = today.AddDays(-40),
                IsExpense = true,
                ExpectedAmountVnd = 50_000L,
                Name = "Kỳ quá hạn 40 ngày"
            };
            overduePendingId = overdue.Id;
            db.Occurrences.Add(overdue);

            for (var i = 0; i < 205; i++)
            {
                var processed = new Occurrence
                {
                    Id = Guid.NewGuid(),
                    UserId = owner,
                    ScheduleId = scheduleId,
                    DueOn = today.AddDays(-39 + i),
                    IsExpense = true,
                    ExpectedAmountVnd = 50_000L,
                    Name = $"Kỳ đã xử lý {i}"
                };
                processed.Skip();
                db.Occurrences.Add(processed);
            }

            await db.SaveChangesAsync();
        }

        await using var readScope = services.CreateAsyncScope();
        var listed = await readScope.ServiceProvider.GetRequiredService<RecurringService>().ListAsync(owner);
        Assert.Equal(201, listed.Count);
        Assert.Equal(overduePendingId, listed[0].Id);
        Assert.False(listed[0].IsSkipped);
        Assert.Null(listed[0].TransactionId);
    }

    /// <summary>Verifies THUC-BUG-05: resuming a paused schedule immediately materializes occurrences in the 7-day lookahead and activates notifications.</summary>
    [PostgresFact]
    public async Task ResumingPausedSchedule_MaterializesUpcomingOccurrencesAndNotificationsImmediately()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("recurring-bug05@example.com", "Recurring Bug05");
        await using var _ = factory;
        using var http = client;

        var today = BusinessCalendar.Today(clock);
        var created = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Thuê máy chủ",
            expectedAmountVnd = 350_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today.AddDays(3)
        });
        var scheduleId = created.GetProperty("id").GetGuid();

        using (var gen = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, gen.StatusCode);
        }

        // Pause removes future pending occurrence and resolves notification
        using (var pause = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{scheduleId}/status", new { status = "paused" }))
        {
            Assert.Equal(HttpStatusCode.NoContent, pause.StatusCode);
        }

        Assert.Empty((await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences"))!);
        var noticesWhilePaused = await http.GetFromJsonAsync<NotificationSummary[]>("/api/v1/notifications");
        Assert.All(noticesWhilePaused!.Where(n => n.Kind == NotificationKinds.Upcoming), n => Assert.False(n.ConditionActive));

        // Resume ("active") WITHOUT calling /occurrences/generate -> immediately materializes occurrence and active upcoming notice
        using (var resume = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{scheduleId}/status", new { status = "active" }))
        {
            Assert.Equal(HttpStatusCode.NoContent, resume.StatusCode);
        }

        var occsAfterResume = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        var resumedOcc = Assert.Single(occsAfterResume!);
        var resumedOccId = resumedOcc.GetProperty("id").GetGuid();
        Assert.Equal(today.AddDays(3).ToString("yyyy-MM-dd"), resumedOcc.GetProperty("dueOn").GetString());

        var noticesAfterResume = await http.GetFromJsonAsync<NotificationSummary[]>("/api/v1/notifications");
        Assert.Contains(noticesAfterResume!, n => n.Kind == NotificationKinds.Upcoming && n.TargetId == resumedOccId && n.ConditionActive);
    }

    /// <summary>Verifies #126 Section 2.1: concurrent POST /occurrences/generate calls serialize via AdvisoryLockNamespaces.Owner without 23505 errors.</summary>
    [PostgresFact]
    public async Task ConcurrentGenerateOccurrences_ProducesSingleLookaheadSetWithoutDuplicateKeyErrors()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("concurrent-gen@example.com", "Concurrent Gen");
        await using var _ = factory;
        using var http = client;

        var today = BusinessCalendar.Today(clock);
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Gửi tiết kiệm ngày",
            expectedAmountVnd = 50_000L,
            isExpense = true,
            frequency = "daily",
            firstDueOn = today
        });

        var responses = await Task.WhenAll(
            Enumerable.Range(0, 8).Select(_ => http.PostAsync("/api/v1/recurring/occurrences/generate", null)));
        foreach (var resp in responses)
        {
            using (resp)
            {
                Assert.Equal(HttpStatusCode.NoContent, resp.StatusCode);
            }
        }

        var occurrences = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        Assert.Equal(8, occurrences!.Length);
    }

    /// <summary>Verifies #126 Section 2.1: concurrent confirmation of two distinct occurrences with the same transactionId succeeds on one (200) and rejects the other (422).</summary>
    [PostgresFact]
    public async Task ConcurrentConfirmSameTransactionOnTwoOccurrences_AllowsOneAndRejectsOtherWith422()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("concurrent-tx@example.com", "Concurrent Tx");
        await using var _ = factory;
        using var http = client;

        var today = BusinessCalendar.Today(clock);
        var wallet = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Tiền mặt", openingBalanceVnd = 1_000_000L });
        var purpose = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Hóa đơn" });
        var tx = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = wallet.GetProperty("id").GetGuid(),
            purposeWalletId = purpose.GetProperty("id").GetGuid(),
            isExpense = true,
            amountVnd = 100_000L,
            occurredAt = clock.GetUtcNow().AddMinutes(-2),
            note = "Thanh toán hóa đơn"
        });
        var txId = tx.GetProperty("id").GetGuid();

        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Kỳ A",
            expectedAmountVnd = 100_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today
        });
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Kỳ B",
            expectedAmountVnd = 100_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today
        });
        using (var gen = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, gen.StatusCode);
        }

        var occs = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        Assert.Equal(2, occs!.Length);
        var occ1Id = occs[0].GetProperty("id").GetGuid();
        var occ2Id = occs[1].GetProperty("id").GetGuid();

        var results = await Task.WhenAll(
            http.PutAsJsonAsync($"/api/v1/recurring/occurrences/{occ1Id}/confirmation", new { transactionId = txId }),
            http.PutAsJsonAsync($"/api/v1/recurring/occurrences/{occ2Id}/confirmation", new { transactionId = txId }));

        using var r1 = results[0];
        using var r2 = results[1];
        var codes = new[] { r1.StatusCode, r2.StatusCode }.OrderBy(c => (int)c).ToArray();
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.UnprocessableEntity], codes);

        var updatedOccs = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        Assert.Single(updatedOccs!, o => o.GetProperty("transactionId").ValueKind == JsonValueKind.String);
    }

    /// <summary>Verifies #126 Section 2.1: concurrent record-and-confirm at low wallet balance and at 199/200 daily manual cap rolls back Ledger, Goal and Occurrence atomically.</summary>
    [PostgresFact]
    public async Task ConcurrentRecordAndConfirm_EnforcesLowBalanceAnd200DailyCapWithAtomicRollback()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("concurrent-rec@example.com", "Concurrent Record");
        await using var _ = factory;
        using var http = client;

        var today = BusinessCalendar.Today(clock);
        var now = clock.GetUtcNow();

        // 1. Low balance race: wallet has 100,000 VND, goal has 50,000 saved; two concurrent 80,000 VND record-and-confirm calls
        var wallet = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Ví lẻ", openingBalanceVnd = 100_000L });
        var walletId = wallet.GetProperty("id").GetGuid();
        var goal = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/goals", new { name = "Quỹ mục tiêu", targetVnd = 300_000L });
        var goalId = goal.GetProperty("id").GetGuid();
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/planning/goals/{goalId}/savings", new { requestId = Guid.NewGuid(), amountVnd = 50_000L });

        for (var i = 1; i <= 3; i++)
        {
            await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
            {
                name = $"Kỳ mục tiêu {i}",
                expectedAmountVnd = 80_000L,
                isExpense = true,
                frequency = "monthly",
                firstDueOn = today,
                requiredGoalId = goalId
            });
        }

        using (var gen = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, gen.StatusCode);
        }

        var occs = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        var occIds = occs!.Select(o => o.GetProperty("id").GetGuid()).ToArray();

        var lowBalanceResults = await Task.WhenAll(
            http.PostAsJsonAsync($"/api/v1/recurring/occurrences/{occIds[0]}/record-and-confirm", new
            {
                requestId = Guid.NewGuid(),
                sourceWalletId = walletId,
                goalId,
                isExpense = true,
                amountVnd = 80_000L,
                occurredAt = now.AddMinutes(-1),
                note = "Đua số dư 1"
            }),
            http.PostAsJsonAsync($"/api/v1/recurring/occurrences/{occIds[1]}/record-and-confirm", new
            {
                requestId = Guid.NewGuid(),
                sourceWalletId = walletId,
                goalId,
                isExpense = true,
                amountVnd = 80_000L,
                occurredAt = now.AddMinutes(-1),
                note = "Đua số dư 2"
            }));

        using (lowBalanceResults[0])
        using (lowBalanceResults[1])
        {
            var lowBalanceCodes = new[] { lowBalanceResults[0].StatusCode, lowBalanceResults[1].StatusCode }.OrderBy(c => (int)c).ToArray();
            Assert.Equal([HttpStatusCode.OK, HttpStatusCode.UnprocessableEntity], lowBalanceCodes);
        }

        var walletsAfterLowBalance = await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets");
        Assert.Equal(20_000L, walletsAfterLowBalance!.Single(w => w.Id == walletId).BalanceVnd);
        var goalsAfterLowBalance = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/goals");
        Assert.Equal(0L, Assert.Single(goalsAfterLowBalance!).GetProperty("savedVnd").GetInt64());
        Assert.Equal(80_000L, Assert.Single(goalsAfterLowBalance!).GetProperty("spentVnd").GetInt64());

        // 2. 199/200 daily manual quota race on the remaining two pending occurrences
        await using (var scope = services.CreateAsyncScope())
        {
            var ledgerDb = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();
            var richWallet = await scope.ServiceProvider.GetRequiredService<WalletService>()
                .CreateWalletAsync(userId, "Ví nạp đủ", 5_000_000L, default);
            var existingToday = await ledgerDb.Entries.CountAsync(e => e.UserId == userId && e.ProviderEventId == null);
            var neededToReach199 = 199 - existingToday;
            var seedRows = Enumerable.Range(1, neededToReach199).Select(idx =>
            {
                var entry = new LedgerEntry(1_000L, now.AddMinutes(-5), $"Quota seed {idx}")
                {
                    Id = Guid.NewGuid(),
                    UserId = userId,
                    SourceWalletId = richWallet.Id,
                    IsExpense = false,
                    CreatedAt = now,
                    RequestId = Guid.NewGuid()
                };
                entry.RecordManualClassification(null, null);
                return entry;
            });
            await ledgerDb.Entries.AddRangeAsync(seedRows);
            await ledgerDb.SaveChangesAsync();

            var pendingOccIds = (await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences"))!
                .Where(o => o.GetProperty("transactionId").ValueKind == JsonValueKind.Null)
                .Select(o => o.GetProperty("id").GetGuid())
                .ToArray();
            Assert.Equal(2, pendingOccIds.Length);

            var quotaResults = await Task.WhenAll(
                http.PostAsJsonAsync($"/api/v1/recurring/occurrences/{pendingOccIds[0]}/record-and-confirm", new
                {
                    requestId = Guid.NewGuid(),
                    sourceWalletId = richWallet.Id,
                    goalId,
                    isExpense = true,
                    amountVnd = 80_000L,
                    occurredAt = now.AddMinutes(-1),
                    note = "Đua hạn mức 200 (1)"
                }),
                http.PostAsJsonAsync($"/api/v1/recurring/occurrences/{pendingOccIds[1]}/record-and-confirm", new
                {
                    requestId = Guid.NewGuid(),
                    sourceWalletId = richWallet.Id,
                    goalId,
                    isExpense = true,
                    amountVnd = 80_000L,
                    occurredAt = now.AddMinutes(-1),
                    note = "Đua hạn mức 200 (2)"
                }));

            using (quotaResults[0])
            using (quotaResults[1])
            {
                var quotaCodes = new[] { quotaResults[0].StatusCode, quotaResults[1].StatusCode }.OrderBy(c => (int)c).ToArray();
                Assert.Equal([HttpStatusCode.OK, HttpStatusCode.UnprocessableEntity], quotaCodes);
            }
        }

        var finalOccs = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        Assert.Equal(2, finalOccs!.Count(o => o.GetProperty("transactionId").ValueKind == JsonValueKind.String));
        Assert.Single(finalOccs!, o => o.GetProperty("transactionId").ValueKind == JsonValueKind.Null);
        var finalGoals = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/goals");
        Assert.Equal(160_000L, Assert.Single(finalGoals!).GetProperty("spentVnd").GetInt64());
    }

    /// <summary>Verifies #126 Section 2.1: monthly 31/01-&gt;28/29/02 and yearly 29/02/2028-&gt;28/02/2029 calendar clamping over HTTP.</summary>
    [PostgresFact]
    public async Task MonthlyAndYearlyCalendarClampingOverHttp_ClampsMonthEndAndLeapYearDates()
    {
        const string password = "PumoTest!2026";
        const string email = "calendar-clamp@example.com";
        await RegisterVerifiedUserAsync(email, "Calendar Clamp", password);

        var fakeClock = new FakeTimeProvider(new DateTimeOffset(2027, 1, 31, 3, 0, 0, TimeSpan.Zero)); // 2027-01-31 VN (non-leap year)
        await using var factory = CreateApiFactory(builder =>
            builder.ConfigureTestServices(s =>
            {
                s.Replace(ServiceDescriptor.Singleton<TimeProvider>(fakeClock));
                s.PostConfigure<JwtBearerOptions>(
                    JwtBearerDefaults.AuthenticationScheme,
                    o => o.TokenValidationParameters.LifetimeValidator = (_, expires, _, _) => expires > fakeClock.GetUtcNow().UtcDateTime);
            }));
        using var http = factory.CreateClient();
        await LoginApiClientAsync(http, email, password);

        // 1. Non-leap year: 31/01/2027 -> 28/02/2027 -> 31/03/2027
        var nonLeap = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Thuê nhà cuối tháng (năm thường)",
            expectedAmountVnd = 5_000_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = "2027-01-31"
        });
        var nonLeapId = nonLeap.GetProperty("id").GetGuid();
        await http.PostAsync("/api/v1/recurring/occurrences/generate", null);

        fakeClock.Current = new DateTimeOffset(2027, 2, 25, 3, 0, 0, TimeSpan.Zero); // lookahead includes 2027-02-28
        await http.PostAsync("/api/v1/recurring/occurrences/generate", null);

        var occsNonLeap = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        var nonLeapDates = occsNonLeap!
            .Where(o => o.GetProperty("scheduleId").GetGuid() == nonLeapId)
            .Select(o => o.GetProperty("dueOn").GetString()!)
            .OrderBy(d => d)
            .ToArray();
        Assert.Equal(["2027-01-31", "2027-02-28"], nonLeapDates);

        var schedulesAfterFeb2027 = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/schedules");
        Assert.Equal(
            "2027-03-31",
            schedulesAfterFeb2027!.Single(s => s.GetProperty("id").GetGuid() == nonLeapId).GetProperty("nextDueOn").GetString());

        // 2. Leap year: 31/01/2028 -> 29/02/2028, and yearly 29/02/2028 -> 28/02/2029
        fakeClock.Current = new DateTimeOffset(2028, 1, 31, 3, 0, 0, TimeSpan.Zero);
        await LoginApiClientAsync(http, email, password);
        var leapMonthly = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Thuê nhà cuối tháng (năm nhuận)",
            expectedAmountVnd = 5_000_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = "2028-01-31"
        });
        var leapMonthlyId = leapMonthly.GetProperty("id").GetGuid();
        await http.PostAsync("/api/v1/recurring/occurrences/generate", null);

        fakeClock.Current = new DateTimeOffset(2028, 2, 25, 3, 0, 0, TimeSpan.Zero);
        await LoginApiClientAsync(http, email, password);
        await http.PostAsync("/api/v1/recurring/occurrences/generate", null);

        fakeClock.Current = new DateTimeOffset(2028, 2, 29, 3, 0, 0, TimeSpan.Zero);
        var leapYearly = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Gia hạn tên miền năm nhuận",
            expectedAmountVnd = 300_000L,
            isExpense = true,
            frequency = "yearly",
            firstDueOn = "2028-02-29"
        });
        var leapYearlyId = leapYearly.GetProperty("id").GetGuid();
        await http.PostAsync("/api/v1/recurring/occurrences/generate", null);

        fakeClock.Current = new DateTimeOffset(2029, 2, 25, 3, 0, 0, TimeSpan.Zero);
        await LoginApiClientAsync(http, email, password);
        await http.PostAsync("/api/v1/recurring/occurrences/generate", null);

        var allOccs = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        var leapMonthlyDates = allOccs!
            .Where(o => o.GetProperty("scheduleId").GetGuid() == leapMonthlyId)
            .Select(o => o.GetProperty("dueOn").GetString()!)
            .OrderBy(d => d)
            .ToArray();
        Assert.Equal(["2028-01-31", "2028-02-29", "2029-02-28"], leapMonthlyDates);

        var leapYearlyDates = allOccs!
            .Where(o => o.GetProperty("scheduleId").GetGuid() == leapYearlyId)
            .Select(o => o.GetProperty("dueOn").GetString()!)
            .OrderBy(d => d)
            .ToArray();
        Assert.Equal(["2028-02-29", "2029-02-28"], leapYearlyDates);
    }

    /// <summary>Verifies R2-BE-09 (#135): active source-wallet guard on confirmation, retry idempotency on classify-and-confirm, and immediate 7-day lookahead regeneration on schedule update.</summary>
    [PostgresFact]
    public async Task OccurrenceConfirmationAndScheduleUpdate_EnforceActiveSourceWallet_IdempotentClassifyAndConfirm_AndImmediateLookaheadRegeneration()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("recurring-r2-be09@example.com", "Recurring R2 BE09");
        await using var _ = factory;
        using var http = client;

        var today = BusinessCalendar.Today(clock);
        var now = clock.GetUtcNow();

        var archivableManual = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Ví sắp lưu trữ", openingBalanceVnd = 500_000L });
        var archivableManualId = archivableManual.GetProperty("id").GetGuid();
        var expirableManual = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Ví quá hạn 30 ngày", openingBalanceVnd = 500_000L });
        var expirableManualId = expirableManual.GetProperty("id").GetGuid();
        var activePurpose = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Sinh hoạt" });
        var activePurposeId = activePurpose.GetProperty("id").GetGuid();
        var otherPurpose = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Đi lại" });
        var otherPurposeId = otherPurpose.GetProperty("id").GetGuid();

        var manualOnArchivable = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = archivableManualId,
            purposeWalletId = activePurposeId,
            isExpense = true,
            amountVnd = 90_000L,
            occurredAt = now.AddMinutes(-10),
            note = "Chi trên ví sắp lưu trữ"
        });
        var manualOnArchivableTxId = manualOnArchivable.GetProperty("id").GetGuid();

        var manualOnExpirable = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = expirableManualId,
            purposeWalletId = activePurposeId,
            isExpense = true,
            amountVnd = 95_000L,
            occurredAt = now.AddMinutes(-9),
            note = "Chi trên ví đã xóa sau 30 ngày"
        });
        var manualOnExpirableTxId = manualOnExpirable.GetProperty("id").GetGuid();

        Guid archivedLinkedId;
        Guid classifySyncedTxId;
        Guid deferSyncedTxId;
        Guid incomeSyncedTxId;
        Guid archivedSyncedTxId;

        await using (var scope = services.CreateAsyncScope())
        {
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();

            await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-r2-active", "VCB Active", 3_000_000, now.AddHours(-1)));
            archivedLinkedId = (await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-r2-arch", "ACB Archived", 1_000_000, now.AddHours(-1)))).Id;
            var afterLink = clock.GetUtcNow();
            await Task.Delay(25);

            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-r2-classify", "acc-r2-active", 180_000, true, 2_820_000, afterLink.AddMilliseconds(5), "Tiền điện đồng bộ"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-r2-defer", "acc-r2-active", 120_000, true, 2_700_000, afterLink.AddMilliseconds(10), "Cước mạng phân loại sau"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-r2-income", "acc-r2-active", 500_000, false, 3_200_000, afterLink.AddMilliseconds(15), "Thưởng định kỳ"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-r2-arch-exp", "acc-r2-arch", 110_000, true, 890_000, afterLink.AddMilliseconds(20), "Biến động ví lưu trữ"));

            var synced = await db.Entries.AsNoTracking().Where(x => x.UserId == userId && x.ProviderEventId != null).ToListAsync();
            classifySyncedTxId = synced.Single(x => x.ProviderEventId == "evt-r2-classify").Id;
            deferSyncedTxId = synced.Single(x => x.ProviderEventId == "evt-r2-defer").Id;
            incomeSyncedTxId = synced.Single(x => x.ProviderEventId == "evt-r2-income").Id;
            archivedSyncedTxId = synced.Single(x => x.ProviderEventId == "evt-r2-arch-exp").Id;
        }

        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/ledger/source-wallets/{archivableManualId}/archive", new { });
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/ledger/source-wallets/{archivedLinkedId}/archive", new { });
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/ledger/source-wallets/{expirableManualId}/archive", new { });

        await using (var expireScope = services.CreateAsyncScope())
        {
            var db = expireScope.ServiceProvider.GetRequiredService<LedgerDbContext>();
            await db.SourceWallets
                .Where(x => x.Id == expirableManualId)
                .ExecuteUpdateAsync(set => set.SetProperty(x => x.DeletedAt, now));
        }

        // 1. R2-BE-09 (c): PUT /schedules/{id} on an Active schedule immediately regenerates occurrences in [today, today + 7] and publishes notifications
        var activeSched = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Hóa đơn điện",
            expectedAmountVnd = 180_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today.AddDays(10)
        });
        var activeSchedId = activeSched.GetProperty("id").GetGuid();

        var pausedSched = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Lịch đang tạm dừng",
            expectedAmountVnd = 75_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today.AddDays(10)
        });
        var pausedSchedId = pausedSched.GetProperty("id").GetGuid();
        using (var pauseResp = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{pausedSchedId}/status", new { status = "paused" }))
        {
            Assert.Equal(HttpStatusCode.NoContent, pauseResp.StatusCode);
        }

        using (var initialGen = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, initialGen.StatusCode);
        }
        Assert.Empty((await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences"))!);

        // Move active schedule into 7-day window WITHOUT calling POST /occurrences/generate -> materializes immediately!
        using (var updateActive = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{activeSchedId}", new
        {
            name = "Hóa đơn điện cập nhật",
            expectedAmountVnd = 185_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today.AddDays(3)
        }))
        {
            Assert.Equal(HttpStatusCode.NoContent, updateActive.StatusCode);
        }

        // Updating paused schedule into 7-day window does NOT materialize occurrences
        using (var updatePaused = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{pausedSchedId}", new
        {
            name = "Lịch đang tạm dừng",
            expectedAmountVnd = 80_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today.AddDays(2)
        }))
        {
            Assert.Equal(HttpStatusCode.NoContent, updatePaused.StatusCode);
        }

        var occsAfterUpdate = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        var regeneratedOcc = Assert.Single(occsAfterUpdate!);
        var expenseOccId = regeneratedOcc.GetProperty("id").GetGuid();
        Assert.Equal(today.AddDays(3).ToString("yyyy-MM-dd"), regeneratedOcc.GetProperty("dueOn").GetString());
        Assert.Equal(185_000L, regeneratedOcc.GetProperty("expectedAmountVnd").GetInt64());

        var noticesAfterUpdate = await http.GetFromJsonAsync<NotificationSummary[]>("/api/v1/notifications");
        Assert.Contains(noticesAfterUpdate!, n => n.Kind == NotificationKinds.Upcoming && n.TargetId == expenseOccId && n.ConditionActive);

        // 2. R2-BE-09 (a): ConfirmExisting & ClassifyAndConfirm reject archived/deleted source wallets while preserving FR-4-04 "Phân loại sau" on active wallets
        var deferSched = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Cước Internet",
            expectedAmountVnd = 120_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today
        });
        var deferSchedId = deferSched.GetProperty("id").GetGuid();

        var incomeSched = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Thưởng định kỳ",
            expectedAmountVnd = 500_000L,
            isExpense = false,
            frequency = "monthly",
            firstDueOn = today
        });
        var incomeSchedId = incomeSched.GetProperty("id").GetGuid();

        using (var genMore = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, genMore.StatusCode);
        }

        var currentOccs = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        var deferOccId = currentOccs!.Single(o => o.GetProperty("scheduleId").GetGuid() == deferSchedId).GetProperty("id").GetGuid();
        var incomeOccId = currentOccs!.Single(o => o.GetProperty("scheduleId").GetGuid() == incomeSchedId).GetProperty("id").GetGuid();

        foreach (var invalidWalletTxId in new[] { manualOnArchivableTxId, archivedSyncedTxId, manualOnExpirableTxId })
        {
            using var rejectedConfirm = await http.PutAsJsonAsync(
                $"/api/v1/recurring/occurrences/{deferOccId}/confirmation",
                new { transactionId = invalidWalletTxId });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejectedConfirm.StatusCode);
        }

        using (var rejectedArchivedClassify = await http.PostAsJsonAsync(
                   $"/api/v1/recurring/occurrences/{deferOccId}/classify-and-confirm",
                   new { transactionId = archivedSyncedTxId, purposeWalletId = activePurposeId }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejectedArchivedClassify.StatusCode);
        }

        var deferredOk = await SendJsonAsync(
            http,
            HttpMethod.Put,
            $"/api/v1/recurring/occurrences/{deferOccId}/confirmation",
            new { transactionId = deferSyncedTxId });
        Assert.Equal(deferSyncedTxId, deferredOk.GetProperty("transactionId").GetGuid());

        // 3. R2-BE-09 (b): ClassifyAndConfirm returns 200 OK idempotently on retry with matching { transactionId, purposeWalletId } and 422 on mismatched parameters
        var firstClassify = await SendJsonAsync(
            http,
            HttpMethod.Post,
            $"/api/v1/recurring/occurrences/{expenseOccId}/classify-and-confirm",
            new { transactionId = classifySyncedTxId, purposeWalletId = activePurposeId });
        Assert.Equal(classifySyncedTxId, firstClassify.GetProperty("transactionId").GetGuid());

        var retrySameClassify = await SendJsonAsync(
            http,
            HttpMethod.Post,
            $"/api/v1/recurring/occurrences/{expenseOccId}/classify-and-confirm",
            new { transactionId = classifySyncedTxId, purposeWalletId = activePurposeId });
        Assert.Equal(classifySyncedTxId, retrySameClassify.GetProperty("transactionId").GetGuid());

        // Even if the purpose wallet is subsequently paused, retrying the already-committed classify-and-confirm returns 200 OK idempotently
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{activePurposeId}/status", new { isActive = false });
        var retryAfterPurposePaused = await SendJsonAsync(
            http,
            HttpMethod.Post,
            $"/api/v1/recurring/occurrences/{expenseOccId}/classify-and-confirm",
            new { transactionId = classifySyncedTxId, purposeWalletId = activePurposeId });
        Assert.Equal(classifySyncedTxId, retryAfterPurposePaused.GetProperty("transactionId").GetGuid());

        using (var mismatchPurpose = await http.PostAsJsonAsync(
                   $"/api/v1/recurring/occurrences/{expenseOccId}/classify-and-confirm",
                   new { transactionId = classifySyncedTxId, purposeWalletId = otherPurposeId }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, mismatchPurpose.StatusCode);
        }

        using (var mismatchTx = await http.PostAsJsonAsync(
                   $"/api/v1/recurring/occurrences/{expenseOccId}/classify-and-confirm",
                   new { transactionId = deferSyncedTxId, purposeWalletId = activePurposeId }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, mismatchTx.StatusCode);
        }

        var firstIncomeClassify = await SendJsonAsync(
            http,
            HttpMethod.Post,
            $"/api/v1/recurring/occurrences/{incomeOccId}/classify-and-confirm",
            new { transactionId = incomeSyncedTxId, purposeWalletId = (Guid?)null });
        Assert.Equal(incomeSyncedTxId, firstIncomeClassify.GetProperty("transactionId").GetGuid());

        var retryIncomeClassify = await SendJsonAsync(
            http,
            HttpMethod.Post,
            $"/api/v1/recurring/occurrences/{incomeOccId}/classify-and-confirm",
            new { transactionId = incomeSyncedTxId, purposeWalletId = (Guid?)null });
        Assert.Equal(incomeSyncedTxId, retryIncomeClassify.GetProperty("transactionId").GetGuid());

        using (var mismatchIncomePurpose = await http.PostAsJsonAsync(
                   $"/api/v1/recurring/occurrences/{incomeOccId}/classify-and-confirm",
                   new { transactionId = incomeSyncedTxId, purposeWalletId = otherPurposeId }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, mismatchIncomePurpose.StatusCode);
        }
    }

    /// <summary>Verifies Issue #147 (Item 1) on PostgreSQL: undoing or soft-deleting the linked entry of a future occurrence on a Paused/Deleted schedule drops the zombie row without re-arming reminders, while keeping due-today occurrences silent.</summary>
    [PostgresFact]
    public async Task PausedOrDeletedSchedule_UndoAndSoftDelete_DropFutureOccurrencesWithoutZombieNotifications_WhileKeepingDueRowSilent()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("recurring-zombie-r3@example.com", "Recurring R3");
        await using var _ = factory;
        using var http = client;

        var today = BusinessCalendar.Today(clock);
        var now = clock.GetUtcNow();

        var wallet = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Ví chính", openingBalanceVnd = 2_000_000L });
        var walletId = wallet.GetProperty("id").GetGuid();
        var purpose = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Hóa đơn" });
        var purposeId = purpose.GetProperty("id").GetGuid();

        async Task<Guid> CreateManualExpenseAsync(string note)
        {
            var res = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
            {
                requestId = Guid.NewGuid(),
                sourceWalletId = walletId,
                purposeWalletId = purposeId,
                isExpense = true,
                amountVnd = 100_000L,
                occurredAt = now.AddMinutes(-2),
                note
            });
            return res.GetProperty("id").GetGuid();
        }

        // 1. Paused schedule: future occurrence confirmed before pause -> DELETE /confirmation drops future occurrence & rolls back nextDueOn
        var pausedSched = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Lịch tạm dừng R3",
            expectedAmountVnd = 100_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today.AddDays(3)
        });
        var pausedSchedId = pausedSched.GetProperty("id").GetGuid();
        using (var gen1 = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, gen1.StatusCode);
        }

        var pausedOccId = (await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences"))!
            .Single(o => o.GetProperty("scheduleId").GetGuid() == pausedSchedId)
            .GetProperty("id").GetGuid();
        var txPausedId = await CreateManualExpenseAsync("Trả trước kỳ tạm dừng");
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/recurring/occurrences/{pausedOccId}/confirmation", new { transactionId = txPausedId });

        using (var pauseResp = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{pausedSchedId}/status", new { status = "paused" }))
        {
            Assert.Equal(HttpStatusCode.NoContent, pauseResp.StatusCode);
        }

        using (var undoPaused = await http.DeleteAsync($"/api/v1/recurring/occurrences/{pausedOccId}/confirmation"))
        {
            Assert.Equal(HttpStatusCode.NoContent, undoPaused.StatusCode);
        }

        Assert.DoesNotContain(
            (await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences"))!,
            o => o.GetProperty("id").GetGuid() == pausedOccId);
        var pausedScheduleDto = (await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/schedules"))!
            .Single(s => s.GetProperty("id").GetGuid() == pausedSchedId);
        Assert.Equal(today.AddDays(3).ToString("yyyy-MM-dd"), pausedScheduleDto.GetProperty("nextDueOn").GetString());

        // 2. Deleted schedule: future confirmed occurrence unlinked via soft-delete of tx is removed; due-today occurrence stays preserved without notifications or worker due listing
        var deletedSched = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Lịch xóa R3",
            expectedAmountVnd = 100_000L,
            isExpense = true,
            frequency = "daily",
            firstDueOn = today,
            interval = 2
        });
        var deletedSchedId = deletedSched.GetProperty("id").GetGuid();
        using (var gen2 = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, gen2.StatusCode);
        }

        var deletedOccs = (await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences"))!
            .Where(o => o.GetProperty("scheduleId").GetGuid() == deletedSchedId)
            .ToArray();
        var deletedDueId = deletedOccs.Single(o => o.GetProperty("dueOn").GetString() == today.ToString("yyyy-MM-dd")).GetProperty("id").GetGuid();
        var deletedFutureId = deletedOccs.Single(o => o.GetProperty("dueOn").GetString() == today.AddDays(2).ToString("yyyy-MM-dd")).GetProperty("id").GetGuid();

        var txDueId = await CreateManualExpenseAsync("Kỳ hôm nay lịch xóa");
        var txFutureId = await CreateManualExpenseAsync("Kỳ tương lai lịch xóa");
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/recurring/occurrences/{deletedDueId}/confirmation", new { transactionId = txDueId });
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/recurring/occurrences/{deletedFutureId}/confirmation", new { transactionId = txFutureId });

        using (var delSchedResp = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{deletedSchedId}/status", new { status = "deleted" }))
        {
            Assert.Equal(HttpStatusCode.NoContent, delSchedResp.StatusCode);
        }

        using (var delFutureTx = await http.DeleteAsync($"/api/v1/ledger/transactions/{txFutureId}"))
        {
            Assert.Equal(HttpStatusCode.NoContent, delFutureTx.StatusCode);
        }

        using (var undoDue = await http.DeleteAsync($"/api/v1/recurring/occurrences/{deletedDueId}/confirmation"))
        {
            Assert.Equal(HttpStatusCode.NoContent, undoDue.StatusCode);
        }

        var remainingOccs = (await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences"))!;
        Assert.DoesNotContain(remainingOccs, o => o.GetProperty("id").GetGuid() == deletedFutureId);
        var retainedDue = Assert.Single(remainingOccs, o => o.GetProperty("id").GetGuid() == deletedDueId);
        Assert.Equal(JsonValueKind.Null, retainedDue.GetProperty("transactionId").ValueKind);

        using (var regen = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, regen.StatusCode);
        }

        var allNotices = (await http.GetFromJsonAsync<NotificationSummary[]>("/api/v1/notifications"))!;
        Assert.DoesNotContain(allNotices, n => (n.TargetId == deletedFutureId || n.TargetId == deletedDueId) && n.ConditionActive);

        await using var checkScope = services.CreateAsyncScope();
        var recurringService = checkScope.ServiceProvider.GetRequiredService<RecurringService>();
        Assert.DoesNotContain(userId, await recurringService.ListOwnersDueAsync());

        await using var migrateHost = CreateApiFactory(b => b.UseSetting("Database:MigrateOnStartup", "true"));
        using var migrateClient = migrateHost.CreateClient();
        using var readyResp = await migrateClient.GetAsync("/health/ready");
        Assert.Equal(HttpStatusCode.OK, readyResp.StatusCode);
    }

    /// <summary>Verifies Issue #161 over HTTP on PostgreSQL: editing a schedule's first due date never re-creates a pending period for a cycle that is already processed or still pending today.</summary>
    [PostgresFact]
    public async Task EditingScheduleFirstDueOn_NeverDuplicatesProcessedOrPendingCycle()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("recurring-issue161@example.com", "Recurring 161");
        await using var _ = factory;
        using var http = client;
        var today = BusinessCalendar.Today(clock);
        string Iso(DateOnly date) => date.ToString("yyyy-MM-dd");

        var wallet = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Ví 161", openingBalanceVnd = 1_000_000L });
        var purpose = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Mục đích 161" });

        // Daily every 14 days keeps the cycle width independent of the calendar month and outside the 7-day lookahead window.
        async Task<Guid> CreateScheduleAsync(string name) =>
            (await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
            {
                name, expectedAmountVnd = 100_000L, isExpense = true, frequency = "daily", interval = 14, firstDueOn = Iso(today)
            })).GetProperty("id").GetGuid();
        async Task EditAsync(Guid id, DateOnly firstDueOn)
        {
            using var response = await http.PutAsJsonAsync($"/api/v1/recurring/schedules/{id}", new
            {
                name = "Lịch 161", expectedAmountVnd = 100_000L, isExpense = true, frequency = "daily", interval = 14, firstDueOn = Iso(firstDueOn)
            });
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        }
        async Task<JsonElement[]> PendingAsync(Guid id) =>
            (await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences"))!
                .Where(o => o.GetProperty("scheduleId").GetGuid() == id && o.GetProperty("transactionId").ValueKind == JsonValueKind.Null)
                .ToArray();
        async Task<string?> NextDueAsync(Guid id) =>
            (await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/schedules"))!
                .Single(s => s.GetProperty("id").GetGuid() == id).GetProperty("nextDueOn").GetString();

        var confirmedId = await CreateScheduleAsync("Đã xác nhận");
        using (var generate = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
            Assert.Equal(HttpStatusCode.NoContent, generate.StatusCode);
        var todayOccurrence = (await PendingAsync(confirmedId)).Single(o => o.GetProperty("dueOn").GetString() == Iso(today));
        var tx = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = wallet.GetProperty("id").GetGuid(), purposeWalletId = purpose.GetProperty("id").GetGuid(),
            isExpense = true, amountVnd = 100_000L, occurredAt = clock.GetUtcNow().AddMinutes(-2), note = "Đã trả kỳ hôm nay"
        });
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/recurring/occurrences/{todayOccurrence.GetProperty("id").GetGuid()}/confirmation",
            new { transactionId = tx.GetProperty("id").GetGuid() });

        await EditAsync(confirmedId, today.AddDays(1));
        Assert.Empty(await PendingAsync(confirmedId));
        Assert.Equal(Iso(today.AddDays(15)), await NextDueAsync(confirmedId));

        await EditAsync(confirmedId, today.AddDays(-1));
        Assert.Empty(await PendingAsync(confirmedId));
        Assert.Equal(Iso(today.AddDays(13)), await NextDueAsync(confirmedId));

        // Still pending today: consecutive edits leave exactly the one pending period of the cycle.
        var pendingId = await CreateScheduleAsync("Đang chờ");
        using (var generate = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
            Assert.Equal(HttpStatusCode.NoContent, generate.StatusCode);
        await EditAsync(pendingId, today.AddDays(1));
        await EditAsync(pendingId, today.AddDays(2));
        Assert.Equal(Iso(today), Assert.Single(await PendingAsync(pendingId)).GetProperty("dueOn").GetString());
        Assert.Equal(Iso(today.AddDays(16)), await NextDueAsync(pendingId));
    }
}
