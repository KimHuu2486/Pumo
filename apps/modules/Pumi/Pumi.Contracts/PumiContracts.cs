// Purpose: Define public DTOs exposed by the Pumi AI assistant bounded context.
using System.Text.Json.Serialization;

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
    IReadOnlyList<PumiWalletBalanceFact> Wallets,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<PumiPurposeForecast>? Forecasts = null,
    // Set only when the user asked for a daily amount: full days left in the period after today.
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    int? DailyDaysRemaining = null);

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

/// <summary>One purpose warning with the same wording as the assistant answer.</summary>
public sealed record PumiInsight(Guid PurposeId, string Status, string Message, PumiPurposeForecast Forecast);

/// <summary>Prioritized warnings for the authenticated user's open budget period.</summary>
public sealed record PumiInsightsResponse(IReadOnlyList<PumiInsight> Items);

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
    IReadOnlyList<PumiBudgetSuggestionLine> Lines,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<PumiPurposeForecast>? Forecasts = null);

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
    PumiSuggestionPayload? Suggestion = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    PumiVisual? Visual = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    PumiPlan? Plan = null);

/// <summary>Proposed budget of one purpose. The current and spent amounts are zero when planning the next period.</summary>
/// <param name="UsualVnd">Average spending of recent closed periods.</param>
public sealed record PumiPlanLine(Guid Id, string Name, long CurrentVnd, long SpentVnd, long UsualVnd, long ProposedVnd);

/// <summary>A budget proposal that the user may edit and save. Pumi itself saves nothing.</summary>
/// <param name="Current">Adjusts the open period instead of planning the next one.</param>
/// <param name="Until">Last day, included.</param>
/// <param name="Cadence">Length of a planned period, week or month.</param>
/// <param name="Days">Days that the unspent amounts must last.</param>
/// <param name="GoalsVnd">Automatic goal savings already in the saved plan.</param>
/// <param name="LeftVnd">Unallocated money after the proposal, negative when it needs more than there is. Open period only.</param>
/// <param name="ReplacesSaved">A plan for a later period is already saved.</param>
public sealed record PumiPlan(
    bool Current, DateOnly From, DateOnly Until, string Cadence, int Days, int HistoryPeriods, long UsualIncomeVnd,
    long GoalsVnd, long? LeftVnd, bool ReplacesSaved, IReadOnlyList<PumiPlanLine> Lines);

/// <summary>Status of the user's Zalo Pumi Bot connection.</summary>
public sealed record ZaloBotStatusResponse(
    bool Enabled,
    bool Linked,
    string? BotUsername = null,
    string? DisplayName = null,
    DateTimeOffset? LinkedAt = null,
    DateTimeOffset? LastInteractionAt = null,
    bool AlertsEnabled = false);

/// <summary>Opt in or out of proactive alerts on the linked Zalo chat.</summary>
public sealed record UpdateZaloBotAlertsRequest(bool Enabled);

/// <summary>Short-lived pairing code used to link a private Zalo chat with the authenticated Pumo account.</summary>
public sealed record ZaloBotLinkCodeResponse(
    string Code,
    DateTimeOffset ExpiresAt,
    string? BotUsername,
    string Command);

/// <summary>Status of the user's Telegram Pumi Bot connection.</summary>
public sealed record TelegramBotStatusResponse(
    bool Enabled,
    bool Linked,
    string? BotUsername = null,
    string? DisplayName = null,
    DateTimeOffset? LinkedAt = null,
    DateTimeOffset? LastInteractionAt = null,
    bool AlertsEnabled = true);

/// <summary>Request payload toggling proactive Telegram alerts for the linked chat.</summary>
public sealed record UpdateTelegramBotAlertsRequest(bool Enabled);

/// <summary>Short-lived pairing code and optional deep link used to link a private Telegram chat with the authenticated Pumo account.</summary>
public sealed record TelegramBotLinkCodeResponse(
    string Code,
    DateTimeOffset ExpiresAt,
    string? BotUsername,
    string Command,
    string? DeepLink = null);
