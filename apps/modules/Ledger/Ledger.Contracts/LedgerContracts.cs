// Purpose: Define public DTOs, cross-module facades and integration events exposed by the Ledger bounded context.
using Pumo.BuildingBlocks;

namespace Pumo.Ledger;

/// <summary>Public projection of a source wallet (manual or linked).</summary>
public sealed record WalletSummary(
    Guid Id,
    string Name,
    long BalanceVnd,
    string? Provider,
    bool AwaitingReconciliation,
    string? ProviderAccountId = null,
    string SourceType = "cash",
    string Color = "#00583B",
    string Icon = "cash",
    DateTimeOffset? BalanceConfirmedAt = null,
    DateTimeOffset? ArchivedAt = null,
    DateTimeOffset? DeletedAt = null,
    DateTimeOffset? ExcludeBalanceUntil = null,
    long? ConfirmedBalanceVnd = null);

/// <summary>Public projection of a purpose wallet used to classify spending.</summary>
public sealed record PurposeSummary(
    Guid Id,
    string Name,
    bool IsActive,
    string Color = "#00583B",
    string Icon = "wallet");

/// <summary>Public projection of a recorded ledger entry (income, expense or internal transfer leg).</summary>
public sealed record EntrySummary(
    Guid Id,
    Guid SourceWalletId,
    Guid? PurposeWalletId,
    long AmountVnd,
    bool IsExpense,
    DateTimeOffset OccurredAt,
    string? Note,
    string? ProviderEventId,
    bool IsClassified,
    Guid? TransferId,
    Guid? GoalId);

/// <summary>Aggregated total grouped by classification and direction over a date range.</summary>
/// <remarks>EntryCount is the number of non-transfer entries contributing to TotalVnd.</remarks>
public sealed record SpendingGroup(Guid? PurposeWalletId, Guid? GoalId, bool IsExpense, long TotalVnd, int EntryCount = 0);

/// <summary>Non-transfer totals of one Vietnam day, wallet and classification.</summary>
public sealed record DailySpending(
    DateOnly Day, Guid SourceWalletId, Guid? PurposeWalletId, Guid? GoalId, bool IsExpense,
    long TotalVnd, int EntryCount, long LargestVnd);

/// <summary>Snapshot of confirmed wallet balance, purpose spending and purpose names for budget evaluation.</summary>
public sealed record LedgerPeriodSnapshot(
    long ConfirmedBalanceVnd,
    IReadOnlyDictionary<Guid, long> PurposeSpending,
    IReadOnlyDictionary<Guid, string> PurposeNames);

/// <summary>Command payload for recording a manual ledger entry inside an ambient cross-module workflow.</summary>
public sealed record RecordManualEntryCommand(
    Guid UserId,
    Guid RequestId,
    Guid SourceWalletId,
    Guid? PurposeWalletId,
    bool IsExpense,
    long AmountVnd,
    DateTimeOffset OccurredAt,
    string? Note,
    Guid? GoalId = null);

/// <summary>Public projection of an external bank or e-wallet account available for linking.</summary>
public sealed record BankAccountSummary(
    string Id,
    string Name,
    long BalanceVnd,
    DateTimeOffset AsOf,
    bool HasAuthoritativeBalance = true);

/// <summary>Integration event raised when a source wallet is archived or deleted.</summary>
public sealed record SourceWalletArchivedEvent(Guid UserId, Guid WalletId, bool RemovedBalance) : IIntegrationEvent;

/// <summary>Port exposing the active budget period boundary to source-wallet reconciliation logic.</summary>
public interface IWalletBudgetCalendar
{
    /// <summary>Returns the end timestamp of the owner's current or next budget period, if any.</summary>
    Task<DateTimeOffset?> CurrentPeriodEndAsync(Guid owner, CancellationToken ct);
}

/// <summary>Coalesced integration event raised whenever a user's wallet balances, entries, budgets or goals change.</summary>
public sealed record FinancialStateChangedEvent(Guid UserId) : ICoalescedIntegrationEvent;

