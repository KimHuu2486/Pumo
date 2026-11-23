// Purpose: Define public DTOs exposed by the Pumi AI assistant bounded context.
namespace Pumo.Pumi;

/// <summary>Public projection of an AI/NLP transaction draft awaiting user confirmation.</summary>
public sealed record DraftSummary(
    Guid Id,
    long? AmountVnd,
    bool? IsExpense,
    bool Cancelled,
    Guid? TransactionId,
    DateOnly? ReceiptDate = null,
    string? Merchant = null,
    DateTimeOffset? ExpiresAt = null);
