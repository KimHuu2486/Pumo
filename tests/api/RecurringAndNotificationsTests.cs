// Purpose: Unit-test Recurring and Notifications application use cases, workflows and processors without a live database.
using System.Data;
using FluentValidation;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Pumo.BuildingBlocks;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Recurring;
using Pumo.Shared;
using Pumo.Shared.Validation;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Unit tests verifying the implemented Recurring and Notifications bounded-context use cases.</summary>
public sealed class RecurringAndNotificationsTests
{
    private sealed class InMemoryNotificationStore : INotificationStore
    {
        public List<Notification> Notifications { get; } = [];
        public Dictionary<(Guid UserId, string Kind), bool> Preferences { get; } = [];
        public Dictionary<Guid, (ClaimedDeliveryContext Context, EmailDeliveryStatus Status, string? Failure, DateTimeOffset? SentAt)> Deliveries { get; } = [];
        public int UpsertCalls { get; private set; }

        public Task<List<NotificationSummary>> ListAsync(Guid owner, int limit, int offset, CancellationToken ct) =>
            Task.FromResult(Notifications
                .Where(x => x.UserId == owner)
                .OrderByDescending(x => x.CreatedAt)
                .Skip(offset)
                .Take(limit)
                .Select(x => new NotificationSummary(x.Id, x.Kind, x.Title, x.Message, x.TargetType, x.TargetId, x.ConditionActive, x.CreatedAt, x.ReadAt))
                .ToList());

        public Task<int> MarkReadAsync(Guid owner, Guid? id, DateTimeOffset readAt, CancellationToken ct)
        {
            var matched = Notifications.Where(x =>
                x.UserId == owner &&
                x.ReadAt == null &&
                (!id.HasValue || x.Id == id.Value)).ToList();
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

        public Task<Dictionary<string, string>?> GetActiveNotificationSnapshotAsync(Guid owner, CancellationToken ct) =>
            Task.FromResult<Dictionary<string, string>?>(Notifications
                .Where(x => x.UserId == owner && x.ConditionActive)
                .ToDictionary(x => x.DeduplicationKey, x => $"{x.Title}\n{x.Message}", StringComparer.Ordinal));

        public Task<bool> UpsertDeduplicatedNotificationAsync(NotificationRequest request, DateTimeOffset now, CancellationToken ct)
        {
            UpsertCalls++;
            var existing = Notifications.SingleOrDefault(x =>
                x.UserId == request.UserId && x.DeduplicationKey == request.DeduplicationKey);
            if (!request.Active)
            {
                if (existing is not null)
                {
                    existing.ConditionActive = false;
                }

                return Task.FromResult(false);
            }

            if (request.TargetType == "occurrence" && request.TargetId.HasValue)
            {
                foreach (var superseded in Notifications.Where(x =>
                             x.UserId == request.UserId &&
                             x.TargetType == "occurrence" &&
                             x.TargetId == request.TargetId &&
                             x.Kind != request.Kind))
                {
                    superseded.ConditionActive = false;
                }
            }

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
                return Task.FromResult(true);
            }
            else
            {
                var rearmed = !existing.ConditionActive;
                if (rearmed)
                {
                    existing.CreatedAt = now;
                    existing.ReadAt = null;
                }

                existing.Title = request.Title;
                existing.Message = request.Message;
                existing.ConditionActive = true;
                return Task.FromResult(rearmed);
            }
        }

        public Task ResolveByTargetAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct)
        {
            foreach (var item in Notifications.Where(x => x.UserId == userId && x.TargetType == targetType && x.TargetId == targetId))
            {
                item.ConditionActive = false;
            }

            return Task.CompletedTask;
        }

