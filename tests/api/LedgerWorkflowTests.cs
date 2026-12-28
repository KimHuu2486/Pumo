// Purpose: Verify Ledger transfers, bank reconciliation alerts and pre-commit budget notification triggers.
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Recurring;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Verifies Ledger workflows and connection behavior covered by LedgerWorkflowTests.</summary>
public sealed class LedgerWorkflowTests : PostgresWorkflowTests
{
    /// <summary>Rejects balances above the VND ceiling before addition or linking can overflow.</summary>
    [PostgresFact]
    public async Task LinkWalletAndCumulativeBalances_EnforceMaxVndCeilingWithoutInt64Overflow500()
    {
        await using var scope = services.CreateAsyncScope();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        var owner = Guid.NewGuid();
        var at = clock.GetUtcNow();
        foreach (var invalid in new[] { SourceWallet.MaxBalanceVnd + 1, long.MaxValue })
            await Assert.ThrowsAsync<LedgerRuleException>(() => bank.LinkAsync(owner, "sepay",
                new LinkedAccount($"invalid-{invalid}", "Invalid", 0, at, false), initialBalanceVnd: invalid));
        var wallet = await bank.LinkAsync(owner, "sepay", new LinkedAccount("valid", "Valid", 0, at, false),
            initialBalanceVnd: SourceWallet.MaxBalanceVnd);
        // BUG-05 (#117) — Issue #119
        Assert.Equal(SourceWallet.MaxBalanceVnd, wallet.BalanceVnd);
        foreach (var snapshotBalance in new[] { -1L, SourceWallet.MaxBalanceVnd + 1, long.MaxValue, SourceWallet.MaxBalanceVnd })
        {
            var source = new SourceWallet();
            source.Link("xepay", new LinkedAccount("ceiling", "Ceiling", 100, at), "bank", at);
            source.RequireReconciliation();
            source.ExcludeBalanceUntil = DateTimeOffset.MaxValue;
            source.ReconcileBalance(new LinkedAccount("CEILING", "Ceiling", snapshotBalance, at.AddMinutes(1)));
            var valid = snapshotBalance == SourceWallet.MaxBalanceVnd;
            Assert.Equal(!valid, source.AwaitingReconciliation);
            Assert.Equal(valid ? snapshotBalance : 100, source.BalanceVnd);
            Assert.Equal(valid ? at.AddMinutes(1) : at, source.BalanceConfirmedAt);
            Assert.Equal(valid ? (DateTimeOffset?)null : DateTimeOffset.MaxValue, source.ExcludeBalanceUntil);
        }
        var manual = new SourceWallet();
        manual.ApplyManualBalanceChange(SourceWallet.MaxBalanceVnd);
        Assert.Throws<LedgerRuleException>(() => manual.ApplyManualBalanceChange(1));
        var goal = new Goal(Guid.NewGuid(), owner, "Goal", SourceWallet.MaxBalanceVnd);
        goal.ChangeSavings(SourceWallet.MaxBalanceVnd);
        Assert.Throws<PlanningRuleException>(() => goal.ChangeSavings(1));
        Assert.Equal(SourceWallet.MaxBalanceVnd, await scope.ServiceProvider.GetRequiredService<LedgerService>().GetConfirmedBalanceAsync(owner));
    }

