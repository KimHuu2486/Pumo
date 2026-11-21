// Purpose: Implement Planning application services, cross-module workflows and financial notification handlers.
using System.Data;
using System.Text.Json;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Planning;

/// <summary>Application service managing budget plans, periods and manual/automatic allocations.</summary>
public sealed class PlanningService(IPlanningStore store, TimeProvider clock, ILedgerCommandFacade ledger) : IWalletBudgetCalendar
{
    public Task<DateTimeOffset?> CurrentPeriodEndAsync(Guid owner, CancellationToken ct)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.CurrentPeriodEndAsync");

    public Task<BudgetPlan?> GetPlanAsync(Guid userId, DateOnly? asOf, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.GetPlanAsync");

    public Task<List<Guid>> ListPlanOwnersAsync(DateOnly today, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.ListPlanOwnersAsync");

    public Task SavePlanAsync(Guid userId, BudgetPlan plan, DateOnly today, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.SavePlanAsync");

    public Task<List<AutomaticGrantSummary>> AutomaticHistoryAsync(Guid userId, Guid periodId, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.AutomaticHistoryAsync");

    public Task RecordAutomaticGrantAsync(
        Guid periodId,
        Guid requestId,
        BudgetPlanRule rule,
        long planned,
        long granted,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.RecordAutomaticGrantAsync");

    public Task<PeriodSummary> CreatePeriodAsync(Guid userId, DateOnly start, string cycle, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.CreatePeriodAsync");

    public static DateOnly PeriodEnd(DateOnly start, string cycle)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.PeriodEnd");

    public Task<PeriodSummary> CreatePeriodAsync(Guid userId, DateOnly start, DateOnly end, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.CreatePeriodAsync");

    public Task<List<PeriodSummary>> ListPeriodsAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.ListPeriodsAsync");

    public Task<PeriodSummary> ReadPeriodAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.ReadPeriodAsync");

    public Task<List<AllocationSummary>> HistoryAsync(Guid userId, Guid id, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.HistoryAsync");

    /// <summary>Returns allocations and automatic grants across all periods of an owner in one batch query.</summary>
    public Task<List<PeriodAllocationsBundle>> ListPeriodBundlesAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.ListPeriodBundlesAsync");

    public Task<BudgetSummary> SummarizeAsync(
        PeriodSummary period,
        long balance,
        long reserved,
        IReadOnlyDictionary<Guid, long> spent,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.SummarizeAsync");

    public Task ChangeAllocationAsync(
        BudgetSummary budget,
        Guid requestId,
        Guid? from,
        Guid? to,
        long amount,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningService.ChangeAllocationAsync");
}

/// <summary>Application service managing savings goals and implementing Planning cross-module facades.</summary>
public sealed class GoalService(
    IPlanningStore store,
    TimeProvider clock,
    IIntegrationEventPublisher events) : IPlanningQueryFacade, IPlanningCommandFacade
{
    public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.IsGoalActiveAsync");

    public Task<GoalSummary?> FindActiveSummaryAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.FindActiveSummaryAsync");

    public Task<List<GoalSummary>> ListAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.ListAsync");

    public Task<long> ReservedAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.ReservedAsync");

    public Task<GoalSummary> CreateAsync(
        Guid userId,
        string name,
        long target,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.CreateAsync");

    public Task<GoalSummary> UpdateAsync(
        Guid userId,
        Guid id,
        string? name,
        long? target,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.UpdateAsync");

    public Task<GoalSummary> ChangeSavingsAsync(
        Guid userId,
        Guid id,
        Guid requestId,
        long amount,
        long available,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.ChangeSavingsAsync");

    public Task<GoalExpenseSummary> ApplyGoalExpenseInTransactionAsync(
        Guid userId,
        Guid goalId,
        Guid transactionId,
        long amountVnd,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.ApplyGoalExpenseInTransactionAsync");

    public Task<GoalExpenseSummary> AdjustExpenseAsync(
        Guid userId,
        Guid id,
        Guid transactionId,
        long amount,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.AdjustExpenseAsync");

    public Task<GoalSummary> CloseAsync(Guid userId, Guid id, bool completed, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.CloseAsync");

    private Task<Goal> FindAsync(Guid userId, Guid id, CancellationToken ct) =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.FindAsync");

    private static GoalSummary Describe(Goal goal) =>
        throw new NotImplementedException("TODO: Pumo.Planning.GoalService.Describe");
}

/// <summary>Processes start-of-period automatic grants ordered by priority.</summary>
public sealed class BudgetPlanProcessor(
    IUnitOfWork unitOfWork,
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledgerQueries,
    TimeProvider clock,
    INotificationPublisher notifications,
    IIntegrationEventPublisher events)
{
    public DateOnly Today => BusinessCalendar.Today(clock);

    public Task<PeriodSummary?> ProcessAsync(Guid owner, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.BudgetPlanProcessor.ProcessAsync");
}

/// <summary>Application workflow orchestrating cross-module budget and savings goal commands via Contracts.</summary>
public sealed class PlanningWorkflow(
    IUnitOfWork unitOfWork,
    PlanningService planning,
    GoalService goals,
    BudgetPlanProcessor processor,
    ILedgerQueryFacade ledgerQueries,
    ILedgerCommandFacade ledgerCommands,
    TimeProvider clock,
    IIntegrationEventPublisher events)
{
    public Task<BudgetPlan> SavePlanAsync(Guid ownerId, BudgetPlan plan, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.SavePlanAsync");

    public Task<PeriodSummary> CreatePeriodAsync(Guid ownerId, DateOnly startOn, string cycle, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.CreatePeriodAsync");

    public Task<BudgetSummary> ReadBudgetAsync(Guid ownerId, Guid periodId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.ReadBudgetAsync");

    public Task<BudgetSummary> ChangeAllocationAsync(
        Guid ownerId,
        Guid periodId,
        Guid requestId,
        Guid? fromPurposeId,
        Guid? toPurposeId,
        long amountVnd,
        CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.ChangeAllocationAsync");

    public Task<GoalSummary> UpdateGoalAsync(
        Guid ownerId,
        Guid goalId,
        string? name,
        long? targetVnd,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.UpdateGoalAsync");

    public Task<GoalSummary> ChangeGoalSavingsAsync(
        Guid ownerId,
        Guid goalId,
        Guid requestId,
        long amountVnd,
        CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.ChangeGoalSavingsAsync");

    public Task<GoalExpenseSummary> RecordGoalExpenseAsync(
        Guid ownerId,
        Guid goalId,
        Guid requestId,
        Guid sourceWalletId,
        long amountVnd,
        DateTimeOffset occurredAt,
        string? note,
        CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.RecordGoalExpenseAsync");

    public Task<GoalSummary> CloseGoalAsync(Guid ownerId, Guid goalId, bool completed, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.CloseGoalAsync");

    public Task<GoalExpenseSummary> AssignLinkedExpenseAsync(Guid ownerId, Guid goalId, Guid entryId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.AssignLinkedExpenseAsync");

    public Task<GoalExpenseSummary> UpdateGoalExpenseAsync(
        Guid ownerId,
        Guid goalId,
        Guid entryId,
        long amountVnd,
        CancellationToken ct = default,
        Guid? sourceWalletId = null,
        DateTimeOffset? occurredAt = null,
        string? note = null) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.UpdateGoalExpenseAsync");

    public Task RemoveGoalExpenseAsync(Guid ownerId, Guid goalId, Guid entryId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.RemoveGoalExpenseAsync");

    private Task<BudgetSummary> SummarizePeriodAsync(Guid userId, Guid periodId, CancellationToken ct)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.SummarizePeriodAsync");
}

/// <summary>
/// Pre-commit integration event handler evaluating budget 80%/100% thresholds, funds shortfall and unclassified resolution.
/// </summary>
public sealed class FinancialNotificationEventHandler(
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledgerQueries,
    INotificationPublisher notifications,
    TimeProvider clock) : IIntegrationEventHandler<FinancialStateChangedEvent>
{
    public Task HandleAsync(FinancialStateChangedEvent integrationEvent, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.FinancialNotificationEventHandler.HandleAsync");
}

/// <summary>
/// Pre-commit integration event handler automatically reclaiming unspent open-period budget when a purpose wallet is paused.
/// </summary>
public sealed class ReclaimAllocationOnPurposePausedHandler(
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledgerQueries,
    TimeProvider clock) : IIntegrationEventHandler<PurposeWalletPausedEvent>
{
    public Task HandleAsync(PurposeWalletPausedEvent integrationEvent, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.ReclaimAllocationOnPurposePausedHandler.HandleAsync");
}

public sealed class RebalanceOnSourceArchive(PlanningService planning, GoalService goals,
    ILedgerQueryFacade ledger, TimeProvider clock) : IIntegrationEventHandler<SourceWalletArchivedEvent>
{
    public Task HandleAsync(SourceWalletArchivedEvent change, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.RebalanceOnSourceArchive.HandleAsync");
}
