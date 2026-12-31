// Purpose: Define Recurring persistence ports, validators, application use cases and integration event handlers.
using FluentValidation;
using FluentValidation.Results;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Recurring;

/// <summary>Persistence port for recurring schedules and occurrences.</summary>
public interface IRecurringStore
{
    Task<List<Guid>> ListOwnersDueAsync(DateOnly until, CancellationToken ct);
    Task<List<ScheduleSummary>> ListSchedulesAsync(Guid userId, CancellationToken ct);
    Task<Schedule?> FindScheduleAsync(Guid userId, Guid scheduleId, bool excludeDeleted, CancellationToken ct);
    Task AddScheduleAsync(Schedule schedule, CancellationToken ct);
    Task<List<Schedule>> FindDueActiveSchedulesAsync(Guid userId, DateOnly until, CancellationToken ct);
    Task<HashSet<(Guid ScheduleId, DateOnly DueOn)>> FindScheduledDatesWithinAsync(Guid userId, DateOnly until, CancellationToken ct);

    Task<(List<DateOnly> RetainedDates, List<Guid> ReplacedIds)> RemoveFuturePendingOccurrencesAsync(Guid scheduleId, DateOnly today, CancellationToken ct);
    Task<(DateOnly? EarliestDue, List<Guid> RemovedIds)> RemoveFuturePendingAndGetEarliestDueAsync(Guid scheduleId, DateOnly today, CancellationToken ct);
    Task<List<Guid>> ListPendingOccurrenceIdsAsync(Guid scheduleId, CancellationToken ct);

    Task AddOccurrenceAsync(Occurrence occurrence, CancellationToken ct);
    Task<List<Occurrence>> ListPendingOccurrencesDueUntilAsync(Guid userId, DateOnly until, CancellationToken ct);
    Task<List<OccurrenceSummary>> ListOccurrencesAsync(Guid userId, CancellationToken ct);
    Task<Occurrence?> FindOccurrenceAsync(Guid userId, Guid occurrenceId, CancellationToken ct);
    Task<bool> IsTransactionUsedByOtherOccurrenceAsync(Guid excludeOccurrenceId, Guid transactionId, CancellationToken ct);
    Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct);
    Task<List<Occurrence>> FindLinkedOccurrencesAsync(Guid userId, Guid transactionId, CancellationToken ct);
    void RemoveOccurrence(Occurrence occurrence);
    Task ClearArchivedSourceAsync(Guid userId, Guid walletId, CancellationToken ct);
    Task ClearClosedGoalAsync(Guid userId, Guid goalId, DateOnly today, CancellationToken ct);

    Task SaveChangesAsync(CancellationToken ct);
}

internal sealed class ScheduleStatusValidator : TextInputValidator
{
    public ScheduleStatusValidator() : base("Status") =>
        RuleFor(status => status)
            .Must(status => ScheduleStatusCodes.FromCode(status).HasValue)
            .WithMessage("Trạng thái lịch không hợp lệ.")
            .OverridePropertyName("Status");
}

internal sealed class ScheduleInputValidator : AbstractValidator<ScheduleDetails>
{
    private const string MinimumDateContextKey = "MinimumDate";

    public ScheduleInputValidator()
    {
        RuleFor(input => input.Name).Cascade(CascadeMode.Stop).NotEmpty()
            .Must(name => !name!.Contains('\0'))
            .WithMessage("Tên lịch chứa ký tự không hợp lệ.")
            .Must(name => name!.Trim().Length <= ScheduleDetails.MaxNameLength);
        RuleFor(input => input.ExpectedAmountVnd).GreaterThan(0).LessThanOrEqualTo(InputRules.MaxVnd);
        RuleFor(input => input.FirstDueOn)
            .Must((_, firstDueOn, context) =>
                !context.RootContextData.TryGetValue(MinimumDateContextKey, out var rawMinimum) ||
                rawMinimum is not DateOnly minimumDate ||
                firstDueOn >= minimumDate)
            .WithMessage("Ngày đến hạn đầu tiên không hợp lệ.")
            .LessThan(new DateOnly(9501, 1, 1));
        RuleFor(input => input.Interval).InclusiveBetween(1, ScheduleDetails.MaxInterval);
        RuleFor(input => input.Frequency).Must(ScheduleDetails.SupportsFrequency);
        RuleFor(input => input.SuggestedPurposeId)
            .Must((input, _) => input.HasValidTarget())
            .WithMessage("Khoản thu không chọn mục đích/mục tiêu; khoản chi không chọn cả hai.");
    }

