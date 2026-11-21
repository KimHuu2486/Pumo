// Purpose: Model owned notifications, preferences, outbound email deliveries and domain rule exceptions.
using Pumo.BuildingBlocks;

namespace Pumo.Notifications;

/// <summary>Domain exception thrown when notification rules or preferences are violated.</summary>
public sealed class NotificationRuleException(string message) : DomainRuleException(message);

/// <summary>Lifecycle states of an outbound notification email delivery.</summary>
public enum EmailDeliveryStatus
{
    Pending,
    Sending,
    Sent,
    Failed,
    Cancelled
}

/// <summary>Canonical external code mapping for EmailDeliveryStatus.</summary>
public static class EmailDeliveryStatusCodes
{
    public static string Format(EmailDeliveryStatus status) => status switch
    {
        EmailDeliveryStatus.Pending => "pending",
        EmailDeliveryStatus.Sending => "sending",
        EmailDeliveryStatus.Sent => "sent",
        EmailDeliveryStatus.Failed => "failed",
        EmailDeliveryStatus.Cancelled => "cancelled",
        _ => throw new ArgumentOutOfRangeException(nameof(status))
    };

    public static EmailDeliveryStatus Parse(string code) => code switch
    {
        "pending" => EmailDeliveryStatus.Pending,
        "sending" => EmailDeliveryStatus.Sending,
        "sent" => EmailDeliveryStatus.Sent,
        "failed" => EmailDeliveryStatus.Failed,
        "cancelled" => EmailDeliveryStatus.Cancelled,
        _ => throw new ArgumentOutOfRangeException(nameof(code))
    };
}

/// <summary>Deduplicated in-app notification entity owned by a user account.</summary>
public sealed class Notification
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public string Kind { get; set; } = "";
    public string DeduplicationKey { get; set; } = "";
    public string Title { get; set; } = "";
    public string Message { get; set; } = "";
    public string TargetType { get; set; } = "";
    public Guid? TargetId { get; set; }
    public bool ConditionActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? ReadAt { get; set; }
}

/// <summary>Per-category outbound email opt-in preference owned by a user account.</summary>
public sealed class NotificationPreference
{
    public Guid UserId { get; set; }
    public string Kind { get; set; } = "";
    public bool EmailEnabled { get; set; }
}

/// <summary>Leased outbound email delivery record linked to a notification.</summary>
public sealed class EmailDelivery
{
    public Guid Id { get; set; }
    public Guid NotificationId { get; set; }
    public EmailDeliveryStatus Status { get; private set; } = EmailDeliveryStatus.Pending;
    public int Attempts { get; private set; }
    public DateTimeOffset NextAttemptAt { get; set; }
    public Guid? LeaseToken { get; private set; }
    public DateTimeOffset? LeaseUntil { get; private set; }
    public DateTimeOffset? SentAt { get; private set; }
    public string? LastError { get; private set; }

    /// <summary>Acquires a worker lease and increments the delivery attempt counter.</summary>
    public void Claim(Guid token, DateTimeOffset expiresAt)
    {
        Status = EmailDeliveryStatus.Sending;
        Attempts++;
        LeaseToken = token;
        LeaseUntil = expiresAt;
    }
}
