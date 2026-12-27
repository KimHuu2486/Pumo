// Purpose: Define public DTOs exposed by the Pumi AI assistant bounded context.
namespace Pumo.Pumi;

/// <summary>Selectable wallet, purpose or goal option returned when Pumi detects multiple candidates or needs clarification.</summary>
public sealed record PumiNamedOption(
    Guid Id,
    string Name,
    string Kind,
    long? BalanceOrRemainingVnd = null,
    bool? IsUncertain = null);

/// <summary>Public projection of an AI/NLP transaction draft awaiting user confirmation.</summary>
public sealed record DraftSummary(
    Guid Id,
    long? AmountVnd,
    bool? IsExpense,
    bool Cancelled,
    Guid? TransactionId,
    DateOnly? ReceiptDate = null,
    string? Merchant = null,
    DateTimeOffset? ExpiresAt = null,
    string? Note = null,
    DateOnly? OccurredDate = null,
    Guid? SourceWalletId = null,
    Guid? PurposeWalletId = null,
    Guid? GoalId = null,
    IReadOnlyList<string>? MissingFields = null,
    IReadOnlyList<PumiNamedOption>? CandidateSourceWallets = null,
    IReadOnlyList<PumiNamedOption>? CandidatePurposeWallets = null,
    IReadOnlyList<PumiNamedOption>? CandidateGoals = null);

/// <summary>Backend-authoritative wallet balance or purpose remaining snapshot for U503.</summary>
public sealed record PumiWalletBalanceFact(
    Guid WalletId,
    string Name,
    string WalletKind,
    long? BalanceVnd,
    long? RemainingVnd,
    long? AllocatedVnd,
    long? SpentVnd,
    DateTimeOffset? AsOf,
    bool IsUnknown,
    string? StatusNote);

/// <summary>Backend-computed financial query answer payload for U503.</summary>
public sealed record PumiAnswerPayload(
    string ScopeLabel,
    DateTimeOffset? AsOf,
    DateOnly? StartOn,
    DateOnly? EndOnInclusive,
    long? TotalIncomeVnd,
    long? TotalExpenseVnd,
    long UnclassifiedExpenseVnd,
    long GoalExpenseVnd,
    bool HasUnknownData,
    string? UnknownReason,
    IReadOnlyList<PumiWalletBalanceFact> Wallets);

/// <summary>Category or goal spending contribution between two comparison periods (U504).</summary>
public sealed record PumiContributionFact(
    string GroupKey,
    string Name,
    long FirstPeriodVnd,
    long SecondPeriodVnd,
    long DeltaVnd);

/// <summary>Backend-computed two-period spending comparison payload for U504.</summary>
public sealed record PumiComparePayload(
    DateOnly FirstFrom,
    DateOnly FirstTo,
    DateOnly SecondFrom,
    DateOnly SecondTo,
    string ScopeLabel,
    Guid? SourceWalletId,
    Guid? PurposeWalletId,
    long FirstExpenseVnd,
    long SecondExpenseVnd,
    long DifferenceVnd,
    decimal? ChangePercent,
    bool BaseIsZero,
    long UnclassifiedExpenseVnd,
    long GoalExpenseVnd,
    bool HasIncompleteData,
    string? IncompleteReason,
    IReadOnlyList<PumiContributionFact> Contributions);

/// <summary>Spending forecast and remaining runway for one purpose wallet in the open budget period.</summary>
public sealed record PumiPurposeForecast(
    Guid PurposeId,
    string Name,
    string Status,
    long AllocatedVnd,
    long SpentVnd,
    int DaysRemaining,
    long? ProjectedSpendVnd,
    long? ProjectedOverspendVnd,
    DateOnly? ExceedOn,
    int? RunwayDays,
    long? SafeDailySpendVnd);

/// <summary>Per-purpose budget line included in U505 adjustment analysis.</summary>
public sealed record PumiBudgetSuggestionLine(
    Guid PurposeId,
    string Name,
    long AllocatedVnd,
    long SpentVnd,
    long RemainingVnd,
    decimal? UtilizationPercent,
    int? Priority);

/// <summary>Backend-bounded budget adjustment suggestion payload for U505.</summary>
public sealed record PumiSuggestionPayload(
    Guid? PeriodId,
    DateOnly? PeriodStart,
    DateOnly? PeriodEnd,
    long ConfirmedBalanceVnd,
    long AvailableUnallocatedVnd,
    long ShortfallVnd,
    bool CanApply,
    string? ActionKind,
    Guid? FromPurposeId,
    string? FromPurposeName,
    Guid? TargetPurposeId,
    string? TargetPurposeName,
    long? SuggestedAmountVnd,
    string Basis,
    IReadOnlyList<PumiBudgetSuggestionLine> Lines);

/// <summary>Clarification payload asking the user for missing details or disambiguation (U502/U503/U504/U505).</summary>
public sealed record PumiClarifyPayload(
    string Reason,
    IReadOnlyList<string> MissingFields,
    IReadOnlyList<PumiNamedOption> CandidateWallets,
    IReadOnlyList<PumiNamedOption> CandidatePurposes,
    IReadOnlyList<PumiNamedOption> CandidateGoals);

/// <summary>Unified response envelope returned by Pumi assistant query and compare endpoints.</summary>
public sealed record PumiAssistantResponse(
    string Kind,
    string Message,
    int UsageToday,
    DraftSummary? Draft = null,
    PumiClarifyPayload? Clarify = null,
    PumiAnswerPayload? Answer = null,
    PumiComparePayload? Compare = null,
    PumiSuggestionPayload? Suggestion = null);