    public void ValidateWithMinimumDate(ScheduleDetails details, DateOnly minimumDate)
    {
        var context = new ValidationContext<ScheduleDetails>(details);
        context.RootContextData[MinimumDateContextKey] = minimumDate;
        var result = Validate(context);
        if (!result.IsValid)
        {
            throw new ValidationException(result.Errors);
        }
    }
}

/// <summary>Application service managing recurring schedules, due occurrence generation and occurrence confirmation.</summary>
public sealed class RecurringService(
    IUnitOfWork unitOfWork,
    IRecurringStore store,
    TimeProvider clock,
    INotificationPublisher notifications) : IRecurringQueryFacade
{
    /// <summary>Maximum lookback window in days used to materialize missed occurrences if the background worker was offline.</summary>
    public const int MaxCatchUpDays = 14;

    internal static readonly ScheduleInputValidator ScheduleValidator = new();
    internal static readonly DateOnly MinHistoricalFirstDueOn = new(1900, 1, 1);
    private static readonly ScheduleStatusValidator StatusValidator = new();

    internal TimeProvider Clock => clock;

    public Task<List<Guid>> ListOwnersDueAsync(CancellationToken ct = default) =>
        store.ListOwnersDueAsync(BusinessCalendar.Today(clock).AddDays(7), ct);

    public Task<List<ScheduleSummary>> ListSchedulesAsync(Guid userId, CancellationToken ct = default) =>
        store.ListSchedulesAsync(userId, ct);

    public Task<Guid> CreateAsync(
        Guid userId,
        string name,
        long amount,
        bool isExpense,
        string frequency,
        DateOnly firstDueOn,
        Guid? suggestedPurposeId,
        Guid? requiredGoalId,
        CancellationToken ct = default,
        int interval = 1,
        Guid? expectedSourceId = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var details = new ScheduleDetails(
                name, amount, isExpense, frequency, firstDueOn,
                suggestedPurposeId, requiredGoalId, interval, expectedSourceId);
            return await CreateInTransactionAsync(userId, details, token);
        }, ct: ct);

    internal async Task<Guid> CreateInTransactionAsync(
        Guid userId,
        ScheduleDetails details,
        CancellationToken ct)
    {
        var today = BusinessCalendar.Today(clock);
        ScheduleValidator.ValidateWithMinimumDate(details, today);
        var schedule = new Schedule(Guid.NewGuid(), userId, details);
        schedule.AdvanceDueDateToAtLeast(today);
        await store.AddScheduleAsync(schedule, ct);
        await store.SaveChangesAsync(ct);
        return schedule.Id;
    }

    internal async Task UpdateInTransactionAsync(
        Guid userId,
        Guid id,
        ScheduleDetails details,
        CancellationToken ct)
    {
        var schedule = await store.FindScheduleAsync(userId, id, excludeDeleted: true, ct)
            ?? throw new RecurringRuleException("Không tìm thấy lịch.");

        var today = BusinessCalendar.Today(clock);
        var (retainedDates, replacedIds) = await store.RemoveFuturePendingOccurrencesAsync(id, today, ct);
        await notifications.ResolveManyAsync(userId, "occurrence", replacedIds, ct);

        schedule.Revise(details);
        schedule.AdvanceDueDateToAtLeast(today);

        while (retainedDates.Any(existing => schedule.IsInSameCycle(existing, schedule.NextDueOn)))
        {
            schedule.AdvanceDueDate();
        }

        await store.SaveChangesAsync(ct);
    }

    public Task GenerateAsync(Guid userId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            await GenerateInTransactionAsync(userId, token);
        }, ct: ct);

    internal async Task GenerateInTransactionAsync(Guid userId, CancellationToken ct)
    {
        var today = BusinessCalendar.Today(clock);
        var catchUpFloor = today.AddDays(-MaxCatchUpDays);
        var until = today.AddDays(7);
        var existing = await store.FindScheduledDatesWithinAsync(userId, until, ct);
        var dueSchedules = await store.FindDueActiveSchedulesAsync(userId, until, ct);

        foreach (var schedule in dueSchedules)
        {
            schedule.AdvanceDueDateToAtLeast(catchUpFloor);
            while (schedule.NextDueOn <= until)
            {
                if (existing.Add((schedule.Id, schedule.NextDueOn)))
                {
                    await store.AddOccurrenceAsync(new Occurrence
                    {
                        Id = Guid.NewGuid(),
                        UserId = userId,
                        ScheduleId = schedule.Id,
                        DueOn = schedule.NextDueOn,
                        IsExpense = schedule.IsExpense,
                        ExpectedAmountVnd = schedule.ExpectedAmountVnd,
                        SuggestedPurposeId = schedule.SuggestedPurposeId,
                        RequiredGoalId = schedule.RequiredGoalId,
                        ExpectedSourceId = schedule.ExpectedSourceId,
                        Name = schedule.Name
                    }, ct);
                }

                schedule.AdvanceDueDate();
            }
        }

        await store.SaveChangesAsync(ct);

        var notices = await store.ListPendingOccurrencesDueUntilAsync(userId, until, ct);
        var batch = new List<NotificationRequest>(notices.Count);
        foreach (var occurrence in notices)
        {
            batch.Add(BuildOccurrenceNotification(userId, occurrence, today));
        }

        await notifications.PublishBatchAsync(userId, batch, ct);
    }

    public Task<List<OccurrenceSummary>> ListAsync(Guid userId, CancellationToken ct = default) =>
        store.ListOccurrencesAsync(userId, ct);

    /// <summary>Lists active recurring schedules owned by the user.</summary>
    public async Task<IReadOnlyList<ScheduleSummary>> ListActiveSchedulesAsync(Guid userId, CancellationToken ct = default)
    {
        var schedules = await store.ListSchedulesAsync(userId, ct);
        return schedules.Where(s => string.Equals(s.Status, "active", StringComparison.OrdinalIgnoreCase)).ToList();
    }

    /// <summary>Lists pending recurring occurrences due on or before the supplied business date.</summary>
    public async Task<IReadOnlyList<OccurrenceSummary>> ListPendingOccurrencesDueUntilAsync(Guid userId, DateOnly until, CancellationToken ct = default)
    {
        var pending = await store.ListPendingOccurrencesDueUntilAsync(userId, until, ct);
        return pending.ConvertAll(o => new OccurrenceSummary(
            o.Id, o.ScheduleId, o.DueOn, o.IsExpense, o.ExpectedAmountVnd,
            o.SuggestedPurposeId, o.RequiredGoalId, o.TransactionId, o.IsSkipped, o.ExpectedSourceId, o.Name));
    }

    public Task SetStatusAsync(Guid userId, Guid id, string status, CancellationToken ct = default)
    {
        StatusValidator.ValidateAndThrow(status);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var schedule = await store.FindScheduleAsync(userId, id, excludeDeleted: false, token)
                ?? throw new RecurringRuleException("Không tìm thấy lịch.");

            var requested = ScheduleStatusCodes.Parse(status);
            if (!schedule.ChangeStatus(requested))
            {
                return;
            }

            var today = BusinessCalendar.Today(clock);
            if (requested == ScheduleStatus.Active)
            {
                schedule.AdvanceDueDateToAtLeast(today);
                await store.SaveChangesAsync(token);
                await GenerateInTransactionAsync(userId, token);
                return;
            }

            var (earliestDue, removedIds) = await store.RemoveFuturePendingAndGetEarliestDueAsync(id, today, token);
            IReadOnlyCollection<Guid> toResolve = requested == ScheduleStatus.Deleted
                ? removedIds.Concat(await store.ListPendingOccurrenceIdsAsync(id, token)).Distinct().ToArray()
                : removedIds;
            await notifications.ResolveManyAsync(userId, "occurrence", toResolve, token);

            if (earliestDue is DateOnly dueOn)
            {
                schedule.NextDueOn = dueOn;
            }

            await store.SaveChangesAsync(token);
        }, ct: ct);
    }

    public async Task<OccurrenceSummary> ConfirmInTransactionAsync(
        Guid userId,
        Guid id,
        Guid transactionId,
        bool isExpense,
        Guid? goalId,
        CancellationToken ct = default)
    {
        var occurrence = await store.FindOccurrenceAsync(userId, id, ct)
            ?? throw new RecurringRuleException("Không tìm thấy kỳ.");

        if (await store.IsTransactionUsedByOtherOccurrenceAsync(id, transactionId, ct))
        {
            throw new RecurringRuleException("Giao dịch không phù hợp hoặc đã xác nhận một kỳ khác.");
        }

        occurrence.Confirm(transactionId, isExpense, goalId);
        await store.SaveChangesAsync(ct);
        await notifications.ResolveAsync(userId, "occurrence", occurrence.Id, ct);
        return DescribeOccurrence(occurrence);
    }

    public Task UndoAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var occurrence = await store.FindOccurrenceAsync(userId, id, token)
                ?? throw new RecurringRuleException("Không tìm thấy kỳ.");
            await ReopenOccurrenceInTransactionAsync(userId, occurrence, token);
        }, ct: ct);

    public Task SkipAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var occurrence = await store.FindOccurrenceAsync(userId, id, token)
                ?? throw new RecurringRuleException("Không tìm thấy kỳ.");
            occurrence.Skip();
            await store.SaveChangesAsync(token);
            await notifications.ResolveAsync(userId, "occurrence", occurrence.Id, token);
        }, ct: ct);

    public Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct = default) =>
        store.HasLinkedOccurrenceAsync(userId, transactionId, ct);

    public Task<int> UnlinkTransactionAsync(Guid userId, Guid transactionId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var linked = await store.FindLinkedOccurrencesAsync(userId, transactionId, token);
            foreach (var occurrence in linked)
            {
                await ReopenOccurrenceInTransactionAsync(userId, occurrence, token);
            }

            return linked.Count;
        }, ct: ct);

    private async Task ReopenOccurrenceInTransactionAsync(Guid userId, Occurrence occurrence, CancellationToken ct)
    {
        occurrence.UndoConfirmation();
        var today = BusinessCalendar.Today(clock);
        var schedule = await store.FindScheduleAsync(userId, occurrence.ScheduleId, excludeDeleted: false, ct);
        if (occurrence.DueOn > today && schedule is { Status: not ScheduleStatus.Active })
        {
            store.RemoveOccurrence(occurrence);
            if (schedule.Status == ScheduleStatus.Paused &&
                occurrence.DueOn < schedule.NextDueOn &&
                schedule.MatchesDueDate(occurrence.DueOn))
            {
                schedule.NextDueOn = occurrence.DueOn;
            }

            await store.SaveChangesAsync(ct);
            await notifications.ResolveAsync(userId, "occurrence", occurrence.Id, ct);
            return;
        }

        await store.SaveChangesAsync(ct);
        if (schedule?.Status != ScheduleStatus.Deleted && occurrence.DueOn <= today.AddDays(7))
        {
            await notifications.PublishAsync(BuildOccurrenceNotification(userId, occurrence, today), ct);
        }
    }

    internal async Task<OccurrenceSummary> DropRequiredGoalInTransactionAsync(Occurrence occurrence, CancellationToken ct)
    {
        occurrence.DropRequiredGoal();
        await store.SaveChangesAsync(ct);
        return DescribeOccurrence(occurrence);
    }

    internal static OccurrenceSummary DescribeOccurrence(Occurrence occurrence) =>
        new(occurrence.Id, occurrence.ScheduleId, occurrence.DueOn, occurrence.IsExpense,
            occurrence.ExpectedAmountVnd, occurrence.SuggestedPurposeId, occurrence.RequiredGoalId,
            occurrence.TransactionId, occurrence.IsSkipped, occurrence.ExpectedSourceId, occurrence.Name);

    internal static NotificationRequest BuildOccurrenceNotification(Guid userId, Occurrence occurrence, DateOnly today)
    {
        var kind = occurrence.DueOn < today ? NotificationKinds.Overdue
            : occurrence.DueOn == today ? NotificationKinds.Due : NotificationKinds.Upcoming;
        var title = kind == NotificationKinds.Overdue ? "Khoản định kỳ đã quá hạn"
            : kind == NotificationKinds.Due ? "Khoản định kỳ đến hạn hôm nay" : "Khoản định kỳ sắp đến hạn";

        return new NotificationRequest(
            userId,
            kind,
            $"occurrence:{occurrence.Id}:{kind}",
            title,
            $"{occurrence.Name} · {occurrence.ExpectedAmountVnd:N0} đ · đến hạn {occurrence.DueOn:dd/MM/yyyy}",
            "occurrence",
            occurrence.Id);
    }
}

