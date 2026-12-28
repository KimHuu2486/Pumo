// Purpose: Orchestrate cross-module Planning commands coordinating budgets, savings goals and Ledger entries.
using System.Data;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Shared;

namespace Pumo.Planning;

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
    /// <summary>Validates plan targets, retaining previously selected paused purposes within the owner transaction.</summary>
    public Task<BudgetPlan> SavePlanAsync(Guid ownerId, BudgetPlan plan, CancellationToken ct = default)
    {
        PlanningService.ValidatePlan(plan, processor.Today);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            var currentPlan = await planning.GetPlanAsync(ownerId, null, token);
            var retainedPurposeIds = currentPlan?.Items.Where(item => item.TargetType == "purpose")
                .Select(item => item.TargetId).ToHashSet() ?? [];
            var purposes = (await ledgerQueries.ListPurposeWalletsAsync(ownerId, token)).ToDictionary(p => p.Id);
            foreach (var item in plan.Items)
            {
                var eligible = item.TargetType == "purpose"
                    ? purposes.TryGetValue(item.TargetId, out var purpose) &&
                      (purpose.IsActive || retainedPurposeIds.Contains(item.TargetId))
                    : await goals.IsGoalActiveAsync(ownerId, item.TargetId, token);
                if (!eligible)
                {
                    throw new PlanningRuleException("Chọn ví mục đích hoặc mục tiêu đang hoạt động.");
                }
            }

            await planning.SavePlanAsync(ownerId, plan, processor.Today, token);
            events.Publish(new FinancialStateChangedEvent(ownerId));
            return plan;
        }, ct: ct);
    }

    /// <summary>Processes the current planned period or creates the requested period atomically.</summary>
    public Task<PeriodSummary> CreatePeriodAsync(Guid ownerId, DateOnly startOn, string cycle, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            var end = PlanningService.PeriodEnd(startOn, cycle);

            // BUG-11 (#118): only an identical date range is an idempotent retry; reject every other overlap.
            var periods = await planning.ListPeriodsAsync(ownerId, token);
            var overlapping = periods
                .FirstOrDefault(p => p.StartOn < end && startOn < p.EndOnExclusive);
            if (overlapping is not null)
            {
                return overlapping.StartOn == startOn && overlapping.EndOnExclusive == end
                    ? overlapping
                    : throw new PlanningRuleException("Khoảng ngày trùng với kỳ ngân sách đã có.");
            }

            if (startOn <= processor.Today && processor.Today < end &&
                await planning.GetPlanAsync(ownerId, processor.Today, token) is { } currentPlan)
            {
                var expected = await processor.GetPeriodRangeAsync(ownerId, currentPlan, periods, token);
                if (expected.StartOn != startOn || expected.EndOnExclusive != end)
                    throw new PlanningRuleException(
                        $"Kế hoạch ngân sách sẽ mở kỳ {expected.StartOn:dd/MM/yyyy} – {expected.EndOnExclusive.AddDays(-1):dd/MM/yyyy}; khoảng ngày yêu cầu không khớp.");

                // The re-entrant unit of work joins this owner transaction, including notifications and email rows.
                return (await processor.ProcessAsync(ownerId, token))!;
            }

            var created = await planning.CreatePeriodAsync(ownerId, startOn, cycle, token);
            events.Publish(new FinancialStateChangedEvent(ownerId));
            return created;
        }, ct: ct);

    /// <summary>Reads a repeatable-read snapshot of a budget period's allocations, spending and availability.</summary>
    public Task<BudgetSummary> ReadBudgetAsync(Guid ownerId, Guid periodId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(
            token => SummarizePeriodAsync(ownerId, periodId, token),
            IsolationLevel.RepeatableRead,
            ct);

    /// <summary>Changes an open-period allocation and returns the updated budget summary.</summary>
    public Task<BudgetSummary> ChangeAllocationAsync(
        Guid ownerId,
        Guid periodId,
        Guid requestId,
        Guid? fromPurposeId,
        Guid? toPurposeId,
        long amountVnd,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            if (toPurposeId is Guid destination && !await ledgerQueries.IsPurposeActiveAsync(ownerId, destination, token))
            {
                throw new PlanningRuleException("Chọn ví mục đích đang hoạt động.");
            }

            var budget = await SummarizePeriodAsync(ownerId, periodId, token);
            await planning.ChangeAllocationAsync(budget, requestId, fromPurposeId, toPurposeId, amountVnd, token);
            events.Publish(new FinancialStateChangedEvent(ownerId));
            return await SummarizePeriodAsync(ownerId, periodId, token);
        }, ct: ct);

    /// <summary>Creates a savings goal while holding the owner lock.</summary>
    public Task<GoalSummary> CreateGoalAsync(
        Guid ownerId,
        string name,
        long targetVnd,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            return await goals.CreateAsync(ownerId, name, targetVnd, token, color, icon);
        }, ct: ct);

    /// <summary>Updates goal details while holding the owner lock.</summary>
    public Task<GoalSummary> UpdateGoalAsync(
        Guid ownerId,
        Guid goalId,
        string? name,
        long? targetVnd,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            return await goals.UpdateAsync(ownerId, goalId, name, targetVnd, token, color, icon);
        }, ct: ct);

    /// <summary>Changes goal savings using funds available after current budget reservations.</summary>
    public Task<GoalSummary> ChangeGoalSavingsAsync(
        Guid ownerId,
        Guid goalId,
        Guid requestId,
        long amountVnd,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            var today = BusinessCalendar.Today(clock);
            var periods = await planning.ListPeriodsAsync(ownerId, token);
            var activePeriod = periods.SingleOrDefault(period => period.StartOn <= today && today < period.EndOnExclusive);

            long availableVnd;
            if (activePeriod is null)
            {
                var confirmedBalanceVnd = await ledgerQueries.GetConfirmedBalanceAsync(ownerId, token);
                var reservedVnd = await goals.ReservedAsync(ownerId, token);
                availableVnd = Math.Max(0, confirmedBalanceVnd - reservedVnd);
            }
            else
            {
                var budget = await SummarizePeriodAsync(ownerId, activePeriod.Id, token);
                availableVnd = budget.AvailableVnd;
            }

            return await goals.ChangeSavingsAsync(ownerId, goalId, requestId, amountVnd, availableVnd, token);
        }, ct: ct);

    /// <summary>Records a manual ledger expense linked to a goal and updates goal savings atomically.</summary>
    public Task<GoalExpenseSummary> RecordGoalExpenseAsync(
        Guid ownerId,
        Guid goalId,
        Guid requestId,
        Guid sourceWalletId,
        long amountVnd,
        DateTimeOffset occurredAt,
        string? note,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            var entry = await ledgerCommands.RecordManualEntryInTransactionAsync(
                new RecordManualEntryCommand(ownerId, requestId, sourceWalletId, null, true, amountVnd, occurredAt, note, goalId),
                token);
            return await goals.ApplyGoalExpenseInTransactionAsync(ownerId, goalId, entry.Id, entry.AmountVnd, token);
        }, ct: ct);

    /// <summary>Closes a goal and releases its remaining savings atomically.</summary>
    public Task<GoalSummary> CloseGoalAsync(Guid ownerId, Guid goalId, bool completed, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            return await goals.CloseAsync(ownerId, goalId, completed, token);
        }, ct: ct);

    /// <summary>Serializes goal deletion with other owner operations, including closing the goal.</summary>
    public Task DeleteGoalAsync(Guid ownerId, Guid goalId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            await goals.DeleteAsync(ownerId, goalId, token);
            return true;
        }, ct: ct);

    /// <summary>Assigns a linked ledger expense to a goal and records its savings split atomically.</summary>
    public Task<GoalExpenseSummary> AssignLinkedExpenseAsync(Guid ownerId, Guid goalId, Guid entryId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            var entry = await ledgerCommands.AssignGoalInTransactionAsync(ownerId, entryId, goalId, token);
            return await goals.ApplyGoalExpenseInTransactionAsync(ownerId, goalId, entry.Id, entry.AmountVnd, token);
        }, ct: ct);

    /// <summary>Updates a manual goal expense and its ledger entry within one transaction.</summary>
    public Task<GoalExpenseSummary> UpdateGoalExpenseAsync(
        Guid ownerId,
        Guid goalId,
        Guid entryId,
        long amountVnd,
        CancellationToken ct = default,
        Guid? sourceWalletId = null,
        DateTimeOffset? occurredAt = null,
        string? note = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            await ledgerCommands.AdjustManualGoalExpenseInTransactionAsync(
                ownerId, entryId, goalId, amountVnd, remove: false, token, sourceWalletId, occurredAt, note);
            return await goals.AdjustExpenseAsync(ownerId, goalId, entryId, amountVnd, token);
        }, ct: ct);

    /// <summary>Removes a manual goal expense and refunds its savings within one transaction.</summary>
    public Task RemoveGoalExpenseAsync(Guid ownerId, Guid goalId, Guid entryId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, AdvisoryLockNamespaces.Owner, token);
            await ledgerCommands.AdjustManualGoalExpenseInTransactionAsync(ownerId, entryId, goalId, 0, remove: true, token);
            await goals.AdjustExpenseAsync(ownerId, goalId, entryId, 0, token);
        }, ct: ct);

    private async Task<BudgetSummary> SummarizePeriodAsync(Guid userId, Guid periodId, CancellationToken ct)
    {
        var period = await planning.ReadPeriodAsync(userId, periodId, ct);
        return (await PlanningSnapshot.SummarizePeriodAsync(planning, goals, ledgerQueries, userId, period, ct)).Budget;
    }
}
