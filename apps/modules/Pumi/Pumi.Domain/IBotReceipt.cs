// Purpose: Common persisted delivery state for Zalo and Telegram webhooks.
namespace Pumo.Pumi;

/// <summary>A provider message and its retryable delivery lease.</summary>
public interface IBotReceipt
{
    string MessageId { get; set; }
    DateTimeOffset ProcessedAt { get; set; }
    Guid? LeaseId { get; set; }
    DateTimeOffset? LeaseUntil { get; set; }
    string? PendingReply { get; set; }
}
