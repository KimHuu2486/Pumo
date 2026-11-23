// Purpose: Implement Ledger application use cases, cross-module facades, bank synchronization and reporting.
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Notifications;
using Pumo.Recurring;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Ledger;

/// <summary>Application service managing source and purpose wallet lifecycles and quotas.</summary>
public sealed class WalletService(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    IIntegrationEventPublisher events, TimeProvider clock, IWalletBudgetCalendar calendar)
{
    public Task<bool> IsPurposeActiveAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        store.IsPurposeActiveAsync(userId, id, ct);

    public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) =>
        store.HasManualWalletAsync(userId, ct);

    public Task<bool> OwnsSourceAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
        store.OwnsSourceWalletAsync(userId, walletId, ct);

    public Task<List<WalletSummary>> ListWalletsAsync(Guid userId, CancellationToken ct = default) =>
        store.ListSourceWalletsAsync(userId, ct);

    public Task<List<PurposeSummary>> ListPurposesAsync(Guid userId, CancellationToken ct = default) =>
        store.ListPurposeWalletsAsync(userId, ct);

    public Task<WalletSummary> CreateWalletAsync(
        Guid userId,
        string name,
        long openingBalance,
        CancellationToken ct = default,
        string? sourceType = null,
        string? color = null,
        string? icon = null)
    {
        InputRules.OpeningBalance.ValidateAndThrow(openingBalance);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            await CheckWalletLimitAsync(userId, source: true, token);
            var (displayName, normalizedName) = WalletName(name);
            if (await store.SourceNameExistsAsync(userId, normalizedName, null, token))
            {
                throw new LedgerRuleException("Tên ví nguồn đã tồn tại.");
            }

            var wallet = new SourceWallet
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                Name = displayName,
                NormalizedName = normalizedName,
                SourceType = ValidateSourceType(sourceType ?? "cash")
            };
            wallet.ApplyManualBalanceChange(openingBalance);
            if (color is not null || icon is not null)
            {
                (wallet.Color, wallet.Icon) = Appearance(color ?? wallet.Color, icon ?? wallet.Icon);
            }

            await store.AddSourceWalletAsync(wallet, token);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return Describe(wallet);
        }, ct: ct);
    }

    public Task<PurposeSummary> CreatePurposeAsync(
        Guid userId,
        string name,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            await CheckWalletLimitAsync(userId, source: false, token);
            var (displayName, normalizedName) = WalletName(name);
            if (await store.PurposeNameExistsAsync(userId, normalizedName, null, token))
            {
                throw new LedgerRuleException("Tên ví mục đích đã tồn tại.");
            }

            var purpose = new PurposeWallet
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                Name = displayName,
                NormalizedName = normalizedName
            };
            if (color is not null || icon is not null)
            {
                (purpose.Color, purpose.Icon) = Appearance(color ?? purpose.Color, icon ?? purpose.Icon);
            }

            await store.AddPurposeWalletAsync(purpose, token);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return Describe(purpose);
        }, ct: ct);

    public Task<WalletSummary> UpdateSourceAsync(
        Guid owner,
        Guid id,
        string? name,
        string? type,
        string? color,
        string? icon,
        CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.UpdateSourceAsync");

    public Task<PurposeSummary> UpdatePurposeAsync(
        Guid owner,
        Guid id,
        string? name,
        bool? active,
        string? color,
        string? icon,
        CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.UpdatePurposeAsync");

    public Task<PurposeSummary> SetPurposeStatusAsync(Guid userId, Guid id, bool active, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.SetPurposeStatusAsync");

    public Task<WalletSummary> ArchiveAsync(Guid owner, Guid id, CancellationToken ct) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.ArchiveAsync");

    public Task<WalletSummary> RestoreAsync(Guid owner, Guid id, string? name, CancellationToken ct) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.RestoreAsync");

    public Task<WalletSummary> UnlinkAsync(Guid owner, Guid id, string accountId, long balance, CancellationToken ct) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.UnlinkAsync");

    internal async Task CheckWalletLimitAsync(Guid userId, bool source, CancellationToken ct)
    {
        var (sourceCount, purposeCount) = await store.CountWalletsAsync(userId, ct);
        if ((source && sourceCount >= 20) || sourceCount + purposeCount >= 100)
        {
            throw new LedgerRuleException("Đã đạt hạn mức ví.");
        }
    }

    internal static (string Display, string Normalized) WalletName(string name)
    {
        InputRules.Name.ValidateAndThrow(name);
        var display = name.Trim().Normalize();
        return (display, display.ToUpperInvariant());
    }

    internal static WalletSummary Describe(SourceWallet wallet) =>
        new(wallet.Id, wallet.Name, wallet.BalanceVnd, wallet.Provider, wallet.AwaitingReconciliation,
            wallet.ProviderAccountId, wallet.SourceType, wallet.Color, wallet.Icon, wallet.BalanceConfirmedAt, wallet.ArchivedAt, wallet.DeletedAt, wallet.ExcludeBalanceUntil, BalanceSyncModeCodes.Format(wallet.BalanceSyncMode));

    internal static PurposeSummary Describe(PurposeWallet wallet) =>
        new(wallet.Id, wallet.Name, wallet.IsActive, wallet.Color, wallet.Icon);

    private static string ValidateSourceType(string type)
    {
        new SourceTypeValidator().ValidateAndThrow(type);
        return type;
    }

    private static (string Color, string Icon) Appearance(string color, string icon)
    {
        new WalletAppearanceInputValidator().ValidateAndThrow(new WalletAppearanceInput(color, icon));
        return (color, icon);
    }
}

/// <summary>Application service managing ledger transactions and implementing Ledger cross-module facades.</summary>
public sealed class LedgerService(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    TimeProvider clock,
    IIntegrationEventPublisher events) : ILedgerQueryFacade, ILedgerCommandFacade
{
    public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) =>
        store.ResumeUnreconciledBalancesFromAsync(owner, start, ct);

    public Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) =>
        store.SumConfirmedBalanceAsync(userId, ct);

    public Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default)
    {
        var (fromUtc, untilUtc) = ToUtcWindow(startOn, endOnExclusive);
        return store.SumPurposeSpendingAsync(userId, fromUtc, untilUtc, ct);
    }

    public async Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default)
    {
        var (fromUtc, untilUtc) = ToUtcWindow(startOn, endOnExclusive);
        var balance = await store.SumConfirmedBalanceAsync(userId, ct);
        var spending = await store.SumPurposeSpendingAsync(userId, fromUtc, untilUtc, ct);
        var names = await store.GetPurposeNamesAsync(userId, ct);
        return new LedgerPeriodSnapshot(balance, spending, names);
    }

    public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) =>
        store.ListWalletOwnersAsync(ct);

    public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) =>
        store.CountUnclassifiedEntriesAsync(userId, ct);

    public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) =>
        store.IsPurposeActiveAsync(userId, purposeId, ct);

    public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) =>
        store.HasManualWalletAsync(userId, ct);

    public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
        store.OwnsSourceWalletAsync(userId, walletId, ct);

    public async Task<EntrySummary> GetEntryAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        Describe(await store.FindEntryAsync(userId, id, ct)
            ?? throw new LedgerRuleException("Không tìm thấy giao dịch."));

    public async Task<IReadOnlyList<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct = default) =>
        await store.ListSourceWalletsAsync(userId, ct);

    public async Task<IReadOnlyList<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct = default) =>
        await store.ListPurposeWalletsAsync(userId, ct);

    public async Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(
        Guid userId,
        DateOnly startOn,
        DateOnly endOnExclusive,
        Guid? sourceWalletId = null,
        Guid? purposeWalletId = null,
        CancellationToken ct = default)
    {
        new ReportRangeInputValidator().ValidateAndThrow(new ReportRangeInput(startOn, endOnExclusive));
        var (fromUtc, untilUtc) = ToUtcWindow(startOn, endOnExclusive);
        return await store.AggregateScopedReportAsync(userId, fromUtc, untilUtc, sourceWalletId, purposeWalletId, ct);
    }

    public Task<List<EntrySummary>> ListEntriesAsync(Guid userId, int limit, CancellationToken ct = default, int offset = 0) =>
        store.ListEntriesAsync(userId, Math.Clamp(limit, 1, 200), Math.Max(0, offset), ct);

    public Task<EntrySummary> ClassifyAsync(Guid userId, Guid entryId, Guid? purposeId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.ClassifyAsync");

    public Task<EntrySummary> RecordAsync(
        Guid userId,
        Guid requestId,
        Guid walletId,
        Guid? purposeId,
        bool isExpense,
        long amount,
        DateTimeOffset occurredAt,
        string? note,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            return await RecordManualEntryInTransactionAsync(new RecordManualEntryCommand(
                userId, requestId, walletId, purposeId, isExpense, amount, occurredAt, note), token);
        }, ct: ct);

    public Task<EntrySummary> ChangeManualAsync(
        Guid userId,
        Guid id,
        long? amount,
        DateTimeOffset? occurredAt,
        Guid? purposeId,
        string? note,
        bool remove,
        CancellationToken ct = default,
        Guid? sourceWalletId = null) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.ChangeManualAsync");

    public async Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand cmd, CancellationToken ct = default)
    {
        new ManualEntryInputValidator().ValidateAndThrow(new ManualEntryInput(
            cmd.RequestId, cmd.AmountVnd, cmd.OccurredAt, cmd.Note, cmd.IsExpense, cmd.PurposeWalletId, cmd.GoalId));

        var occurredAt = new DateTimeOffset(cmd.OccurredAt.UtcTicks - cmd.OccurredAt.UtcTicks % 10, TimeSpan.Zero);
        var previous = await store.FindEntryIncludingDeletedByRequestAsync(cmd.UserId, cmd.RequestId, ct);
        if (previous is not null)
        {
            if (previous.IsDeleted || previous.SourceWalletId != cmd.SourceWalletId || previous.PurposeWalletId != cmd.PurposeWalletId ||
                previous.IsExpense != cmd.IsExpense || previous.AmountVnd != cmd.AmountVnd ||
                previous.OccurredAt != occurredAt || previous.Note != cmd.Note || previous.GoalId != cmd.GoalId || previous.TransferId.HasValue)
            {
                throw new LedgerRuleException("Mã yêu cầu đã được dùng với dữ liệu khác.");
            }

            return Describe(previous);
        }

        var wallet = await store.FindSourceWalletAsync(cmd.UserId, cmd.SourceWalletId, ct);
        if (wallet is null || wallet.Provider is not null)
        {
            throw new LedgerRuleException("Chọn ví nguồn thủ công của bạn.");
        }

        if (cmd.PurposeWalletId is Guid purposeId && !await store.IsPurposeActiveAsync(cmd.UserId, purposeId, ct))
        {
            throw new LedgerRuleException("Chọn ví mục đích đang hoạt động của bạn.");
        }

        var balanceDelta = cmd.IsExpense ? -cmd.AmountVnd : cmd.AmountVnd;
        wallet.ValidateManualBalanceChange(balanceDelta);

        var now = clock.GetUtcNow();
        await CheckManualQuotaAsync(cmd.UserId, now, 1, ct);

        var entry = new LedgerEntry(cmd.AmountVnd, occurredAt.ToUniversalTime(), cmd.Note)
        {
            Id = Guid.NewGuid(),
            UserId = cmd.UserId,
            SourceWalletId = cmd.SourceWalletId,
            IsExpense = cmd.IsExpense,
            CreatedAt = now,
            RequestId = cmd.RequestId
        };
        entry.RecordManualClassification(cmd.PurposeWalletId, cmd.GoalId);
        wallet.ApplyManualBalanceChange(balanceDelta);
        await store.AddEntryAsync(entry, ct);
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(cmd.UserId));
        return Describe(entry);
    }

    public Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.AssignGoalInTransactionAsync");

    public Task AdjustManualGoalExpenseInTransactionAsync(
        Guid userId,
        Guid entryId,
        Guid goalId,
        long amountVnd,
        bool remove,
        CancellationToken ct = default,
        Guid? sourceWalletId = null,
        DateTimeOffset? occurredAt = null,
        string? note = null) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.AdjustManualGoalExpenseInTransactionAsync");

    internal async Task CheckManualQuotaAsync(Guid userId, DateTimeOffset now, int requested, CancellationToken ct)
    {
        var offset = BusinessCalendar.Offset;
        var dayStart = new DateTimeOffset(now.ToOffset(offset).Date, offset).ToUniversalTime();
        var dayEnd = dayStart.AddDays(1);
        if (await store.CountManualEntriesCreatedInRangeAsync(userId, dayStart, dayEnd, ct) > 200 - requested)
        {
            throw new LedgerRuleException("Đã đạt hạn mức 200 giao dịch thủ công mỗi ngày.");
        }
    }

    internal static (DateTimeOffset FromUtc, DateTimeOffset UntilUtc) ToUtcWindow(DateOnly startOn, DateOnly endOnExclusive)
    {
        var offset = BusinessCalendar.Offset;
        var from = new DateTimeOffset(startOn.ToDateTime(TimeOnly.MinValue), offset).ToUniversalTime();
        var until = new DateTimeOffset(endOnExclusive.ToDateTime(TimeOnly.MinValue), offset).ToUniversalTime();
        return (from, until);
    }

    internal static EntrySummary Describe(LedgerEntry entry) =>
        new(entry.Id, entry.SourceWalletId, entry.PurposeWalletId, entry.AmountVnd, entry.IsExpense,
            entry.OccurredAt, entry.Note, entry.ProviderEventId, entry.IsClassified, entry.TransferId, entry.GoalId);
}

