// Purpose: Define cross-module notification publishing contracts, DTOs and canonical notification kinds.
namespace Pumo.Notifications;

/// <summary>Canonical notification category codes supported across Pumo.</summary>
public static class NotificationKinds
{
    public const string Upcoming = "upcoming";
    public const string Due = "due";
    public const string Overdue = "overdue";
    public const string BudgetNear = "budget-near";
    public const string BudgetExceeded = "budget-exceeded";
    public const string ForecastOverspend = "forecast-overspend";
    public const string RunwayLow = "runway-low";
    public const string AllocationShortfall = "allocation-shortfall";
    public const string FundsShortfall = "funds-shortfall";
    public const string SyncError = "sync-error";
    public const string Unclassified = "unclassified";
    public const string PasswordChanged = "password-changed";
    public const string NewDevice = "new-device";

    public static IReadOnlyList<string> All { get; } = Array.AsReadOnly(
    [
        Upcoming, Due, Overdue, BudgetNear, BudgetExceeded, AllocationShortfall,
        FundsShortfall, SyncError, Unclassified, PasswordChanged, NewDevice,
        ForecastOverspend, RunwayLow
    ]);
}

/// <summary>Idempotent notification publication command.</summary>
public sealed record NotificationRequest(
    Guid UserId,
    string Kind,
    string DeduplicationKey,
    string Title,
    string Message,
    string TargetType,
    Guid? TargetId = null,
    bool Active = true);

/// <summary>Public projection of an in-app notification.</summary>
public sealed record NotificationSummary(
    Guid Id,
    string Kind,
    string Title,
    string Message,
    string TargetType,
    Guid? TargetId,
    bool ConditionActive,
    DateTimeOffset CreatedAt,
    DateTimeOffset? ReadAt);

/// <summary>Public projection of a user's email preference for a notification kind.</summary>
public sealed record NotificationPreferenceSummary(string Kind, bool EmailEnabled);

/// <summary>Public projection of an outbound email delivery attempt.</summary>
public sealed record EmailDeliverySummary(
    Guid Id,
    Guid NotificationId,
    string Status,
    int Attempts,
    DateTimeOffset NextAttemptAt,
    DateTimeOffset? SentAt,
    string? LastError);

/// <summary>Optional cross-module dispatcher delivering newly activated notifications to a user's linked Telegram Bot chat.</summary>
public interface INotificationTelegramDispatcher
{
    /// <summary>Attempts to send a Telegram alert for a newly activated notification without throwing into the caller.</summary>
    Task TryNotifyAsync(Guid userId, string kind, string title, string message, CancellationToken ct = default);
}

/// <summary>Persistence-agnostic port for publishing or resolving user notifications inside the ambient unit of work.</summary>
public interface INotificationPublisher
{
    /// <summary>Publishes or updates a deduplicated notification and queues email delivery if enabled.</summary>
    Task PublishAsync(NotificationRequest request, CancellationToken ct = default);

    /// <summary>Publishes or resolves multiple deduplicated notifications for one owner inside a single lock and snapshot pass.</summary>
    async Task PublishBatchAsync(Guid userId, IReadOnlyList<NotificationRequest> requests, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(requests);
        foreach (var request in requests)
        {
            await PublishAsync(request, ct);
        }
    }

    /// <summary>Marks notifications targeting a specific domain entity as resolved and cancels pending emails.</summary>
    Task ResolveAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct = default);

    /// <summary>Marks notifications targeting multiple domain entities of the same type as resolved and cancels pending emails.</summary>
    async Task ResolveManyAsync(Guid userId, string targetType, IReadOnlyCollection<Guid> targetIds, CancellationToken ct = default)
    {
        foreach (var targetId in targetIds)
        {
            await ResolveAsync(userId, targetType, targetId, ct);
        }
    }
}
