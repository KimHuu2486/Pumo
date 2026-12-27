// Purpose: Describe one chart or diagram that the client draws next to a Pumi answer.
namespace Pumo.Pumi;

/// <summary>One mark of a visual. The meaning of both values is given by the visual kind.</summary>
/// <param name="Label">Wallet name, date or part of a flow.</param>
/// <param name="Value">Main figure.</param>
/// <param name="Reference">Budget of a purpose, target of a goal, earlier period, or amount after a transfer.</param>
/// <param name="Status">Budget state or role of a flow part.</param>
/// <param name="WalletId">Wallet or goal whose colour and icon the client may reuse.</param>
public sealed record PumiVisualItem(
    string Label, long Value, long? Reference = null, string? Status = null, Guid? WalletId = null);

/// <summary>Straight projection from the last known day to the end of the period.</summary>
public sealed record PumiVisualProjection(DateOnly From, DateOnly Today, DateOnly Until, long Value, DateOnly? ExceedOn);

/// <summary>Figures computed by the backend for one visual. The model never supplies or sees this data.</summary>
/// <param name="Kind">One of bars, columns, compare, budget, goal, flow, projection, transfer.</param>
/// <param name="Title">What is drawn.</param>
/// <param name="Unit">Either vnd or count.</param>
/// <param name="Items">Marks in display order.</param>
/// <param name="Subtitle">Scope or date range.</param>
/// <param name="Total">Income of a flow, average of columns, budget of a projection, or amount of a transfer.</param>
/// <param name="ValueLabel">Name of the main series.</param>
/// <param name="ReferenceLabel">Name of the reference series.</param>
/// <param name="Projection">Set only for a projection.</param>
public sealed record PumiVisual(
    string Kind,
    string Title,
    string Unit,
    IReadOnlyList<PumiVisualItem> Items,
    string? Subtitle = null,
    long? Total = null,
    string? ValueLabel = null,
    string? ReferenceLabel = null,
    PumiVisualProjection? Projection = null);
