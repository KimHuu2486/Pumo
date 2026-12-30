// Purpose: Define persistence and email transport ports plus input validators for Notifications.
using FluentValidation;
using Pumo.Shared.Validation;

namespace Pumo.Notifications;

/// <summary>Outbound HTTPS email transport port.</summary>
public interface IEmailSender
{
    bool IsConfigured { get; }
    string AppBaseUrl => NotificationEmailFormatter.DefaultAppBaseUrl;
    Task SendAsync(Guid deliveryId, string recipient, string subject, string message, CancellationToken ct);

    Task SendWithHtmlAsync(Guid deliveryId, string recipient, string subject, string message, string html, CancellationToken ct) =>
        SendAsync(deliveryId, recipient, subject, message, ct);
}

/// <summary>Configuration options for outbound Brevo HTTPS transactional email delivery.</summary>
public sealed class EmailOptions
{
    public string? ApiKey { get; set; }
    public string? From { get; set; }
    public string FromName { get; set; } = "Pumo";
    public string BaseUrl { get; set; } = "https://api.brevo.com/v3/smtp/email";
    public string AppUrl { get; set; } = NotificationEmailFormatter.DefaultAppBaseUrl;
}

/// <summary>Snapshot of a claimed email delivery together with its notification and preference state.</summary>
public sealed record ClaimedDeliveryContext(
    Guid DeliveryId,
    int Attempts,
    Guid UserId,
    string Kind,
    string Title,
    string Message,
    bool ConditionActive,
    bool EmailEnabled);

/// <summary>Persistence port for Notifications queries, deduplicated publication and email leasing.</summary>
public interface INotificationStore
{
    Task<List<NotificationSummary>> ListAsync(Guid ownerId, int limit, int offset, CancellationToken ct);
    Task<int> MarkReadAsync(Guid ownerId, Guid? notificationId, DateTimeOffset readAt, CancellationToken ct);
    Task<Dictionary<string, bool>> GetSavedPreferencesAsync(Guid ownerId, CancellationToken ct);
    Task UpsertPreferenceAsync(Guid ownerId, string kind, bool enabled, CancellationToken ct);
    Task<Dictionary<string, string>?> GetActiveNotificationSnapshotAsync(Guid ownerId, CancellationToken ct) =>
        Task.FromResult<Dictionary<string, string>?>(null);
    Task<bool> UpsertDeduplicatedNotificationAsync(NotificationRequest request, DateTimeOffset now, CancellationToken ct);
    Task ResolveByTargetAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct);

    async Task ResolveByTargetsAsync(Guid userId, string targetType, IReadOnlyCollection<Guid> targetIds, CancellationToken ct)
    {
        foreach (var targetId in targetIds)
        {
            await ResolveByTargetAsync(userId, targetType, targetId, ct);
        }
    }

    Task<List<Guid>> ListActiveTargetOwnersAsync(string targetType, CancellationToken ct);
    Task<List<EmailDeliverySummary>> ListDeliveriesAsync(Guid ownerId, CancellationToken ct);
    Task<Guid?> ClaimNextDueDeliveryAsync(Guid leaseToken, DateTimeOffset now, DateTimeOffset leaseUntil, CancellationToken ct);
    Task<ClaimedDeliveryContext> GetClaimedDeliveryContextAsync(Guid deliveryId, CancellationToken ct);
    Task CompleteDeliveryAttemptAsync(
        Guid deliveryId,
        Guid leaseToken,
        EmailDeliveryStatus status,
        DateTimeOffset? sentAt,
        DateTimeOffset nextAttemptAt,
        string? lastError,
        CancellationToken ct);
}

internal sealed class NotificationInputValidator : AbstractValidator<NotificationRequest>
{
    public NotificationInputValidator()
    {
        RuleFor(input => input.Kind).Must(NotificationKinds.All.Contains).WithMessage("Loại thông báo không hợp lệ.");
        RuleFor(input => input.DeduplicationKey).NotEmpty().MaximumLength(240);
        RuleFor(input => input.Title).NotNull().MaximumLength(200);
        RuleFor(input => input.Message).NotNull().MaximumLength(2000);
    }
}

internal sealed class NotificationKindValidator : TextInputValidator
{
    public NotificationKindValidator() : base("Kind") =>
        RuleFor(kind => kind)
            .Must(kind => kind is not null && NotificationKinds.All.Contains(kind))
            .WithMessage("Loại thông báo không hợp lệ.")
            .OverridePropertyName("Kind");
}
