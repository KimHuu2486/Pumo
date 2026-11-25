// Purpose: Unit-test Recurring and Notifications application use cases, workflows and processors without a live database.
using System.Data;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Recurring;
using Pumo.Shared;
using Xunit;

namespace Pumo.Scaffold.Tests;

/// <summary>Unit tests verifying the implemented Recurring and Notifications bounded-context use cases.</summary>
public sealed class RecurringAndNotificationsTests
{
    private sealed class FakeTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Current { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Current;
    }

    private sealed class InMemoryUnitOfWork : IUnitOfWork
    {
        public int TransactionCount { get; private set; }
        public bool InTransaction { get; private set; }

        public async Task ExecuteInTransactionAsync(Func<CancellationToken, Task> work, IsolationLevel isolation = IsolationLevel.ReadCommitted, CancellationToken ct = default)
        {
            TransactionCount++;
            InTransaction = true;
            try
            {
                await work(ct);
            }
            finally
            {
                InTransaction = false;
            }
        }

        public async Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> work, IsolationLevel isolation = IsolationLevel.ReadCommitted, CancellationToken ct = default)
        {
            TransactionCount++;
            InTransaction = true;
            try
            {
                return await work(ct);
            }
            finally
            {
                InTransaction = false;
            }
        }

        public Task AcquireOwnerLockAsync(Guid ownerId, int lockNamespace, CancellationToken ct = default) => Task.CompletedTask;
        public Task AcquireKeyLockAsync(string key, int lockNamespace, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class InMemoryNotificationStore : INotificationStore
    {
        public List<Notification> Notifications { get; } = [];
        public Dictionary<(Guid UserId, string Kind), bool> Preferences { get; } = [];
        public Dictionary<Guid, (ClaimedDeliveryContext Context, EmailDeliveryStatus Status, string? Failure, DateTimeOffset? SentAt)> Deliveries { get; } = [];

        public Task<List<NotificationSummary>> ListAsync(Guid owner, int limit, int offset, CancellationToken ct) =>
            Task.FromResult(Notifications
                .Where(x => x.UserId == owner)
                .OrderByDescending(x => x.CreatedAt)
                .Skip(offset)
                .Take(limit)
                .Select(x => new NotificationSummary(x.Id, x.Kind, x.Title, x.Message, x.TargetType, x.TargetId, x.ConditionActive, x.CreatedAt, x.ReadAt))
                .ToList());

        public Task<int> MarkReadAsync(Guid owner, Guid? id, string? targetType, DateTimeOffset readAt, CancellationToken ct)
        {
            var matched = Notifications.Where(x =>
                x.UserId == owner &&
                x.ReadAt == null &&
                (!id.HasValue || x.Id == id.Value) &&
                (string.IsNullOrEmpty(targetType) || x.TargetType == targetType)).ToList();
            foreach (var item in matched)
            {
                item.ReadAt = readAt;
            }

            return Task.FromResult(matched.Count);
        }

        public Task<Dictionary<string, bool>> GetSavedPreferencesAsync(Guid owner, CancellationToken ct) =>
            Task.FromResult(Preferences
                .Where(x => x.Key.UserId == owner)
                .ToDictionary(x => x.Key.Kind, x => x.Value));

        public Task UpsertPreferenceAsync(Guid owner, string kind, bool enabled, CancellationToken ct)
        {
            Preferences[(owner, kind)] = enabled;
            return Task.CompletedTask;
        }

        public Task UpsertDeduplicatedNotificationAsync(NotificationRequest request, DateTimeOffset now, CancellationToken ct)
        {
            var existing = Notifications.SingleOrDefault(x =>
                x.UserId == request.UserId && x.DeduplicationKey == request.DeduplicationKey);
            if (existing is null)
            {
                Notifications.Add(new Notification
                {
                    Id = Guid.NewGuid(),
                    UserId = request.UserId,
                    Kind = request.Kind,
                    DeduplicationKey = request.DeduplicationKey,
                    Title = request.Title,
                    Message = request.Message,
                    TargetType = request.TargetType,
                    TargetId = request.TargetId,
                    ConditionActive = true,
                    CreatedAt = now
                });
            }
            else
            {
                existing.Title = request.Title;
                existing.Message = request.Message;
                existing.ConditionActive = true;
            }

            return Task.CompletedTask;
        }

        public Task ResolveByTargetAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct)
        {
            foreach (var item in Notifications.Where(x => x.UserId == userId && x.TargetType == targetType && x.TargetId == targetId))
            {
                item.ConditionActive = false;
            }

            return Task.CompletedTask;
        }

        public Task<List<EmailDeliverySummary>> ListDeliveriesAsync(Guid owner, CancellationToken ct) =>
            Task.FromResult(Deliveries
                .Where(x => x.Value.Context.UserId == owner)
                .Select(x => new EmailDeliverySummary(
                    x.Key,
                    x.Key,
                    EmailDeliveryStatusCodes.Format(x.Value.Status),
                    x.Value.Context.Attempts,
                    DateTimeOffset.UtcNow,
                    x.Value.SentAt,
                    x.Value.Failure))
                .ToList());

        public Task<Guid?> ClaimNextDueDeliveryAsync(Guid leaseToken, DateTimeOffset now, DateTimeOffset leaseUntil, CancellationToken ct)
        {
            var pending = Deliveries.FirstOrDefault(x => x.Value.Status == EmailDeliveryStatus.Pending);
            return Task.FromResult(pending.Key == Guid.Empty ? (Guid?)null : pending.Key);
        }

        public Task<ClaimedDeliveryContext> GetClaimedDeliveryContextAsync(Guid deliveryId, CancellationToken ct) =>
            Task.FromResult(Deliveries[deliveryId].Context);

        public Task CompleteDeliveryAttemptAsync(
            Guid deliveryId,
            Guid leaseToken,
            EmailDeliveryStatus status,
            DateTimeOffset? sentAt,
            DateTimeOffset nextAttemptAt,
            string? lastError,
            CancellationToken ct)
        {
            var current = Deliveries[deliveryId];
            Deliveries[deliveryId] = (current.Context, status, lastError, sentAt);
            return Task.CompletedTask;
        }
    }