    /// <summary>Verifies archiving reclaims only unfunded reservations and restore does not reallocate.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task ArchivingReclaimsOnlyUnfundedReservationsAndRestoreDoesNotReallocate()
    {
        await using var scope = services.CreateAsyncScope();
        var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
        var ledger = scope.ServiceProvider.GetRequiredService<LedgerService>();
        var planning = scope.ServiceProvider.GetRequiredService<PlanningWorkflow>();
        var owner = Guid.NewGuid();
        var archived = await wallets.CreateWalletAsync(owner, "Cash", 700, default);
        await wallets.CreateWalletAsync(owner, "Other", 300, default);
        var food = await wallets.CreatePurposeAsync(owner, "Food");
        var period = await planning.CreatePeriodAsync(owner, BusinessCalendar.Today(clock), "weekly");
        await planning.ChangeAllocationAsync(owner, period.Id, Guid.NewGuid(), null, food.Id, 900, default);
        var recurring = scope.ServiceProvider.GetRequiredService<RecurringService>();
        var schedule = await recurring.CreateAsync(owner, "Rent", 100, true, "monthly", BusinessCalendar.Today(clock).AddDays(1),
            food.Id, null, expectedSourceId: archived.Id);
        await wallets.ArchiveAsync(owner, archived.Id, default);
        Assert.Null((await recurring.ListSchedulesAsync(owner)).Single(s => s.Id == schedule).ExpectedSourceId);
        Assert.Equal(300, await ledger.GetConfirmedBalanceAsync(owner));
        await Assert.ThrowsAsync<LedgerRuleException>(() => wallets.CreateWalletAsync(owner, " cash ", 0));
        await Assert.ThrowsAsync<LedgerRuleException>(() => wallets.RestoreAsync(owner, archived.Id, "Other", default));
        var restored = await wallets.RestoreAsync(owner, archived.Id, null, default);
        Assert.Equal("Cash", restored.Name);
        Assert.Equal(1000, await ledger.GetConfirmedBalanceAsync(owner));
        var history = await scope.ServiceProvider.GetRequiredService<PlanningService>().HistoryAsync(owner, period.Id);
        Assert.Equal(300, history.Sum(x => x.AmountVnd));
        var empty = await wallets.CreateWalletAsync(owner, "Empty", 0);
        Assert.NotNull((await wallets.ArchiveAsync(owner, empty.Id, default)).DeletedAt);
        await Assert.ThrowsAsync<LedgerRuleException>(() => wallets.RestoreAsync(owner, empty.Id, null, default));
        Assert.Equal("Empty", (await wallets.CreateWalletAsync(owner, "Empty", 0)).Name);
    }

    /// <summary>Verifies linked wallet restore and unlink preserve confirmed money and imported history.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task LinkedWalletRestoreAndUnlinkPreserveConfirmedMoneyAndImportedHistory()
    {
        await using var scope = services.CreateAsyncScope();
        var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
        var ledger = scope.ServiceProvider.GetRequiredService<LedgerService>();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        var owner = Guid.NewGuid();
        var account = new LinkedAccount("acct", "Bank", 1000, clock.GetUtcNow().AddHours(-2));
        var wallet = await bank.LinkAsync(owner, "test", account);
        await wallets.ArchiveAsync(owner, wallet.Id, default);
        var otherAccount = new LinkedAccount("other-acct", "Bank", 0, clock.GetUtcNow());
        await Assert.ThrowsAsync<LedgerRuleException>(() => bank.LinkAsync(owner, "test", otherAccount));
        var movement = new BankMovement("m1", "acct", 100, true, 900, clock.GetUtcNow(), null);
        await bank.ApplyMovementAsync("test", movement);
        Assert.Empty(await ledger.ListEntriesAsync(owner, 10, default));
        Assert.Contains(account.Id, await bank.FindLinkedAccountIdsAsync("test", [account.Id]));
        await wallets.RestoreAsync(owner, wallet.Id, null, default);
        Assert.Equal(0, await ledger.GetConfirmedBalanceAsync(owner));
        await Assert.ThrowsAsync<LedgerRuleException>(() => wallets.UnlinkAsync(owner, wallet.Id, account.Id, 1000, default));
        await bank.ApplyMovementAsync("test", movement);
        await bank.ApplyMovementAsync("test", movement);
        await bank.ReconcileAsync(owner, "test", account with { BalanceVnd = 900, AsOf = clock.GetUtcNow() });
        await Assert.ThrowsAsync<LedgerRuleException>(() => wallets.UnlinkAsync(owner, wallet.Id, account.Id, 1000, default));
        var manual = await wallets.UnlinkAsync(owner, wallet.Id, account.Id, 900, default);
        Assert.Null(manual.Provider);
        Assert.Equal(900, manual.BalanceVnd);
        await bank.ApplyMovementAsync("test", movement with { Id = "late" });
        await bank.LinkAsync(owner, "test", account, existingWalletId: wallet.Id, expectedBalance: 900);
        await bank.ApplyMovementAsync("test", movement with { Id = "old-replayed" });
        Assert.Equal("m1", Assert.Single(await ledger.ListEntriesAsync(owner, 10, default)).ProviderEventId);
    }

