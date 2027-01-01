// Purpose: Model Telegram Pumi Bot links, pairing codes and webhook deduplication entities.
namespace Pumo.Pumi;

/// <summary>Links a Pumo account to a private Telegram Bot chat for quick expense logging and Q&amp;A.</summary>
public sealed class TelegramBotLink
{
    public Guid UserId { get; set; }
    public string TelegramChatId { get; set; } = "";
    public string TelegramUserId { get; set; } = "";
    public string? DisplayName { get; set; }
    public Guid ConversationId { get; set; }
    public Guid? PendingDraftId { get; set; }
    public DateTimeOffset LinkedAt { get; set; }
    public DateTimeOffset? LastInteractionAt { get; set; }
    public bool AlertsEnabled { get; set; } = true;
}

/// <summary>Single-use hashed pairing code generated on Pumo Web and redeemed in Telegram Bot chat.</summary>
public sealed class TelegramBotLinkCode
{
    public Guid UserId { get; set; }
    public string CodeHash { get; set; } = "";
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>Idempotency record preventing duplicate processing of retried Telegram Bot webhook deliveries.</summary>
public sealed class TelegramBotProcessedMessage : IBotReceipt
{
    public string MessageId { get; set; } = "";
    public DateTimeOffset ProcessedAt { get; set; }
    // Null lease denotes completion, including receipts from before the retry migration.
    public Guid? LeaseId { get; set; }
    public DateTimeOffset? LeaseUntil { get; set; }
    public string? PendingReply { get; set; }
}
