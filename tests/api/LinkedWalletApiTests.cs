// Purpose: Verify linked wallets reject manual entries, including submissions from stale sessions.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Verifies Ledger workflows and connection behavior covered by LinkedWalletApiTests.</summary>
public sealed class LinkedWalletApiTests : LedgerPlanningApiWorkflowTests
{
    /// <summary>Executes case-insensitive account lookups and owner event batches against PostgreSQL, including deleted history.</summary>
    [PostgresFact]
    public async Task SePayAccountLookups_IgnoreCase_AndOwnerEventBatchPreservesDeletedHistory()
    {
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var bank = sp.GetRequiredService<BankSynchronization>();
        var store = sp.GetRequiredService<ILedgerStore>();
        var db = sp.GetRequiredService<LedgerDbContext>();
        var owner = Guid.NewGuid();
        var other = Guid.NewGuid();
        var at = clock.GetUtcNow().AddHours(-1);
        var account = new LinkedAccount($"VA-{owner:N}", "VA", 0, at, false);
        var linked = await bank.LinkAsync(owner, "sepay", account, initialBalanceVnd: 100_000);
        var lower = account.Id.ToLowerInvariant();
        Assert.Equal(owner, await store.FindOwnerByLinkedAccountAsync("sepay", lower, default));
        Assert.Equal(linked.Id, (await store.FindLinkedWalletByAccountAsync("sepay", lower, default))!.Id);
        Assert.Contains(lower, await store.FindLinkedAccountIdsAsync("sepay", [lower], default));
        Assert.True(await store.LinkedAccountOrNameExistsAsync("sepay", lower, other, "OTHER", null, default));
        await Assert.ThrowsAsync<LedgerRuleException>(() => bank.LinkAsync(other, "sepay", account with { Id = lower }, initialBalanceVnd: 0));
        await bank.ApplyMovementAsync("sepay", new BankMovement("sepay:case", lower, 10_000, false, 0,
            clock.GetUtcNow().AddSeconds(1), null, false));
        await bank.SynchronizeAsync(owner, linked.Id, "sepay", new ReconciliationGateway(account with { Id = lower }), default);
        var wallet = await db.SourceWallets.SingleAsync(x => x.Id == linked.Id);
        Assert.Equal(110_000, wallet.BalanceVnd);
        // The prefix preserves event identity after the wallet is unlinked and its history is soft deleted.
        wallet.Unlink(lower, 110_000, clock.GetUtcNow());
        var entry = await db.Entries.SingleAsync(x => x.SourceWalletId == wallet.Id);
        entry.Remove();
        await db.SaveChangesAsync();
        Assert.Contains("sepay:case", await store.FindExistingOwnerProviderEventIdsAsync(owner, "sepay", ["sepay:case", "absent"], default));
        Assert.Empty(await store.FindExistingOwnerProviderEventIdsAsync(other, "sepay", ["sepay:case"], default));
        // PostgreSQL stores timestamps at microsecond precision, so move the cutoff back by a full microsecond.
        Assert.Equal(entry.Id, Assert.Single(await store.ListStoredProviderEntriesAfterAsync(
            owner, wallet.Id, entry.OccurredAt.AddTicks(-10), default)).Id);
        Assert.Empty(await store.ListStoredProviderEntriesAfterAsync(owner, wallet.Id, entry.OccurredAt, default));
        Assert.Empty(await store.ListStoredProviderEntriesAfterAsync(other, wallet.Id, at, default));
        Assert.Empty(await store.ListStoredProviderEntriesAfterAsync(owner, Guid.NewGuid(), at, default));
        // A later manual entry must not be replayed as a synchronized provider movement.
        db.Entries.Add(new LedgerEntry(1, entry.OccurredAt.AddSeconds(1), null)
        {
            Id = Guid.NewGuid(), UserId = owner, SourceWalletId = wallet.Id, CreatedAt = clock.GetUtcNow()
        });
        await db.SaveChangesAsync();
        Assert.Single(await store.ListStoredProviderEntriesAfterAsync(owner, wallet.Id, at, default));
    }