    private sealed class StubEmailSender(InMemoryUnitOfWork uow, bool fail = false) : IEmailSender
    {
        public bool IsConfigured => true;
        public bool WasCalledInsideTransaction { get; private set; }
        public List<(Guid Id, string Recipient, string Subject)> Sent { get; } = [];

        public Task SendAsync(Guid deliveryId, string recipient, string subject, string message, CancellationToken ct)
        {
            WasCalledInsideTransaction = uow.InTransaction;
            if (fail)
            {
                throw new HttpRequestException("Brevo temporary failure");
            }

            Sent.Add((deliveryId, recipient, subject));
            return Task.CompletedTask;
        }
    }

    private sealed class StubIdentityDirectory(Dictionary<Guid, string> emails) : IIdentityDirectory
    {
        public Task<string?> FindEmailAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(emails.GetValueOrDefault(userId));
    }

    private sealed class StubLedgerQueryFacade(
        Guid ownerId,
        int unclassifiedCount = 0,
        HashSet<Guid>? activePurposes = null,
        HashSet<Guid>? ownedSources = null,
        Dictionary<Guid, EntrySummary>? entries = null) : ILedgerQueryFacade
    {
        public Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(0L);
        public Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
            Task.FromResult(new Dictionary<Guid, long>());
        public Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
            Task.FromResult(new LedgerPeriodSnapshot(0, new Dictionary<Guid, long>(), new Dictionary<Guid, string>()));
        public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([ownerId]);
        public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(unclassifiedCount);
        public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) =>
            Task.FromResult(activePurposes?.Contains(purposeId) == true);
        public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(true);
        public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
            Task.FromResult(ownedSources?.Contains(walletId) == true);
        public Task<EntrySummary> GetEntryAsync(Guid userId, Guid entryId, CancellationToken ct = default) =>
            Task.FromResult(entries![entryId]);
        public Task<IReadOnlyList<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<WalletSummary>>([]);
        public Task<IReadOnlyList<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<PurposeSummary>>([]);
        public Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(
            Guid userId,
            DateOnly startOn,
            DateOnly endOnExclusive,
            Guid? sourceWalletId = null,
            Guid? purposeWalletId = null,
            CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<SpendingGroup>>([]);
    }

    private sealed class InMemoryRecurringStore : IRecurringStore
    {
        public List<Schedule> Schedules { get; } = [];
        public List<Occurrence> Occurrences { get; } = [];

        public Task<List<Guid>> ListOwnersDueAsync(DateOnly until, CancellationToken ct) =>
            Task.FromResult(Schedules
                .Where(x => x.Status == ScheduleStatus.Active && x.NextDueOn <= until)
                .Select(x => x.UserId)
                .Distinct()
                .ToList());

