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
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.IsPurposeActiveAsync");

    public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.HasManualWalletAsync");

    public Task<bool> OwnsSourceAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.OwnsSourceAsync");

    public Task<List<WalletSummary>> ListWalletsAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.ListWalletsAsync");

    public Task<List<PurposeSummary>> ListPurposesAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.ListPurposesAsync");

    public Task<WalletSummary> CreateWalletAsync(
        Guid userId,
        string name,
        long openingBalance,
        CancellationToken ct = default,
        string? sourceType = null,
        string? color = null,
        string? icon = null)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.CreateWalletAsync");

    public Task<PurposeSummary> CreatePurposeAsync(
        Guid userId,
        string name,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.CreatePurposeAsync");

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

    internal Task CheckWalletLimitAsync(Guid userId, bool source, CancellationToken ct)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.CheckWalletLimitAsync");

    internal static (string Display, string Normalized) WalletName(string name)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.WalletName");

    internal static WalletSummary Describe(SourceWallet wallet) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.Describe");

    internal static PurposeSummary Describe(PurposeWallet wallet) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.Describe");

    private static string ValidateSourceType(string type)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.ValidateSourceType");

    private static (string Color, string Icon) Appearance(string color, string icon)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.WalletService.Appearance");
}

/// <summary>Application service managing ledger transactions and implementing Ledger cross-module facades.</summary>
public sealed class LedgerService(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    TimeProvider clock,
    IIntegrationEventPublisher events) : ILedgerQueryFacade, ILedgerCommandFacade
{
    public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.ResumeUnreconciledBalancesFromAsync");

    public Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.GetConfirmedBalanceAsync");

    public Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.GetPurposeSpendingAsync");

    public Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.GetPeriodSnapshotAsync");

    public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.ListWalletOwnersAsync");

    public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.CountUnclassifiedEntriesAsync");

    public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.IsPurposeActiveAsync");

    public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.HasManualWalletAsync");

    public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.OwnsSourceWalletAsync");

    public Task<EntrySummary> GetEntryAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.GetEntryAsync");

    public Task<List<EntrySummary>> ListEntriesAsync(Guid userId, int limit, CancellationToken ct = default, int offset = 0) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.ListEntriesAsync");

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
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.RecordAsync");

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

    public Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand cmd, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.RecordManualEntryInTransactionAsync");

    public Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default)
    =>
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
        string? note = null)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.AdjustManualGoalExpenseInTransactionAsync");

    internal Task CheckManualQuotaAsync(Guid userId, DateTimeOffset now, int requested, CancellationToken ct)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.CheckManualQuotaAsync");

    internal static (DateTimeOffset FromUtc, DateTimeOffset UntilUtc) ToUtcWindow(DateOnly startOn, DateOnly endOnExclusive)
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.ToUtcWindow");

    internal static EntrySummary Describe(LedgerEntry entry) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerService.Describe");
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
    =>
        throw new NotImplementedException("TODO: Pumo.Ledger.LedgerReports.ReportAsync");
}