    /// <summary>Verifies manual transaction on linked wallet is rejected without changing ledger.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task ManualTransactionOnLinkedWalletIsRejectedWithoutChangingLedger()
    {
        const string email = "linked-wallet@example.com";
        const string password = "PumoTest!2026";
        const string transactions = "/api/v1/ledger/transactions";
        const string sourceWallets = "/api/v1/ledger/source-wallets";
        const long openingBalance = 50_000;

        var accountId = await RegisterVerifiedUserAsync(email, "Linked Wallet", password);
        Guid linkedWalletId;
        Guid manualWalletId;
        Guid purposeWalletId;
        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var externalAccount = new LinkedAccount("test-bank-account", "XePay", openingBalance, clock.GetUtcNow());
            linkedWalletId = (await bank.LinkAsync(accountId, "xepay", externalAccount)).Id;
            manualWalletId = (await wallets.CreateWalletAsync(accountId, "Cash", openingBalance)).Id;
            purposeWalletId = (await wallets.CreatePurposeAsync(accountId, "Food")).Id;
        }

        await using var factory = CreateApiFactory();
        using var client = factory.CreateClient();
        await LoginApiClientAsync(client, email, password);

        var transaction = new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = linkedWalletId,
            purposeWalletId,
            isExpense = true,
            amountVnd = 10_000,
            occurredAt = clock.GetUtcNow().AddMinutes(-1)
        };
        using var rejected = await client.PostAsJsonAsync(transactions, transaction);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        var problem = await rejected.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Chọn ví nguồn thủ công của bạn.", problem.GetProperty("detail").GetString());

        var entries = await client.GetFromJsonAsync<EntrySummary[]>(transactions);
        Assert.Empty(entries!);
        var sources = await client.GetFromJsonAsync<WalletSummary[]>(sourceWallets);
        var linkedWallet = Assert.Single(sources!, wallet => wallet.Id == linkedWalletId);
        Assert.Equal("xepay", linkedWallet.Provider);
        Assert.Equal(openingBalance, linkedWallet.BalanceVnd);

        using var accepted = await client.PostAsJsonAsync(transactions, transaction with
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = manualWalletId
        });
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
    }

    /// <summary>Verifies second session with stale wallet state cannot write after linking.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task SecondSessionWithStaleWalletStateCannotWriteAfterLinking()
    {
        const string email = "two-sessions@example.com";
        const string password = "PumoTest!2026";
        const string transactions = "/api/v1/ledger/transactions";
        const string sourceWallets = "/api/v1/ledger/source-wallets";
        const long openingBalance = 50_000;
        var accountId = await RegisterVerifiedUserAsync(email, "Two Sessions", password);
        Guid walletId;
        Guid purposeWalletId;
        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            walletId = (await wallets.CreateWalletAsync(accountId, "Cash", openingBalance)).Id;
            purposeWalletId = (await wallets.CreatePurposeAsync(accountId, "Food")).Id;
        }

        var externalAccount = new LinkedAccount("bank123", "XePay", openingBalance, clock.GetUtcNow());
        await using var factory = CreateApiFactory(builder =>
        {
            builder.UseSetting("XePay:WebhookKey", new string('a', 64));
            builder.ConfigureTestServices(s => s.AddSingleton<IBankGateway>(new TestBankGateway(externalAccount)));
        });
        using var machineA = factory.CreateClient();
        using var machineB = factory.CreateClient();
        var sessionA = await LoginApiClientAsync(machineA, email, password);
        var sessionB = await LoginApiClientAsync(machineB, email, password);
        Assert.NotEqual(sessionA, sessionB);

        var staleWallet = Assert.Single((await machineB.GetFromJsonAsync<WalletSummary[]>(sourceWallets))!);
        Assert.Equal(walletId, staleWallet.Id);
        Assert.Null(staleWallet.Provider);

        using var linkResponse = await machineA.PostAsJsonAsync("/api/v1/xepay/links", new
        {
            accountId = externalAccount.Id,
            existingWalletId = walletId,
            expectedManualBalanceVnd = openingBalance,
            expectedProviderBalanceVnd = openingBalance
        });
        Assert.Equal(HttpStatusCode.OK, linkResponse.StatusCode);
        var linkedWallet = Assert.IsType<WalletSummary>(await linkResponse.Content.ReadFromJsonAsync<WalletSummary>());
        Assert.Equal(walletId, linkedWallet.Id);
        Assert.Equal("xepay", linkedWallet.Provider);

        using var rejected = await machineB.PostAsJsonAsync(transactions, new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = staleWallet.Id,
            purposeWalletId,
            isExpense = true,
            amountVnd = 10_000,
            occurredAt = clock.GetUtcNow().AddMinutes(-1)
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        var problem = await rejected.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Chọn ví nguồn thủ công của bạn.", problem.GetProperty("detail").GetString());

        var entries = await machineB.GetFromJsonAsync<EntrySummary[]>(transactions);
        Assert.Empty(entries!);
        var refreshed = Assert.Single((await machineB.GetFromJsonAsync<WalletSummary[]>(sourceWallets))!);
        Assert.Equal("xepay", refreshed.Provider);
        Assert.Equal(openingBalance, refreshed.BalanceVnd);
    }

    /// <summary>Quarantines unconfirmed money and spending across classification and incoming webhooks.</summary>
    [PostgresFact]
    public async Task UnconfirmedSePayBalance_NeverLeaksIntoAvailableVnd_AcrossClassificationAndWebhook()
    {
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var wallets = sp.GetRequiredService<WalletService>();
        var bank = sp.GetRequiredService<BankSynchronization>();
        var ledger = sp.GetRequiredService<LedgerService>();
        var planning = sp.GetRequiredService<PlanningWorkflow>();
        var today = BusinessCalendar.Today(clock);

        // (a) Imported expenses from a truncated page have not reduced the bank balance.
        var owner = Guid.NewGuid();
        await wallets.CreateWalletAsync(owner, "Cash", 1_000_000);
        var account = new LinkedAccount($"gap-{owner}", "SePay", 0, clock.GetUtcNow(), false);
        var wallet = await bank.LinkAsync(owner, "sepay", account, initialBalanceVnd: 500_000);
        var food = await wallets.CreatePurposeAsync(owner, "Food");
        var period = await planning.CreatePeriodAsync(owner, today, "weekly");
        await planning.ChangeAllocationAsync(owner, period.Id, Guid.NewGuid(), null, food.Id, 500_000);
        var movements = Enumerable.Range(1, 500).Select(i =>
            new BankMovement($"gap-{i}", account.Id, 100, true, 0, clock.GetUtcNow().AddSeconds(i), null, false)).ToArray();
        var gateway = new ReconciliationGateway(account) { Movements = movements, IsTruncated = true };
        await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default);
        var before = await planning.ReadBudgetAsync(owner, period.Id);
        var db = sp.GetRequiredService<LedgerDbContext>();
        foreach (var entry in await db.Entries.Where(x => x.SourceWalletId == wallet.Id).ToArrayAsync())
            await ledger.ClassifyAsync(owner, entry.Id, food.Id);
        var after = await planning.ReadBudgetAsync(owner, period.Id);
        // The 500 imported-but-unapplied expenses (50.000đ) already reduce confirmed money at import time:
        // cash 1.000.000 + SePay min(500.000 frozen, 500.000) - 50.000 = 1.450.000 (the leak counted 1.500.000).
        // BUG-03 (#117) — Issue #119
        Assert.Equal(1_450_000, before.ConfirmedBalanceVnd);
        Assert.Equal(1_450_000, after.ConfirmedBalanceVnd);
        // Classifying them behaves like an applied expense: only the purpose allocation is consumed (+50.000),
        // never a second release of money the wallet does not have.
        Assert.Equal(before.AvailableVnd + 50_000, after.AvailableVnd);

        // (b) A credit arriving while awaiting reconciliation must never increase confirmed funds.
        var confirmedBeforeCredit = await ledger.GetConfirmedBalanceAsync(owner);
        var credit = new BankMovement("unconfirmed-credit", account.Id, 900_000, false, 0,
            clock.GetUtcNow().AddMinutes(10), null, false);
        await bank.ApplyMovementAsync("sepay", credit);
        await bank.ApplyMovementAsync("sepay", credit);
        Assert.Equal(confirmedBeforeCredit, await ledger.GetConfirmedBalanceAsync(owner));
        Assert.Equal(after.AvailableVnd, (await planning.ReadBudgetAsync(owner, period.Id)).AvailableVnd);
    }

    /// <summary>Resumes only confirmed wallet funds at the start of the first period after restore.</summary>
    [PostgresFact]
    public async Task RestoredSePayWallet_ResumesConfirmedFundsAtNewPeriodStart_WhileStillReconciling()
    {
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var wallets = sp.GetRequiredService<WalletService>();
        var bank = sp.GetRequiredService<BankSynchronization>();
        var ledger = sp.GetRequiredService<ILedgerStore>();
        var db = sp.GetRequiredService<LedgerDbContext>();
        var planning = sp.GetRequiredService<PlanningService>();
        var workflow = sp.GetRequiredService<PlanningWorkflow>();
        var today = BusinessCalendar.Today(clock);
        foreach (var automatic in new[] { false, true })
        {
            var owner = Guid.NewGuid();
            var account = new LinkedAccount($"period-{owner}", "SePay", 0, clock.GetUtcNow(), false);
            var held = await bank.LinkAsync(owner, "sepay", account, initialBalanceVnd: 100_000);
            await wallets.ArchiveAsync(owner, held.Id, default);
            var restored = await wallets.RestoreAsync(owner, held.Id, null, default);
            Assert.Equal("sepay", restored.Provider);
            Assert.Equal(DateTimeOffset.MaxValue, restored.ExcludeBalanceUntil);

            var overdraftAccount = account with { Id = $"overdraft-{owner}", Name = "Overdraft" };
            var overdraft = await bank.LinkAsync(owner, "sepay", overdraftAccount, initialBalanceVnd: 100);
            await bank.ApplyMovementAsync("sepay", new BankMovement("overdraft", overdraftAccount.Id,
                200, true, 0, clock.GetUtcNow().AddSeconds(1), null, false));
            // A later snapshot used to clear a restored delta wallet's reconciliation lock.
            await bank.ReconcileAsync(owner, "sepay", account);
            await bank.ApplyMovementAsync("sepay", new BankMovement("pending-credit", account.Id,
                300_000, false, 0, clock.GetUtcNow().AddSeconds(1), null, false));
            await bank.ApplyMovementAsync("sepay", new BankMovement("pending-expense", account.Id,
                40_000, true, 0, clock.GetUtcNow().AddSeconds(2), null, false));
            Assert.True(await db.Entries.AnyAsync(x => x.SourceWalletId == held.Id && x.ProviderEventId == "pending-credit"));
            Assert.Equal(0, await ledger.SumConfirmedBalanceAsync(owner, default));

            PeriodSummary opened;
            if (automatic)
            {
                var purpose = await wallets.CreatePurposeAsync(owner, "Auto");
                var plan = new BudgetPlan(today, "week", [new BudgetPlanRule(purpose.Id, "purpose", 50_000, 1, true)]);
                await planning.SavePlanAsync(owner, plan, today);
                opened = (await sp.GetRequiredService<BudgetPlanProcessor>().ProcessAsync(owner))!;
            }
            else
            {
                opened = await planning.CreatePeriodAsync(owner, today, "weekly");
            }

            var resumed = await db.SourceWallets.AsNoTracking().SingleAsync(x => x.Id == held.Id);
            Assert.Equal(BusinessCalendar.StartOfDayUtc(opened.StartOn), resumed.ExcludeBalanceUntil);
            Assert.True(resumed.AwaitingReconciliation);
            Assert.True(resumed.RequiresManualDeltaConfirmation);
            Assert.Equal(60_000, resumed.ConfirmedBalanceVnd);
            Assert.Equal(60_000, await ledger.SumConfirmedBalanceAsync(owner, default));

            var budget = await workflow.ReadBudgetAsync(owner, opened.Id);
            Assert.Equal(60_000, budget.ConfirmedBalanceVnd);
            Assert.Equal(automatic ? 10_000 : 60_000, budget.AvailableVnd);
            Assert.True((await wallets.ListWalletsAsync(owner)).Single(x => x.Id == overdraft.Id).AwaitingReconciliation);
            await wallets.UpdateSourceAsync(owner, held.Id, null, null, null, null, confirmedBalanceVnd: 90_000);
            Assert.Equal(90_000, await ledger.SumConfirmedBalanceAsync(owner, default));
        }
    }

    /// <summary>BUG-03 (#117): entering reconciliation freezes confirmed SePay money instead of dropping the wallet, so no false shortfall.</summary>
    [PostgresFact]
    public async Task ReconcilingSePayWallet_KeepsFrozenConfirmedMoney_IgnoresIncomes_AndAppliesSpending()
    {
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var wallets = sp.GetRequiredService<WalletService>();
        var bank = sp.GetRequiredService<BankSynchronization>();
        var ledger = sp.GetRequiredService<LedgerService>();
        var db = sp.GetRequiredService<LedgerDbContext>();
        var owner = Guid.NewGuid();
        var account = new LinkedAccount($"freeze-{owner}", "SePay", 0, clock.GetUtcNow(), false);
        var linked = await bank.LinkAsync(owner, "sepay", account, initialBalanceVnd: 1_000_000);
        Assert.Equal(1_000_000, await ledger.GetConfirmedBalanceAsync(owner));

        // Same transition DisconnectAsync performs: the wallet must keep counting its last confirmed money.
        var entity = await db.SourceWallets.SingleAsync(x => x.Id == linked.Id);
        var confirmedAt = entity.BalanceConfirmedAt;
        var planning = sp.GetRequiredService<PlanningWorkflow>();
        var food = await wallets.CreatePurposeAsync(owner, "Food");
        var period = await planning.CreatePeriodAsync(owner, BusinessCalendar.Today(clock), "weekly");
        await planning.ChangeAllocationAsync(owner, period.Id, Guid.NewGuid(), null, food.Id, 1_000_000);
        entity.RequireReconciliation();
        await db.SaveChangesAsync();
        Assert.Equal(1_000_000, await ledger.GetConfirmedBalanceAsync(owner));

        await bank.ApplyMovementAsync("sepay", new BankMovement("freeze-in", account.Id, 300_000, false, 0,
            clock.GetUtcNow().AddMinutes(1), null, false));
        Assert.Equal(1_000_000, await ledger.GetConfirmedBalanceAsync(owner));

        // Unconfirmed income cannot offset the expense against the frozen 1.000.000.
        await bank.ApplyMovementAsync("sepay", new BankMovement("freeze-out", account.Id, 600_000, true, 0,
            clock.GetUtcNow().AddMinutes(2), null, false));
        Assert.Equal(400_000, await ledger.GetConfirmedBalanceAsync(owner));
        Assert.Equal(1_000_000, entity.BalanceVnd);
        Assert.Equal(confirmedAt, entity.BalanceConfirmedAt);
        var expense = await db.Entries.SingleAsync(x => x.SourceWalletId == linked.Id && x.IsExpense);
        await ledger.ClassifyAsync(owner, expense.Id, food.Id);
        var budget = await planning.ReadBudgetAsync(owner, period.Id);
        Assert.Equal(400_000, budget.ConfirmedBalanceVnd);
        Assert.Equal(0, budget.AvailableVnd);
        Assert.True((await wallets.ListWalletsAsync(owner)).Single(x => x.Id == linked.Id).AwaitingReconciliation);

        await wallets.UpdateSourceAsync(owner, linked.Id, null, null, null, null, confirmedBalanceVnd: 1_050_000);
        Assert.Equal(1_050_000, await ledger.GetConfirmedBalanceAsync(owner));
    }

    /// <summary>Backfills healthy legacy SePay wallets at the link boundary and continues deduplicated webhook balance tracking.</summary>
    [PostgresFact]
    public async Task HealthyLegacySePayWallet_AfterMigrationBackfill_AppliesNewWebhookWithoutReconciliation()
    {
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var db = sp.GetRequiredService<LedgerDbContext>();
        var owner = Guid.NewGuid();
        var linkedAt = clock.GetUtcNow().AddHours(-1);

        SourceWallet LegacyWallet(string name, string provider = "sepay")
        {
            var wallet = new SourceWallet
            {
                Id = Guid.NewGuid(), UserId = owner, Name = name, NormalizedName = name.ToUpperInvariant()
            };
            wallet.Link(provider, new LinkedAccount(name, name, 0, linkedAt, false), "bank", linkedAt, 100_000);
            return wallet;
        }

        var healthy = LegacyWallet("Healthy");
        var imported = new BankMovement("already-imported", "Healthy", 20_000, false, 0,
            linkedAt.AddMinutes(10), null, false);
        healthy.UpdateBalanceFromMovement(imported);
        var pending = LegacyWallet("Pending", "SePaY");
        pending.RequireReconciliation();
        var archived = LegacyWallet("Archived");
        archived.Archive(clock.GetUtcNow());
        var deleted = LegacyWallet("Deleted");
        deleted.DeletedAt = clock.GetUtcNow();
        var mixedCaseHealthy = LegacyWallet("Mixed case", "SePaY");
        db.SourceWallets.AddRange(healthy, pending, archived, deleted, mixedCaseHealthy);
        db.Entries.Add(new LedgerEntry(imported.AmountVnd, imported.OccurredAt, imported.Note)
        {
            Id = Guid.NewGuid(), UserId = owner, SourceWalletId = healthy.Id, IsExpense = false,
            CreatedAt = linkedAt.AddMinutes(10), ProviderEventId = imported.Id
        });
        await db.SaveChangesAsync();

        // Downgrade only Ledger to its original schema, preserving legacy rows, then run the real upgrade.
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("20261125094911_InitialLedger");
        db.ChangeTracker.Clear();
        await migrator.MigrateAsync();

        var upgraded = await db.SourceWallets.AsNoTracking().ToDictionaryAsync(x => x.Id);
        // PostgreSQL timestamps have microsecond precision; compare against the persisted link boundary.
        Assert.Equal(upgraded[healthy.Id].LinkedAt, upgraded[healthy.Id].DeltaBaselineAt);
        Assert.NotNull(upgraded[healthy.Id].DeltaBaselineAt);
        Assert.NotEqual(upgraded[healthy.Id].BalanceConfirmedAt, upgraded[healthy.Id].DeltaBaselineAt);
        Assert.False(upgraded[healthy.Id].RequiresManualDeltaConfirmation);
        Assert.Equal(upgraded[mixedCaseHealthy.Id].LinkedAt, upgraded[mixedCaseHealthy.Id].DeltaBaselineAt);
        Assert.True(upgraded[pending.Id].RequiresManualDeltaConfirmation);
        Assert.True(upgraded[pending.Id].AwaitingReconciliation);
        Assert.Null(upgraded[pending.Id].DeltaBaselineAt);
        Assert.Equal(100_000, upgraded[pending.Id].ConfirmedBaselineVnd);
        Assert.Null(upgraded[healthy.Id].ConfirmedBaselineVnd);
        Assert.Null(upgraded[archived.Id].DeltaBaselineAt);
        Assert.Null(upgraded[deleted.Id].DeltaBaselineAt);

        var bank = sp.GetRequiredService<BankSynchronization>();
        var credit = new BankMovement("after-upgrade", "Healthy", 25_000, false, 0,
            clock.GetUtcNow(), null, false);
        await bank.ApplyMovementAsync("sepay", credit);
        await bank.ApplyMovementAsync("sepay", credit);
        await bank.ApplyMovementAsync("sepay", imported);
        var after = await db.SourceWallets.AsNoTracking().SingleAsync(x => x.Id == healthy.Id);
        Assert.Equal(145_000, after.BalanceVnd);
        Assert.False(after.AwaitingReconciliation);
        Assert.False(after.RequiresManualDeltaConfirmation);
        Assert.Equal(upgraded[healthy.Id].DeltaBaselineAt, after.DeltaBaselineAt);
        Assert.Equal(2, await db.Entries.CountAsync(x => x.SourceWalletId == healthy.Id));
        // Healthy 145.000 + mixed-case 100.000 + the legacy reconciling wallet's frozen 100.000 (BUG-03 freezes
        // confirmed money instead of dropping the wallet, matching how it counted before the reconciliation lock).
        Assert.Equal(345_000, await sp.GetRequiredService<LedgerService>().GetConfirmedBalanceAsync(owner));
        Assert.DoesNotContain(await sp.GetRequiredService<NotificationService>().ListAsync(owner, 100, 0), n =>
            n.Kind == NotificationKinds.SyncError && n.TargetId == healthy.Id);
    }

    /// <summary>Publishes every reconciliation warning, resolves archived/deleted notices and serializes archive expiry with owner writes.</summary>
    [PostgresFact]
    public async Task AllAwaitingReconciliationTransitions_PublishSyncError_AndArchiveResolvesNoticeSafely()
    {
        var (factory, client, httpOwner) = await CreateAuthenticatedApiClientAsync(
            "sepay-disconnect-archive@example.com", "SePay HTTP");
        await using var httpFactory = factory;
        using var http = client;
        await using (var httpScope = factory.Services.CreateAsyncScope())
        {
            var productionServices = httpScope.ServiceProvider;
            Assert.Same(productionServices.GetRequiredService<NotificationService>(),
                productionServices.GetRequiredService<INotificationPublisher>());
            Assert.NotNull(productionServices.GetRequiredService<SePayConnectionService>());
            Assert.NotNull(productionServices.GetRequiredService<WalletService>());
        }
        await using var scope = services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var wallets = sp.GetRequiredService<WalletService>();
        var bank = sp.GetRequiredService<BankSynchronization>();
        var notifications = sp.GetRequiredService<NotificationService>();
        var db = sp.GetRequiredService<LedgerDbContext>();

        foreach (var reason in new[] { "overdraft", "disconnect", "zero", "mismatch", "gap", "network", "restore-json", "restore-validation", "restore-network", "delete" })
        {
            var owner = reason == "disconnect" ? httpOwner : Guid.NewGuid();
            var authoritative = reason is "zero" or "mismatch" || reason.StartsWith("restore-", StringComparison.Ordinal);
            var provider = authoritative ? "xepay" : "sepay";
            var account = new LinkedAccount($"notice-{owner}", "Bank", 100_000, clock.GetUtcNow(), authoritative);
            var linked = await bank.LinkAsync(owner, provider, account, initialBalanceVnd: reason == "delete" ? 0 : 100_000);
            if (reason is "overdraft" or "zero" or "mismatch")
            {
                var occurredAt = clock.GetUtcNow().AddSeconds(1);
                if (reason == "mismatch")
                {
                    await bank.ApplyMovementAsync(provider, new BankMovement("before-mismatch", account.Id,
                        1, false, 100_001, occurredAt, null, true));
                }
                var movement = new BankMovement("notice", account.Id, reason == "overdraft" ? 200_000 : 1,
                    true, reason == "mismatch" ? 99_999 : 0,
                    occurredAt, null, authoritative);
                await bank.ApplyMovementAsync(provider, movement);
            }
            else if (reason == "disconnect")
            {
                using var disconnected = await http.DeleteAsync("/api/v1/sepay/connection");
                Assert.Equal(HttpStatusCode.NoContent, disconnected.StatusCode);
                var sources = await http.GetFromJsonAsync<WalletSummary[]>("/api/v1/ledger/source-wallets");
                Assert.True(Assert.Single(sources!).AwaitingReconciliation);
            }
            else if (reason == "gap")
            {
                var gateway = new ReconciliationGateway(account)
                {
                    IsTruncated = true,
                    Movements = [new BankMovement("gap", account.Id, 100, true, 0, clock.GetUtcNow().AddSeconds(1), null, false)]
                };
                await bank.SynchronizeAsync(owner, linked.Id, provider, gateway, default);
            }
            else if (reason.StartsWith("restore-", StringComparison.Ordinal))
            {
                await wallets.ArchiveAsync(owner, linked.Id, default);
                Exception failure = reason switch
                {
                    "restore-json" => new JsonException("Invalid provider JSON"),
                    "restore-validation" => new FluentValidation.ValidationException("Invalid provider movement"),
                    _ => new HttpRequestException("Unavailable")
                };
                var restored = await bank.RestoreAndSyncAsync(owner, linked.Id, null,
                    sp.GetRequiredService<SePayConnectionService>(), new ReconciliationGateway(account) { Failure = failure });
                Assert.True(restored.AwaitingReconciliation);
                Assert.Null(restored.ArchivedAt);
            }
            else
            {
                await bank.NotifySyncFailureAsync(owner, linked.Id);
            }

            // BUG-14 (#117) — Issue #119
            Assert.True((await wallets.ListWalletsAsync(owner)).Single().AwaitingReconciliation);
            Assert.Contains(await notifications.ListAsync(owner, 100, 0), n =>
                n.Kind == NotificationKinds.SyncError && n.TargetId == linked.Id && n.ConditionActive);
            WalletSummary archived;
            if (reason == "disconnect")
            {
                using var archiveResponse = await http.PostAsync($"/api/v1/ledger/source-wallets/{linked.Id}/archive", null);
                Assert.Equal(HttpStatusCode.OK, archiveResponse.StatusCode);
                archived = (await archiveResponse.Content.ReadFromJsonAsync<WalletSummary>())!;
            }
            else
            {
                archived = await wallets.ArchiveAsync(owner, linked.Id, default);
            }
            Assert.False(archived.AwaitingReconciliation);
            Assert.DoesNotContain(await notifications.ListAsync(owner, 100, 0), n =>
                n.Kind == NotificationKinds.SyncError && n.TargetId == linked.Id && n.ConditionActive);
            if (reason == "delete") Assert.NotNull(archived.DeletedAt);
        }

        // A healthy restored authoritative wallet must never create an unread sync-error notice.
        var healthyOwner = Guid.NewGuid();
        var healthyAccount = new LinkedAccount($"healthy-{healthyOwner}", "Healthy", 100_000, clock.GetUtcNow());
        var healthy = await bank.LinkAsync(healthyOwner, "xepay", healthyAccount);
        await wallets.ArchiveAsync(healthyOwner, healthy.Id, default);
        var restoredHealthy = await bank.RestoreAndSyncAsync(healthyOwner, healthy.Id, null,
            sp.GetRequiredService<SePayConnectionService>(), new ReconciliationGateway(healthyAccount));
        Assert.False(restoredHealthy.AwaitingReconciliation);
        Assert.DoesNotContain(await notifications.ListAsync(healthyOwner, 100, 0), n =>
            n.Kind == NotificationKinds.SyncError && n.TargetId == healthy.Id);

        // Expiry must wait for the same owner lock and recheck eligibility after the concurrent write.
        var expiryOwner = Guid.NewGuid();
        var expiryWallet = await wallets.CreateWalletAsync(expiryOwner, "Expiry", 1);
        await wallets.ArchiveAsync(expiryOwner, expiryWallet.Id, default);
        await db.SourceWallets.Where(x => x.Id == expiryWallet.Id).ExecuteUpdateAsync(set =>
            set.SetProperty(x => x.ArchivedAt, clock.GetUtcNow().AddDays(-31)));
        Task? expiry = null;
        await sp.GetRequiredService<IUnitOfWork>().ExecuteInTransactionAsync(async token =>
        {
            await sp.GetRequiredService<IUnitOfWork>().AcquireOwnerLockAsync(expiryOwner, AdvisoryLockNamespaces.Owner, token);
            expiry = Task.Run(async () =>
            {
                await using var expiryScope = services.CreateAsyncScope();
                await expiryScope.ServiceProvider.GetRequiredService<ILedgerStore>()
                    .ExpireArchivesAsync(clock.GetUtcNow().AddDays(-30), default);
            });
            await Task.Delay(150, token);
            Assert.False(expiry.IsCompleted);
            await db.SourceWallets.Where(x => x.Id == expiryWallet.Id).ExecuteUpdateAsync(set =>
                set.SetProperty(x => x.ArchivedAt, clock.GetUtcNow()), token);
        });
        await expiry!;
        Assert.Null(await db.SourceWallets.AsNoTracking().Where(x => x.Id == expiryWallet.Id).Select(x => x.DeletedAt).SingleAsync());
    }

    private sealed class TestBankGateway(LinkedAccount account) : IBankGateway
    {
        public Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<LinkedAccount>>([account]);

        public Task<LinkedAccount> ReadAccountAsync(string id, CancellationToken ct)
        {
            Assert.Equal(account.Id, id);
            return Task.FromResult(account);
        }

        public Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<BankMovement>>([]);
    }
}
