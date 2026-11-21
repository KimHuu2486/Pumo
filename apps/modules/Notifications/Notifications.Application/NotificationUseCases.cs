// Purpose: Implement application use cases for inbox management, deduplicated publishing, email delivery and digests.
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Shared;

namespace Pumo.Notifications;

/// <summary>
/// Application service managing owned notifications, email preferences and cross-module notification publication.
/// </summary>
public sealed class NotificationService(
    IUnitOfWork unitOfWork,
    INotificationStore store,
    TimeProvider clock) : INotificationPublisher
{
    private const int NotificationLockNamespace = 23;

    /// <summary>Returns caller-owned notifications with bounded pagination.</summary>
    public Task<List<NotificationSummary>> ListAsync(Guid owner, int limit, int offset, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Notifications.NotificationService.ListAsync");

    /// <summary>Marks one or all caller-owned notifications read and returns the updated row count.</summary>
    public Task<int> MarkReadAsync(Guid owner, Guid? id, CancellationToken ct = default, string? targetType = null) =>
        throw new NotImplementedException("TODO: Pumo.Notifications.NotificationService.MarkReadAsync");

    /// <summary>Returns each supported notification kind and its effective email preference for the owner.</summary>
    public Task<IReadOnlyList<NotificationPreferenceSummary>> PreferencesAsync(Guid owner, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Notifications.NotificationService.PreferencesAsync");

    /// <summary>Updates the owner email preference and cancels queued deliveries when disabled.</summary>
    public Task SetPreferenceAsync(Guid owner, string kind, bool enabled, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Notifications.NotificationService.SetPreferenceAsync");

    /// <inheritdoc />
    public Task PublishAsync(NotificationRequest request, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Notifications.NotificationService.PublishAsync");

    /// <inheritdoc />
    public Task ResolveAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Notifications.NotificationService.ResolveAsync");

    /// <summary>Returns recent email-delivery statuses owned by the caller.</summary>
    public Task<List<EmailDeliverySummary>> DeliveriesAsync(Guid owner, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Notifications.NotificationService.DeliveriesAsync");
}

/// <summary>
/// Claims one due outbound email delivery using a durable lease, then dispatches SMTP outside the DB transaction.
/// </summary>
public sealed class EmailDeliveryProcessor(
    IUnitOfWork unitOfWork,
    INotificationStore store,
    IEmailSender sender,
    IIdentityDirectory recipients,
    TimeProvider clock)
{
    /// <summary>Leases and attempts one due email delivery, applying exponential backoff on transient failures.</summary>
    public Task<bool> ProcessNextAsync(CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Notifications.EmailDeliveryProcessor.ProcessNextAsync");
}

/// <summary>
/// Generates at most one daily pending-classification digest notification per wallet owner after 09:00 Vietnam time.
/// </summary>
public sealed class UnclassifiedDigestProcessor(
    IUnitOfWork unitOfWork,
    ILedgerQueryFacade ledgerQueries,
    INotificationPublisher notifications,
    TimeProvider clock)
{
    /// <summary>Evaluates unclassified bank movements across all wallet owners.</summary>
    public Task ProcessAsync(CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Notifications.UnclassifiedDigestProcessor.ProcessAsync");
}