        public Task<List<ScheduleSummary>> ListSchedulesAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(Schedules
                .Where(x => x.UserId == userId)
                .Select(x => new ScheduleSummary(
                    x.Id, x.Name, x.ExpectedAmountVnd, x.IsExpense, x.Frequency,
                    x.FirstDueOn, x.NextDueOn, x.SuggestedPurposeId, x.RequiredGoalId,
                    ScheduleStatusCodes.Format(x.Status), x.Interval, x.ExpectedSourceId))
                .ToList());

        public Task<Schedule?> FindScheduleAsync(Guid userId, Guid scheduleId, bool excludeDeleted, CancellationToken ct) =>
            Task.FromResult(Schedules.SingleOrDefault(x =>
                x.UserId == userId && x.Id == scheduleId && (!excludeDeleted || x.Status != ScheduleStatus.Deleted)));

        public Task AddScheduleAsync(Schedule schedule, CancellationToken ct)
        {
            Schedules.Add(schedule);
            return Task.CompletedTask;
        }

        public Task<List<Schedule>> FindDueActiveSchedulesAsync(Guid userId, DateOnly until, CancellationToken ct) =>
            Task.FromResult(Schedules
                .Where(x => x.UserId == userId && x.Status == ScheduleStatus.Active && x.NextDueOn <= until)
                .ToList());

        public Task<HashSet<(Guid ScheduleId, DateOnly DueOn)>> FindScheduledDatesWithinAsync(Guid userId, DateOnly until, CancellationToken ct) =>
            Task.FromResult(Occurrences
                .Where(x => x.UserId == userId && x.DueOn <= until)
                .Select(x => (x.ScheduleId, x.DueOn))
                .ToHashSet());

        public Task<(List<DateOnly> RetainedDates, List<Guid> ReplacedIds)> RemoveFuturePendingOccurrencesAsync(Guid scheduleId, DateOnly today, CancellationToken ct)
        {
            var futurePending = Occurrences.Where(x => x.ScheduleId == scheduleId && x.DueOn > today && !x.IsSkipped && x.TransactionId == null).ToList();
            foreach (var item in futurePending)
            {
                Occurrences.Remove(item);
            }

            var retained = Occurrences.Where(x => x.ScheduleId == scheduleId && x.DueOn >= today).Select(x => x.DueOn).ToList();
            return Task.FromResult((retained, futurePending.Select(x => x.Id).ToList()));
        }

        public Task<(DateOnly? EarliestDue, List<Guid> RemovedIds)> RemoveFuturePendingAndGetEarliestDueAsync(Guid scheduleId, DateOnly today, CancellationToken ct)
        {
            var futurePending = Occurrences.Where(x => x.ScheduleId == scheduleId && x.DueOn > today && !x.IsSkipped && x.TransactionId == null).ToList();
            var earliest = futurePending.Count == 0 ? (DateOnly?)null : futurePending.Min(x => x.DueOn);
            var removedIds = futurePending.Select(x => x.Id).ToList();
            foreach (var item in futurePending)
            {
                Occurrences.Remove(item);
            }

            return Task.FromResult((earliest, removedIds));
        }

        public Task AddOccurrenceAsync(Occurrence occurrence, CancellationToken ct)
        {
            Occurrences.Add(occurrence);
            return Task.CompletedTask;
        }

        public Task<List<Occurrence>> ListPendingOccurrencesDueUntilAsync(Guid userId, DateOnly until, CancellationToken ct) =>
            Task.FromResult(Occurrences
                .Where(x => x.UserId == userId && x.DueOn <= until && !x.IsSkipped && x.TransactionId == null)
                .ToList());

        public Task<List<OccurrenceSummary>> ListOccurrencesAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(Occurrences
                .Where(x => x.UserId == userId)
                .Select(x => new OccurrenceSummary(
                    x.Id, x.ScheduleId, x.DueOn, x.IsExpense, x.ExpectedAmountVnd,
                    x.SuggestedPurposeId, x.RequiredGoalId, x.TransactionId, x.IsSkipped,
                    x.ExpectedSourceId, x.Name))
                .ToList());

        public Task<Occurrence?> FindOccurrenceAsync(Guid userId, Guid occurrenceId, CancellationToken ct) =>
            Task.FromResult(Occurrences.SingleOrDefault(x => x.UserId == userId && x.Id == occurrenceId));

        public Task<bool> IsTransactionUsedByOtherOccurrenceAsync(Guid excludeOccurrenceId, Guid transactionId, CancellationToken ct) =>
            Task.FromResult(Occurrences.Any(x => x.Id != excludeOccurrenceId && x.TransactionId == transactionId));

