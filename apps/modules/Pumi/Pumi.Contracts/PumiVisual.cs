// Purpose: Describe one chart, diagram, or interactive transaction list that the client draws next to a Pumi answer.
using System.Text.Json.Serialization;

namespace Pumo.Pumi;

/// <summary>One mark of a visual. The meaning of both values is given by the visual kind.</summary>
/// <param name="Label">Wallet name, date, transaction note or part of a flow.</param>
/// <param name="Value">Main figure.</param>
/// <param name="Reference">Budget of a purpose, target of a goal, earlier period, or amount after a transfer.</param>
/// <param name="Status">Budget state, role of a flow part, or transaction classification/direction marker.</param>
/// <param name="WalletId">Wallet or goal whose colour and icon the client may reuse.</param>
/// <param name="TransactionId">Backend-verified entry ID when this mark represents a real transaction.</param>
/// <param name="Detail">Optional secondary metadata line (for example date and wallet name).</param>
public sealed record PumiVisualItem(
    string Label,
    long Value,
    long? Reference = null,
    string? Status = null,
    Guid? WalletId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    Guid? TransactionId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? Detail = null);

/// <summary>Straight projection from the last known day to the end of the period.</summary>
public sealed record PumiVisualProjection(DateOnly From, DateOnly Today, DateOnly Until, long Value, DateOnly? ExceedOn);

/// <summary>Safe read-only UI action attached to a Pumi visual. Never mutates financial state.</summary>
/// <param name="Kind">Action allowlist: open_pending_queue or open_transaction.</param>
/// <param name="Count">Number of matching entries when relevant.</param>
/// <param name="TransactionId">Verified entry ID for open_transaction.</param>
/// <param name="AutoOpen">True only when the user explicitly asked to pop open the UI immediately.</param>
public sealed record PumiVisualAction(
    string Kind,
    int? Count = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    Guid? TransactionId = null,
    bool AutoOpen = false);

/// <summary>Figures computed by the backend for one visual. The model never supplies or sees this data.</summary>
/// <param name="Kind">One of bars, columns, compare, budget, goal, flow, projection, transfer, transactions.</param>
/// <param name="Title">What is drawn.</param>
/// <param name="Unit">Either vnd or count.</param>
/// <param name="Items">Marks in display order.</param>
/// <param name="Subtitle">Scope, date range, or split income/expense summary.</param>
/// <param name="Total">Income of a flow, average of columns, budget of a projection, or amount of a transfer.</param>
/// <param name="ValueLabel">Name of the main series.</param>
/// <param name="ReferenceLabel">Name of the reference series.</param>
/// <param name="Projection">Set only for a projection.</param>
/// <param name="Action">Optional read-only UI navigation/modal action.</param>
public sealed record PumiVisual(
    string Kind,
    string Title,
    string Unit,
    IReadOnlyList<PumiVisualItem> Items,
    string? Subtitle = null,
    long? Total = null,
    string? ValueLabel = null,
    string? ReferenceLabel = null,
    PumiVisualProjection? Projection = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    PumiVisualAction? Action = null);