/// <summary>Integration event raised when a manual ledger entry is soft-deleted so dependent links can be cleared.</summary>
public sealed record LedgerEntryRemovedEvent(Guid UserId, Guid EntryId) : IIntegrationEvent;

/// <summary>Integration event raised when an active purpose wallet is paused so open-period remaining budget is reclaimed.</summary>
public sealed record PurposeWalletPausedEvent(Guid UserId, Guid PurposeId) : IIntegrationEvent;

/// <summary>Public projection of a keyword-based expense classification rule (suggest-only).</summary>
public sealed record ClassificationRuleSummary(
    Guid Id,
    string Pattern,
    bool IsExpense,
    Guid PurposeWalletId,
    DateTimeOffset CreatedAt);

/// <summary>One item in a batch classification request for synced pending movements.</summary>
public sealed record BatchClassifyItem(
    Guid EntryId,
    Guid? PurposeWalletId,
    bool Skip = false,
    string? Note = null);

/// <summary>Summary returned after atomically classifying or skipping a batch of pending movements.</summary>
public sealed record BatchClassifyResult(
    int ClassifiedCount,
    int SkippedCount,
    IReadOnlyList<EntrySummary> Entries);

/// <summary>Port implemented by other bounded contexts to report references blocking hard deletion of an unused purpose wallet.</summary>
public interface IPurposeWalletUsageChecker
{
    /// <summary>Returns whether any records in the implementing bounded context reference the given purpose wallet.</summary>
    Task<bool> HasReferencesAsync(Guid userId, Guid purposeId, CancellationToken ct = default);
}

/// <summary>Read-only facade exposing Ledger queries to other bounded contexts.</summary>
public interface ILedgerQueryFacade
{
    Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default);
    Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default);
    Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default);
    Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default);
    Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default);
    Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default);
    Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default);
    Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default);
    Task<EntrySummary> GetEntryAsync(Guid userId, Guid entryId, CancellationToken ct = default);
    /// <summary>Lists owned goal expense entry identifiers occurring within the supplied UTC interval.</summary>
    Task<IReadOnlyList<Guid>> ListGoalExpenseEntryIdsAsync(Guid userId, Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, CancellationToken ct = default);
    Task<IReadOnlyList<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct = default);
    Task<IReadOnlyList<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct = default);
    Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(
        Guid userId,
        DateOnly startOn,
        DateOnly endOnExclusive,
        Guid? sourceWalletId = null,
        Guid? purposeWalletId = null,
        CancellationToken ct = default);
    /// <summary>Returns daily totals for business dates, never single entries.</summary>
    Task<IReadOnlyList<DailySpending>> GetDailySpendingAsync(
        Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default);
    /// <summary>Searches non-transfer entries by business date range and optional filters.</summary>
    Task<IReadOnlyList<EntrySummary>> SearchEntriesAsync(
        Guid userId,
        DateOnly startOn,
        DateOnly endOnExclusive,
        string? keyword = null,
        Guid? sourceWalletId = null,
        Guid? purposeWalletId = null,
        bool? isExpense = null,
        long? minAmountVnd = null,
        long? maxAmountVnd = null,
        int limit = 20,
        CancellationToken ct = default,
        bool? isClassified = null) => Task.FromResult<IReadOnlyList<EntrySummary>>([]);
}

/// <summary>Write facade exposing atomic Ledger entry mutations to cross-module application workflows.</summary>
public interface ILedgerCommandFacade
{
    Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct);
    Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand command, CancellationToken ct = default);
    Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default);
    Task<EntrySummary> ClassifyInTransactionAsync(
        Guid userId,
        Guid entryId,
        Guid? purposeId,
        CancellationToken ct = default,
        string? note = null);
    Task AdjustManualGoalExpenseInTransactionAsync(
        Guid userId,
        Guid entryId,
        Guid goalId,
        long amountVnd,
        bool remove,
        CancellationToken ct = default,
        Guid? sourceWalletId = null,
        DateTimeOffset? occurredAt = null,
        string? note = null);
}
