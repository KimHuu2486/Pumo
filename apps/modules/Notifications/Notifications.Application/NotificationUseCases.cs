// Purpose: Implement application use cases for inbox management, deduplicated publishing, email delivery and digests.
using FluentValidation;
using Microsoft.Extensions.Logging;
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
        store.ListAsync(owner, Math.Clamp(limit, 1, 200), Math.Max(0, offset), ct);

    /// <summary>Marks one or all caller-owned notifications read and returns the updated row count.</summary>
    public Task<int> MarkReadAsync(Guid owner, Guid? id, CancellationToken ct = default, string? targetType = null) =>
        store.MarkReadAsync(owner, id, targetType, clock.GetUtcNow(), ct);

    /// <summary>Returns each supported notification kind and its effective email preference for the owner.</summary>
    public async Task<IReadOnlyList<NotificationPreferenceSummary>> PreferencesAsync(Guid owner, CancellationToken ct = default)
    {
        var saved = await store.GetSavedPreferencesAsync(owner, ct);
        return NotificationKinds.All
            .Select(kind => new NotificationPreferenceSummary(kind, saved.GetValueOrDefault(kind)))
            .ToArray();
    }

    /// <summary>Updates the owner email preference and cancels queued deliveries when disabled.</summary>
    public Task SetPreferenceAsync(Guid owner, string kind, bool enabled, CancellationToken ct = default)
    {
        new NotificationKindValidator().ValidateAndThrow(kind);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, NotificationLockNamespace, token);
            await store.UpsertPreferenceAsync(owner, kind, enabled, token);
        }, ct: ct);
    }

    /// <inheritdoc />
    public Task PublishAsync(NotificationRequest request, CancellationToken ct = default)
    {
        new NotificationInputValidator().ValidateAndThrow(request);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(request.UserId, NotificationLockNamespace, token);
            await store.UpsertDeduplicatedNotificationAsync(request, clock.GetUtcNow(), token);
        }, ct: ct);
    }

    /// <inheritdoc />
    public Task ResolveAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, NotificationLockNamespace, token);
            await store.ResolveByTargetAsync(userId, targetType, targetId, token);
        }, ct: ct);

    /// <summary>Returns recent email-delivery statuses owned by the caller.</summary>
    public Task<List<EmailDeliverySummary>> DeliveriesAsync(Guid owner, CancellationToken ct = default) =>
        store.ListDeliveriesAsync(owner, ct);
}

/// <summary>
/// Claims one due outbound email delivery using a durable lease, then dispatches SMTP outside the DB transaction.
/// </summary>
public sealed class EmailDeliveryProcessor(
    IUnitOfWork unitOfWork,
    INotificationStore store,
    IEmailSender sender,
    IIdentityDirectory recipients,
    TimeProvider clock,
    ILogger<EmailDeliveryProcessor>? logger = null)
{
    /// <summary>Leases and attempts one due email delivery, applying exponential backoff on transient failures.</summary>
    public async Task<bool> ProcessNextAsync(CancellationToken ct = default)
    {
        if (!sender.IsConfigured)
        {
            return false;
        }

        var now = clock.GetUtcNow();
        var leaseToken = Guid.NewGuid();
        var claimedId = await unitOfWork.ExecuteInTransactionAsync(
            token => store.ClaimNextDueDeliveryAsync(leaseToken, now, now.AddMinutes(2), token),
            ct: ct);

        if (claimedId is not Guid deliveryId)
        {
            return false;
        }

        var claimed = await store.GetClaimedDeliveryContextAsync(deliveryId, ct);
        EmailDeliveryStatus status;
        string? failure = null;

        try
        {
            var email = await recipients.FindEmailAsync(claimed.UserId, ct);
            if (!claimed.EmailEnabled || !claimed.ConditionActive || string.IsNullOrWhiteSpace(email))
            {
                status = EmailDeliveryStatus.Cancelled;
            }
            else
            {
                await sender.SendAsync(deliveryId, email, claimed.Title, claimed.Message, ct);
                status = EmailDeliveryStatus.Sent;
            }
        }
        catch (Exception error) when (!ct.IsCancellationRequested)
        {
            status = claimed.Attempts >= 8 ? EmailDeliveryStatus.Failed : EmailDeliveryStatus.Pending;
            failure = error.GetType().Name;
            var excerpt = error.Message.Length <= 300 ? error.Message : error.Message[..300];
            logger?.LogWarning(
                error,
                "Email delivery {DeliveryId} failed on attempt {Attempt} ({ErrorType}): {Excerpt}",
                deliveryId,
                claimed.Attempts,
                failure,
                excerpt);
        }

        var completedAt = clock.GetUtcNow();
        var retryAt = completedAt.AddSeconds(Math.Min(3600, 30 * Math.Pow(2, claimed.Attempts - 1)));
        await store.CompleteDeliveryAttemptAsync(
            deliveryId,
            leaseToken,
            status,
            status == EmailDeliveryStatus.Sent ? completedAt : null,
            retryAt,
            failure,
            CancellationToken.None);

        return true;
    }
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
    /// <summary>Returns whether the current Vietnam business hour is within the post-09:00 daily digest window.</summary>
    public bool IsDigestWindowOpen => clock.GetUtcNow().ToOffset(BusinessCalendar.Offset).Hour >= 9;

    /// <summary>Lists distinct wallet owners eligible for unclassified digest evaluation.</summary>
    public Task<IReadOnlyList<Guid>> ListOwnersAsync(CancellationToken ct = default) =>
        ledgerQueries.ListWalletOwnersAsync(ct);

    /// <summary>Evaluates unclassified bank movements for a single wallet owner inside an isolated transaction.</summary>
    public Task ProcessOwnerAsync(Guid owner, CancellationToken ct = default)
    {
        var local = clock.GetUtcNow().ToOffset(BusinessCalendar.Offset);
        if (local.Hour < 9)
        {
            return Task.CompletedTask;
        }

        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, 0, token);
            var count = await ledgerQueries.CountUnclassifiedEntriesAsync(owner, token);
            if (count == 0)
            {
                await notifications.ResolveAsync(owner, "unclassified", owner, token);
            }
            else
            {
                await notifications.PublishAsync(new NotificationRequest(
                    owner,
                    NotificationKinds.Unclassified,
                    $"unclassified:{local:yyyy-MM-dd}",
                    "Có giao dịch chờ phân loại",
                    $"Bạn có {count} giao dịch ngân hàng chưa phân loại. Mở hàng chờ để kiểm tra.",
                    "unclassified",
                    owner), token);
            }
        }, ct: ct);
    }

    /// <summary>Evaluates unclassified bank movements across all wallet owners.</summary>
    public async Task ProcessAsync(CancellationToken ct = default)
    {
        if (!IsDigestWindowOpen)
        {
            return;
        }

        var owners = await ListOwnersAsync(ct);
        foreach (var owner in owners)
        {
            await ProcessOwnerAsync(owner, ct);
        }
    }
}