/// <summary>Application service managing internal fund transfers across manual and linked source wallets.</summary>
public sealed class LedgerTransfers(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    LedgerService ledger,
    IRecurringQueryFacade recurringQueries,
    TimeProvider clock,
    IIntegrationEventPublisher events)
{
    public Task<Guid> TransferManualAsync(
        Guid userId,
        Guid requestId,
        Guid fromId,
        Guid toId,
        long amount,
        DateTimeOffset occurredAt,
        string? note,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerTransfers.TransferManualAsync");

    public Task<Guid> PairTransferAsync(Guid userId, Guid outgoingId, Guid incomingId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerTransfers.PairTransferAsync");

    public Task<Guid> CreateManualCounterpartAsync(Guid userId, Guid linkedEntryId, Guid manualWalletId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerTransfers.CreateManualCounterpartAsync");
}

/// <summary>Application service managing bank account linking, webhook ingestion and balance reconciliation.</summary>
public sealed class BankSynchronization(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    WalletService wallets,
    TimeProvider clock,
    INotificationPublisher notices,
    IIntegrationEventPublisher events)
{
    private const int ProviderAccountLockNamespace = 13;

    public Task<HashSet<string>> LinkedAccountIdsAsync(string provider, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.BankSynchronization.LinkedAccountIdsAsync");

    public Task<string> GetLinkedAccountIdAsync(Guid userId, Guid walletId, string provider, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.BankSynchronization.GetLinkedAccountIdAsync");

    public Task NotifySyncFailureAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.BankSynchronization.NotifySyncFailureAsync");

    public Task<WalletSummary> LinkAsync(
        Guid userId,
        string provider,
        LinkedAccount account,
        CancellationToken ct = default,
        Guid? existingWalletId = null,
        string? displayName = null,
        long? expectedBalance = null,
        long? initialBalanceVnd = null) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.BankSynchronization.LinkAsync");

    public Task<WalletSummary> SynchronizeAsync(Guid owner, Guid walletId, string provider, IBankGateway gateway, CancellationToken ct)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.BankSynchronization.SynchronizeAsync");

    public Task ApplyMovementAsync(string provider, BankMovement movement, CancellationToken ct = default, Guid? expectedOwnerId = null)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.BankSynchronization.ApplyMovementAsync");

    public Task<WalletSummary> ReconcileAsync(Guid userId, string provider, LinkedAccount account, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.BankSynchronization.ReconcileAsync");
}

/// <summary>Application query service computing date-bounded cashflow breakdowns.</summary>
public sealed class LedgerReports(ILedgerStore store)
{
    public Task<List<SpendingGroup>> ReportAsync(Guid userId, DateOnly start, DateOnly end, CancellationToken ct = default)
    {
        new ReportRangeInputValidator().ValidateAndThrow(new ReportRangeInput(start, end));
        var (fromUtc, untilUtc) = LedgerService.ToUtcWindow(start, end);
        return store.AggregateReportAsync(userId, fromUtc, untilUtc, ct);
    }
}
