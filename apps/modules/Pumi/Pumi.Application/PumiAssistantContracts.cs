// Purpose: Define AI interpretation, narration ports and internal assistant state contracts for Pumi.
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

/// <summary>Minimal backend-computed financial facts passed to Gemini strictly for Vietnamese explanation phrasing.</summary>
public sealed record PumiAiNarrateRequest(
    string Intent,
    string UserPrompt,
    string BackendFactsJson,
    long? MaxSuggestedAmountVnd = null);

/// <summary>Optional external AI port for intent extraction and grounded Vietnamese phrasing.</summary>
public interface IPumiAssistantAi
{
    /// <summary>Classifies user text into a structured financial intent using minimal mentioned entity context.</summary>
    Task<PumiAiIntentResult> InterpretAsync(PumiAiInterpretRequest request, CancellationToken ct);

    /// <summary>Phrases backend-computed financial facts into Vietnamese prose without inventing data.</summary>
    Task<string> NarrateAsync(PumiAiNarrateRequest request, CancellationToken ct);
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
    IReadOnlyList<Guid>? GoalIds,
    IReadOnlyList<string>? MissingFields);