    /// <summary>Verifies expired archive releases bank account but keeps recorded movements.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task ExpiredArchiveReleasesBankAccountButKeepsRecordedMovements()
    {
        await using var scope = services.CreateAsyncScope();
        var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        var owner = Guid.NewGuid();
        var account = new LinkedAccount("expired-account", "Bank", 100, clock.GetUtcNow());
        var wallet = await bank.LinkAsync(owner, "test", account);
        await bank.ApplyMovementAsync("test", new BankMovement("m", account.Id, 1, true, 99, clock.GetUtcNow(), null));
        await wallets.ArchiveAsync(owner, wallet.Id, default);
        var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();
        await db.SourceWallets.Where(x => x.Id == wallet.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.ArchivedAt, clock.GetUtcNow().AddDays(-31)));
        db.ChangeTracker.Clear();
        await Assert.ThrowsAsync<LedgerRuleException>(() => wallets.RestoreAsync(owner, wallet.Id, null, default));
        await scope.ServiceProvider.GetRequiredService<ILedgerStore>().ExpireArchivesAsync(clock.GetUtcNow().AddDays(-30), default);
        Assert.DoesNotContain(account.Id, await bank.FindLinkedAccountIdsAsync("test", [account.Id]));
        Assert.Equal("Ví đã xóa", Assert.Single(await wallets.ListWalletsAsync(owner)).Name);
        Assert.Single(await scope.ServiceProvider.GetRequiredService<LedgerService>().ListEntriesAsync(owner, 10, default));
    }

    /// <summary>Verifies ledger transfer persists both legs and applying the same request is idempotent.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task LedgerTransferPersistsBothLegsAndApplyingTheSameRequestIsIdempotent()
    {
        var owner = Guid.NewGuid();
        var request = Guid.NewGuid();
        var date = clock.GetUtcNow().AddMinutes(-1);
        await using var scope = services.CreateAsyncScope();
        var ledger = scope.ServiceProvider.GetRequiredService<LedgerService>();
        var walletService = scope.ServiceProvider.GetRequiredService<WalletService>();
        var from = await walletService.CreateWalletAsync(owner, "Từ ví", 1000, default);
        var to = await walletService.CreateWalletAsync(owner, "Đến ví", 300, default);

        var transfers = scope.ServiceProvider.GetRequiredService<LedgerTransfers>();
        var transferId = await transfers.TransferManualAsync(owner, request, from.Id, to.Id, 200, date, null, default);
        Assert.Equal(transferId, await transfers.TransferManualAsync(owner, request, from.Id, to.Id, 200, date, null, default));
        var entries = await ledger.ListEntriesAsync(owner, 10, default);
        Assert.Equal(2, entries.Count);
        Assert.All(entries, entry =>
        {
            Assert.True(entry.IsClassified);
            Assert.Equal<Guid?>(transferId, entry.TransferId);
            Assert.Null(entry.PurposeWalletId);
        });
        var wallets = await walletService.ListWalletsAsync(owner, default);
        Assert.Equal(800, wallets.Single(wallet => wallet.Id == from.Id).BalanceVnd);
        Assert.Equal(500, wallets.Single(wallet => wallet.Id == to.Id).BalanceVnd);

        var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();
        var outgoing = await db.Entries.SingleAsync(x => x.UserId == owner && x.RequestId == request);
        outgoing.Remove();
        await db.SaveChangesAsync();
        await Assert.ThrowsAsync<LedgerRuleException>(() =>
            transfers.TransferManualAsync(owner, request, from.Id, to.Id, 200, date, null, default));
        Assert.Equal(2, await db.Entries.IgnoreQueryFilters().CountAsync(x => x.UserId == owner));
        wallets = await walletService.ListWalletsAsync(owner, default);
        Assert.Equal(800, wallets.Single(wallet => wallet.Id == from.Id).BalanceVnd);
        Assert.Equal(500, wallets.Single(wallet => wallet.Id == to.Id).BalanceVnd);
    }

    /// <summary>Verifies successful reconciliation resolves sync warning.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task SuccessfulReconciliationResolvesSyncWarning()
    {
        var owner = Guid.NewGuid();
        await using var scope = services.CreateAsyncScope();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        var account = new LinkedAccount("sync", "Bank", 1000, clock.GetUtcNow());
        var wallet = await bank.LinkAsync(owner, "test", account, default);
        await bank.NotifySyncFailureAsync(owner, wallet.Id, default);
        await bank.NotifySyncFailureAsync(owner, wallet.Id, default);
        var notifications = scope.ServiceProvider.GetRequiredService<NotificationService>();
        Assert.Single(await notifications.ListAsync(owner, 20, 0, default));
        await bank.ReconcileAsync(owner, "test", account, default);
        Assert.False(Assert.Single(await notifications.ListAsync(owner, 20, 0, default)).ConditionActive);
    }

    /// <summary>Verifies an expense without a purpose stays classified, is reported separately and can gain or drop a purpose.</summary>
    [PostgresFact]
    public async Task ManualExpenseWithoutPurpose_StaysClassifiedAndCanGainOrDropPurpose()
    {
        var owner = Guid.NewGuid();
        await using var scope = services.CreateAsyncScope();
        var provider = scope.ServiceProvider;
        var ledger = provider.GetRequiredService<LedgerService>();
        var walletService = provider.GetRequiredService<WalletService>();
        var wallet = await walletService.CreateWalletAsync(owner, "Cash", 10_000, default);
        var purpose = await walletService.CreatePurposeAsync(owner, "Food", default);
        var now = clock.GetUtcNow();
        var today = BusinessCalendar.Today(clock);

        var entry = await ledger.RecordAsync(owner, Guid.NewGuid(), wallet.Id, null, true, 3_000, now, null, default);
        Assert.True(entry.IsClassified);
        Assert.Null(entry.PurposeWalletId);
        Assert.Null(entry.GoalId);
        Assert.Empty(await ledger.ListEntriesAsync(owner, 50, default, 0, false));
        Assert.Equal(7_000, Assert.Single(await walletService.ListWalletsAsync(owner, default)).BalanceVnd);
        var group = Assert.Single(await ledger.GetScopedReportAsync(owner, today, today.AddDays(1)));
        Assert.Equal(new SpendingGroup(null, null, true, 3_000, EntryCount: 1), group);

        var assigned = await ledger.ChangeManualAsync(owner, entry.Id, 3_000, now, purpose.Id, null, false);
        Assert.Equal(purpose.Id, assigned.PurposeWalletId);
        var cleared = await ledger.ChangeManualAsync(owner, entry.Id, 3_000, now, null, null, false);
        Assert.Null(cleared.PurposeWalletId);
        Assert.True(cleared.IsClassified);
    }

    /// <summary>Verifies ledger changes trigger budget thresholds once.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task LedgerChangesTriggerBudgetThresholdsOnce()
    {
        var owner = Guid.NewGuid();
        await using var scope = services.CreateAsyncScope();
        var provider = scope.ServiceProvider;
        var ledger = provider.GetRequiredService<LedgerService>();
        var walletService = provider.GetRequiredService<WalletService>();
        var planningWorkflow = provider.GetRequiredService<PlanningWorkflow>();
        var wallet = await walletService.CreateWalletAsync(owner, "Cash", 10000, default);
        var purpose = await walletService.CreatePurposeAsync(owner, "Food", default);
        var period = await planningWorkflow.CreatePeriodAsync(owner, BusinessCalendar.Today(clock), "weekly", default);
        await planningWorkflow.ChangeAllocationAsync(owner, period.Id, Guid.NewGuid(), null, purpose.Id, 1000, default);

        await ledger.RecordAsync(owner, Guid.NewGuid(), wallet.Id, purpose.Id, true, 800, clock.GetUtcNow(), null, default);
        await ledger.RecordAsync(owner, Guid.NewGuid(), wallet.Id, purpose.Id, true, 200, clock.GetUtcNow(), null, default);
        await ledger.RecordAsync(owner, Guid.NewGuid(), wallet.Id, purpose.Id, true, 100, clock.GetUtcNow(), null, default);

        var notices = await provider.GetRequiredService<NotificationService>().ListAsync(owner, 20, 0, default);
        Assert.Single(notices, x => x.Kind == NotificationKinds.BudgetNear);
        Assert.Single(notices, x => x.Kind == NotificationKinds.BudgetExceeded);
        Assert.False(notices.Single(x => x.Kind == NotificationKinds.BudgetNear).ConditionActive);

        var batchPublisher = new BatchOnlyNotificationPublisher();
        var handler = new FinancialNotificationEventHandler(
            provider.GetRequiredService<PlanningService>(), provider.GetRequiredService<GoalService>(),
            ledger, batchPublisher, clock);
        await handler.HandleAsync(new FinancialStateChangedEvent(owner));
        Assert.Equal(1, batchPublisher.BatchCalls);
        Assert.Equal(3, batchPublisher.Requests.Count);
        Assert.All(batchPublisher.Requests, request => Assert.Equal(owner, request.UserId));
        Assert.Contains(batchPublisher.Requests, request => request.Kind == NotificationKinds.BudgetExceeded && request.Active);
    }

    /// <summary>Verifies replacing future plans preserves the plan effective today and removes superseded future versions.</summary>
    [PostgresFact]
    public async Task ReplacingFuturePlanPreservesTodaysPlan()
    {
        await using var scope = services.CreateAsyncScope();
        var planning = scope.ServiceProvider.GetRequiredService<PlanningService>();
        var owner = Guid.NewGuid();
        var today = BusinessCalendar.Today(clock);
        await planning.SavePlanAsync(owner, new BudgetPlan(today, "week", []), today);
        await planning.SavePlanAsync(owner, new BudgetPlan(today.AddDays(1), "month", []), today);
        await planning.SavePlanAsync(owner, new BudgetPlan(today.AddDays(2), "week", []), today);

        Assert.Equal(today, (await planning.GetPlanAsync(owner, today))!.EffectiveFrom);
        Assert.Equal(today, (await planning.GetPlanAsync(owner, today.AddDays(1)))!.EffectiveFrom);
        Assert.Equal(today.AddDays(2), (await planning.GetPlanAsync(owner, today.AddDays(2)))!.EffectiveFrom);
        var db = scope.ServiceProvider.GetRequiredService<PlanningDbContext>();
        Assert.Equal(2, await db.Plans.CountAsync(x => x.UserId == owner));
    }

    /// <summary>Verifies reclaiming accumulated savings larger than one monetary input uses valid audit chunks.</summary>
    [PostgresFact]
    public async Task SourceArchiveReclaimsLargeGoalSavingsInBoundedChunks()
    {
        await using var scope = services.CreateAsyncScope();
        var provider = scope.ServiceProvider;
        var owner = Guid.NewGuid();
        const long maxVnd = Pumo.Shared.Validation.InputRules.MaxVnd;
        var goal = new Goal(Guid.NewGuid(), owner, "Accumulated savings", maxVnd);
        SeedLegacySavings(goal, 2 * maxVnd + 10);
        var db = provider.GetRequiredService<PlanningDbContext>();
        db.Goals.Add(goal);
        await db.SaveChangesAsync();

        var handler = new RebalanceOnSourceArchive(
            provider.GetRequiredService<PlanningService>(), provider.GetRequiredService<GoalService>(),
            provider.GetRequiredService<ILedgerQueryFacade>(), clock);
        await handler.HandleAsync(new SourceWalletArchivedEvent(owner, Guid.NewGuid(), RemovedBalance: true));

        Assert.Equal(0, goal.SavedVnd);
        var movements = await db.GoalMovements.Where(x => x.GoalId == goal.Id).ToListAsync();
        Assert.Equal(3, movements.Count);
        Assert.All(movements, movement => Assert.InRange(movement.AmountVnd, -maxVnd, -1));
        Assert.Equal(-(2 * maxVnd + 10), movements.Sum(x => x.AmountVnd));
    }

    /// <summary>Verifies the combined goal reservation sum can exceed Int64 without overflowing during rebalance.</summary>
    [PostgresFact]
    public async Task SourceArchiveRebalancesGoalTotalsBeyondInt64()
    {
        await using var scope = services.CreateAsyncScope();
        var provider = scope.ServiceProvider;
        var owner = Guid.NewGuid();
        var today = BusinessCalendar.Today(clock);
        var first = new Goal(Guid.NewGuid(), owner, "First", Pumo.Shared.Validation.InputRules.MaxVnd);
        var second = new Goal(Guid.NewGuid(), owner, "Second", Pumo.Shared.Validation.InputRules.MaxVnd);
        SeedLegacySavings(first, long.MaxValue / 2 + 1);
        SeedLegacySavings(second, long.MaxValue / 2 + 1);
        var db = provider.GetRequiredService<PlanningDbContext>();
        db.Goals.AddRange(first, second);
        db.Periods.Add(new BudgetPeriod(Guid.NewGuid(), owner, today, today.AddDays(7)));
        await db.SaveChangesAsync();

        var handler = new RebalanceOnSourceArchive(
            provider.GetRequiredService<PlanningService>(), provider.GetRequiredService<GoalService>(),
            new MaximumBalanceLedger(), clock);
        await handler.HandleAsync(new SourceWalletArchivedEvent(owner, Guid.NewGuid(), RemovedBalance: true));

        Assert.Equal((Int128)long.MaxValue, (Int128)first.SavedVnd + second.SavedVnd);
        Assert.Equal(-1, Assert.Single(await db.GoalMovements.Where(x => x.GoalId == first.Id || x.GoalId == second.Id)
            .ToListAsync()).AmountVnd);
    }

    /// <summary>Seeds savings created before the 10^15 per-goal ceiling (#117 BUG-05), which the domain API now rejects.</summary>
    /// <param name="goal">Goal to seed.</param>
    /// <param name="savedVnd">Legacy saved amount, possibly above the current ceiling.</param>
    private static void SeedLegacySavings(Goal goal, long savedVnd) =>
        typeof(Goal).GetProperty(nameof(Goal.SavedVnd))!.GetSetMethod(nonPublic: true)!.Invoke(goal, [savedVnd]);

    private sealed class MaximumBalanceLedger : StubLedgerQueryFacadeBase
    {
        /// <summary>Models a confirmed aggregate balance at the Int64 boundary.</summary>
        public override Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(long.MaxValue);
    }

    private sealed class BatchOnlyNotificationPublisher : INotificationPublisher
    {
        public int BatchCalls { get; private set; }
        public IReadOnlyList<NotificationRequest> Requests { get; private set; } = [];

        /// <summary>Rejects individual publication so the regression test detects a return to per-line calls.</summary>
        public Task PublishAsync(NotificationRequest request, CancellationToken ct = default) =>
            throw new InvalidOperationException("Financial notifications must use the batch API.");

        /// <summary>Records the owner-scoped batch without touching the production notification store.</summary>
        public Task PublishBatchAsync(Guid userId, IReadOnlyList<NotificationRequest> requests, CancellationToken ct = default)
        {
            BatchCalls++;
            Requests = requests;
            return Task.CompletedTask;
        }

        /// <summary>Allows resolution of the owner's unclassified warning before threshold evaluation.</summary>
        public Task ResolveAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct = default) =>
            Task.CompletedTask;
    }
}