        public Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct) =>
            Task.FromResult(Occurrences.Any(x => x.UserId == userId && x.TransactionId == transactionId));

        public Task<int> UnlinkTransactionAsync(Guid userId, Guid transactionId, CancellationToken ct)
        {
            var matched = Occurrences.Where(x => x.UserId == userId && x.TransactionId == transactionId).ToList();
            foreach (var item in matched)
            {
                item.UndoConfirmation();
            }

            return Task.FromResult(matched.Count);
        }

        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    /// <summary>Verifies NotificationService deduplicated publishing, mark-read, preference updates and target resolution.</summary>
    [Fact]
    public async Task NotificationServicePublishesDeduplicatedNoticesAndManagesPreferences()
    {
        var userId = Guid.NewGuid();
        var targetId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 3, 0, 0, TimeSpan.Zero));
        var store = new InMemoryNotificationStore();
        var service = new NotificationService(new InMemoryUnitOfWork(), store, clock);

        var request = new NotificationRequest(
            userId, NotificationKinds.Due, $"occurrence:{targetId}:due",
            "Khoản định kỳ đến hạn hôm nay", "Tiền nhà · 5.000.000 đ", "occurrence", targetId);

        await service.PublishAsync(request);
        await service.PublishAsync(request with { Message = "Tiền nhà · cập nhật" });

        var list = await service.ListAsync(userId, 50, 0);
        var notice = Assert.Single(list);
        Assert.Equal("Tiền nhà · cập nhật", notice.Message);
        Assert.Null(notice.ReadAt);

        Assert.Equal(1, await service.MarkReadAsync(userId, notice.Id));
        Assert.Equal(0, await service.MarkReadAsync(userId, notice.Id));

        await service.SetPreferenceAsync(userId, NotificationKinds.Due, true);
        var prefs = await service.PreferencesAsync(userId);
        Assert.Equal(NotificationKinds.All.Count, prefs.Count);
        Assert.True(prefs.Single(x => x.Kind == NotificationKinds.Due).EmailEnabled);

        await service.ResolveAsync(userId, "occurrence", targetId);
        Assert.False(Assert.Single(store.Notifications).ConditionActive);
    }

    /// <summary>Verifies EmailDeliveryProcessor dispatches outside DB transactions and updates delivery status cleanly.</summary>
    [Fact]
    public async Task EmailDeliveryProcessorDispatchesOutsideTransactionAndHandlesFailures()
    {
        var userId = Guid.NewGuid();
        var deliveryId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 3, 0, 0, TimeSpan.Zero));
        var uow = new InMemoryUnitOfWork();
        var store = new InMemoryNotificationStore();
        store.Deliveries[deliveryId] = (
            new ClaimedDeliveryContext(deliveryId, 1, userId, NotificationKinds.Due, "Cảnh báo", "Nội dung", true, true),
            EmailDeliveryStatus.Pending,
            null,
            null);

        var sender = new StubEmailSender(uow);
        var directory = new StubIdentityDirectory(new Dictionary<Guid, string> { [userId] = "user@pumo.vn" });
        var processor = new EmailDeliveryProcessor(uow, store, sender, directory, clock);

        Assert.True(await processor.ProcessNextAsync());
        Assert.False(sender.WasCalledInsideTransaction);
        Assert.Single(sender.Sent);
        Assert.Equal(EmailDeliveryStatus.Sent, store.Deliveries[deliveryId].Status);

        // Transient send failure keeps status Pending for backoff retry when Attempts < 8
        var retryId = Guid.NewGuid();
        store.Deliveries[retryId] = (
            new ClaimedDeliveryContext(retryId, 2, userId, NotificationKinds.Due, "Cảnh báo", "Nội dung", true, true),
            EmailDeliveryStatus.Pending,
            null,
            null);
        var failingProcessor = new EmailDeliveryProcessor(uow, store, new StubEmailSender(uow, fail: true), directory, clock);
        Assert.True(await failingProcessor.ProcessNextAsync());
        Assert.Equal(EmailDeliveryStatus.Pending, store.Deliveries[retryId].Status);
        Assert.Equal(nameof(HttpRequestException), store.Deliveries[retryId].Failure);
    }

    /// <summary>Verifies UnclassifiedDigestProcessor enforces the 09:00 Vietnam cutoff and publishes daily summaries.</summary>
    [Fact]
    public async Task UnclassifiedDigestProcessorRespectsNineAmVietnamWindow()
    {
        var userId = Guid.NewGuid();
        var store = new InMemoryNotificationStore();
        var uow = new InMemoryUnitOfWork();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 1, 30, 0, TimeSpan.Zero)); // 08:30 VN
        var notifications = new NotificationService(uow, store, clock);
        var processor = new UnclassifiedDigestProcessor(uow, new StubLedgerQueryFacade(userId, unclassifiedCount: 3), notifications, clock);

        await processor.ProcessAsync();
        Assert.Empty(store.Notifications);

        clock.Current = new DateTimeOffset(2026, 11, 23, 2, 15, 0, TimeSpan.Zero); // 09:15 VN
        await processor.ProcessAsync();
        var digest = Assert.Single(store.Notifications);
        Assert.Equal(NotificationKinds.Unclassified, digest.Kind);
        Assert.Contains("3 giao dịch", digest.Message);
    }

    /// <summary>Verifies RecurringService schedule lifecycle, 7-day occurrence generation, notifications, skip/undo and event unlinking.</summary>
    [Fact]
    public async Task RecurringServiceCreatesGeneratesNotifiesSkipsAndUnlinksOccurrences()
    {
        var userId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 3, 0, 0, TimeSpan.Zero)); // 2026-11-23 VN
        var uow = new InMemoryUnitOfWork();
        var notificationStore = new InMemoryNotificationStore();
        var notifications = new NotificationService(uow, notificationStore, clock);
        var recurringStore = new InMemoryRecurringStore();
        var service = new RecurringService(uow, recurringStore, clock, notifications);

        var scheduleId = await service.CreateAsync(
            userId, "Tiền điện", 450_000, isExpense: true, "monthly",
            new DateOnly(2026, 11, 25), suggestedPurposeId: null, requiredGoalId: null);

        await service.GenerateAsync(userId);
        var occ = Assert.Single(await service.ListAsync(userId));
        Assert.Equal(new DateOnly(2026, 11, 25), occ.DueOn);
        var notice = Assert.Single(notificationStore.Notifications);
        Assert.Equal(NotificationKinds.Upcoming, notice.Kind);

        // Confirm occurrence inside transaction then unlink via LedgerEntryRemovedEvent handler
        var txId = Guid.NewGuid();
        var confirmed = await service.ConfirmInTransactionAsync(userId, occ.Id, txId, isExpense: true, goalId: null);
        Assert.Equal(txId, confirmed.TransactionId);
        Assert.False(Assert.Single(notificationStore.Notifications).ConditionActive);
        Assert.True(await service.HasLinkedOccurrenceAsync(userId, txId));

        var unlinkHandler = new UnlinkOccurrenceOnEntryRemovedHandler(recurringStore);
        await unlinkHandler.HandleAsync(new LedgerEntryRemovedEvent(userId, txId));
        Assert.False(await service.HasLinkedOccurrenceAsync(userId, txId));

        // Skip and pause schedule lifecycle
        await service.SkipAsync(userId, occ.Id);
        Assert.True(Assert.Single(recurringStore.Occurrences).IsSkipped);

        await service.SetStatusAsync(userId, scheduleId, "paused");
        Assert.Equal(ScheduleStatus.Paused, Assert.Single(recurringStore.Schedules).Status);

        await Assert.ThrowsAsync<ValidationException>(() =>
            service.SetStatusAsync(userId, scheduleId, "invalid-status"));

        var dueTodayId = await service.CreateAsync(
            userId, "Tiền nước", 120_000, isExpense: true, "monthly",
            new DateOnly(2026, 11, 23), suggestedPurposeId: null, requiredGoalId: null);
        await service.UpdateAsync(
            userId, dueTodayId, "Tiền nước tháng 11", 150_000, isExpense: true, "monthly",
            new DateOnly(2026, 11, 23), suggestedPurposeId: null, requiredGoalId: null);
        Assert.Equal(new DateOnly(2026, 11, 23), recurringStore.Schedules.Single(x => x.Id == dueTodayId).NextDueOn);

        var futureScheduleId = await service.CreateAsync(
            userId, "Internet", 250_000, isExpense: true, "monthly",
            new DateOnly(2026, 11, 27), suggestedPurposeId: null, requiredGoalId: null);
        await service.GenerateAsync(userId);
        var futureOcc = recurringStore.Occurrences.Single(x => x.ScheduleId == futureScheduleId);
        Assert.True(notificationStore.Notifications.Single(x => x.TargetId == futureOcc.Id).ConditionActive);

        await service.SetStatusAsync(userId, futureScheduleId, "paused");
        Assert.False(notificationStore.Notifications.Single(x => x.TargetId == futureOcc.Id).ConditionActive);
    }
}