        public Task<List<Guid>> ListActiveTargetOwnersAsync(string targetType, CancellationToken ct) =>
            Task.FromResult(Notifications
                .Where(x => x.TargetType == targetType && x.ConditionActive)
                .Select(x => x.UserId)
                .Distinct()
                .ToList());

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
        Dictionary<Guid, EntrySummary>? entries = null,
        bool includeOwnerInWalletList = true) : StubLedgerQueryFacadeBase
    {
        public override Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>(includeOwnerInWalletList ? [ownerId] : []);
        public override Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(unclassifiedCount);
        public override Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) =>
            Task.FromResult(activePurposes?.Contains(purposeId) == true);
        public override Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
            Task.FromResult(ownedSources?.Contains(walletId) == true);
        public override Task<EntrySummary> GetEntryAsync(Guid userId, Guid entryId, CancellationToken ct = default) =>
            entries is not null && entries.TryGetValue(entryId, out var found)
                ? Task.FromResult(found)
                : throw new LedgerRuleException("Không tìm thấy giao dịch.");
    }

    private sealed class InMemoryRecurringStore : IRecurringStore
    {
        public List<Schedule> Schedules { get; } = [];
        public List<Occurrence> Occurrences { get; } = [];

        public Task<List<Guid>> ListOwnersDueAsync(DateOnly until, CancellationToken ct)
        {
            var deletedSchedules = Schedules.Where(x => x.Status == ScheduleStatus.Deleted).Select(x => x.Id).ToHashSet();
            var due = Schedules.Where(x => x.Status == ScheduleStatus.Active && x.NextDueOn <= until).Select(x => x.UserId);
            var pending = Occurrences
                .Where(x => !x.IsSkipped && x.TransactionId == null && x.DueOn <= until && !deletedSchedules.Contains(x.ScheduleId))
                .Select(x => x.UserId);
            return Task.FromResult(due.Union(pending).ToList());
        }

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

            var retained = Occurrences.Where(x => x.ScheduleId == scheduleId).Select(x => x.DueOn).ToList();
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

        public Task<List<Guid>> ListPendingOccurrenceIdsAsync(Guid scheduleId, CancellationToken ct) =>
            Task.FromResult(Occurrences
                .Where(x => x.ScheduleId == scheduleId && !x.IsSkipped && x.TransactionId == null)
                .Select(x => x.Id)
                .ToList());

        public Task AddOccurrenceAsync(Occurrence occurrence, CancellationToken ct)
        {
            Occurrences.Add(occurrence);
            return Task.CompletedTask;
        }

        public Task<List<Occurrence>> ListPendingOccurrencesDueUntilAsync(Guid userId, DateOnly until, CancellationToken ct)
        {
            var deletedSchedules = Schedules.Where(x => x.Status == ScheduleStatus.Deleted).Select(x => x.Id).ToHashSet();
            return Task.FromResult(Occurrences
                .Where(x => x.UserId == userId && x.DueOn <= until && !x.IsSkipped && x.TransactionId == null && !deletedSchedules.Contains(x.ScheduleId))
                .ToList());
        }

        public Task<List<OccurrenceSummary>> ListOccurrencesAsync(Guid userId, CancellationToken ct)
        {
            var pending = Occurrences
                .Where(x => x.UserId == userId && !x.IsSkipped && x.TransactionId == null)
                .OrderByDescending(x => x.DueOn)
                .ThenBy(x => x.Id);
            var processed = Occurrences
                .Where(x => x.UserId == userId && (x.IsSkipped || x.TransactionId != null))
                .OrderByDescending(x => x.DueOn)
                .ThenByDescending(x => x.Id)
                .Take(200);
            return Task.FromResult(pending.Concat(processed)
                .Select(x => new OccurrenceSummary(
                    x.Id, x.ScheduleId, x.DueOn, x.IsExpense, x.ExpectedAmountVnd,
                    x.SuggestedPurposeId, x.RequiredGoalId, x.TransactionId, x.IsSkipped,
                    x.ExpectedSourceId, x.Name))
                .ToList());
        }

        public Task<Occurrence?> FindOccurrenceAsync(Guid userId, Guid occurrenceId, CancellationToken ct) =>
            Task.FromResult(Occurrences.SingleOrDefault(x => x.UserId == userId && x.Id == occurrenceId));

        public Task<bool> IsTransactionUsedByOtherOccurrenceAsync(Guid excludeOccurrenceId, Guid transactionId, CancellationToken ct) =>
            Task.FromResult(Occurrences.Any(x => x.Id != excludeOccurrenceId && x.TransactionId == transactionId));

        public Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct) =>
            Task.FromResult(Occurrences.Any(x => x.UserId == userId && x.TransactionId == transactionId));

        public Task<List<Occurrence>> FindLinkedOccurrencesAsync(Guid userId, Guid transactionId, CancellationToken ct) =>
            Task.FromResult(Occurrences.Where(x => x.UserId == userId && x.TransactionId == transactionId && !x.IsSkipped).ToList());

        public void RemoveOccurrence(Occurrence occurrence) => Occurrences.Remove(occurrence);

        public Task ClearArchivedSourceAsync(Guid userId, Guid walletId, CancellationToken ct)
        {
            foreach (var schedule in Schedules.Where(x => x.UserId == userId && x.ExpectedSourceId == walletId))
            {
                schedule.ClearExpectedSource();
            }

            foreach (var occ in Occurrences.Where(x => x.UserId == userId && x.ExpectedSourceId == walletId && !x.IsSkipped && x.TransactionId == null))
            {
                occ.ExpectedSourceId = null;
            }

            return Task.CompletedTask;
        }

        public Task ClearClosedGoalAsync(Guid userId, Guid goalId, DateOnly today, CancellationToken ct)
        {
            foreach (var schedule in Schedules.Where(x => x.UserId == userId && x.RequiredGoalId == goalId))
            {
                schedule.ClearRequiredGoal();
            }

            foreach (var occ in Occurrences.Where(x => x.UserId == userId && x.RequiredGoalId == goalId && x.DueOn > today && !x.IsSkipped && x.TransactionId == null))
            {
                occ.RequiredGoalId = null;
            }

            return Task.CompletedTask;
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
        Assert.True(digest.ConditionActive);
        Assert.Contains("3 giao dịch", digest.Message);

        // Once unclassified entries drop to 0 (and ListWalletOwnersAsync omits the owner), stale active notice still resolves.
        var resolvingProcessor = new UnclassifiedDigestProcessor(
            uow,
            new StubLedgerQueryFacade(userId, unclassifiedCount: 0, includeOwnerInWalletList: false),
            notifications,
            clock,
            store);
        await resolvingProcessor.ProcessAsync();
        Assert.False(Assert.Single(store.Notifications).ConditionActive);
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

        var unlinkHandler = new UnlinkOccurrenceOnEntryRemovedHandler(service);
        await unlinkHandler.HandleAsync(new LedgerEntryRemovedEvent(userId, txId));
        Assert.False(await service.HasLinkedOccurrenceAsync(userId, txId));
        Assert.True(Assert.Single(notificationStore.Notifications).ConditionActive);

        // Skip and pause schedule lifecycle
        await service.SkipAsync(userId, occ.Id);
        Assert.True(Assert.Single(recurringStore.Occurrences).IsSkipped);

        await service.SetStatusAsync(userId, scheduleId, "paused");
        Assert.Equal(ScheduleStatus.Paused, Assert.Single(recurringStore.Schedules).Status);

        await Assert.ThrowsAsync<ValidationException>(() =>
            service.SetStatusAsync(userId, scheduleId, "invalid-status"));

        var workflow = new OccurrenceWorkflow(
            uow, recurringStore, service,
            new StubLedgerQueryFacade(userId, 0, [], [], new()),
            new RecordingWorkflowLedgerCommands(new(), []),
            new StubWorkflowPlanningFacade([]),
            new StubWorkflowPlanningFacade([]));
        var dueTodayId = await service.CreateAsync(
            userId, "Tiền nước", 120_000, isExpense: true, "monthly",
            new DateOnly(2026, 11, 23), suggestedPurposeId: null, requiredGoalId: null);
        await workflow.UpdateScheduleAsync(
            userId, dueTodayId, "Tiền nước tháng 11", 150_000, isExpense: true, "monthly",
            new DateOnly(2026, 11, 23), suggestedPurposeId: null, requiredGoalId: null);
        Assert.Single(recurringStore.Occurrences, x => x.ScheduleId == dueTodayId && x.DueOn == new DateOnly(2026, 11, 23));
        Assert.Equal(new DateOnly(2026, 12, 23), recurringStore.Schedules.Single(x => x.Id == dueTodayId).NextDueOn);

        var futureScheduleId = await service.CreateAsync(
            userId, "Internet", 250_000, isExpense: true, "monthly",
            new DateOnly(2026, 11, 27), suggestedPurposeId: null, requiredGoalId: null);
        await service.GenerateAsync(userId);
        var futureOcc = recurringStore.Occurrences.Single(x => x.ScheduleId == futureScheduleId);
        Assert.True(notificationStore.Notifications.Single(x => x.TargetId == futureOcc.Id).ConditionActive);

        await service.SetStatusAsync(userId, futureScheduleId, "paused");
        Assert.False(notificationStore.Notifications.Single(x => x.TargetId == futureOcc.Id).ConditionActive);
    }

    /// <summary>Verifies Issue #161: editing a schedule's first due date never duplicates a retained occurrence's recurrence cycle.</summary>
    [Fact]
    public async Task UpdatingScheduleFirstDueOn_SkipsRetainedCycleWithoutDuplicates()
    {
        var userId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 12, 9, 3, 0, 0, TimeSpan.Zero)); // 2026-12-09 VN
        var uow = new InMemoryUnitOfWork();
        var notifications = new NotificationService(uow, new InMemoryNotificationStore(), clock);
        var store = new InMemoryRecurringStore();
        var service = new RecurringService(uow, store, clock, notifications);
        var workflow = new OccurrenceWorkflow(
            uow, store, service,
            new StubLedgerQueryFacade(userId, 0, [], [], new()),
            new RecordingWorkflowLedgerCommands(new(), []),
            new StubWorkflowPlanningFacade([]),
            new StubWorkflowPlanningFacade([]));
        var today = new DateOnly(2026, 12, 9);
        int Pending(Guid id) => store.Occurrences.Count(x => x.ScheduleId == id && x.TransactionId == null && !x.IsSkipped);
        Task Edit(Guid id, string frequency, DateOnly firstDueOn) =>
            workflow.UpdateScheduleAsync(userId, id, "Lịch #161", 100_000, true, frequency, firstDueOn, null, null);
        DateOnly Next(Guid id) => store.Schedules.Single(x => x.Id == id).NextDueOn;

        // Confirmed today: moving the first due date inside, before or later in the same month must not add a pending period.
        var confirmedId = await service.CreateAsync(userId, "Đã trả", 100_000, true, "monthly", today, null, null);
        await service.GenerateAsync(userId);
        var confirmed = store.Occurrences.Single(x => x.ScheduleId == confirmedId);
        await service.ConfirmInTransactionAsync(userId, confirmed.Id, Guid.NewGuid(), true, null);
        foreach (var (first, expectedNext) in new[]
        {
            (today.AddDays(1), new DateOnly(2027, 1, 10)),
            (today.AddDays(-1), new DateOnly(2027, 1, 8)),
            (new DateOnly(2026, 12, 25), new DateOnly(2027, 1, 25))
        })
        {
            await Edit(confirmedId, "monthly", first);
            Assert.Equal(0, Pending(confirmedId));
            Assert.Equal(expectedNext, Next(confirmedId));
        }

        // Confirmed in the past (not today): the same-month edit still skips to next month.
        var pastId = await service.CreateAsync(userId, "Đã trả quá khứ", 100_000, true, "monthly", new DateOnly(2026, 12, 20), null, null);
        var past = new Occurrence { Id = Guid.NewGuid(), UserId = userId, ScheduleId = pastId, DueOn = new DateOnly(2026, 12, 5), IsExpense = true, ExpectedAmountVnd = 100_000, Name = "Quá khứ" };
        past.Confirm(Guid.NewGuid(), true, null);
        store.Occurrences.Add(past);
        await Edit(pastId, "monthly", new DateOnly(2026, 12, 12));
        Assert.Equal(0, Pending(pastId));
        Assert.Equal(new DateOnly(2027, 1, 12), Next(pastId));

        // Pending today: consecutive edits keep exactly the one pending period of the cycle.
        var pendingId = await service.CreateAsync(userId, "Đang chờ", 100_000, true, "monthly", today, null, null);
        await service.GenerateAsync(userId);
        await Edit(pendingId, "monthly", today.AddDays(1));
        await Edit(pendingId, "monthly", today.AddDays(2));
        Assert.Equal(today, Assert.Single(store.Occurrences, x => x.ScheduleId == pendingId).DueOn);
        Assert.Equal(new DateOnly(2027, 1, 11), Next(pendingId));

        // Daily cycles are one day wide: a confirmed today does not block tomorrow.
        var dailyId = await service.CreateAsync(userId, "Hằng ngày", 100_000, true, "daily", today, null, null);
        await service.GenerateAsync(userId);
        await service.ConfirmInTransactionAsync(userId, store.Occurrences.Single(x => x.ScheduleId == dailyId && x.DueOn == today).Id, Guid.NewGuid(), true, null);
        await Edit(dailyId, "daily", today.AddDays(1));
        Assert.Contains(store.Occurrences, x => x.ScheduleId == dailyId && x.DueOn == today.AddDays(1));
    }

    /// <summary>Verifies O(1) historical date jump from 1900-01-01 matches iterative AdvanceDueDate across all frequencies and enforces MaxVnd cap.</summary>
    [Theory]
    [InlineData("daily", 1)]
    [InlineData("daily", 3)]
    [InlineData("weekly", 1)]
    [InlineData("weekly", 2)]
    [InlineData("monthly", 1)]
    [InlineData("monthly", 3)]
    [InlineData("yearly", 1)]
    [InlineData("yearly", 4)]
    public async Task HistoricalFirstDueOn1900AdvancesInConstantTimeWithExactParity(string frequency, int interval)
    {
        var userId = Guid.NewGuid();
        var today = new DateOnly(2026, 11, 28);
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 28, 3, 0, 0, TimeSpan.Zero)); // 2026-11-28 VN
        var firstDueOn = new DateOnly(1900, 1, 1);

        var expectedSchedule = new Schedule(
            Guid.NewGuid(),
            userId,
            new ScheduleDetails("Iterative", 100_000, true, frequency, firstDueOn, null, null, interval, null));
        while (expectedSchedule.NextDueOn < today)
        {
            expectedSchedule.AdvanceDueDate();
        }

        var fastSchedule = new Schedule(
            Guid.NewGuid(),
            userId,
            new ScheduleDetails("ConstantTime", 100_000, true, frequency, firstDueOn, null, null, interval, null));
        fastSchedule.AdvanceDueDateToAtLeast(today);
        Assert.Equal(expectedSchedule.NextDueOn, fastSchedule.NextDueOn);

        // Also verify UpdateInTransactionAsync and GenerateAsync advance from 1900-01-01 with exact parity.
        var uow = new InMemoryUnitOfWork();
        var notificationStore = new InMemoryNotificationStore();
        var notifications = new NotificationService(uow, notificationStore, clock);
        var recurringStore = new InMemoryRecurringStore();
        var service = new RecurringService(uow, recurringStore, clock, notifications);

        var scheduleId = await service.CreateAsync(
            userId, "Lịch lịch sử", 100_000, isExpense: true, frequency, today, null, null, interval: interval);
        var workflow = new OccurrenceWorkflow(
            uow, recurringStore, service,
            new StubLedgerQueryFacade(userId, 0, [], [], new()),
            new RecordingWorkflowLedgerCommands(new(), []),
            new StubWorkflowPlanningFacade([]),
            new StubWorkflowPlanningFacade([]));
        await workflow.UpdateScheduleAsync(
            userId, scheduleId, "Lịch lịch sử", 100_000, isExpense: true, frequency, firstDueOn, null, null, interval: interval);

        var updated = recurringStore.Schedules.Single(x => x.Id == scheduleId);
        if (expectedSchedule.NextDueOn <= today.AddDays(7))
        {
            Assert.NotEmpty(recurringStore.Occurrences);
        }
        Assert.All(recurringStore.Occurrences, occ => Assert.InRange(occ.DueOn, today.AddDays(-RecurringService.MaxCatchUpDays), today.AddDays(7)));
        Assert.True(updated.NextDueOn > today.AddDays(7));

        // Verify GenerateAsync handles a stale 1900-01-01 NextDueOn without generating 46,000 historical occurrences.
        recurringStore.Occurrences.Clear();
        updated.NextDueOn = firstDueOn;
        await service.GenerateAsync(userId);
        Assert.All(recurringStore.Occurrences, occ => Assert.InRange(occ.DueOn, today.AddDays(-RecurringService.MaxCatchUpDays), today.AddDays(7)));
        Assert.True(updated.NextDueOn > today.AddDays(7));
    }

    /// <summary>Verifies month-end and leap-day historical schedules match iterative AdvanceDueDate and MaxVnd cap is enforced.</summary>
    [Fact]
    public async Task HistoricalMonthEndLeapDayParityAndMaxVndCapAreEnforced()
    {
        var userId = Guid.NewGuid();
        var today = new DateOnly(2026, 11, 28);

        foreach (var (freq, first, interval) in new[]
                 {
                     ("monthly", new DateOnly(1900, 1, 31), 1),
                     ("monthly", new DateOnly(1900, 1, 31), 2),
                     ("yearly", new DateOnly(1904, 2, 29), 1),
                     ("yearly", new DateOnly(1904, 2, 29), 4)
                 })
        {
            var iterative = new Schedule(Guid.NewGuid(), userId, new ScheduleDetails("Iter", 50_000, true, freq, first, null, null, interval, null));
            while (iterative.NextDueOn < today)
            {
                iterative.AdvanceDueDate();
            }

            var fast = new Schedule(Guid.NewGuid(), userId, new ScheduleDetails("Fast", 50_000, true, freq, first, null, null, interval, null));
            fast.AdvanceDueDateToAtLeast(today);
            Assert.Equal(iterative.NextDueOn, fast.NextDueOn);
        }

        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 28, 3, 0, 0, TimeSpan.Zero));
        var uow = new InMemoryUnitOfWork();
        var service = new RecurringService(uow, new InMemoryRecurringStore(), clock, new NotificationService(uow, new InMemoryNotificationStore(), clock));
        await Assert.ThrowsAsync<ValidationException>(() =>
            service.CreateAsync(userId, "Vượt trần", InputRules.MaxVnd + 1, true, "monthly", today, null, null));
    }

    /// <summary>Verifies P2-6 and P2-7: missed occurrence across midnight is caught up as Overdue and repeated sweeps skip unchanged notifications.</summary>
    [Fact]
    public async Task GenerateAsyncCatchesUpMissedMidnightOccurrenceAndSkipsUnchangedNotificationUpserts()
    {
        var userId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 30, 16, 55, 0, TimeSpan.Zero)); // 2026-11-30 23:55 VN
        using var uow = new InMemoryUnitOfWork();
        var notificationStore = new InMemoryNotificationStore();
        var notifications = new NotificationService(uow, notificationStore, clock);
        var recurringStore = new InMemoryRecurringStore();
        var service = new RecurringService(uow, recurringStore, clock, notifications);

        // Created at 23:55 VN on 2026-11-30 with FirstDueOn = 2026-11-30 before worker runs.
        var scheduleId = await service.CreateAsync(
            userId, "Thuê nhà", 6_000_000, isExpense: true, "monthly",
            new DateOnly(2026, 11, 30), suggestedPurposeId: null, requiredGoalId: null);

        // Worker ticks 10 minutes later at 00:05 VN on 2026-12-01.
        clock.Advance(TimeSpan.FromMinutes(10));
        await service.GenerateAsync(userId);

        var missedOcc = Assert.Single(recurringStore.Occurrences, x => x.ScheduleId == scheduleId);
        Assert.Equal(new DateOnly(2026, 11, 30), missedOcc.DueOn);
        Assert.Equal(new DateOnly(2026, 12, 30), recurringStore.Schedules.Single(x => x.Id == scheduleId).NextDueOn);

        var overdueNotice = Assert.Single(notificationStore.Notifications);
        Assert.Equal(NotificationKinds.Overdue, overdueNotice.Kind);
        Assert.True(overdueNotice.ConditionActive);
        Assert.Equal(1, notificationStore.UpsertCalls);

        // Subsequent worker tick 10 minutes later with unchanged state executes 0 notification upserts (P2-7).
        clock.Advance(TimeSpan.FromMinutes(10));
        await service.GenerateAsync(userId);
        Assert.Equal(1, notificationStore.UpsertCalls);
    }

    /// <summary>Verifies P2-7 and P2-11: PublishBatchAsync skips inactive/unchanged notifications and EmailDeliveryWorker handles shutdown cancellation cleanly.</summary>
    [Fact]
    public async Task PublishBatchAsyncSkipsInactiveAndUnchangedNotificationsAndEmailWorkerStopsCleanlyOnCancellation()
    {
        var userId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 28, 3, 0, 0, TimeSpan.Zero));
        using var uow = new InMemoryUnitOfWork();
        var notificationStore = new InMemoryNotificationStore();
        var notifications = new NotificationService(uow, notificationStore, clock);

        var p1 = Guid.Parse("00000000-0000-4000-8000-000000000002");
        var p2 = Guid.Parse("00000000-0000-4000-8000-000000000003");
        NotificationRequest[] batch =
        [
            new(userId, NotificationKinds.BudgetNear, $"budget-near:{p1}", "Sắp chạm hạn mức", "Ăn uống đạt 80%", "purpose", p1, Active: false),
            new(userId, NotificationKinds.BudgetExceeded, $"budget-exceeded:{p1}", "Vượt hạn mức", "Ăn uống vượt hạn mức", "purpose", p1, Active: false),
            new(userId, NotificationKinds.BudgetNear, $"budget-near:{p2}", "Sắp chạm hạn mức", "Đi lại đạt 80%", "purpose", p2, Active: false),
            new(userId, NotificationKinds.BudgetExceeded, $"budget-exceeded:{p2}", "Vượt hạn mức", "Đi lại vượt hạn mức", "purpose", p2, Active: false),
            new(userId, NotificationKinds.FundsShortfall, "funds-shortfall", "Thiếu hụt nguồn tiền", "Tổng phân bổ vượt số dư xác nhận", "overview", null, Active: true)
        ];

        await notifications.PublishBatchAsync(userId, batch);
        // Only FundsShortfall is active; all 4 inactive BudgetNear/BudgetExceeded alerts are skipped!
        Assert.Equal(1, notificationStore.UpsertCalls);
        Assert.Equal(NotificationKinds.FundsShortfall, Assert.Single(notificationStore.Notifications).Kind);

        // Re-publishing the identical batch skips unchanged active notifications too (0 additional DB upserts).
        await notifications.PublishBatchAsync(userId, batch);
        Assert.Equal(1, notificationStore.UpsertCalls);

        // Deactivating the previously active FundsShortfall executes exactly 1 deactivation upsert.
        batch[^1] = batch[^1] with { Active = false };
        await notifications.PublishBatchAsync(userId, batch);
        Assert.Equal(2, notificationStore.UpsertCalls);
        Assert.False(Assert.Single(notificationStore.Notifications).ConditionActive);

        // P2-11: EmailDeliveryWorker stops cleanly when host stoppingToken cancels during PeriodicTimer wait.
        var services = new ServiceCollection();
        services.AddScoped<EmailDeliveryProcessor>(_ =>
            new EmailDeliveryProcessor(uow, notificationStore, new UnconfiguredEmailSender(), new StubIdentityDirectory([]), clock));
        await using var provider = services.BuildServiceProvider();
        using var worker = new EmailDeliveryWorker(
            provider.GetRequiredService<IServiceScopeFactory>(),
            clock,
            NullLogger<EmailDeliveryWorker>.Instance);

        await worker.StartAsync(CancellationToken.None);
        await worker.StopAsync(CancellationToken.None);
    }

    /// <summary>Verifies THUC-BUG-06: UndoAsync and LedgerEntryRemovedEvent re-arm occurrence notifications within the 7-day window and reject skipped or unconfirmed occurrences.</summary>
    [Fact]
    public async Task UndoConfirmationAndEntryRemoval_ReactivateOccurrenceNotification_AndRejectSkippedOrUnconfirmedOccurrence()
    {
        var userId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 3, 0, 0, TimeSpan.Zero)); // 2026-11-23 VN
        using var uow = new InMemoryUnitOfWork();
        var notificationStore = new InMemoryNotificationStore();
        var notifications = new NotificationService(uow, notificationStore, clock);
        var recurringStore = new InMemoryRecurringStore();
        var service = new RecurringService(uow, recurringStore, clock, notifications);

        await service.CreateAsync(
            userId, "Tiền điện", 500_000, isExpense: true, "monthly",
            new DateOnly(2026, 11, 25), suggestedPurposeId: null, requiredGoalId: null);
        await service.GenerateAsync(userId);
        var occ = Assert.Single(await service.ListAsync(userId));
        var initialCreatedAt = Assert.Single(notificationStore.Notifications).CreatedAt;

        // Unconfirmed occurrence cannot be undone (422 RecurringRuleException)
        await Assert.ThrowsAsync<RecurringRuleException>(() => service.UndoAsync(userId, occ.Id));

        // Confirm occurrence after marking notice read -> resolves notification
        await notifications.MarkReadAsync(userId, null);
        var txId = Guid.NewGuid();
        await service.ConfirmInTransactionAsync(userId, occ.Id, txId, isExpense: true, goalId: null);
        Assert.False(Assert.Single(notificationStore.Notifications).ConditionActive);

        // UndoAsync re-arms reminder notification, clears ReadAt and refreshes CreatedAt
        clock.Advance(TimeSpan.FromHours(2));
        await service.UndoAsync(userId, occ.Id);
        var rearmed = Assert.Single(notificationStore.Notifications);
        Assert.True(rearmed.ConditionActive);
        Assert.Null(rearmed.ReadAt);
        Assert.True(rearmed.CreatedAt > initialCreatedAt);

        // Calling UndoAsync a second time when already unconfirmed throws 422
        await Assert.ThrowsAsync<RecurringRuleException>(() => service.UndoAsync(userId, occ.Id));

        // Confirm again, advance to overdue date, and unlink via LedgerEntryRemovedEvent -> re-arms as Overdue
        await service.ConfirmInTransactionAsync(userId, occ.Id, txId, isExpense: true, goalId: null);
        Assert.False(notificationStore.Notifications.Single(x => x.Kind == NotificationKinds.Upcoming).ConditionActive);
        clock.Current = new DateTimeOffset(2026, 11, 26, 3, 0, 0, TimeSpan.Zero); // 2026-11-26 VN (past DueOn 2026-11-25)
        var unlinkHandler = new UnlinkOccurrenceOnEntryRemovedHandler(service);
        await unlinkHandler.HandleAsync(new LedgerEntryRemovedEvent(userId, txId));
        var overdueNotice = Assert.Single(notificationStore.Notifications, x => x.Kind == NotificationKinds.Overdue);
        Assert.True(overdueNotice.ConditionActive);

        // Skipped occurrence rejects UndoAsync with 422
        await service.SkipAsync(userId, occ.Id);
        await Assert.ThrowsAsync<RecurringRuleException>(() => service.UndoAsync(userId, occ.Id));

        // Far-future occurrence (> today + 7) does not publish reminder prematurely when undone
        var farOcc = new Occurrence
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            ScheduleId = occ.ScheduleId,
            DueOn = new DateOnly(2026, 12, 20),
            IsExpense = true,
            ExpectedAmountVnd = 500_000,
            Name = "Kỳ xa"
        };
        await recurringStore.AddOccurrenceAsync(farOcc, default);
        await service.ConfirmInTransactionAsync(userId, farOcc.Id, Guid.NewGuid(), isExpense: true, goalId: null);
        await service.UndoAsync(userId, farOcc.Id);
        Assert.DoesNotContain(notificationStore.Notifications, x => x.TargetId == farOcc.Id);
    }

    /// <summary>Verifies THUC-BUG-07: unclassified digest resolves immediately when pending count drops to 0 even before 09:00 Vietnam time.</summary>
    [Fact]
    public async Task UnclassifiedDigest_ResolvesImmediatelyWhenCountDropsToZero_EvenBeforeNineAmVietnamTime()
    {
        var userId = Guid.NewGuid();
        var store = new InMemoryNotificationStore();
        using var uow = new InMemoryUnitOfWork();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 3, 0, 0, TimeSpan.Zero)); // 10:00 VN Day 1
        var notifications = new NotificationService(uow, store, clock);

        var day1Processor = new UnclassifiedDigestProcessor(
            uow, new StubLedgerQueryFacade(userId, unclassifiedCount: 2), notifications, clock, store);
        await day1Processor.ProcessAsync();
        Assert.True(Assert.Single(store.Notifications).ConditionActive);

        // 07:30 VN Day 2 (< 09:00 VN): user classifies all entries -> early sweep resolves immediately without registering a duplicate FinancialStateChangedEvent handler
        clock.Current = new DateTimeOffset(2026, 11, 24, 0, 30, 0, TimeSpan.Zero); // 07:30 VN Day 2
        var zeroLedger = new StubLedgerQueryFacade(userId, unclassifiedCount: 0, includeOwnerInWalletList: false);
        var day2EarlyProcessor = new UnclassifiedDigestProcessor(uow, zeroLedger, notifications, clock, store);
        await day2EarlyProcessor.ProcessOwnerAsync(userId);
        Assert.False(Assert.Single(store.Notifications).ConditionActive);

        var notifDescriptors = new ServiceCollection()
            .AddNotificationsModule(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        Assert.DoesNotContain(notifDescriptors, d => d.ServiceType == typeof(IIntegrationEventHandler<FinancialStateChangedEvent>));

        // Re-arm at 10:00 VN Day 2, then verify ProcessOwnerAsync and ProcessAsync also resolve at 07:30 VN Day 3
        clock.Current = new DateTimeOffset(2026, 11, 24, 3, 0, 0, TimeSpan.Zero); // 10:00 VN Day 2
        var day2Processor = new UnclassifiedDigestProcessor(
            uow, new StubLedgerQueryFacade(userId, unclassifiedCount: 1), notifications, clock, store);
        await day2Processor.ProcessAsync();
        Assert.Single(store.Notifications, x => x.ConditionActive);

        clock.Current = new DateTimeOffset(2026, 11, 25, 0, 30, 0, TimeSpan.Zero); // 07:30 VN Day 3
        var earlySweepProcessor = new UnclassifiedDigestProcessor(uow, zeroLedger, notifications, clock, store);
        Assert.Contains(userId, await earlySweepProcessor.ListOwnersAsync());
        await earlySweepProcessor.ProcessAsync();
        Assert.All(store.Notifications, x => Assert.False(x.ConditionActive));
    }

    /// <summary>Verifies THUC-BUG-02..05 in-memory workflow invariants: closed goals, classify-and-confirm, idempotent confirmation, paused purpose retention, overdue source cleanup, 200-cap preservation, and resume generation.</summary>
    [Fact]
    public async Task OccurrenceWorkflowAndScheduleLifecycle_EnforceEpic4BugFixesInMemory()
    {
        var userId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 3, 0, 0, TimeSpan.Zero)); // 2026-11-23 VN
        var today = new DateOnly(2026, 11, 23);
        using var uow = new InMemoryUnitOfWork();
        var notificationStore = new InMemoryNotificationStore();
        var notifications = new NotificationService(uow, notificationStore, clock);
        var recurringStore = new InMemoryRecurringStore();
        var service = new RecurringService(uow, recurringStore, clock, notifications);

        var sourceId = Guid.NewGuid();
        var activePurpose = Guid.NewGuid();
        var pausedPurpose = Guid.NewGuid();
        var otherPausedPurpose = Guid.NewGuid();
        var goalId = Guid.NewGuid();
        var activePurposes = new HashSet<Guid> { activePurpose, pausedPurpose };
        var activeGoals = new HashSet<Guid> { goalId };
        var ownedSources = new HashSet<Guid> { sourceId };
        var entries = new Dictionary<Guid, EntrySummary>();

        var ledgerQueries = new StubLedgerQueryFacade(userId, 0, activePurposes, ownedSources, entries);
        var ledgerCommands = new RecordingWorkflowLedgerCommands(entries, activePurposes);
        var planningFacade = new StubWorkflowPlanningFacade(activeGoals);
        var workflow = new OccurrenceWorkflow(uow, recurringStore, service, ledgerQueries, ledgerCommands, planningFacade, planningFacade);

        // THUC-BUG-03: CreateScheduleAsync runs ScheduleValidator before querying Ledger/Planning
        await Assert.ThrowsAsync<ValidationException>(() =>
            workflow.CreateScheduleAsync(userId, "", 100_000, true, "monthly", today, Guid.NewGuid(), null));
        Assert.Equal(0, planningFacade.IsGoalActiveCalls);

        // THUC-BUG-03: UpdateScheduleAsync allows retaining the schedule's existing paused SuggestedPurposeId, but rejects switching to another paused purpose
        var purposeSchedId = await workflow.CreateScheduleAsync(
            userId, "Ăn sáng", 50_000, true, "daily", today, pausedPurpose, null, interval: 1, expectedSourceId: sourceId);
        activePurposes.Remove(pausedPurpose);
        await workflow.UpdateScheduleAsync(
            userId, purposeSchedId, "Ăn sáng cập nhật", 55_000, true, "daily", today, pausedPurpose, null, interval: 1, expectedSourceId: sourceId);
        // R2-BE-09 (c): UpdateScheduleAsync on an Active schedule immediately regenerates occurrences in [today, today + 7] and publishes notifications
        Assert.Equal(8, recurringStore.Occurrences.Count(x => x.ScheduleId == purposeSchedId));
        Assert.Contains(notificationStore.Notifications, x => x.TargetType == "occurrence" && x.ConditionActive);
        await Assert.ThrowsAsync<RecurringRuleException>(() =>
            workflow.UpdateScheduleAsync(
                userId, purposeSchedId, "Đổi sang ví tạm ngưng khác", 55_000, true, "daily", today, otherPausedPurpose, null));

        // Updating a Paused schedule does NOT materialize future occurrences
        var pausedSchedId = await workflow.CreateScheduleAsync(userId, "Lịch tạm dừng", 70_000, true, "monthly", today.AddDays(10), null, null);
        await service.SetStatusAsync(userId, pausedSchedId, "paused");
        await workflow.UpdateScheduleAsync(userId, pausedSchedId, "Lịch tạm dừng sửa hạn", 75_000, true, "monthly", today.AddDays(2), null, null);
        Assert.DoesNotContain(recurringStore.Occurrences, x => x.ScheduleId == pausedSchedId);

        // THUC-BUG-03: Archiving source clears ExpectedSourceId on overdue pending occurrences too
        var overduePending = new Occurrence
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            ScheduleId = purposeSchedId,
            DueOn = today.AddDays(-5),
            IsExpense = true,
            ExpectedAmountVnd = 50_000,
            ExpectedSourceId = sourceId,
            Name = "Quá hạn"
        };
        await recurringStore.AddOccurrenceAsync(overduePending, default);
        await recurringStore.ClearArchivedSourceAsync(userId, sourceId, default);
        Assert.Null(overduePending.ExpectedSourceId);

        // THUC-BUG-04: ListOccurrencesAsync always retains pending overdue occurrences even with > 200 newer processed occurrences
        for (var i = 0; i < 205; i++)
        {
            var hist = new Occurrence
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                ScheduleId = purposeSchedId,
                DueOn = today.AddDays(-4).AddDays(i),
                IsExpense = true,
                ExpectedAmountVnd = 50_000,
                Name = $"Lịch sử {i}"
            };
            hist.Skip();
            await recurringStore.AddOccurrenceAsync(hist, default);
        }

        var listed = await service.ListAsync(userId);
        Assert.Equal(209, listed.Count);
        Assert.Contains(listed, x => x.Id == overduePending.Id);

        // THUC-BUG-05: SetStatusAsync("active") immediately materializes occurrences in [today, today + 7] and publishes notifications
        var resumeSchedId = await service.CreateAsync(userId, "Internet", 200_000, true, "monthly", today.AddDays(3), null, null);
        await service.SetStatusAsync(userId, resumeSchedId, "paused");
        await service.SetStatusAsync(userId, resumeSchedId, "active");
        var resumedOcc = Assert.Single(recurringStore.Occurrences, x => x.ScheduleId == resumeSchedId);
        Assert.Equal(today.AddDays(3), resumedOcc.DueOn);
        Assert.Contains(notificationStore.Notifications, x => x.TargetId == resumedOcc.Id && x.ConditionActive);

        // THUC-BUG-02: GoalClosedEvent clears schedule & future occurrences, keeps due occurrence until DropRequiredGoalAsync, and supports ClassifyAndConfirmAsync + idempotent ConfirmExistingAsync
        var goalSchedId = await workflow.CreateScheduleAsync(userId, "Trả góp", 300_000, true, "weekly", today, null, goalId);
        await service.GenerateAsync(userId);
        var dueGoalOcc = recurringStore.Occurrences.Single(x => x.ScheduleId == goalSchedId && x.DueOn == today);
        var futureGoalOcc = recurringStore.Occurrences.Single(x => x.ScheduleId == goalSchedId && x.DueOn == today.AddDays(7));

        await Assert.ThrowsAsync<RecurringRuleException>(() => workflow.DropRequiredGoalAsync(userId, dueGoalOcc.Id));

        activeGoals.Remove(goalId);
        var goalClosedHandler = new ClearClosedGoalOnGoalClosedHandler(recurringStore, clock);
        await goalClosedHandler.HandleAsync(new GoalClosedEvent(userId, goalId));
        Assert.Null(recurringStore.Schedules.Single(x => x.Id == goalSchedId).RequiredGoalId);
        Assert.Null(futureGoalOcc.RequiredGoalId);
        Assert.Equal(goalId, dueGoalOcc.RequiredGoalId);

        var dropped = await workflow.DropRequiredGoalAsync(userId, dueGoalOcc.Id);
        Assert.Null(dropped.RequiredGoalId);

        var syncedTxId = Guid.NewGuid();
        entries[syncedTxId] = new EntrySummary(syncedTxId, sourceId, null, 300_000, true, clock.GetUtcNow(), "Sync", "evt-1", false, null, null);
        var classifiedOcc = await workflow.ClassifyAndConfirmAsync(userId, dueGoalOcc.Id, syncedTxId, activePurpose);
        Assert.Equal(syncedTxId, classifiedOcc.TransactionId);
        Assert.True(entries[syncedTxId].IsClassified);
        Assert.Equal(activePurpose, entries[syncedTxId].PurposeWalletId);

        // R2-BE-09 (b): Retrying ClassifyAndConfirmAsync with identical transactionId + purposeWalletId returns 200 idempotently, while mismatched parameters throw 422
        var retriedClassify = await workflow.ClassifyAndConfirmAsync(userId, dueGoalOcc.Id, syncedTxId, activePurpose);
        Assert.Equal(syncedTxId, retriedClassify.TransactionId);
        await Assert.ThrowsAsync<RecurringRuleException>(() =>
            workflow.ClassifyAndConfirmAsync(userId, dueGoalOcc.Id, syncedTxId, pausedPurpose));
        await Assert.ThrowsAsync<RecurringRuleException>(() =>
            workflow.ClassifyAndConfirmAsync(userId, dueGoalOcc.Id, Guid.NewGuid(), activePurpose));

        // R2-BE-09 (a): ConfirmExistingAsync & ClassifyAndConfirmAsync reject transactions from archived/deleted source wallets while preserving FR-4-04 deferred sync confirmation on active wallets
        var archivedSourceId = Guid.NewGuid();
        var archivedClassifiedTxId = Guid.NewGuid();
        var archivedUnclassifiedTxId = Guid.NewGuid();
        var deferredActiveTxId = Guid.NewGuid();
        entries[archivedClassifiedTxId] = new EntrySummary(archivedClassifiedTxId, archivedSourceId, activePurpose, 50_000, true, clock.GetUtcNow(), "Ví lưu trữ", null, true, null, null);
        entries[archivedUnclassifiedTxId] = new EntrySummary(archivedUnclassifiedTxId, archivedSourceId, null, 50_000, true, clock.GetUtcNow(), "Đồng bộ ví lưu trữ", "evt-arch", false, null, null);
        entries[deferredActiveTxId] = new EntrySummary(deferredActiveTxId, sourceId, null, 50_000, true, clock.GetUtcNow(), "Phân loại sau", "evt-defer", false, null, null);

        await Assert.ThrowsAsync<RecurringRuleException>(() =>
            workflow.ConfirmExistingAsync(userId, overduePending.Id, archivedClassifiedTxId, null));
        await Assert.ThrowsAsync<RecurringRuleException>(() =>
            workflow.ClassifyAndConfirmAsync(userId, overduePending.Id, archivedUnclassifiedTxId, activePurpose));

        var deferredConfirmed = await workflow.ConfirmExistingAsync(userId, overduePending.Id, deferredActiveTxId, null);
        Assert.Equal(deferredActiveTxId, deferredConfirmed.TransactionId);
        Assert.False(entries[deferredActiveTxId].IsClassified);

        // Repeat ConfirmExistingAsync on already-confirmed occurrence returns 200 idempotently BEFORE mutating goal/ledger
        var activeGoal2 = Guid.NewGuid();
        activeGoals.Add(activeGoal2);
        var idempotent = await workflow.ConfirmExistingAsync(userId, dueGoalOcc.Id, syncedTxId, activeGoal2);
        Assert.Equal(syncedTxId, idempotent.TransactionId);
        Assert.Equal(0, ledgerCommands.AssignGoalCalls);
        Assert.Equal(0, planningFacade.GoalExpenseCalls);

        // Different transactionId on already-confirmed occurrence rejects 422 BEFORE mutating goal/ledger
        var otherTxId = Guid.NewGuid();
        entries[otherTxId] = new EntrySummary(otherTxId, sourceId, null, 300_000, true, clock.GetUtcNow(), "Sync 2", "evt-2", false, null, null);
        await Assert.ThrowsAsync<RecurringRuleException>(() =>
            workflow.ConfirmExistingAsync(userId, dueGoalOcc.Id, otherTxId, activeGoal2));
        Assert.Equal(0, ledgerCommands.AssignGoalCalls);
        Assert.Equal(0, planningFacade.GoalExpenseCalls);
    }

    /// <summary>Verifies Issue #147 (Item 1): undoing or unlinking a future occurrence on a Paused/Deleted schedule removes it without creating a zombie reminder, while keeping already-due rows on Deleted schedules silent.</summary>
    [Fact]
    public async Task UndoAndUnlink_OnPausedOrDeletedSchedule_RemovesFutureOccurrenceWithoutZombie_AndKeepsDeletedDueSilent()
    {
        var userId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 3, 0, 0, TimeSpan.Zero)); // 2026-11-23 VN
        var today = BusinessCalendar.Today(clock);
        using var uow = new InMemoryUnitOfWork();
        var notificationStore = new InMemoryNotificationStore();
        var notifications = new NotificationService(uow, notificationStore, clock);
        var recurringStore = new InMemoryRecurringStore();
        var service = new RecurringService(uow, recurringStore, clock, notifications);
        var unlinkHandler = new UnlinkOccurrenceOnEntryRemovedHandler(service);

        // 1. Paused schedule: future occurrence confirmed before pause -> UndoAsync removes future row, pulls NextDueOn back, and resolves notice
        var pausedSchedId = await service.CreateAsync(userId, "Internet", 250_000, true, "monthly", today.AddDays(3), null, null);
        await service.GenerateAsync(userId);
        var pausedOcc = Assert.Single(recurringStore.Occurrences, x => x.ScheduleId == pausedSchedId);
        await service.ConfirmInTransactionAsync(userId, pausedOcc.Id, Guid.NewGuid(), true, null);
        await service.SetStatusAsync(userId, pausedSchedId, "paused");
        recurringStore.Schedules.Single(x => x.Id == pausedSchedId).NextDueOn = today.AddDays(33);

        await service.UndoAsync(userId, pausedOcc.Id);
        Assert.DoesNotContain(recurringStore.Occurrences, x => x.Id == pausedOcc.Id);
        Assert.Equal(today.AddDays(3), recurringStore.Schedules.Single(x => x.Id == pausedSchedId).NextDueOn);
        Assert.DoesNotContain(notificationStore.Notifications, x => x.TargetId == pausedOcc.Id && x.ConditionActive);

        // Resuming the paused schedule materializes the pulled-back date cleanly
        await service.SetStatusAsync(userId, pausedSchedId, "active");
        Assert.Single(recurringStore.Occurrences, x => x.ScheduleId == pausedSchedId && x.DueOn == today.AddDays(3));

        // 2. Deleted schedule: future confirmed occurrence unlinked via LedgerEntryRemovedEvent is removed; due-today occurrence stays preserved without active reminders
        var deletedSchedId = await service.CreateAsync(userId, "Thuê máy chủ", 400_000, true, "daily", today, null, null, interval: 2);
        await service.GenerateAsync(userId);
        var dueTodayOcc = recurringStore.Occurrences.Single(x => x.ScheduleId == deletedSchedId && x.DueOn == today);
        var futureOcc = recurringStore.Occurrences.Single(x => x.ScheduleId == deletedSchedId && x.DueOn == today.AddDays(2));
        var dueTxId = Guid.NewGuid();
        var futureTxId = Guid.NewGuid();
        await service.ConfirmInTransactionAsync(userId, dueTodayOcc.Id, dueTxId, true, null);
        await service.ConfirmInTransactionAsync(userId, futureOcc.Id, futureTxId, true, null);
        await service.SetStatusAsync(userId, deletedSchedId, "deleted");

        await unlinkHandler.HandleAsync(new LedgerEntryRemovedEvent(userId, futureTxId));
        Assert.DoesNotContain(recurringStore.Occurrences, x => x.Id == futureOcc.Id);
        Assert.DoesNotContain(notificationStore.Notifications, x => x.TargetId == futureOcc.Id && x.ConditionActive);

        await service.UndoAsync(userId, dueTodayOcc.Id);
        var retainedDue = Assert.Single(recurringStore.Occurrences, x => x.Id == dueTodayOcc.Id);
        Assert.Null(retainedDue.TransactionId);
        Assert.DoesNotContain(notificationStore.Notifications, x => x.TargetId == dueTodayOcc.Id && x.ConditionActive);
        Assert.DoesNotContain(
            await recurringStore.ListPendingOccurrencesDueUntilAsync(userId, today.AddDays(7), default),
            x => x.Id == dueTodayOcc.Id);

        // Generating again for the user emits zero reminders for the deleted schedule's preserved due occurrence
        await service.GenerateAsync(userId);
        Assert.DoesNotContain(notificationStore.Notifications, x => x.TargetId == dueTodayOcc.Id && x.ConditionActive);
    }

    private sealed class RecordingWorkflowLedgerCommands(
        Dictionary<Guid, EntrySummary> entries,
        HashSet<Guid> activePurposes) : ILedgerCommandFacade
    {
        public int AssignGoalCalls { get; private set; }

        public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) => Task.CompletedTask;

        public Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand command, CancellationToken ct = default) =>
            throw new NotImplementedException();

        public Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default)
        {
            AssignGoalCalls++;
            var updated = entries[entryId] with { GoalId = goalId, IsClassified = true };
            entries[entryId] = updated;
            return Task.FromResult(updated);
        }

        public Task<EntrySummary> ClassifyInTransactionAsync(Guid userId, Guid entryId, Guid? purposeId, CancellationToken ct = default, string? note = null)
        {
            if (purposeId.HasValue && !activePurposes.Contains(purposeId.Value))
            {
                throw new LedgerRuleException("Chọn ví mục đích đang hoạt động.");
            }

            var updated = entries[entryId] with { PurposeWalletId = purposeId, IsClassified = true };
            entries[entryId] = updated;
            return Task.FromResult(updated);
        }

        public Task AdjustManualGoalExpenseInTransactionAsync(
            Guid userId, Guid entryId, Guid goalId, long amountVnd, bool remove, CancellationToken ct = default,
            Guid? sourceWalletId = null, DateTimeOffset? occurredAt = null, string? note = null) => Task.CompletedTask;
    }

    private sealed class StubWorkflowPlanningFacade(HashSet<Guid> activeGoals) : IPlanningQueryFacade, IPlanningCommandFacade
    {
        public int IsGoalActiveCalls { get; private set; }
        public int GoalExpenseCalls { get; private set; }

        public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default)
        {
            IsGoalActiveCalls++;
            return Task.FromResult(activeGoals.Contains(goalId));
        }

        public Task<IReadOnlyList<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<GoalSummary>>([]);

        public Task<IReadOnlyList<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);

        public Task<PlanningBudgetOverview> GetBudgetOverviewAsync(Guid userId, CancellationToken ct = default) =>
            throw new NotImplementedException();

        public Task<GoalExpenseSummary> ApplyGoalExpenseInTransactionAsync(
            Guid userId, Guid goalId, Guid transactionId, long amountVnd, CancellationToken ct = default)
        {
            GoalExpenseCalls++;
            return Task.FromResult(new GoalExpenseSummary(transactionId, goalId, amountVnd, 0));
        }
    }

    /// <summary>Verifies Issue #151: PostgresAdvisoryLockConnectionFactory detects transaction poolers (port 6543) and PostgresWorkerLeaderLock bypasses session locks safely when pooled.</summary>
    [Fact]
    public async Task WorkerLeaderLock_DetectsTransactionPoolerAndBypassesSessionLockSafely()
    {
        var pooled = new Pumo.BuildingBlocks.Infrastructure.PostgresAdvisoryLockConnectionFactory("Host=db.example;Port=6543;Database=pumo;Username=u;Password=p");
        Assert.True(pooled.IsTransactionPooler);
        var leaderLock = new Pumo.BuildingBlocks.Infrastructure.PostgresWorkerLeaderLock(pooled);
        await using var lease = await leaderLock.TryAcquireAsync("recurring-worker", CancellationToken.None);
        Assert.NotNull(lease);

        var direct = new Pumo.BuildingBlocks.Infrastructure.PostgresAdvisoryLockConnectionFactory("Host=db.example;Port=5432;Database=pumo;Username=u;Password=p");
        Assert.False(direct.IsTransactionPooler);
        var directFlagged = new Pumo.BuildingBlocks.Infrastructure.PostgresAdvisoryLockConnectionFactory("Host=db.example;Port=5432;Database=pumo;Username=u;Password=p", isTransactionPooler: true);
        Assert.True(directFlagged.IsTransactionPooler);

        var directLock = new Pumo.BuildingBlocks.Infrastructure.PostgresWorkerLeaderLock(direct);
        using var cancelled = new CancellationTokenSource();
        await cancelled.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => directLock.TryAcquireAsync("recurring-worker", cancelled.Token));
    }

    /// <summary>Verifies BUG-NEW-03: deleting a schedule resolves due notifications for retained today/overdue occurrences while pausing keeps them active.</summary>
    [Fact]
    public async Task SetStatusAsync_DeletedResolvesRetainedPendingNotifications_PausedKeepsTodayActive()
    {
        var userId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 28, 3, 0, 0, TimeSpan.Zero));
        var today = BusinessCalendar.Today(clock);
        var uow = new InMemoryUnitOfWork();
        var notificationStore = new InMemoryNotificationStore();
        var notifications = new NotificationService(uow, notificationStore, clock);
        var recurringStore = new InMemoryRecurringStore();
        var service = new RecurringService(uow, recurringStore, clock, notifications);

        var pausedScheduleId = await service.CreateAsync(userId, "Tạm dừng", 100_000, true, "daily", today, null, null);
        var deletedScheduleId = await service.CreateAsync(userId, "Xóa hẳn", 100_000, true, "daily", today, null, null);
        await service.GenerateAsync(userId);

        var pausedTodayOcc = recurringStore.Occurrences.Single(x => x.ScheduleId == pausedScheduleId && x.DueOn == today);
        var deletedTodayOcc = recurringStore.Occurrences.Single(x => x.ScheduleId == deletedScheduleId && x.DueOn == today);
        Assert.True(notificationStore.Notifications.Single(x => x.TargetId == pausedTodayOcc.Id).ConditionActive);
        Assert.True(notificationStore.Notifications.Single(x => x.TargetId == deletedTodayOcc.Id).ConditionActive);

        await service.SetStatusAsync(userId, pausedScheduleId, "paused");
        await service.SetStatusAsync(userId, deletedScheduleId, "deleted");

        Assert.True(notificationStore.Notifications.Single(x => x.TargetId == pausedTodayOcc.Id).ConditionActive);
        Assert.False(notificationStore.Notifications.Single(x => x.TargetId == deletedTodayOcc.Id).ConditionActive);
        Assert.All(
            notificationStore.Notifications.Where(x => recurringStore.Occurrences.Where(o => o.ScheduleId == deletedScheduleId).Select(o => o.Id).Contains(x.TargetId ?? Guid.Empty)),
            n => Assert.False(n.ConditionActive));
    }

    [Fact]
    public async Task PublishAsync_DispatchesTelegramAlertOnlyWhenNewlyActivatedOrRearmed()
    {
        var userId = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 12, 30, 3, 0, 0, TimeSpan.Zero));
        var store = new InMemoryNotificationStore();
        var dispatcher = new RecordingBotDispatcher();
        var service = new NotificationService(new InMemoryUnitOfWork(), store, clock, [dispatcher]);

        var request = new NotificationRequest(userId, NotificationKinds.BudgetNear, "budget:1:near", "Sắp chạm hạn mức", "Đã dùng 85%.", "budget");
        await service.PublishAsync(request);
        Assert.Single(dispatcher.Calls);

        // Unchanged active duplicate must not spam Telegram again.
        await service.PublishAsync(request);
        Assert.Single(dispatcher.Calls);

        // Deactivation resolves without pushing a Telegram alert.
        await service.PublishAsync(request with { Active = false });
        Assert.Single(dispatcher.Calls);

        // Rearming after resolution pushes a fresh Telegram alert.
        await service.PublishAsync(request with { Active = true });
        Assert.Equal(2, dispatcher.Calls.Count);
    }

    [Fact]
    public async Task BotAlerts_IsolateFailuresAndLimitEachChannelToFiveNewAlertsPerBatch()
    {
        var owner = Guid.NewGuid();
        var telegram = new RecordingBotDispatcher();
        var zalo = new RecordingBotDispatcher();
        var service = new NotificationService(new InMemoryUnitOfWork(), new InMemoryNotificationStore(),
            TimeProvider.System, [telegram, new UnavailableBotDispatcher(), zalo]);
        var requests = Enumerable.Range(1, 7).Select(i => new NotificationRequest(owner,
            NotificationKinds.BudgetNear, $"budget:{i}:near", "Hạn mức", "Đã dùng 85%.", "budget")).ToArray();
        await service.PublishBatchAsync(owner, requests);
        await service.PublishBatchAsync(owner, requests);
        Assert.Equal(5, zalo.Calls.Count);
        Assert.Equal(telegram.Calls, zalo.Calls);
        Assert.Equal(7, (await service.ListAsync(owner, 10, 0)).Count);
    }

    [Fact]
    public async Task BotAlerts_OneDeadlineStopsAllRemainingSendsWithoutCancellingTheInboxWrite()
    {
        var owner = Guid.NewGuid();
        var clock = new BatchClock();
        var first = new RecordingBotDispatcher();
        var second = new RecordingBotDispatcher(clock.Expire);
        var service = new NotificationService(new InMemoryUnitOfWork(), new InMemoryNotificationStore(),
            clock, [first, second]);
        var requests = Enumerable.Range(1, 5).Select(i => new NotificationRequest(owner,
            NotificationKinds.BudgetNear, $"budget:{i}:near", "Hạn mức", "Đã dùng 85%.", "budget")).ToArray();

        await service.PublishBatchAsync(owner, requests);

        Assert.Equal(TimeSpan.FromSeconds(8), clock.Deadline);
        Assert.Single(first.Calls);
        Assert.Single(second.Calls);
        Assert.Equal(5, (await service.ListAsync(owner, 10, 0)).Count);
    }

    private sealed class BatchClock : TimeProvider
    {
        private Action? fire;
        public TimeSpan Deadline { get; private set; }
        public void Expire() => fire?.Invoke();
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            Deadline = dueTime;
            fire = () => callback(state);
            return base.CreateTimer(callback, state, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
        }
    }

    private sealed class UnavailableBotDispatcher : INotificationBotDispatcher
    {
        public Task TryNotifyAsync(Guid userId, string kind, string title, string message, CancellationToken ct = default) =>
            throw new HttpRequestException();
    }

    private sealed class RecordingBotDispatcher(Action? afterSend = null) : INotificationBotDispatcher
    {
        public List<(Guid UserId, string Kind, string Title, string Message)> Calls { get; } = [];

        public Task TryNotifyAsync(Guid userId, string kind, string title, string message, CancellationToken ct = default)
        {
            Calls.Add((userId, kind, title, message));
            afterSend?.Invoke();
            return Task.CompletedTask;
        }
    }

    private sealed class UnconfiguredEmailSender : IEmailSender
    {
        public bool IsConfigured => false;
        public Task SendAsync(Guid deliveryId, string recipient, string subject, string message, CancellationToken ct) =>
            Task.CompletedTask;
    }
}
