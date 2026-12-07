// Purpose: Share the sequential balance, spending, goal reservation and period summary reads in Planning.
using Pumo.Ledger;

namespace Pumo.Planning;

/// <summary>Builds a budget snapshot while preserving the order of its financial reads.</summary>
internal static class PlanningSnapshot
{
    /// <summary>Reads confirmed balance, period spending and goal reservations before summarizing the period.</summary>
    internal static async Task<(long Balance, IReadOnlyDictionary<Guid, long> Spending, long Reserved, BudgetSummary Budget)> SummarizePeriodAsync(
        PlanningService planning, GoalService goals, ILedgerQueryFacade ledger, Guid owner, PeriodSummary period, CancellationToken ct)
    {
        var balance = await ledger.GetConfirmedBalanceAsync(owner, ct);
        var spending = await ledger.GetPurposeSpendingAsync(owner, period.StartOn, period.EndOnExclusive, ct);
        var reserved = await goals.ReservedAsync(owner, ct);
        var budget = await planning.SummarizeAsync(period, balance, reserved, spending, ct);
        return (balance, spending, reserved, budget);
    }
}
