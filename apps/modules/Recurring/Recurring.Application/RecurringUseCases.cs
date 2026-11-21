// Purpose: Define Recurring persistence ports, validators, application use cases and integration event handlers.
using FluentValidation;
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
    Task<DateOnly?> RemoveFuturePendingAndGetEarliestDueAsync(Guid scheduleId, DateOnly today, CancellationToken ct);

    Task AddOccurrenceAsync(Occurrence occurrence, CancellationToken ct);
    Task<List<Occurrence>> ListPendingOccurrencesDueUntilAsync(Guid userId, DateOnly until, CancellationToken ct);
    Task<List<OccurrenceSummary>> ListOccurrencesAsync(Guid userId, CancellationToken ct);
    Task<Occurrence?> FindOccurrenceAsync(Guid userId, Guid occurrenceId, CancellationToken ct);
    Task<bool> IsTransactionUsedByOtherOccurrenceAsync(Guid excludeOccurrenceId, Guid transactionId, CancellationToken ct);
    Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct);
    Task<int> UnlinkTransactionAsync(Guid userId, Guid transactionId, CancellationToken ct);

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
    public ScheduleInputValidator(DateOnly minimumDate)
    {
        RuleFor(input => input.Name).Cascade(CascadeMode.Stop).NotEmpty()
            .Must(name => name!.Trim().Length <= ScheduleDetails.MaxNameLength);
        RuleFor(input => input.ExpectedAmountVnd).GreaterThan(0);
        RuleFor(input => input.FirstDueOn).GreaterThanOrEqualTo(minimumDate)
            .LessThan(new DateOnly(9501, 1, 1));
        RuleFor(input => input.Interval).InclusiveBetween(1, ScheduleDetails.MaxInterval);
        RuleFor(input => input.Frequency).Must(ScheduleDetails.SupportsFrequency);
        RuleFor(input => input.SuggestedPurposeId)
            .Must((input, _) => input.HasValidTarget())
            .WithMessage("Khoản thu không chọn mục đích/mục tiêu; khoản chi không chọn cả hai.");
    }
}

/// <summary>Application service managing recurring schedules, due occurrence generation and occurrence confirmation.</summary>
public sealed class RecurringService(
    IUnitOfWork unitOfWork,
    IRecurringStore store,
    TimeProvider clock,
    INotificationPublisher notifications) : IRecurringQueryFacade
{
    public Task<List<Guid>> ListOwnersDueAsync(CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.ListOwnersDueAsync");

    public Task<List<ScheduleSummary>> ListSchedulesAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.ListSchedulesAsync");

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
        Guid? expectedSourceId = null)
    =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.CreateAsync");

    public Task UpdateAsync(
        Guid userId,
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
    =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.UpdateAsync");

    public Task GenerateAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.GenerateAsync");

    public Task<List<OccurrenceSummary>> ListAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.ListAsync");

    public Task SetStatusAsync(Guid userId, Guid id, string status, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.SetStatusAsync");

    public Task<OccurrenceSummary> ConfirmInTransactionAsync(
        Guid userId,
        Guid id,
        Guid transactionId,
        bool isExpense,
        Guid? goalId,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.ConfirmInTransactionAsync");

    public Task UndoAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.UndoAsync");

    public Task SkipAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.SkipAsync");

    public Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.HasLinkedOccurrenceAsync");

    public Task<int> UnlinkTransactionAsync(Guid userId, Guid transactionId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.RecurringService.UnlinkTransactionAsync");
}

/// <summary>Application workflow validating cross-module references and confirming occurrences via Contracts.</summary>
public sealed class OccurrenceWorkflow(
    IUnitOfWork unitOfWork,
    RecurringService recurring,
    ILedgerQueryFacade ledgerQueries,
    ILedgerCommandFacade ledgerCommands,
    IPlanningQueryFacade planningQueries,
    IPlanningCommandFacade planningCommands)
{
    public Task ValidateScheduleReferencesAsync(
        Guid ownerId,
        Guid? suggestedPurposeId,
        Guid? requiredGoalId,
        Guid? expectedSourceId,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Recurring.OccurrenceWorkflow.ValidateScheduleReferencesAsync");

    public Task<OccurrenceSummary> ConfirmExistingAsync(
        Guid ownerId,
        Guid occurrenceId,
        Guid transactionId,
        Guid? assignGoalId,
        CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.OccurrenceWorkflow.ConfirmExistingAsync");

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
        throw new NotImplementedException("TODO: Pumo.Recurring.OccurrenceWorkflow.RecordAndConfirmAsync");
}

/// <summary>Integration event handler that reopens any recurring occurrence linked to a deleted ledger entry.</summary>
public sealed class UnlinkOccurrenceOnEntryRemovedHandler(IRecurringStore store)
    : IIntegrationEventHandler<LedgerEntryRemovedEvent>
{
    public Task HandleAsync(LedgerEntryRemovedEvent integrationEvent, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Recurring.UnlinkOccurrenceOnEntryRemovedHandler.HandleAsync");
}
