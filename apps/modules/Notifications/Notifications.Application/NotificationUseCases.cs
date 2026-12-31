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
    TimeProvider clock,
    IEnumerable<INotificationBotDispatcher>? botDispatchers = null) : INotificationPublisher
{
    private static readonly NotificationKindValidator KindValidator = new();
    private static readonly NotificationInputValidator InputValidator = new();

    /// <summary>Returns caller-owned notifications with bounded pagination.</summary>
    public Task<List<NotificationSummary>> ListAsync(Guid owner, int limit, int offset, CancellationToken ct = default) =>
        store.ListAsync(owner, Math.Clamp(limit, 1, 200), Math.Max(0, offset), ct);

    /// <summary>Marks one or all caller-owned notifications read and returns the updated row count.</summary>
    public Task<int> MarkReadAsync(Guid owner, Guid? id, CancellationToken ct = default) =>
        store.MarkReadAsync(owner, id, clock.GetUtcNow(), ct);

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
        KindValidator.ValidateAndThrow(kind);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Notification, token);
            await store.UpsertPreferenceAsync(owner, kind, enabled, token);
        }, ct: ct);
    }

    /// <inheritdoc />
    public async Task PublishAsync(NotificationRequest request, CancellationToken ct = default)
    {
        InputValidator.ValidateAndThrow(request);
        var activated = await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(request.UserId, AdvisoryLockNamespaces.Notification, token);
            return await store.UpsertDeduplicatedNotificationAsync(request, clock.GetUtcNow(), token);
        }, ct: ct);

        if (activated)
        {
            await unitOfWork.RunAfterCommitAsync(c => DispatchBotAlertsAsync(request, c), ct);
        }
    }

    /// <inheritdoc />
    public async Task PublishBatchAsync(Guid userId, IReadOnlyList<NotificationRequest> requests, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(requests);
        if (requests.Count == 0)
        {
            return;
        }

        foreach (var request in requests)
        {
            if (request.UserId != userId)
            {
                throw new ArgumentException("All batched notifications must belong to the same owner.", nameof(requests));
            }

            InputValidator.ValidateAndThrow(request);
        }

        var newlyActivated = new List<NotificationRequest>();
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Notification, token);
            var activeSnapshot = await store.GetActiveNotificationSnapshotAsync(userId, token);
            var now = clock.GetUtcNow();
            foreach (var request in requests)
            {
                if (activeSnapshot is not null)
                {
                    var combined = $"{request.Title}\n{request.Message}";
                    if (!request.Active)
                    {
                        if (!activeSnapshot.Remove(request.DeduplicationKey))
                        {
                            continue;
                        }
                    }
                    else if (activeSnapshot.TryGetValue(request.DeduplicationKey, out var existing) &&
                             string.Equals(existing, combined, StringComparison.Ordinal))
                    {
                        continue;
                    }
                    else
                    {
                        if (request.TargetType == "occurrence" && request.TargetId.HasValue)
                        {
                            var prefix = $"occurrence:{request.TargetId.Value}:";
                            foreach (var staleKey in activeSnapshot.Keys
                                         .Where(k => k.StartsWith(prefix, StringComparison.Ordinal) && k != request.DeduplicationKey)
                                         .ToArray())
                            {
                                activeSnapshot.Remove(staleKey);
                            }
                        }

                        activeSnapshot[request.DeduplicationKey] = combined;
                    }
                }

                if (await store.UpsertDeduplicatedNotificationAsync(request, now, token) && newlyActivated.Count < 5)
                {
                    newlyActivated.Add(request);
                }
            }
        }, ct: ct);

        if (newlyActivated.Count == 0 || botDispatchers is null) return;

        // Share one deadline across all messages and channels, after the inbox write.
        await unitOfWork.RunAfterCommitAsync(async c =>
        {
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(8), clock);
            using var batch = CancellationTokenSource.CreateLinkedTokenSource(c, deadline.Token);
            foreach (var request in newlyActivated)
            {
                if (batch.IsCancellationRequested) break;
                await DispatchBotAlertsAsync(request, batch.Token);
            }
        }, ct);
    }

    private async Task DispatchBotAlertsAsync(NotificationRequest request, CancellationToken ct)
    {
        if (botDispatchers is null) return;
        // Both channels share the scoped Pumi DbContext. Never overlap their database queries.
        foreach (var dispatcher in botDispatchers)
        {
            if (ct.IsCancellationRequested) return;
            try
            {
                await dispatcher.TryNotifyAsync(request.UserId, request.Kind, request.Title, request.Message, ct);
            }
            catch
            {
                // A provider outage must not block the other channel or fail the inbox write.
            }
        }
    }

    /// <inheritdoc />
    public Task ResolveAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Notification, token);
            await store.ResolveByTargetAsync(userId, targetType, targetId, token);
        }, ct: ct);

    /// <inheritdoc />
    public Task ResolveManyAsync(Guid userId, string targetType, IReadOnlyCollection<Guid> targetIds, CancellationToken ct = default) =>
        targetIds.Count == 0
            ? Task.CompletedTask
            : unitOfWork.ExecuteInTransactionAsync(async token =>
            {
                await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Notification, token);
                await store.ResolveByTargetsAsync(userId, targetType, targetIds, token);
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
                var formatted = NotificationEmailFormatter.FormatNotification(claimed, sender.AppBaseUrl, now);
                await sender.SendWithHtmlAsync(
                    deliveryId, email, formatted.Subject, formatted.TextBody, formatted.HtmlBody, ct);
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
    TimeProvider clock,
    INotificationStore? notificationStore = null)
{
    /// <summary>Returns whether the current Vietnam business hour is within the post-09:00 daily digest window.</summary>
    public bool IsDigestWindowOpen => clock.GetUtcNow().ToOffset(BusinessCalendar.Offset).Hour >= 9;

    /// <summary>Lists distinct wallet owners eligible for unclassified digest evaluation or stale notice resolution.</summary>
    public async Task<IReadOnlyList<Guid>> ListOwnersAsync(CancellationToken ct = default)
    {
        var pendingOwners = await ledgerQueries.ListWalletOwnersAsync(ct);
        if (notificationStore is null)
        {
            return pendingOwners;
        }

        var activeNoticeOwners = await notificationStore.ListActiveTargetOwnersAsync("unclassified", ct);
        if (activeNoticeOwners.Count == 0)
        {
            return pendingOwners;
        }

        return pendingOwners.Union(activeNoticeOwners).ToArray();
    }

    /// <summary>Evaluates unclassified bank movements for a single wallet owner inside an isolated transaction.</summary>
    public Task ProcessOwnerAsync(Guid owner, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
            var count = await ledgerQueries.CountUnclassifiedEntriesAsync(owner, token);
            if (count <= 0)
            {
                await notifications.ResolveAsync(owner, "unclassified", owner, token);
                return;
            }

            var local = clock.GetUtcNow().ToOffset(BusinessCalendar.Offset);
            if (local.Hour >= 9)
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

    /// <summary>Resolves the distinct wallet owners requiring evaluation during an unclassified-digest sweep.</summary>
    public async Task<IReadOnlyList<Guid>> ResolveSweepOwnersAsync(CancellationToken ct = default)
    {
        if (IsDigestWindowOpen)
        {
            return await ListOwnersAsync(ct);
        }

        if (notificationStore is not null)
        {
            return await notificationStore.ListActiveTargetOwnersAsync("unclassified", ct);
        }

        return [];
    }

    /// <summary>Evaluates unclassified bank movements across eligible wallet owners.</summary>
    public async Task ProcessAsync(CancellationToken ct = default)
    {
        var owners = await ResolveSweepOwnersAsync(ct);
        foreach (var owner in owners)
        {
            await ProcessOwnerAsync(owner, ct);
        }
    }
}
