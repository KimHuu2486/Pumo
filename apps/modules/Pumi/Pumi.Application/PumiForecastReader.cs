// Purpose: Read both spending windows once for all purpose forecasts in an answer.
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Pumi;

internal sealed class PumiForecastReader(ILedgerQueryFacade ledgerQueries)
{
    /// <summary>Forecasts every active purpose of the open period.</summary>
    /// <returns>The planning overview, every purpose wallet, and forecasts that may be empty.</returns>
    internal async Task<(PlanningBudgetOverview Overview, IReadOnlyList<PurposeSummary> Purposes, IReadOnlyList<PumiPurposeForecast> Forecasts)>
        ReadOpenPeriodAsync(Guid userId, IPlanningQueryFacade planningQueries, DateOnly today, CancellationToken ct)
    {
        var purposes = await ledgerQueries.ListPurposeWalletsAsync(userId, ct);
        var overview = await planningQueries.GetBudgetOverviewAsync(userId, ct);
        if (overview.OpenPeriod is not { } period || overview.Budget is not { } budget)
        {
            return (overview, purposes, []);
        }

        var targets = purposes.Where(p => p.IsActive).Join(budget.Lines, p => p.Id, line => line.PurposeId,
            (p, line) => (p.Id, p.Name, line.AllocatedVnd, line.SpentVnd)).ToArray();
        return (overview, purposes, await ReadAsync(userId, period, today, targets, ct));
    }

    internal async Task<IReadOnlyList<PumiPurposeForecast>> ReadAsync(
        Guid userId,
        PeriodSummary period,
        DateOnly today,
        IReadOnlyList<(Guid PurposeId, string Name, long AllocatedVnd, long SpentVnd)> purposes,
        CancellationToken ct)
    {
        if (purposes.Count == 0)
        {
            return [];
        }

        var until = today.AddDays(1);
        var recentStart = until.AddDays(-PumiForecastCalculator.RecentWindowDays);
        var periodGroups = await ledgerQueries.GetScopedReportAsync(userId, period.StartOn, until, ct: ct);
        var recentGroups = await ledgerQueries.GetScopedReportAsync(userId, recentStart, until, ct: ct);
        var periodExpenses = PurposeExpenses(periodGroups);
        var recentExpenses = PurposeExpenses(recentGroups);

        var forecasts = new List<PumiPurposeForecast>();
        foreach (var (id, name, allocated, spent) in purposes)
        {
            var forecast = PumiForecastCalculator.Calculate(
                id, name, period.StartOn, period.EndOnExclusive, today, allocated, spent,
                recentExpenses[id].Sum(g => g.TotalVnd), periodExpenses[id].Sum(g => g.EntryCount));
            if (forecast is not null)
            {
                forecasts.Add(forecast);
            }
        }

        return forecasts;
    }

    private static ILookup<Guid, SpendingGroup> PurposeExpenses(IEnumerable<SpendingGroup> groups) =>
        groups.Where(g => g.IsExpense && g.PurposeWalletId.HasValue && g.GoalId is null)
            .ToLookup(g => g.PurposeWalletId!.Value);
}