/// <summary>Application workflow validating cross-module references and confirming occurrences via Contracts.</summary>
public sealed class OccurrenceWorkflow(
    IUnitOfWork unitOfWork,
    IRecurringStore store,
    RecurringService recurring,
    ILedgerQueryFacade ledgerQueries,
    ILedgerCommandFacade ledgerCommands,
    IPlanningQueryFacade planningQueries,
    IPlanningCommandFacade planningCommands)
{
    public async Task ValidateScheduleReferencesAsync(
        Guid ownerId,
        Guid? suggestedPurposeId,
        Guid? requiredGoalId,
        Guid? expectedSourceId,
        CancellationToken ct = default,
        Guid? retainedPurposeId = null)
    {
        if (suggestedPurposeId is Guid purpose &&
            purpose != retainedPurposeId &&
            !await ledgerQueries.IsPurposeActiveAsync(ownerId, purpose, ct))
        {
            throw new RecurringRuleException("Chọn ví mục đích đang hoạt động hoặc để trống.");
        }

        if (requiredGoalId is Guid goal && !await planningQueries.IsGoalActiveAsync(ownerId, goal, ct))
        {
            throw new RecurringRuleException("Chọn mục tiêu đang hoạt động hoặc để trống.");
        }

        if (expectedSourceId is Guid source && !await ledgerQueries.OwnsSourceWalletAsync(ownerId, source, ct))
        {
            throw new RecurringRuleException("Chọn ví nguồn của bạn hoặc để trống.");
        }
    }

    public Task<Guid> CreateScheduleAsync(
        Guid ownerId,
        string name,
        long amount,
        bool isExpense,
        string frequency,
        DateOnly firstDueOn,
        Guid? suggestedPurposeId,
        Guid? requiredGoalId,
        CancellationToken ct = default,
        int interval = 1,
        Guid? expectedSourceId = null)
    {
        var details = new ScheduleDetails(
            name, amount, isExpense, frequency, firstDueOn,
            suggestedPurposeId, requiredGoalId, interval, expectedSourceId);
        RecurringService.ScheduleValidator.ValidateWithMinimumDate(details, BusinessCalendar.Today(recurring.Clock));

        return ExecuteWithOwnerLockAsync(ownerId, async token =>
        {
            await ValidateScheduleReferencesAsync(ownerId, suggestedPurposeId, requiredGoalId, expectedSourceId, token);
            return await recurring.CreateInTransactionAsync(ownerId, details, token);
        }, ct);
    }

    public Task UpdateScheduleAsync(
        Guid ownerId,
        Guid id,
        string name,
        long amount,
        bool isExpense,
        string frequency,
        DateOnly firstDueOn,
        Guid? suggestedPurposeId,
        Guid? requiredGoalId,
        CancellationToken ct = default,
        int interval = 1,
        Guid? expectedSourceId = null)
    {
        var details = new ScheduleDetails(
            name, amount, isExpense, frequency, firstDueOn,
            suggestedPurposeId, requiredGoalId, interval, expectedSourceId);
        RecurringService.ScheduleValidator.ValidateWithMinimumDate(details, RecurringService.MinHistoricalFirstDueOn);

        return ExecuteWithOwnerLockAsync(ownerId, async token =>
        {
            var existing = await store.FindScheduleAsync(ownerId, id, excludeDeleted: true, token)
                ?? throw new RecurringRuleException("Không tìm thấy lịch.");
            await ValidateScheduleReferencesAsync(
                ownerId, suggestedPurposeId, requiredGoalId, expectedSourceId, token, existing.SuggestedPurposeId);
            await recurring.UpdateInTransactionAsync(ownerId, id, details, token);
            if (existing.Status == ScheduleStatus.Active)
            {
                await recurring.GenerateInTransactionAsync(ownerId, token);
            }

            return true;
        }, ct);
    }

    public Task<OccurrenceSummary> ConfirmExistingAsync(
        Guid ownerId,
        Guid occurrenceId,
        Guid transactionId,
        Guid? assignGoalId,
        CancellationToken ct = default) =>
        ExecuteWithOwnerLockAsync(ownerId, async token =>
        {
            const string mismatchError = "Giao dịch không phù hợp hoặc đã xác nhận một kỳ khác.";
            var occurrence = await FindOccurrenceOrThrowAsync(ownerId, occurrenceId, token);
            if (occurrence.IsSkipped)
            {
                throw new RecurringRuleException(mismatchError);
            }

            if (occurrence.TransactionId.HasValue)
            {
                if (occurrence.TransactionId.Value == transactionId)
                {
                    return RecurringService.DescribeOccurrence(occurrence);
                }

                throw new RecurringRuleException(mismatchError);
            }

            var entry = await ledgerQueries.GetEntryAsync(ownerId, transactionId, token);
            if (entry.TransferId.HasValue)
            {
                throw new RecurringRuleException("Chuyển nội bộ không dùng để xác nhận kỳ.");
            }

            await ValidateCandidateSourceAndUniquenessAsync(ownerId, occurrenceId, entry, mismatchError, token);

            var effectiveGoalId = assignGoalId ?? entry.GoalId;
            if (entry.IsExpense != occurrence.IsExpense ||
                (occurrence.RequiredGoalId.HasValue && occurrence.RequiredGoalId != effectiveGoalId))
            {
                throw new RecurringRuleException(mismatchError);
            }

            if (assignGoalId is Guid goalId && entry.GoalId != goalId)
            {
                entry = await ledgerCommands.AssignGoalInTransactionAsync(ownerId, entry.Id, goalId, token);
                await planningCommands.ApplyGoalExpenseInTransactionAsync(ownerId, goalId, entry.Id, entry.AmountVnd, token);
            }

            return await recurring.ConfirmInTransactionAsync(ownerId, occurrenceId, entry.Id, entry.IsExpense, entry.GoalId, token);
        }, ct);

    /// <summary>Atomically classifies an unclassified synced transaction and confirms a non-goal pending occurrence.</summary>
    public Task<OccurrenceSummary> ClassifyAndConfirmAsync(
        Guid ownerId,
        Guid occurrenceId,
        Guid transactionId,
        Guid? purposeWalletId,
        CancellationToken ct = default)
    {
        if (transactionId == Guid.Empty)
        {
            throw new ValidationException([new ValidationFailure("TransactionId", "Mã giao dịch không hợp lệ.")]);
        }

        if (purposeWalletId == Guid.Empty)
        {
            throw new ValidationException([new ValidationFailure("PurposeWalletId", "Ví mục đích không hợp lệ.")]);
        }

        return ExecuteWithOwnerLockAsync(ownerId, async token =>
        {
            var occurrence = await FindOccurrenceOrThrowAsync(ownerId, occurrenceId, token);
            if (occurrence.IsSkipped)
            {
                throw new RecurringRuleException("Kỳ đã được xử lý.");
            }

            if (occurrence.TransactionId.HasValue)
            {
                if (occurrence.TransactionId.Value == transactionId && !occurrence.RequiredGoalId.HasValue)
                {
                    try
                    {
                        var confirmedEntry = await ledgerQueries.GetEntryAsync(ownerId, transactionId, token);
                        if (confirmedEntry.ProviderEventId is not null &&
                            confirmedEntry.IsClassified &&
                            !confirmedEntry.TransferId.HasValue &&
                            !confirmedEntry.GoalId.HasValue &&
                            confirmedEntry.IsExpense == occurrence.IsExpense &&
                            confirmedEntry.PurposeWalletId == purposeWalletId)
                        {
                            return RecurringService.DescribeOccurrence(occurrence);
                        }
                    }
                    catch (DomainRuleException)
                    {
                        // Giao dịch đã bị xóa mềm hoặc không còn thuộc chủ sổ thì coi như không idempotent và rơi xuống trả 422.
                    }
                }

                throw new RecurringRuleException("Kỳ đã được xử lý.");
            }

            if (occurrence.RequiredGoalId.HasValue)
            {
                throw new RecurringRuleException("Kỳ có mục tiêu bắt buộc; hãy xác nhận bằng mục tiêu.");
            }

            EntrySummary entry;
            try
            {
                entry = await ledgerQueries.GetEntryAsync(ownerId, transactionId, token);
            }
            catch (DomainRuleException)
            {
                throw new RecurringRuleException("Giao dịch không phù hợp để phân loại cho kỳ này.");
            }

            await ValidateCandidateSourceAndUniquenessAsync(
                ownerId,
                occurrenceId,
                entry,
                "Giao dịch này đã được dùng để xác nhận kỳ khác.",
                token);

            if (entry.ProviderEventId is null || entry.IsClassified || entry.TransferId.HasValue ||
                entry.GoalId.HasValue || entry.IsExpense != occurrence.IsExpense ||
                (!occurrence.IsExpense && purposeWalletId.HasValue))
            {
                throw new RecurringRuleException("Giao dịch không phù hợp để phân loại cho kỳ này.");
            }

            if (occurrence.IsExpense &&
                (!purposeWalletId.HasValue || !await ledgerQueries.IsPurposeActiveAsync(ownerId, purposeWalletId.Value, token)))
            {
                throw new RecurringRuleException("Chọn ví mục đích đang hoạt động.");
            }

            entry = await ledgerCommands.ClassifyInTransactionAsync(ownerId, entry.Id, purposeWalletId, token);
            return await recurring.ConfirmInTransactionAsync(ownerId, occurrenceId, entry.Id, entry.IsExpense, entry.GoalId, token);
        }, ct);
    }

    /// <summary>Drops a closed required goal from a single pending occurrence without altering the parent schedule.</summary>
    public Task<OccurrenceSummary> DropRequiredGoalAsync(
        Guid ownerId,
        Guid occurrenceId,
        CancellationToken ct = default) =>
        ExecuteWithOwnerLockAsync(ownerId, async token =>
        {
            var occurrence = await FindOccurrenceOrThrowAsync(ownerId, occurrenceId, token);
            if (occurrence.IsSkipped || occurrence.TransactionId.HasValue)
            {
                throw new RecurringRuleException("Kỳ đã được xử lý.");
            }

            if (occurrence.RequiredGoalId is not Guid goalId)
            {
                throw new RecurringRuleException("Kỳ không có mục tiêu bắt buộc.");
            }

            if (await planningQueries.IsGoalActiveAsync(ownerId, goalId, token))
            {
                throw new RecurringRuleException("Mục tiêu của kỳ vẫn đang hoạt động.");
            }

            return await recurring.DropRequiredGoalInTransactionAsync(occurrence, token);
        }, ct);

    public Task<OccurrenceSummary> RecordAndConfirmAsync(
        Guid ownerId,
        Guid occurrenceId,
        Guid requestId,
        Guid sourceWalletId,
        Guid? purposeWalletId,
        Guid? goalId,
        bool isExpense,
        long amountVnd,
        DateTimeOffset occurredAt,
        string? note,
        CancellationToken ct = default) =>
        ExecuteWithOwnerLockAsync(ownerId, async token =>
        {
            var entryCommand = new RecordManualEntryCommand(
                ownerId, requestId, sourceWalletId, purposeWalletId, isExpense, amountVnd, occurredAt, note, goalId);
            var entry = await ledgerCommands.RecordManualEntryInTransactionAsync(entryCommand, token);
            if (goalId is Guid selectedGoalId)
            {
                await planningCommands.ApplyGoalExpenseInTransactionAsync(ownerId, selectedGoalId, entry.Id, entry.AmountVnd, token);
            }

            return await recurring.ConfirmInTransactionAsync(ownerId, occurrenceId, entry.Id, entry.IsExpense, entry.GoalId, token);
        }, ct);

    private Task<T> ExecuteWithOwnerLockAsync<T>(Guid ownerId, Func<CancellationToken, Task<T>> action, CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            return await action(token);
        }, ct: ct);

    private async Task<Occurrence> FindOccurrenceOrThrowAsync(Guid ownerId, Guid occurrenceId, CancellationToken ct) =>
        await store.FindOccurrenceAsync(ownerId, occurrenceId, ct)
        ?? throw new RecurringRuleException("Không tìm thấy kỳ.");

    private async Task ValidateCandidateSourceAndUniquenessAsync(
        Guid ownerId,
        Guid occurrenceId,
        EntrySummary entry,
        string duplicateMessage,
        CancellationToken ct)
    {
        if (!await ledgerQueries.OwnsSourceWalletAsync(ownerId, entry.SourceWalletId, ct))
        {
            throw new RecurringRuleException("Giao dịch thuộc ví đã lưu trữ hoặc đã xóa.");
        }

        if (await store.IsTransactionUsedByOtherOccurrenceAsync(occurrenceId, entry.Id, ct))
        {
            throw new RecurringRuleException(duplicateMessage);
        }
    }
}

/// <summary>Integration event handler that reopens any recurring occurrence linked to a deleted ledger entry and re-arms its reminder.</summary>
public sealed class UnlinkOccurrenceOnEntryRemovedHandler(RecurringService recurring)
    : IIntegrationEventHandler<LedgerEntryRemovedEvent>
{
    public Task HandleAsync(LedgerEntryRemovedEvent integrationEvent, CancellationToken ct = default) =>
        recurring.UnlinkTransactionAsync(integrationEvent.UserId, integrationEvent.EntryId, ct);
}

/// <summary>Integration event handler clearing closed goal references on schedules and future pending occurrences.</summary>
public sealed class ClearClosedGoalOnGoalClosedHandler(IRecurringStore store, TimeProvider clock)
    : IIntegrationEventHandler<GoalClosedEvent>
{
    public Task HandleAsync(GoalClosedEvent integrationEvent, CancellationToken ct = default) =>
        store.ClearClosedGoalAsync(integrationEvent.UserId, integrationEvent.GoalId, BusinessCalendar.Today(clock), ct);
}
