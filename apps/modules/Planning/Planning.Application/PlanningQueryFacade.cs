// Purpose: Provide read-only Planning queries exposing goal and open-period budget overviews across modules.
using Pumo.Ledger;
using Pumo.Shared;

namespace Pumo.Planning;

/// <summary>Read-only Planning query facade exposing goal and current budget summaries across bounded contexts.</summary>
public sealed class PlanningQueryFacade(
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledgerQueries,
    TimeProvider clock) : IPlanningQueryFacade
{
    /// <inheritdoc />
    public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) =>
        goals.IsGoalActiveAsync(userId, goalId, ct);

    /// <inheritdoc />
    public async Task<IReadOnlyList<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct = default) =>
        await goals.ListAsync(userId, ct);

    /// <inheritdoc />
    public async Task<IReadOnlyList<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct = default) =>
        await planning.ListPeriodOwnersAsync(today, endsAfter, ct);

    /// <inheritdoc />
    public async Task<PlanningBudgetOverview> GetBudgetOverviewAsync(Guid userId, CancellationToken ct = default)
    {
        var today = BusinessCalendar.Today(clock);
        var periods = await planning.ListPeriodsAsync(userId, ct);
        var openPeriod = periods.FirstOrDefault(p => p.StartOn <= today && today < p.EndOnExclusive);
        var plan = await planning.GetPlanAsync(userId, today, ct);
        var latestPlan = await planning.GetPlanAsync(userId, null, ct);
        var goalList = await goals.ListAsync(userId, ct);
        if (openPeriod is null)
        {
            return new PlanningBudgetOverview(null, null, plan, goalList, periods, latestPlan);
        }

        var balance = await ledgerQueries.GetConfirmedBalanceAsync(userId, ct);
        var spending = await ledgerQueries.GetPurposeSpendingAsync(userId, openPeriod.StartOn, openPeriod.EndOnExclusive, ct);
        var reserved = (long)Math.Clamp(goalList.Where(g => g.Status == GoalStatusCodes.Format(GoalStatus.Active)).Sum(g => (decimal)g.SavedVnd), 0, long.MaxValue);
        var budget = await planning.SummarizeAsync(openPeriod, balance, reserved, spending, ct);
        return new PlanningBudgetOverview(openPeriod, budget, plan, goalList, periods, latestPlan);
    }
}
