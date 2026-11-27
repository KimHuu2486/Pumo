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
        Assert.Contains(account.Id, await bank.LinkedAccountIdsAsync("test"));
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
        Assert.DoesNotContain(account.Id, await bank.LinkedAccountIdsAsync("test"));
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
    }
}
