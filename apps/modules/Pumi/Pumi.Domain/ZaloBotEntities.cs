// Purpose: Model Zalo Pumi Bot links, pairing codes and webhook deduplication entities.
namespace Pumo.Pumi;

/// <summary>Links a Pumo account to a private Zalo Bot chat for quick expense logging and Q&amp;A.</summary>
public sealed class ZaloBotLink
{
    public Guid UserId { get; set; }
    public string ZaloChatId { get; set; } = "";
    public string ZaloUserId { get; set; } = "";
    public string? DisplayName { get; set; }
    public Guid ConversationId { get; set; }
    public Guid? PendingDraftId { get; set; }
    public DateTimeOffset LinkedAt { get; set; }
    public DateTimeOffset? LastInteractionAt { get; set; }
    public bool AlertsEnabled { get; set; }
}

/// <summary>Single-use hashed pairing code generated on Pumo Web and redeemed in Zalo Bot chat.</summary>
public sealed class ZaloBotLinkCode
{
    public Guid UserId { get; set; }
    public string CodeHash { get; set; } = "";
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>Idempotency record preventing duplicate processing of retried Zalo Bot webhook deliveries.</summary>
public sealed class ZaloBotProcessedMessage : IBotReceipt
{
    public string MessageId { get; set; } = "";
    public DateTimeOffset ProcessedAt { get; set; }
    // Null lease denotes completion, including receipts from before the retry migration.
    public Guid? LeaseId { get; set; }
    public DateTimeOffset? LeaseUntil { get; set; }
    public string? PendingReply { get; set; }
}
