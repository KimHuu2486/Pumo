// Purpose: Verify full-stack HTTP endpoints, NFR-07 quota boundaries, cross-module reconciliation and Pumi AI grounding against PostgreSQL.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Full-stack HTTP and PostgreSQL 18 integration tests closing RTM boundary, quota, report, reconciliation and AI grounding gaps.</summary>
public sealed class FullStackRtmCoverageTests : LedgerPlanningApiWorkflowTests
{
    /// <summary>Resets the manual quota at Vietnamese midnight and partitions report rows by the same UTC+7 boundary.</summary>
    [PostgresFact]
    public async Task VietnameseMidnight_ResetsDailyManualQuota_AndSeparatesHttpReportDays()
    {
        const string email = "midnight-ledger@example.com";
        const string password = "PumoTest!2026";
        var owner = await RegisterVerifiedUserAsync(email, "Midnight", password);
        var fakeClock = new FakeTimeProvider(DateTimeOffset.Parse("2027-01-04T16:59:59Z"));
        await using var factory = CreateApiFactory(builder => builder.ConfigureTestServices(s =>
        {
            s.Replace(ServiceDescriptor.Singleton<TimeProvider>(fakeClock));
            s.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme,
                o => o.TokenValidationParameters.LifetimeValidator = (_, expires, _, _) => expires > fakeClock.GetUtcNow().UtcDateTime);
        }));
        using var http = factory.CreateClient();
        await LoginApiClientAsync(http, email, password);
        var history = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets",
            new { name = "Quota history", openingBalanceVnd = 199 });
        var wallet = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets",
            new { name = "Report cash", openingBalanceVnd = 0 });
        var walletId = wallet.GetProperty("id").GetGuid();
        var beforeMidnight = fakeClock.GetUtcNow();
        await using (var scope = services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();
            await db.Entries.AddRangeAsync(Enumerable.Range(1, 199).Select(i =>
            {
                var entry = new LedgerEntry(1, beforeMidnight.AddHours(-1), $"Quota {i}")
                {
                    Id = Guid.NewGuid(), UserId = owner, SourceWalletId = history.GetProperty("id").GetGuid(),
                    RequestId = Guid.NewGuid(), CreatedAt = beforeMidnight.AddHours(-1)
                };
                entry.RecordManualClassification(null, null);
                return entry;
            }));
            await db.SaveChangesAsync();
        }

        // Issue #119 - TC-043, TC-085: 16:59:59Z still belongs to January 4 in Vietnam, at 199/200.
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = walletId, isExpense = false,
            amountVnd = 100, occurredAt = beforeMidnight
        });
        using var blocked = await http.PostAsJsonAsync("/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = walletId, isExpense = false,
            amountVnd = 999, occurredAt = beforeMidnight
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, blocked.StatusCode);
        fakeClock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(DateTimeOffset.Parse("2027-01-04T17:00:00Z"), fakeClock.GetUtcNow());
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = walletId, isExpense = false,
            amountVnd = 200, occurredAt = fakeClock.GetUtcNow()
        });

        // Issue #119 - TC-085: adjacent half-open report ranges neither drop nor double-count the midnight row.
        var reportPath = $"/api/v1/ledger/report?sourceWalletId={walletId}";
        var day1 = (await http.GetFromJsonAsync<SpendingGroup[]>(reportPath + "&startOn=2027-01-04&endOnExclusive=2027-01-05"))!;
        var day2 = (await http.GetFromJsonAsync<SpendingGroup[]>(reportPath + "&startOn=2027-01-05&endOnExclusive=2027-01-06"))!;
        var both = (await http.GetFromJsonAsync<SpendingGroup[]>(reportPath + "&startOn=2027-01-04&endOnExclusive=2027-01-06"))!;
        Assert.Equal(100, Assert.Single(day1).TotalVnd);
        Assert.Equal(200, Assert.Single(day2).TotalVnd);
        Assert.All(both, row => Assert.False(row.IsExpense));
        Assert.Equal(2, Assert.Single(both).EntryCount);
        Assert.Equal(300, both.Sum(row => row.TotalVnd));
        Assert.Equal(300, (await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets"))!.Single(w => w.Id == walletId).BalanceVnd);
        await using var check = services.CreateAsyncScope();
        var ledger = check.ServiceProvider.GetRequiredService<LedgerDbContext>();
        Assert.Equal(200, await ledger.Entries.CountAsync(e => e.UserId == owner && e.CreatedAt < fakeClock.GetUtcNow()));
        Assert.Equal(1, await ledger.Entries.CountAsync(e => e.UserId == owner && e.CreatedAt == fakeClock.GetUtcNow()));
    }

    /// <summary>Verifies NFR-07 20-source and 100-combined wallet limits over HTTP, including 30-day archived source wallets.</summary>
    /// <returns>A task that completes after verifying wallet quota boundaries.</returns>
    [PostgresFact]
    public async Task WalletQuotas_Enforce20SourceCeiling_100CombinedCeiling_AndCountArchivedWallets()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("wallet-quota@example.com", "Wallet Quota");
        await using var _ = factory;
        using var http = client;

        const string sourcePath = "/api/v1/ledger/source-wallets";
        const string purposePath = "/api/v1/ledger/purpose-wallets";

        Guid firstWalletId = Guid.Empty;
        for (var i = 1; i <= 20; i++)
        {
            var created = await SendJsonAsync(http, HttpMethod.Post, sourcePath, new
            {
                name = $"Ví nguồn {i:D2}",
                openingBalanceVnd = i == 1 ? 100_000L : 0L
            });
            if (i == 1)
            {
                firstWalletId = created.GetProperty("id").GetGuid();
            }
        }

        using (var rejected21stSource = await http.PostAsJsonAsync(sourcePath, new { name = "Ví nguồn 21", openingBalanceVnd = 0L }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected21stSource.StatusCode);
            var problem = await rejected21stSource.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("Đã đạt hạn mức ví.", problem.GetProperty("detail").GetString());
        }

        var foodPurpose = await SendJsonAsync(http, HttpMethod.Post, purposePath, new { name = "Ăn uống" });
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = firstWalletId,
            purposeWalletId = foodPurpose.GetProperty("id").GetGuid(),
            isExpense = true,
            amountVnd = 10_000L,
            occurredAt = clock.GetUtcNow().AddMinutes(-5),
            note = "Giữ lịch sử để lưu trữ 30 ngày"
        });

        await SendJsonAsync(http, HttpMethod.Post, $"{sourcePath}/{firstWalletId}/archive", new { });

        using (var rejectedWhileArchived = await http.PostAsJsonAsync(sourcePath, new { name = "Ví nguồn thay thế", openingBalanceVnd = 0L }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejectedWhileArchived.StatusCode);
        }

        for (var p = 2; p <= 80; p++)
        {
            await SendJsonAsync(http, HttpMethod.Post, purposePath, new { name = $"Mục đích {p:D2}" });
        }

        using (var rejected101stWallet = await http.PostAsJsonAsync(purposePath, new { name = "Mục đích vượt trần 101" }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected101stWallet.StatusCode);
            var problem = await rejected101stWallet.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("Đã đạt hạn mức ví.", problem.GetProperty("detail").GetString());
        }
    }

    /// <summary>Verifies manual transfer deletion reverses both balances, hides both legs and is idempotent.</summary>
    [PostgresFact]
    public async Task DeleteManualTransfer_RestoresBothBalancesAndHidesBothLegs()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("delete-transfer@example.com", "Delete Transfer");
        await using var _ = factory;
        using var http = client;
        var from = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Ví chuyển", openingBalanceVnd = 1_000L });
        var to = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Ví nhận", openingBalanceVnd = 300L });
        var fromId = from.GetProperty("id").GetGuid();
        var toId = to.GetProperty("id").GetGuid();
        var created = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/internal-transfers/manual", new
        {
            requestId = Guid.NewGuid(), fromWalletId = fromId, toWalletId = toId,
            amountVnd = 200L, occurredAt = clock.GetUtcNow().AddMinutes(-1)
        });
        var transferId = created.GetProperty("transferId").GetGuid();
        var entries = (await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions"))!;
        var legs = entries.Where(x => x.TransferId == transferId).ToArray();
        Assert.Equal(2, legs.Length);
        using var singleLeg = await http.DeleteAsync($"/api/v1/ledger/transactions/{legs[0].Id}");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, singleLeg.StatusCode);

        var path = $"/api/v1/ledger/internal-transfers/{transferId}";
        using var deleted = await http.DeleteAsync(path);
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        using var retry = await http.DeleteAsync(path);
        Assert.Equal(HttpStatusCode.NoContent, retry.StatusCode);
        entries = (await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions"))!;
        Assert.DoesNotContain(entries, x => x.TransferId == transferId);
        var balances = (await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets"))!;
        Assert.Equal(1_000L, balances.Single(x => x.Id == fromId).BalanceVnd);
        Assert.Equal(300L, balances.Single(x => x.Id == toId).BalanceVnd);

        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();
        var stored = await db.Entries.IgnoreQueryFilters()
            .Where(x => x.UserId == userId && x.TransferId == transferId).ToListAsync();
        Assert.Equal(2, stored.Count);
        Assert.All(stored, leg => Assert.True(leg.IsDeleted));

        using var missing = await http.DeleteAsync($"/api/v1/ledger/internal-transfers/{Guid.NewGuid()}");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, missing.StatusCode);
        var problem = await missing.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Không tìm thấy khoản chuyển nội bộ.", problem.GetProperty("detail").GetString());
    }

    /// <summary>Verifies reversal is rejected if the recipient spent the money or either wallet is archived.</summary>
    [PostgresFact]
    public async Task DeleteManualTransfer_RejectsNegativeBalanceAndArchivedWallet()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("delete-transfer-guard@example.com", "Transfer Guard");
        await using var _ = factory;
        using var http = client;
        await using var scope = services.CreateAsyncScope();
        var walletService = scope.ServiceProvider.GetRequiredService<WalletService>();
        var ledger = scope.ServiceProvider.GetRequiredService<LedgerService>();
        var transfers = scope.ServiceProvider.GetRequiredService<LedgerTransfers>();
        var from = await walletService.CreateWalletAsync(userId, "Ví chuyển", 1_000L, default);
        var to = await walletService.CreateWalletAsync(userId, "Ví nhận", 300L, default);
        var purpose = await walletService.CreatePurposeAsync(userId, "Sinh hoạt", default);
        var now = clock.GetUtcNow().AddMinutes(-1);
        var transferId = await transfers.TransferManualAsync(userId, Guid.NewGuid(), from.Id, to.Id, 200L, now, null);
        await ledger.RecordAsync(userId, Guid.NewGuid(), to.Id, purpose.Id, true, 400L, now, null);

        var path = $"/api/v1/ledger/internal-transfers/{transferId}";
        using var negative = await http.DeleteAsync(path);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, negative.StatusCode);
        var problem = await negative.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Số dư sau giao dịch không hợp lệ.", problem.GetProperty("detail").GetString());
        var balances = (await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets"))!;
        Assert.Equal(800L, balances.Single(x => x.Id == from.Id).BalanceVnd);
        Assert.Equal(100L, balances.Single(x => x.Id == to.Id).BalanceVnd);

        await ledger.RecordAsync(userId, Guid.NewGuid(), to.Id, null, false, 100L, now, null);
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/ledger/source-wallets/{from.Id}/archive", new { });
        using var archived = await http.DeleteAsync(path);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, archived.StatusCode);
        problem = await archived.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Chỉ xóa được khoản chuyển nội bộ giữa hai ví thủ công đang sử dụng.", problem.GetProperty("detail").GetString());
        var entries = (await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions"))!;
        Assert.Equal(2, entries.Count(x => x.TransferId == transferId));
    }

    /// <summary>Verifies NFR-07 200/day manual transaction ceiling across manual transfers (2), counterparts (1), soft-deletes and bank pairs (0).</summary>
    /// <returns>A task that completes after verifying daily manual entry quota rules.</returns>
    [PostgresFact]
    public async Task DailyManualQuota_Counts2ForTransfer_1ForCounterpart_0ForBankPair_AndDoesNotRefundOnDelete()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("daily-quota@example.com", "Daily Quota");
        await using var _ = factory;
        using var http = client;

        var now = clock.GetUtcNow();
        Guid cashAId;
        Guid cashBId;
        Guid purposeId;
        Guid bankAEntryId;
        Guid bankBOutId;
        Guid bankBInId;

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();

            cashAId = (await wallets.CreateWalletAsync(userId, "Tiền mặt A", 5_000_000, default)).Id;
            cashBId = (await wallets.CreateWalletAsync(userId, "Tiền mặt B", 1_000_000, default)).Id;
            purposeId = (await wallets.CreatePurposeAsync(userId, "Sinh hoạt", default)).Id;

            await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-q1", "Bank A", 2_000_000, now.AddHours(-1)));
            await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-q2", "Bank B", 2_000_000, now.AddHours(-1)));
            var afterLink = clock.GetUtcNow();
            await Task.Delay(25);
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-counterpart", "acc-q1", 50_000, true, 1_950_000, afterLink.AddMilliseconds(5), "Rút ATM"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-pair-out", "acc-q1", 80_000, true, 1_870_000, afterLink.AddMilliseconds(10), "Chuyển sang Bank B"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-pair-in", "acc-q2", 80_000, false, 2_080_000, afterLink.AddMilliseconds(15), "Nhận từ Bank A"));

            var seeded = Enumerable.Range(1, 197).Select(index =>
            {
                var entry = new LedgerEntry(1_000, now.AddMinutes(-10), $"Seed {index}")
                {
                    Id = Guid.NewGuid(),
                    UserId = userId,
                    SourceWalletId = cashAId,
                    IsExpense = false,
                    CreatedAt = now,
                    RequestId = Guid.NewGuid()
                };
                entry.RecordManualClassification(null, null);
                return entry;
            });
            await db.Entries.AddRangeAsync(seeded);
            await db.SaveChangesAsync();

            var synced = await db.Entries.AsNoTracking().Where(x => x.UserId == userId && x.ProviderEventId != null).ToListAsync();
            bankAEntryId = synced.Single(x => x.ProviderEventId == "evt-counterpart").Id;
            bankBOutId = synced.Single(x => x.ProviderEventId == "evt-pair-out").Id;
            bankBInId = synced.Single(x => x.ProviderEventId == "evt-pair-in").Id;
        }

        // 197 + 2 (manual transfer) = 199/200 succeeds
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/internal-transfers/manual", new
        {
            requestId = Guid.NewGuid(),
            fromWalletId = cashAId,
            toWalletId = cashBId,
            amountVnd = 100_000L,
            occurredAt = now.AddMinutes(-1),
            note = "Chuyển nội bộ hợp lệ ở mốc 199/200"
        });

        // 199 + 2 = 201 > 200 -> second manual transfer must fail atomically without moving balances
        using (var rejectedTransfer = await http.PostAsJsonAsync("/api/v1/ledger/internal-transfers/manual", new
        {
            requestId = Guid.NewGuid(),
            fromWalletId = cashAId,
            toWalletId = cashBId,
            amountVnd = 100_000L,
            occurredAt = now.AddMinutes(-1),
            note = "Chuyển nội bộ vượt trần 201"
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejectedTransfer.StatusCode);
            var problem = await rejectedTransfer.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Contains("200 giao dịch thủ công", problem.GetProperty("detail").GetString());
        }

        // 199 + 1 (manual counterpart for synced bank entry) = 200/200 succeeds
        var counterpart = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/internal-transfers/manual-counterpart", new
        {
            linkedEntryId = bankAEntryId,
            manualWalletId = cashBId
        });

        // Soft-deleting an earlier manual income must NOT refund daily quota
        var entries = await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions?limit=200");
        var deletableManual = entries!.First(x => x.ProviderEventId is null && x.TransferId is null);
        using (var deleted = await http.DeleteAsync($"/api/v1/ledger/transactions/{deletableManual.Id}"))
        {
            Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        }

        using (var rejected201st = await http.PostAsJsonAsync("/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = cashAId,
            purposeWalletId = purposeId,
            isExpense = true,
            amountVnd = 5_000L,
            occurredAt = now.AddMinutes(-1),
            note = "Bị chặn ở 200/200 dù đã xóa mềm"
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected201st.StatusCode);
        }

        // Pairing two already-synced bank entries creates 0 manual rows -> succeeds even at 200/200!
        using var pairResponse = await http.PostAsJsonAsync("/api/v1/ledger/internal-transfers/pair", new
        {
            outgoingId = bankBOutId,
            incomingId = bankBInId
        });
        Assert.Equal(HttpStatusCode.OK, pairResponse.StatusCode);
        var pair = await pairResponse.Content.ReadFromJsonAsync<JsonElement>();
        foreach (var syncedTransfer in new[] { counterpart, pair })
        {
            var transferId = syncedTransfer.GetProperty("transferId").GetGuid();
            using var rejectedDelete = await http.DeleteAsync($"/api/v1/ledger/internal-transfers/{transferId}");
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejectedDelete.StatusCode);
            var problem = await rejectedDelete.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("Chỉ xóa được khoản chuyển nội bộ giữa hai ví thủ công đang sử dụng.", problem.GetProperty("detail").GetString());
        }
    }

    /// <summary>Verifies FR-2-08 bank movement one-way classification, goal assignment without double-deduction, and FR-3-08 wallet-scoped reports.</summary>
    /// <returns>A task that completes after verifying bank classification and report endpoints.</returns>
    [PostgresFact]
    public async Task BankClassificationAndScopedReport_IncludesPendingInCashflow_PreventsReclassification_AndFiltersByWallet()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("report-classify@example.com", "Report Classify");
        await using var _ = factory;
        using var http = client;

        var now = clock.GetUtcNow();
        var today = BusinessCalendar.Today(clock);
        var startOn = today.AddDays(-1).ToString("yyyy-MM-dd");
        var endOn = today.AddDays(1).ToString("yyyy-MM-dd");

        Guid cashId;
        Guid linkedId;
        Guid foodId;
        Guid travelId;
        Guid goalId;
        Guid syncedFoodEntryId;
        Guid syncedGoalEntryId;

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();

            cashId = (await wallets.CreateWalletAsync(userId, "Tiền mặt", 1_000_000, default)).Id;
            foodId = (await wallets.CreatePurposeAsync(userId, "Ăn uống", default)).Id;
            travelId = (await wallets.CreatePurposeAsync(userId, "Đi lại", default)).Id;
            linkedId = (await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-rpt", "VCB", 2_000_000, now.AddHours(-1)))).Id;
            var afterLink = clock.GetUtcNow();
            await Task.Delay(25);

            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-food", "acc-rpt", 120_000, true, 1_880_000, afterLink.AddMilliseconds(5), "Quán cơm"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-goal", "acc-rpt", 350_000, true, 1_530_000, afterLink.AddMilliseconds(10), "Mua phụ kiện"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-pending-in", "acc-rpt", 500_000, false, 2_030_000, afterLink.AddMilliseconds(15), "Tiền về chờ phân loại"));

            var synced = await db.Entries.AsNoTracking().Where(x => x.UserId == userId).ToListAsync();
            syncedFoodEntryId = synced.Single(x => x.ProviderEventId == "evt-food").Id;
            syncedGoalEntryId = synced.Single(x => x.ProviderEventId == "evt-goal").Id;
        }

        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = cashId,
            purposeWalletId = foodId,
            isExpense = true,
            amountVnd = 80_000L,
            occurredAt = now.AddMinutes(-2),
            note = "Chi tiền mặt"
        });

        var goal = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/goals", new { name = "Tai nghe", targetVnd = 500_000L });
        goalId = goal.GetProperty("id").GetGuid();
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/planning/goals/{goalId}/savings", new { requestId = Guid.NewGuid(), amountVnd = 200_000L });

        // Invalid range startOn >= endOnExclusive must return 422 UnprocessableEntity
        using (var invalidReport = await http.GetAsync($"/api/v1/ledger/report?startOn={endOn}&endOnExclusive={startOn}"))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, invalidReport.StatusCode);
        }

        // Before classification: unclassified bank movements are included in total cashflow (FR-2-08)
        var initialGroups = await http.GetFromJsonAsync<SpendingGroup[]>($"/api/v1/ledger/report?startOn={startOn}&endOnExclusive={endOn}");
        Assert.Equal(500_000L, initialGroups!.Where(g => !g.IsExpense).Sum(g => g.TotalVnd));
        Assert.Equal(120_000L + 350_000L + 80_000L, initialGroups!.Where(g => g.IsExpense).Sum(g => g.TotalVnd));

        // Scoped by cashId must ONLY return the 80,000 cash expense (verifies LedgerEndpoints query binding fix!)
        var cashOnlyGroups = await http.GetFromJsonAsync<SpendingGroup[]>(
            $"/api/v1/ledger/report?startOn={startOn}&endOnExclusive={endOn}&sourceWalletId={cashId}");
        var singleCashGroup = Assert.Single(cashOnlyGroups!);
        Assert.Equal(80_000L, singleCashGroup.TotalVnd);
        Assert.Equal(foodId, singleCashGroup.PurposeWalletId);

        // One-way classification: classifying into foodId succeeds, idempotent repeat succeeds, changing to travelId fails 422
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/ledger/transactions/{syncedFoodEntryId}/classification", new { purposeWalletId = foodId });
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/ledger/transactions/{syncedFoodEntryId}/classification", new { purposeWalletId = foodId });
        using (var reclassifyAttempt = await http.PutAsJsonAsync(
            $"/api/v1/ledger/transactions/{syncedFoodEntryId}/classification",
            new { purposeWalletId = travelId }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, reclassifyAttempt.StatusCode);
        }

        // Assign synced 350,000 expense to goal with 200,000 saved -> fromSaved=200k, topup=150k, linked wallet balance unchanged at 2,030,000!
        var assignedGoalSplit = await SendJsonAsync(
            http,
            HttpMethod.Put,
            $"/api/v1/planning/goals/{goalId}/linked-expenses/{syncedGoalEntryId}",
            new { });
        Assert.Equal(200_000L, assignedGoalSplit.GetProperty("fromSavedVnd").GetInt64());
        Assert.Equal(150_000L, assignedGoalSplit.GetProperty("topupVnd").GetInt64());

        var walletsAfter = await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets");
        Assert.Equal(2_030_000L, walletsAfter!.Single(w => w.Id == linkedId).BalanceVnd);

        var purposeFilteredGroups = await http.GetFromJsonAsync<SpendingGroup[]>(
            $"/api/v1/ledger/report?startOn={startOn}&endOnExclusive={endOn}&purposeWalletId={foodId}");
        Assert.Equal(200_000L, Assert.Single(purposeFilteredGroups!).TotalVnd);

        // Issue #119 - TC-057, TC-080: U307 rule 3 (linked X <= R) consumes saved funds without debiting the bank twice.
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/planning/goals/{goalId}/savings",
            new { requestId = Guid.NewGuid(), amountVnd = 200_000 });
        Guid savedExpenseId;
        await using (var scope = services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<BankSynchronization>().ApplyMovementAsync("xepay",
                new BankMovement("evt-within-saved", "acc-rpt", 100_000, true, 1_930_000, clock.GetUtcNow(), "Within savings"));
            savedExpenseId = (await scope.ServiceProvider.GetRequiredService<LedgerDbContext>().Entries
                .SingleAsync(e => e.UserId == userId && e.ProviderEventId == "evt-within-saved")).Id;
        }
        var withinSaved = await SendJsonAsync(http, HttpMethod.Put,
            $"/api/v1/planning/goals/{goalId}/linked-expenses/{savedExpenseId}", new { });
        Assert.Equal(100_000, withinSaved.GetProperty("fromSavedVnd").GetInt64());
        Assert.Equal(0, withinSaved.GetProperty("topupVnd").GetInt64());
        var afterAssignment = (await http.GetFromJsonAsync<GoalSummary[]>("/api/v1/planning/goals"))!.Single(g => g.Id == goalId);
        Assert.Equal(100_000, afterAssignment.SavedVnd);
        Assert.Equal(450_000, afterAssignment.SpentVnd);
        Assert.Equal(1_930_000, (await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets"))!
            .Single(w => w.Id == linkedId).BalanceVnd);
    }

    /// <summary>Verifies FR-4-04 &amp; FR-4-06 recurring occurrence confirmation with synced entries, goal assignment and transfer-pairing lock.</summary>
    /// <returns>A task that completes after verifying recurring reconciliation invariants.</returns>
    [PostgresFact]
    public async Task RecurringReconciliation_AssignsGoalOnConfirm_BlocksTransferPairingUntilUndone_AndRejectsInvalidMatches()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("recurring-rec@example.com", "Recurring Reconciliation");
        await using var _ = factory;
        using var http = client;

        var now = clock.GetUtcNow();
        var today = BusinessCalendar.Today(clock);
        Guid manualWalletId;
        Guid syncedExpense1Id;
        Guid syncedExpense2Id;
        Guid syncedIncomeId;

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();

            manualWalletId = (await wallets.CreateWalletAsync(userId, "Ví tiền mặt", 2_000_000, default)).Id;
            await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-rec", "ACB", 5_000_000, now.AddHours(-1)));
            var afterLink = clock.GetUtcNow();
            await Task.Delay(25);
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-rec-exp-1", "acc-rec", 300_000, true, 4_700_000, afterLink.AddMilliseconds(5), "Đóng học phí kỳ này"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-rec-exp-2", "acc-rec", 150_000, true, 4_550_000, afterLink.AddMilliseconds(10), "Tiền điện"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-rec-inc-1", "acc-rec", 300_000, false, 4_850_000, afterLink.AddMilliseconds(15), "Hoàn tiền"));

            var synced = await db.Entries.AsNoTracking().Where(x => x.UserId == userId).ToListAsync();
            syncedExpense1Id = synced.Single(x => x.ProviderEventId == "evt-rec-exp-1").Id;
            syncedExpense2Id = synced.Single(x => x.ProviderEventId == "evt-rec-exp-2").Id;
            syncedIncomeId = synced.Single(x => x.ProviderEventId == "evt-rec-inc-1").Id;
        }

        var goal = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/goals", new { name = "Quỹ học phí", targetVnd = 600_000L });
        var goalId = goal.GetProperty("id").GetGuid();
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/planning/goals/{goalId}/savings", new { requestId = Guid.NewGuid(), amountVnd = 400_000L });

        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Học phí tháng",
            expectedAmountVnd = 300_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today,
            requiredGoalId = goalId
        });
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Hóa đơn điện",
            expectedAmountVnd = 150_000L,
            isExpense = true,
            frequency = "monthly",
            firstDueOn = today
        });

        using (var gen = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, gen.StatusCode);
        }

        var occurrences = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        var tuitionOccId = occurrences!.Single(o => o.GetProperty("name").GetString() == "Học phí tháng").GetProperty("id").GetGuid();
        var powerOccId = occurrences!.Single(o => o.GetProperty("name").GetString() == "Hóa đơn điện").GetProperty("id").GetGuid();

        // Rejects confirming an expense occurrence against an income movement
        using (var wrongDirection = await http.PutAsJsonAsync(
            $"/api/v1/recurring/occurrences/{powerOccId}/confirmation",
            new { transactionId = syncedIncomeId }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, wrongDirection.StatusCode);
        }

        // Confirming tuition occurrence with assignGoalId atomically classifies synced entry to goal and deducts SavedVnd
        var confirmedTuition = await SendJsonAsync(
            http,
            HttpMethod.Put,
            $"/api/v1/recurring/occurrences/{tuitionOccId}/confirmation",
            new { transactionId = syncedExpense1Id, assignGoalId = goalId });
        Assert.Equal(syncedExpense1Id, confirmedTuition.GetProperty("transactionId").GetGuid());

        var goalsAfter = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/goals");
        Assert.Equal(100_000L, Assert.Single(goalsAfter!).GetProperty("savedVnd").GetInt64());

        // Rejects reusing the same transaction on a second occurrence
        using (var duplicateTxUse = await http.PutAsJsonAsync(
            $"/api/v1/recurring/occurrences/{powerOccId}/confirmation",
            new { transactionId = syncedExpense1Id }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, duplicateTxUse.StatusCode);
        }

        // Confirm power occurrence with unclassified syncedExpense2Id -> blocks pairing as internal transfer until undone (FR-2-08 / FR-4-06)!
        await SendJsonAsync(
            http,
            HttpMethod.Put,
            $"/api/v1/recurring/occurrences/{powerOccId}/confirmation",
            new { transactionId = syncedExpense2Id });

        using (var blockedCounterpart = await http.PostAsJsonAsync("/api/v1/ledger/internal-transfers/manual-counterpart", new
        {
            linkedEntryId = syncedExpense2Id,
            manualWalletId
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, blockedCounterpart.StatusCode);
            var problem = await blockedCounterpart.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Contains("Hủy xác nhận kỳ", problem.GetProperty("detail").GetString());
        }

        using (var undo = await http.DeleteAsync($"/api/v1/recurring/occurrences/{powerOccId}/confirmation"))
        {
            Assert.Equal(HttpStatusCode.NoContent, undo.StatusCode);
        }

        using var allowedAfterUndo = await http.PostAsJsonAsync("/api/v1/ledger/internal-transfers/manual-counterpart", new
        {
            linkedEntryId = syncedExpense2Id,
            manualWalletId
        });
        Assert.Equal(HttpStatusCode.OK, allowedAfterUndo.StatusCode);
    }

    /// <summary>Verifies THUC-BUG-02: GoalClosedEvent cleanup, dropping closed required goal on due occurrence, atomic classify-and-confirm, and idempotent confirmation guard.</summary>
    /// <returns>A task that completes after verifying closed-goal override and atomic purpose/income classification on occurrences.</returns>
    [PostgresFact]
    public async Task OccurrenceConfirmation_HandlesClosedGoalOverrideOnDueOccurrence_AndSupportsAtomicPurposeClassification()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("recurring-bug02@example.com", "Recurring Bug02");
        await using var _ = factory;
        using var http = client;

        var now = clock.GetUtcNow();
        var today = BusinessCalendar.Today(clock);
        Guid activePurposeId;
        Guid pausedPurposeId;
        Guid syncedExpenseId;
        Guid syncedOtherExpenseId;
        Guid syncedIncomeId;

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();

            activePurposeId = (await wallets.CreatePurposeAsync(userId, "Sinh hoạt", default)).Id;
            pausedPurposeId = (await wallets.CreatePurposeAsync(userId, "Tạm ngưng", default)).Id;
            await wallets.UpdatePurposeAsync(userId, pausedPurposeId, null, false, null, null, default);

            await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-bug02", "Techcombank", 5_000_000, now.AddHours(-1)));
            var afterLink = clock.GetUtcNow();
            await Task.Delay(25);
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-b02-exp1", "acc-bug02", 250_000, true, 4_750_000, afterLink.AddMilliseconds(5), "Trả góp kỳ hạn"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-b02-exp2", "acc-bug02", 250_000, true, 4_500_000, afterLink.AddMilliseconds(10), "Giao dịch phụ"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-b02-inc1", "acc-bug02", 800_000, false, 5_300_000, afterLink.AddMilliseconds(15), "Tiền thưởng định kỳ"));

            var synced = await db.Entries.AsNoTracking().Where(x => x.UserId == userId).ToListAsync();
            syncedExpenseId = synced.Single(x => x.ProviderEventId == "evt-b02-exp1").Id;
            syncedOtherExpenseId = synced.Single(x => x.ProviderEventId == "evt-b02-exp2").Id;
            syncedIncomeId = synced.Single(x => x.ProviderEventId == "evt-b02-inc1").Id;
        }

        var goal = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/goals", new { name = "Mua máy tính", targetVnd = 1_000_000L });
        var goalId = goal.GetProperty("id").GetGuid();
        var goal2 = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/goals", new { name = "Quỹ dự phòng", targetVnd = 500_000L });
        var goal2Id = goal2.GetProperty("id").GetGuid();

        // Weekly schedule starting today produces both a due occurrence (today) and a future occurrence (today + 7)
        var createdGoalSchedule = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Góp quỹ máy tính",
            expectedAmountVnd = 250_000L,
            isExpense = true,
            frequency = "weekly",
            firstDueOn = today,
            requiredGoalId = goalId
        });
        var goalScheduleId = createdGoalSchedule.GetProperty("id").GetGuid();

        var createdIncomeSchedule = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Phụ cấp định kỳ",
            expectedAmountVnd = 800_000L,
            isExpense = false,
            frequency = "monthly",
            firstDueOn = today
        });
        var incomeScheduleId = createdIncomeSchedule.GetProperty("id").GetGuid();

        using (var gen = await http.PostAsync("/api/v1/recurring/occurrences/generate", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, gen.StatusCode);
        }

        var initialOccs = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        var dueGoalOccId = initialOccs!
            .Single(o => o.GetProperty("scheduleId").GetGuid() == goalScheduleId && DateOnly.Parse(o.GetProperty("dueOn").GetString()!) == today)
            .GetProperty("id").GetGuid();
        var futureGoalOccId = initialOccs!
            .Single(o => o.GetProperty("scheduleId").GetGuid() == goalScheduleId && DateOnly.Parse(o.GetProperty("dueOn").GetString()!) == today.AddDays(7))
            .GetProperty("id").GetGuid();
        var incomeOccId = initialOccs!
            .Single(o => o.GetProperty("scheduleId").GetGuid() == incomeScheduleId)
            .GetProperty("id").GetGuid();

        // While goal is active, DELETE .../required-goal is rejected with 422
        using (var activeDrop = await http.DeleteAsync($"/api/v1/recurring/occurrences/{dueGoalOccId}/required-goal"))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, activeDrop.StatusCode);
            var problem = await activeDrop.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("Mục tiêu của kỳ vẫn đang hoạt động.", problem.GetProperty("detail").GetString());
        }

        // Closing goal publishes GoalClosedEvent -> clears Schedule.RequiredGoalId and future pending occurrence RequiredGoalId, keeping due occurrence until overridden
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/planning/goals/{goalId}/close", new { completed = false });

        // BUG-09 (#118) — Issue #119
        var schedulesAfterClose = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/schedules");
        Assert.Equal(
            JsonValueKind.Null,
            schedulesAfterClose!.Single(s => s.GetProperty("id").GetGuid() == goalScheduleId).GetProperty("requiredGoalId").ValueKind);

        var occsAfterClose = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/recurring/occurrences");
        Assert.Equal(
            JsonValueKind.Null,
            occsAfterClose!.Single(o => o.GetProperty("id").GetGuid() == futureGoalOccId).GetProperty("requiredGoalId").ValueKind);
        Assert.Equal(
            goalId,
            occsAfterClose!.Single(o => o.GetProperty("id").GetGuid() == dueGoalOccId).GetProperty("requiredGoalId").GetGuid());

        // Drop closed required goal on the due occurrence -> 200 OK with requiredGoalId == null
        using (var dropResp = await http.DeleteAsync($"/api/v1/recurring/occurrences/{dueGoalOccId}/required-goal"))
        {
            Assert.Equal(HttpStatusCode.OK, dropResp.StatusCode);
            var droppedOcc = await dropResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(JsonValueKind.Null, droppedOcc.GetProperty("requiredGoalId").ValueKind);
        }

        // Atomic classify-and-confirm rejects paused purpose (422), then succeeds with active purpose (200)
        using (var pausedClassify = await http.PostAsJsonAsync(
                   $"/api/v1/recurring/occurrences/{dueGoalOccId}/classify-and-confirm",
                   new { transactionId = syncedExpenseId, purposeWalletId = pausedPurposeId }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, pausedClassify.StatusCode);
            var problem = await pausedClassify.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("Chọn ví mục đích đang hoạt động.", problem.GetProperty("detail").GetString());
        }

        var classifiedConfirm = await SendJsonAsync(
            http,
            HttpMethod.Post,
            $"/api/v1/recurring/occurrences/{dueGoalOccId}/classify-and-confirm",
            new { transactionId = syncedExpenseId, purposeWalletId = activePurposeId });
        Assert.Equal(syncedExpenseId, classifiedConfirm.GetProperty("transactionId").GetGuid());

        // Atomic income classify-and-confirm with purposeWalletId = null classifies income and confirms occurrence
        var incomeConfirm = await SendJsonAsync(
            http,
            HttpMethod.Post,
            $"/api/v1/recurring/occurrences/{incomeOccId}/classify-and-confirm",
            new { transactionId = syncedIncomeId, purposeWalletId = (Guid?)null });
        Assert.Equal(syncedIncomeId, incomeConfirm.GetProperty("transactionId").GetGuid());

        // Calling PUT .../confirmation on already-confirmed dueGoalOccId with same transactionId returns 200 idempotently BEFORE mutating goal2; different transactionId rejects 422 BEFORE mutating syncedOtherExpenseId
        var idempotentRepeat = await SendJsonAsync(
            http,
            HttpMethod.Put,
            $"/api/v1/recurring/occurrences/{dueGoalOccId}/confirmation",
            new { transactionId = syncedExpenseId, assignGoalId = goal2Id });
        Assert.Equal(syncedExpenseId, idempotentRepeat.GetProperty("transactionId").GetGuid());

        using (var conflictingConfirm = await http.PutAsJsonAsync(
                   $"/api/v1/recurring/occurrences/{dueGoalOccId}/confirmation",
                   new { transactionId = syncedOtherExpenseId, assignGoalId = goal2Id }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, conflictingConfirm.StatusCode);
        }

        var entriesAfter = await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions?limit=50");
        var classifiedExpense = entriesAfter!.Single(e => e.Id == syncedExpenseId);
        Assert.True(classifiedExpense.IsClassified);
        Assert.Equal(activePurposeId, classifiedExpense.PurposeWalletId);
        Assert.Null(classifiedExpense.GoalId);

        var untouchedOther = entriesAfter!.Single(e => e.Id == syncedOtherExpenseId);
        Assert.False(untouchedOther.IsClassified);
        Assert.Null(untouchedOther.GoalId);

        var goalsAfter = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/planning/goals");
        Assert.Equal(0L, goalsAfter!.Single(g => g.GetProperty("id").GetGuid() == goal2Id).GetProperty("spentVnd").GetInt64());
    }

    /// <summary>Verifies FR-3-01 BudgetPlanProcessor priority ordering, paused-purpose skip, goal remaining-need cap, partial grant and shortfall notification.</summary>
    /// <returns>A task that completes after verifying automatic start-of-period budget grants.</returns>
    [PostgresFact]
    public async Task StartOfPeriodAutoProcessor_GrantsByPriority_SkipsPausedPurpose_CapsGoalNeed_AndPublishesShortfall()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("auto-plan@example.com", "Auto Plan");
        await using var _ = factory;
        using var http = client;

        var today = BusinessCalendar.Today(clock);

        // Total confirmed balance = 850,000; 200,000 will be pre-saved in goal -> initial unallocated = 650,000
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new { name = "Lương chính", openingBalanceVnd = 850_000L });
        var food = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Ăn uống" });
        var paused = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Giải trí tạm ngưng" });
        var travel = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Đi lại" });

        var foodId = food.GetProperty("id").GetGuid();
        var pausedId = paused.GetProperty("id").GetGuid();
        var travelId = travel.GetProperty("id").GetGuid();

        var goal = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/goals", new { name = "Máy đọc sách", targetVnd = 300_000L });
        var goalId = goal.GetProperty("id").GetGuid();
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/planning/goals/{goalId}/savings", new { requestId = Guid.NewGuid(), amountVnd = 200_000L });

        var planPayload = new
        {
            cadence = "month",
            effectiveFrom = today.ToString("yyyy-MM-dd"),
            items = new object[]
            {
                new { targetType = "purpose", targetId = foodId, amount = 400_000L, auto = true, priority = 1 },
                new { targetType = "purpose", targetId = pausedId, amount = 500_000L, auto = true, priority = 2 },
                new { targetType = "goal", targetId = goalId, amount = 250_000L, auto = true, priority = 3 },
                new { targetType = "purpose", targetId = travelId, amount = 300_000L, auto = true, priority = 4 }
            }
        };

        await SendJsonAsync(http, HttpMethod.Put, "/api/v1/planning/plan", planPayload);

        // R2-BE-08 (#136): retain the saved paused rule while the start-of-period processor skips it.
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{pausedId}/status", new { isActive = false });
        using (var saveInactiveTarget = await http.PutAsJsonAsync("/api/v1/planning/plan", planPayload))
        {
            Assert.Equal(HttpStatusCode.OK, saveInactiveTarget.StatusCode);
        }
        var newPaused = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "New paused" });
        var newPausedId = newPaused.GetProperty("id").GetGuid();
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{newPausedId}/status", new { isActive = false });
        using (var addInactiveTarget = await http.PutAsJsonAsync("/api/v1/planning/plan", new
        {
            planPayload.cadence,
            planPayload.effectiveFrom,
            items = planPayload.items.Append(new { targetType = "purpose", targetId = newPausedId, amount = 1L, auto = true, priority = 5 })
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, addInactiveTarget.StatusCode);
        }

        var processed = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/periods/process", new { });
        var periodId = processed.GetProperty("period").GetProperty("id").GetGuid();

        // Re-running process in the same period must be 100% idempotent
        var reprocessed = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/periods/process", new { });
        Assert.Equal(periodId, reprocessed.GetProperty("period").GetProperty("id").GetGuid());

        var grants = await http.GetFromJsonAsync<JsonElement[]>($"/api/v1/planning/periods/{periodId}/automatic-grants");
        Assert.Equal(3, grants!.Length); // Paused purpose was skipped!

        var foodGrant = grants.Single(g => g.GetProperty("targetId").GetGuid() == foodId);
        Assert.Equal(400_000L, foodGrant.GetProperty("grantedVnd").GetInt64());

        var goalGrant = grants.Single(g => g.GetProperty("targetId").GetGuid() == goalId);
        Assert.Equal(100_000L, goalGrant.GetProperty("plannedVnd").GetInt64()); // Capped at remaining need (300k - 200k)
        Assert.Equal(100_000L, goalGrant.GetProperty("grantedVnd").GetInt64());

        var travelGrant = grants.Single(g => g.GetProperty("targetId").GetGuid() == travelId);
        Assert.Equal(300_000L, travelGrant.GetProperty("plannedVnd").GetInt64());
        Assert.Equal(150_000L, travelGrant.GetProperty("grantedVnd").GetInt64()); // Partial grant of remaining 150k!

        var notifications = await http.GetFromJsonAsync<JsonElement[]>("/api/v1/notifications");
        Assert.Contains(notifications!, n => n.GetProperty("kind").GetString() == "allocation-shortfall");
    }

    /// <summary>Verifies Identity &amp; Moderation HTTP boundaries: per-session revocation, RBAC 403, tenant isolation and immediate Mod lock revocation.</summary>
    /// <returns>A task that completes after verifying session and moderation HTTP security invariants.</returns>
    [PostgresFact]
    public async Task IdentityAndModerationHttpPipeline_RevokesTargetSession_EnforcesRoleIsolation_AndLocksUserImmediately()
    {
        const string password = "PumoTest!2026";
        var userAId = await RegisterVerifiedUserAsync("alice-sec@example.com", "Alice", password);
        await RegisterVerifiedUserAsync("bob-sec@example.com", "Bob", password);

        const string modEmail = "mod-sec@pumo.vn";
        await using (var scope = services.CreateAsyncScope())
        {
            var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
            await moderation.EnsureBootstrapModeratorAsync(modEmail, password, "Moderator", default);
        }

        await using var factory = CreateApiFactory();
        using var aliceDesktop = factory.CreateClient();
        using var alicePhone = factory.CreateClient();
        using var bobClient = factory.CreateClient();
        using var modClient = factory.CreateClient();

        aliceDesktop.DefaultRequestHeaders.Add("X-Pumo-Device", "device-alice-desktop");
        alicePhone.DefaultRequestHeaders.Add("X-Pumo-Device", "device-alice-phone");

        await LoginApiClientAsync(aliceDesktop, "alice-sec@example.com", password);
        await LoginApiClientAsync(alicePhone, "alice-sec@example.com", password);
        await LoginApiClientAsync(bobClient, "bob-sec@example.com", password);

        var modLogin = await SendJsonAsync(modClient, HttpMethod.Post, "/api/v1/identity/login", new
        {
            email = modEmail,
            password,
            moderator = true
        });
        modClient.DefaultRequestHeaders.Authorization = new("Bearer", modLogin.GetProperty("accessToken").GetString());

        // Normal user must receive 403 Forbidden on Moderator endpoints, and Mod must receive 403 on User ledger endpoints
        using (var userToMod = await aliceDesktop.GetAsync("/api/v1/mod/accounts"))
        {
            Assert.Equal(HttpStatusCode.Forbidden, userToMod.StatusCode);
        }

        using (var modToLedger = await modClient.GetAsync("/api/v1/ledger/source-wallets"))
        {
            Assert.Equal(HttpStatusCode.Forbidden, modToLedger.StatusCode);
        }

        var aliceWallet = await SendJsonAsync(aliceDesktop, HttpMethod.Post, "/api/v1/ledger/source-wallets", new
        {
            name = "Ví riêng của Alice",
            openingBalanceVnd = 500_000L
        });
        var aliceWalletId = aliceWallet.GetProperty("id").GetGuid();

        // Cross-tenant write attempt by Bob against Alice's wallet must fail without mutating Alice's wallet
        using (var crossTenantAttempt = await bobClient.PutAsJsonAsync(
            $"/api/v1/ledger/source-wallets/{aliceWalletId}",
            new { name = "Bob chiếm quyền" }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, crossTenantAttempt.StatusCode);
        }

        // Revoking Alice's phone session invalidates alicePhone JWT immediately while aliceDesktop stays valid
        var sessions = await aliceDesktop.GetFromJsonAsync<JsonElement[]>("/api/v1/identity/sessions");
        Assert.Equal(2, sessions!.Length);
        var phoneSessionId = sessions.Single(s => !s.GetProperty("isCurrent").GetBoolean()).GetProperty("id").GetGuid();

        using (var revokePhone = await aliceDesktop.DeleteAsync($"/api/v1/identity/sessions/{phoneSessionId}"))
        {
            Assert.Equal(HttpStatusCode.NoContent, revokePhone.StatusCode);
        }

        using (var revokedCall = await alicePhone.GetAsync("/api/v1/identity/profile"))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, revokedCall.StatusCode);
        }

        using (var activeCall = await aliceDesktop.GetAsync("/api/v1/identity/profile"))
        {
            Assert.Equal(HttpStatusCode.OK, activeCall.StatusCode);
        }

        // Moderator locking Alice immediately invalidates Alice's remaining active JWT and records audit log
        await SendJsonAsync(modClient, HttpMethod.Put, $"/api/v1/mod/accounts/{userAId}/lock", new
        {
            locked = true,
            reason = "Kiểm tra thu hồi phiên tức thì khi khóa tài khoản"
        });

        using (var afterLock = await aliceDesktop.GetAsync("/api/v1/ledger/source-wallets"))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, afterLock.StatusCode);
        }

        var history = await modClient.GetFromJsonAsync<JsonElement[]>("/api/v1/mod/history");
        var entry = Assert.Single(history!, h => h.GetProperty("reason").GetString() == "Kiểm tra thu hồi phiên tức thì khi khóa tài khoản");
        foreach (var field in new[] { "modName", "modEmail", "userName", "userEmail" })
            Assert.False(string.IsNullOrWhiteSpace(entry.GetProperty(field).GetString()));
    }

    /// <summary>Verifies Pumi AI user-intent safety over HTTP: clarifies ambiguous wallets instead of guessing, guards draft confirm/cancel idempotency and grounds comparisons on real PostgreSQL totals.</summary>
    /// <returns>A task that completes after verifying Pumi AI intent and data grounding over HTTP.</returns>
    [PostgresFact]
    public async Task PumiHttpIntentAndGrounding_ClarifiesAmbiguousWallet_PreventsDoubleOrCancelledConfirm_AndGroundsCompareOnPostgres()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("pumi-grounding@example.com", "Pumi Grounding");
        await using var _ = factory;
        using var http = client;

        var today = BusinessCalendar.Today(clock);
        var vcbSalary = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new
        {
            name = "Ví Vietcombank Lương",
            openingBalanceVnd = 3_000_000L
        });
        var vcbSavings = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new
        {
            name = "Ví Vietcombank Phụ",
            openingBalanceVnd = 1_000_000L
        });
        var food = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Ăn uống" });

        var vcbSalaryId = vcbSalary.GetProperty("id").GetGuid();
        var vcbSavingsId = vcbSavings.GetProperty("id").GetGuid();
        var foodId = food.GetProperty("id").GetGuid();

        // 1a. Ambiguous wallet balance query ("Vietcombank" matches two wallets): Pumi must clarify rather than guessing!
        var ambiguousBalanceReply = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/pumi/assistant/query", new
        {
            requestId = Guid.NewGuid(),
            text = "số dư ví Vietcombank là bao nhiêu?"
        });
        Assert.Equal("clarify", ambiguousBalanceReply.GetProperty("kind").GetString());
        Assert.Equal(2, ambiguousBalanceReply.GetProperty("clarify").GetProperty("candidateWallets").GetArrayLength());

        // 1b. Ambiguous wallet transaction ("Vietcombank" matches two wallets): Pumi leaves sourceWalletId null with candidateSourceWallets instead of silently deducting the wrong wallet!
        var ambiguousDraftReply = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/pumi/assistant/query", new
        {
            requestId = Guid.NewGuid(),
            text = "chi 85k ăn uống từ ví Vietcombank"
        });
        Assert.Equal("draft", ambiguousDraftReply.GetProperty("kind").GetString());
        var ambiguousDraft = ambiguousDraftReply.GetProperty("draft");
        Assert.Equal(JsonValueKind.Null, ambiguousDraft.GetProperty("sourceWalletId").ValueKind);
        Assert.Equal(2, ambiguousDraft.GetProperty("candidateSourceWallets").GetArrayLength());

        // 2. Explicit wallet creates pending draft WITHOUT changing source balance until user confirms
        var clearReply = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/pumi/assistant/query", new
        {
            requestId = Guid.NewGuid(),
            text = "chi 85k ăn uống từ Ví Vietcombank Lương"
        });
        Assert.Equal("draft", clearReply.GetProperty("kind").GetString());
        var draftId = clearReply.GetProperty("draft").GetProperty("id").GetGuid();

        var walletsBeforeConfirm = await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets");
        Assert.Equal(3_000_000L, walletsBeforeConfirm!.Single(w => w.Id == vcbSalaryId).BalanceVnd);

        var occurredAt = clock.GetUtcNow().AddMinutes(-2);
        var confirmPayload = new
        {
            sourceWalletId = vcbSalaryId,
            purposeWalletId = foodId,
            isExpense = true,
            amountVnd = 85_000L,
            occurredAt,
            note = "Ăn trưa văn phòng"
        };

        var firstConfirm = await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/pumi/drafts/{draftId}/confirmation", confirmPayload);
        var secondConfirm = await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/pumi/drafts/{draftId}/confirmation", confirmPayload);
        Assert.Equal(
            firstConfirm.GetProperty("transactionId").GetGuid(),
            secondConfirm.GetProperty("transactionId").GetGuid());

        var walletsAfterConfirm = await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets");
        Assert.Equal(3_000_000L - 85_000L, walletsAfterConfirm!.Single(w => w.Id == vcbSalaryId).BalanceVnd);
        Assert.Equal(1_000_000L, walletsAfterConfirm!.Single(w => w.Id == vcbSavingsId).BalanceVnd);

        // 3. Cancelled draft must reject subsequent confirmation without touching balances
        var cancelDraft = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/pumi/drafts/text", new
        {
            requestId = Guid.NewGuid(),
            text = "chi 50k ăn uống từ Ví Vietcombank Lương"
        });
        var cancelDraftId = cancelDraft.GetProperty("id").GetGuid();
        using (var cancelRes = await http.PostAsync($"/api/v1/pumi/drafts/{cancelDraftId}/cancel", null))
        {
            Assert.Equal(HttpStatusCode.NoContent, cancelRes.StatusCode);
        }

        using (var confirmCancelled = await http.PutAsJsonAsync(
            $"/api/v1/pumi/drafts/{cancelDraftId}/confirmation",
            confirmPayload with { amountVnd = 50_000L }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, confirmCancelled.StatusCode);
        }

        // 4. Internal transfer must NOT pollute Pumi's period comparison totals
        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/internal-transfers/manual", new
        {
            requestId = Guid.NewGuid(),
            fromWalletId = vcbSalaryId,
            toWalletId = vcbSavingsId,
            amountVnd = 500_000L,
            occurredAt = clock.GetUtcNow().AddMinutes(-1),
            note = "Chuyển nội bộ không được tính vào chi tiêu Pumi"
        });

        var compare = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/pumi/assistant/compare", new
        {
            requestId = Guid.NewGuid(),
            firstFrom = today.AddDays(-7).ToString("yyyy-MM-dd"),
            firstTo = today.AddDays(-2).ToString("yyyy-MM-dd"),
            secondFrom = today.AddDays(-1).ToString("yyyy-MM-dd"),
            secondTo = today.ToString("yyyy-MM-dd")
        });
        Assert.Contains("85.000", compare.GetProperty("message").GetString());
        Assert.DoesNotContain("585.000", compare.GetProperty("message").GetString());
    }

    /// <summary>Verifies that POST /api/v1/pumi/drafts/receipt returns 413 ProblemDetails for 5 MB + 1 byte without consuming quota.</summary>
    /// <returns>A task that completes after verifying receipt size boundaries.</returns>
    [PostgresFact]
    public async Task ReceiptUpload5MbPlusOneByteReturns413WithoutConsumingQuota()
    {
        var (factory, client, _) = await CreateAuthenticatedApiClientAsync("receipt-413@example.com", "Receipt 413");
        await using var _ = factory;
        using var http = client;

        await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets", new
        {
            name = "Tiền mặt",
            openingBalanceVnd = 500_000L
        });

        byte[] pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];
        var oversized = new byte[5_242_881];
        Array.Copy(pngHeader, oversized, pngHeader.Length);

        using var oversizedResp = await http.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", new
        {
            requestId = Guid.NewGuid(),
            mimeType = "image/png",
            image = Convert.ToBase64String(oversized)
        });
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, oversizedResp.StatusCode);
        Assert.Equal("application/problem+json", oversizedResp.Content.Headers.ContentType?.MediaType);
        var problem = await oversizedResp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Ảnh hóa đơn vượt quá 5 MB.", problem.GetProperty("detail").GetString());
        Assert.Equal(0, await http.GetFromJsonAsync<int>("/api/v1/pumi/usage/today"));

        var exactLimit = new byte[5_242_880];
        Array.Copy(pngHeader, exactLimit, pngHeader.Length);
        using var exactResp = await http.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", new
        {
            requestId = Guid.NewGuid(),
            mimeType = "image/png",
            image = Convert.ToBase64String(exactLimit)
        });
        Assert.NotEqual(HttpStatusCode.RequestEntityTooLarge, exactResp.StatusCode);
    }

    /// <summary>Verifies BUG-06 (#117): pairing never rewrites a classified synced entry or a pre-link manual entry (FR-2-07, FR-2-08).</summary>
    /// <returns>A task that completes after verifying both pairing guards return 422 without side effects.</returns>
    [PostgresFact]
    public async Task InternalTransferPairing_RejectsAlreadyClassifiedSyncEntryAndPreLinkManualEntry()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("pair-guards@example.com", "Pair Guards");
        await using var _ = factory;
        using var http = client;

        var now = clock.GetUtcNow();
        Guid cashId;
        Guid oldWalletId;
        Guid foodId;
        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            cashId = (await wallets.CreateWalletAsync(userId, "Tiền mặt", 1_000_000, default)).Id;
            oldWalletId = (await wallets.CreateWalletAsync(userId, "Ví sắp liên kết", 500_000, default)).Id;
            foodId = (await wallets.CreatePurposeAsync(userId, "Ăn uống", default)).Id;
        }

        // Manual incomes recorded before linking: one on a wallet that stays manual, one on a wallet that gets linked.
        var cashIncome = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = cashId, purposeWalletId = (Guid?)null, isExpense = false,
            amountVnd = 80_000L, occurredAt = now.AddMinutes(-3), note = "Nhận tiền mặt"
        });
        var preLinkIncome = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = oldWalletId, purposeWalletId = (Guid?)null, isExpense = false,
            amountVnd = 50_000L, occurredAt = now.AddMinutes(-3), note = "Thu trước khi liên kết"
        });

        Guid classifiedOutId;
        Guid unclassifiedOutId;
        await using (var scope = services.CreateAsyncScope())
        {
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();
            await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-old", "Bank Old", 550_000, now.AddMinutes(-1)),
                existingWalletId: oldWalletId, expectedBalance: 550_000);
            await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-pair", "Bank Pair", 2_000_000, now.AddMinutes(-1)));
            var afterLink = clock.GetUtcNow();
            await Task.Delay(25);
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-classified-out", "acc-pair", 80_000, true, 1_920_000, afterLink.AddMilliseconds(5), "Chuyển đi"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-open-out", "acc-pair", 50_000, true, 1_870_000, afterLink.AddMilliseconds(10), "Chuyển đi 2"));
            var synced = await db.Entries.AsNoTracking().Where(x => x.UserId == userId && x.ProviderEventId != null).ToListAsync();
            classifiedOutId = synced.Single(x => x.ProviderEventId == "evt-classified-out").Id;
            unclassifiedOutId = synced.Single(x => x.ProviderEventId == "evt-open-out").Id;
        }

        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/ledger/transactions/{classifiedOutId}/classification", new { purposeWalletId = foodId });

        // (a) A classified synced expense cannot be turned into a transfer, neither by pairing nor by a manual counterpart.
        using (var pairClassified = await http.PostAsJsonAsync("/api/v1/ledger/internal-transfers/pair", new
        {
            outgoingId = classifiedOutId,
            incomingId = cashIncome.GetProperty("id").GetGuid()
        }))
        {
            // BUG-06 (#117) — Issue #119
            Assert.Equal(HttpStatusCode.UnprocessableEntity, pairClassified.StatusCode);
        }

        using (var counterpartClassified = await http.PostAsJsonAsync("/api/v1/ledger/internal-transfers/manual-counterpart", new
        {
            linkedEntryId = classifiedOutId,
            manualWalletId = cashId
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, counterpartClassified.StatusCode);
        }

        // (b) A manual entry recorded before its wallet was linked is read-only history.
        using (var pairPreLink = await http.PostAsJsonAsync("/api/v1/ledger/internal-transfers/pair", new
        {
            outgoingId = unclassifiedOutId,
            incomingId = preLinkIncome.GetProperty("id").GetGuid()
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, pairPreLink.StatusCode);
        }

        var entries = await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions?limit=200");
        var classified = entries!.Single(x => x.Id == classifiedOutId);
        Assert.Equal(foodId, classified.PurposeWalletId);
        Assert.Null(classified.TransferId);
        Assert.Null(entries!.Single(x => x.Id == unclassifiedOutId).TransferId);
        var walletsAfter = await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets");
        Assert.Equal(1_080_000L, walletsAfter!.Single(w => w.Id == cashId).BalanceVnd);
    }

    /// <summary>Verifies BUG-16 (#117): manual writes reject future, pre-1900 and default timestamps, and a goal-expense edit can clear its note.</summary>
    /// <returns>A task that completes after verifying timestamp bounds on all four manual write paths.</returns>
    [PostgresFact]
    public async Task ManualTransactionsAndGoalExpenses_RejectFutureOrDefaultOccurredAt_AndAllowClearingGoalExpenseNote()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("occurred-at@example.com", "Occurred At");
        await using var _ = factory;
        using var http = client;

        var now = clock.GetUtcNow();
        Guid cashId;
        Guid secondCashId;
        Guid foodId;
        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            cashId = (await wallets.CreateWalletAsync(userId, "Tiền mặt", 1_000_000, default)).Id;
            secondCashId = (await wallets.CreateWalletAsync(userId, "Tiền mặt phụ", 100_000, default)).Id;
            foodId = (await wallets.CreatePurposeAsync(userId, "Ăn uống", default)).Id;
        }

        object Expense(DateTimeOffset occurredAt) => new
        {
            requestId = Guid.NewGuid(), sourceWalletId = cashId, purposeWalletId = foodId, isExpense = true,
            amountVnd = 10_000L, occurredAt, note = "Chi"
        };

        // BUG-16 (#117) - Issue #119: include the default timestamp on ordinary manual creation too.
        foreach (var invalid in new[] { default(DateTimeOffset), now.AddDays(1), new DateTimeOffset(2099, 12, 31, 23, 59, 59, TimeSpan.FromHours(7)), new DateTimeOffset(1899, 12, 31, 0, 0, 0, TimeSpan.Zero) })
        {
            using var rejected = await http.PostAsJsonAsync("/api/v1/ledger/transactions", Expense(invalid));
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        }

        // Small device clock skew stays accepted.
        var created = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", Expense(now.AddMinutes(2)));
        var createdId = created.GetProperty("id").GetGuid();

        using (var futureEdit = await http.PutAsJsonAsync($"/api/v1/ledger/transactions/{createdId}", new
        {
            amountVnd = 10_000L, occurredAt = now.AddDays(3), purposeWalletId = foodId, note = "Sửa sang tương lai"
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, futureEdit.StatusCode);
        }

        using (var futureTransfer = await http.PostAsJsonAsync("/api/v1/ledger/internal-transfers/manual", new
        {
            requestId = Guid.NewGuid(), fromWalletId = cashId, toWalletId = secondCashId, amountVnd = 20_000L,
            occurredAt = now.AddDays(1), note = "Chuyển tương lai"
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, futureTransfer.StatusCode);
        }

        var goal = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/planning/goals", new { name = "Bàn phím", targetVnd = 500_000L });
        var goalId = goal.GetProperty("id").GetGuid();
        await SendJsonAsync(http, HttpMethod.Post, $"/api/v1/planning/goals/{goalId}/expenses", new
        {
            requestId = Guid.NewGuid(), sourceWalletId = cashId, amountVnd = 30_000L, occurredAt = now.AddMinutes(-5), note = "Ghi chú cũ"
        });
        var goalExpense = (await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions?limit=200"))!
            .Single(x => x.GoalId == goalId);
        Assert.Equal("Ghi chú cũ", goalExpense.Note);

        foreach (var invalid in new[] { now.AddDays(1), default(DateTimeOffset) })
        {
            // BUG-16 (#117) - Issue #119: goal creation rejects the same timestamps before writing either module.
            using var rejectedGoalCreate = await http.PostAsJsonAsync($"/api/v1/planning/goals/{goalId}/expenses", new
            {
                requestId = Guid.NewGuid(), sourceWalletId = cashId, amountVnd = 30_000L, occurredAt = invalid
            });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejectedGoalCreate.StatusCode);
            using var rejectedGoalEdit = await http.PutAsJsonAsync($"/api/v1/planning/goals/{goalId}/expenses/{goalExpense.Id}", new
            {
                amountVnd = 30_000L, sourceWalletId = cashId, occurredAt = invalid, note = "Ghi chú cũ"
            });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejectedGoalEdit.StatusCode);
        }

        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/planning/goals/{goalId}/expenses/{goalExpense.Id}", new
        {
            amountVnd = 30_000L, sourceWalletId = cashId, occurredAt = now.AddMinutes(-5), note = (string?)null
        });
        var edited = (await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions?limit=200"))!
            .Single(x => x.Id == goalExpense.Id);
        Assert.Null(edited.Note);

        var balances = await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets");
        Assert.Equal(1_000_000L - 10_000L - 30_000L, balances!.Single(w => w.Id == cashId).BalanceVnd);
        Assert.Equal(100_000L, balances!.Single(w => w.Id == secondCashId).BalanceVnd);
    }

    /// <summary>Verifies the Epic 2 part of BUG-19 (#117): server-side isClassified filter, reserved deleted-wallet label and explicit isActive.</summary>
    /// <returns>A task that completes after verifying the three Ledger endpoint guards.</returns>
    [PostgresFact]
    public async Task LedgerEndpoints_FilterByIsClassified_RejectReservedDeletedWalletName_AndRequireExplicitIsActiveBoolean()
    {
        var (factory, client, userId) = await CreateAuthenticatedApiClientAsync("ledger-guards@example.com", "Ledger Guards");
        await using var _ = factory;
        using var http = client;

        var now = clock.GetUtcNow();
        Guid cashId;
        Guid foodId;
        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            cashId = (await wallets.CreateWalletAsync(userId, "Tiền mặt", 1_000_000, default)).Id;
            foodId = (await wallets.CreatePurposeAsync(userId, "Ăn uống", default)).Id;
            await bank.LinkAsync(userId, "xepay", new LinkedAccount("acc-filter", "Bank Filter", 2_000_000, now.AddMinutes(-1)));
            var afterLink = clock.GetUtcNow();
            await Task.Delay(25);
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-pending-1", "acc-filter", 20_000, true, 1_980_000, afterLink.AddMilliseconds(5), "Chờ phân loại 1"));
            await bank.ApplyMovementAsync("xepay", new BankMovement("evt-pending-2", "acc-filter", 30_000, false, 2_010_000, afterLink.AddMilliseconds(10), "Chờ phân loại 2"));
        }

        for (var i = 0; i < 3; i++)
        {
            await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/transactions", new
            {
                requestId = Guid.NewGuid(), sourceWalletId = cashId, purposeWalletId = foodId, isExpense = true,
                amountVnd = 1_000L, occurredAt = now.AddMinutes(-1), note = $"Thủ công {i}"
            });
        }

        // With limit=2 the two pending movements must still be returned first-hand by the server filter.
        var pending = await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions?isClassified=false&limit=2");
        // BUG-19 (#117) — Issue #119
        Assert.Equal(2, pending!.Length);
        Assert.All(pending, x => Assert.False(x.IsClassified));
        Assert.Equal(["evt-pending-1", "evt-pending-2"], pending.Select(x => x.ProviderEventId!).Order().ToArray());
        var classified = await http.GetFromJsonAsync<EntrySummary[]>("/api/v1/ledger/transactions?isClassified=true&limit=200");
        Assert.Equal(3, classified!.Length);
        Assert.All(classified, x => Assert.True(x.IsClassified));

        foreach (var reserved in new[] { "Ví đã xóa", "  ví ĐÃ xóa  " })
        {
            using var rejected = await http.PostAsJsonAsync("/api/v1/ledger/source-wallets", new { name = reserved, openingBalanceVnd = 0L });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        }

        using (var renamed = await http.PutAsJsonAsync($"/api/v1/ledger/purpose-wallets/{foodId}", new { name = "Ví đã xóa" }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, renamed.StatusCode);
        }

        using (var missingFlag = await http.PutAsJsonAsync($"/api/v1/ledger/purpose-wallets/{foodId}/status", new { }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, missingFlag.StatusCode);
        }

        var purposes = await http.GetFromJsonAsync<PurposeSummary[]>("/api/v1/ledger/purpose-wallets");
        Assert.True(purposes!.Single(p => p.Id == foodId).IsActive);
        await SendJsonAsync(http, HttpMethod.Put, $"/api/v1/ledger/purpose-wallets/{foodId}/status", new { isActive = false });
        purposes = await http.GetFromJsonAsync<PurposeSummary[]>("/api/v1/ledger/purpose-wallets");
        Assert.False(purposes!.Single(p => p.Id == foodId).IsActive);
    }
}
