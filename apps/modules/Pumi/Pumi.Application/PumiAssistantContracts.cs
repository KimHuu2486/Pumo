// Purpose: Define AI interpretation port and internal assistant state contracts for Pumi.
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Pumi;

/// <summary>Minimal non-PII context passed to Gemini for intent and parameter extraction.</summary>
public sealed record PumiAiInterpretRequest(
    string Text,
    DateOnly Today,
    IReadOnlyList<string> SourceWalletNames,
    IReadOnlyList<string> PurposeWalletNames,
    IReadOnlyList<string> GoalNames);

/// <summary>Structured intent and parameters extracted from Vietnamese user input.</summary>
public sealed record PumiAiIntentResult(
    string Intent,
    long? AmountVnd = null,
    bool? IsExpense = null,
    DateOnly? OccurredDate = null,
    string? Note = null,
    string? SourceWalletHint = null,
    string? PurposeOrGoalHint = null,
    DateOnly? FirstFrom = null,
    DateOnly? FirstTo = null,
    DateOnly? SecondFrom = null,
    DateOnly? SecondTo = null,
    string? ClarifyReason = null);

/// <summary>Optional external AI port for structured intent extraction.</summary>
public interface IPumiAssistantAi
{
    /// <summary>Classifies user text into a structured financial intent using minimal mentioned entity context.</summary>
    Task<PumiAiIntentResult> InterpretAsync(PumiAiInterpretRequest request, CancellationToken ct);
}

/// <summary>Optional port that rephrases an answer whose figures were replaced by placeholders.</summary>
public interface IPumiNarrator
{
    /// <summary>Returns unverified text. Callers must check it before restoring the figures.</summary>
    Task<string> NarrateAsync(string kind, string maskedText, IReadOnlyList<string> names, CancellationToken ct);
}

internal enum BudgetPeriodQueryStatus
{
    OpenOrUnspecified,
    Closed,
    NonOpenRange
}

internal sealed record BudgetPeriodResolution(
    BudgetPeriodQueryStatus Status,
    PeriodSummary? MatchedPeriod = null,
    DateOnly? RangeFrom = null,
    DateOnly? RangeTo = null,
    string? Message = null);

internal sealed record ScopedFilterResolution(
    WalletSummary? Source,
    PurposeSummary? Purpose,
    PumiAssistantResponse? Clarify);

internal sealed record DraftCandidatesSnapshot(
    IReadOnlyList<Guid>? SourceWalletIds,
    IReadOnlyList<Guid>? PurposeWalletIds,
    IReadOnlyList<Guid>? GoalIds);
