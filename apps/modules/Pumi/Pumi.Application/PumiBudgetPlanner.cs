// Purpose: Propose an editable budget for the open or the next period from past spending, without saving anything.
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Pumi;

/// <summary>What the user asked for. Everything is optional except the period.</summary>
/// <param name="Current">Adjust the open period instead of planning the next one.</param>
/// <param name="TotalVnd">Amount to divide between all purposes.</param>
/// <param name="Amounts">Amounts the user fixed for single purposes.</param>
/// <param name="FromSaved">Start from the saved plan instead of past spending.</param>
/// <param name="PerDay">The stated amounts are for one day instead of the whole period.</param>
internal sealed record PumiPlanRequest(
    bool Current, long? TotalVnd, IReadOnlyDictionary<Guid, long> Amounts, bool FromSaved, bool PerDay = false)
{
    /// <summary>Turns daily amounts into amounts of the period, on top of what is already spent.</summary>
    internal PumiPlanRequest ForPeriod(int days, IReadOnlyDictionary<Guid, long> spent) => !PerDay ? this : this with
    {
        PerDay = false,
        TotalVnd = TotalVnd is { } total ? Whole(total, days, spent.Values.Sum()) : null,
        Amounts = Amounts.ToDictionary(a => a.Key, a => Whole(a.Value, days, spent.GetValueOrDefault(a.Key)))
    };

    private static long Whole(long daily, int days, long spent) => long.CreateSaturating((Int128)daily * days + spent);
}

/// <summary>Computes proposals. All rules are plain arithmetic, so the model only chooses the request.</summary>
internal sealed class PumiBudgetPlanner(ILedgerQueryFacade ledger, IPlanningQueryFacade planning)
{
    internal const int HistoryPeriods = 3;
    internal const long Step = 10_000;

    internal async Task<PumiPlan> ProposeAsync(
        Guid userId, DateOnly today, IReadOnlyList<PurposeSummary> purposes, PumiPlanRequest request, CancellationToken ct)
    {
        if (purposes.Count == 0)
        {
            throw new DraftRuleException("Bạn chưa có ví mục đích đang hoạt động để lập kế hoạch.");
        }

        var overview = await planning.GetBudgetOverviewAsync(userId, ct);
        var open = overview.OpenPeriod;
        if (request.Current && (open is null || overview.Budget is null))
        {
            throw new DraftRuleException("Chưa có kỳ ngân sách đang mở. Bạn có thể lập kế hoạch cho kỳ sau.");
        }

        var history = (overview.Periods ?? []).Where(p => p.EndOnExclusive <= (open?.StartOn ?? today))
            .OrderByDescending(p => p.StartOn).Take(HistoryPeriods).ToArray();
        long income = 0;
        var spending = new Dictionary<Guid, long>();
        foreach (var period in history)
        {
            foreach (var group in await ledger.GetScopedReportAsync(userId, period.StartOn, period.EndOnExclusive, ct: ct))
            {
                if (!group.IsExpense)
                {
                    income += group.TotalVnd;
                }
                else if (group is { PurposeWalletId: { } id, GoalId: null })
                {
                    spending[id] = spending.GetValueOrDefault(id) + group.TotalVnd;
                }
            }
        }

        long Usual(Guid id) => history.Length == 0 ? 0 : RoundUp(spending.GetValueOrDefault(id) / history.Length);
        var usualIncome = history.Length == 0 ? 0 : income / history.Length;
        return request.Current
            ? AdjustCurrent(today, purposes, request, open!, overview.Budget!, Usual, history.Length, usualIncome)
            : PlanNext(today, purposes, request, overview, Usual, history.Length, usualIncome);
    }

    private static PumiPlan PlanNext(
        DateOnly today, IReadOnlyList<PurposeSummary> purposes, PumiPlanRequest request, PlanningBudgetOverview overview,
        Func<Guid, long> usual, int historyCount, long usualIncome)
    {
        var saved = overview.LatestPlan ?? overview.Plan;
        var savedAmounts = saved?.Items.Where(i => i.TargetType == "purpose").ToDictionary(i => i.TargetId, i => i.Amount) ?? [];
        var allocated = overview.Budget?.Lines.ToDictionary(l => l.PurposeId, l => l.AllocatedVnd) ?? [];
        var from = overview.OpenPeriod?.EndOnExclusive ?? today;
        var cadence = saved?.Cadence ??
            (overview.OpenPeriod is { } open && open.EndOnExclusive == open.StartOn.AddDays(7) ? "week" : "month");
        var until = (cadence == "week" ? from.AddDays(7) : from.AddMonths(1)).AddDays(-1);

        request = request.ForPeriod(until.DayNumber - from.DayNumber + 1, new Dictionary<Guid, long>());

        long Desired(Guid id) =>
            request.FromSaved && saved is not null ? savedAmounts.GetValueOrDefault(id)
            : usual(id) is > 0 and var amount ? amount
            : savedAmounts.TryGetValue(id, out var planned) ? planned : allocated.GetValueOrDefault(id);

        var proposed = Distribute([.. purposes.Select(p => (p.Id, Floor: 0L, Desired: Desired(p.Id)))], request);
        return new PumiPlan(
            false, from, until, cadence, until.DayNumber - from.DayNumber + 1, historyCount, usualIncome,
            saved?.Items.Where(i => i is { TargetType: "goal", Auto: true }).Sum(i => i.Amount) ?? 0,
            null, saved is not null && saved.EffectiveFrom > today,
            [.. purposes.Select(p => new PumiPlanLine(p.Id, p.Name, 0, 0, usual(p.Id), proposed[p.Id]))]);
    }

    private static PumiPlan AdjustCurrent(
        DateOnly today, IReadOnlyList<PurposeSummary> purposes, PumiPlanRequest request, PeriodSummary open, BudgetSummary budget,
        Func<Guid, long> usual, int historyCount, long usualIncome)
    {
        var lines = budget.Lines.ToDictionary(l => l.PurposeId);
        var rows = purposes.Select(p =>
        {
            var line = lines.GetValueOrDefault(p.Id);
            return (p.Id, p.Name, Allocated: line?.AllocatedVnd ?? 0, Spent: line?.SpentVnd ?? 0);
        }).ToArray();

        var days = open.EndOnExclusive.DayNumber - 1 - today.DayNumber;
        request = request.ForPeriod(days, rows.ToDictionary(r => r.Id, r => r.Spent));

        // A purpose needs what it has spent, or what it usually spends when that is more.
        long Need((Guid Id, string Name, long Allocated, long Spent) row) => Math.Max(row.Spent, usual(row.Id));
        var amounts = rows.ToDictionary(r => r.Id, r => r.Allocated);
        var spare = rows.ToDictionary(r => r.Id, r => Math.Max(0, r.Allocated - Need(r)));
        var free = budget.AvailableVnd - budget.ShortfallVnd;
        foreach (var row in rows.Where(r => Need(r) > r.Allocated).OrderByDescending(r => r.Spent - r.Allocated))
        {
            var missing = Math.Min(Need(row) - row.Allocated, Math.Max(0, free + spare.Values.Sum()));
            amounts[row.Id] += missing;
            free -= missing;
            foreach (var donor in spare.Where(s => s.Value > 0).OrderByDescending(s => s.Value).Select(s => s.Key).ToArray())
            {
                if (free >= 0)
                {
                    break;
                }

                var moved = Math.Min(spare[donor], -free);
                spare[donor] -= moved;
                amounts[donor] -= moved;
                free += moved;
            }
        }

        // Spent money cannot be taken back.
        amounts = Distribute([.. rows.Select(r => (r.Id, Floor: Math.Min(r.Allocated, r.Spent), Desired: amounts[r.Id]))], request);
        var left = budget.AvailableVnd - budget.ShortfallVnd +
            rows.Sum(r => Math.Max(0, r.Allocated - r.Spent) - Math.Max(0, amounts[r.Id] - r.Spent));
        return new PumiPlan(
            true, open.StartOn, open.EndOnExclusive.AddDays(-1), "month", days,
            historyCount, usualIncome, 0, left, false,
            [.. rows.Select(r => new PumiPlanLine(r.Id, r.Name, r.Allocated, r.Spent, usual(r.Id), amounts[r.Id]))]);
    }

    /// <summary>Applies the fixed amounts, then shares the rest of the total in proportion to the desired amounts.</summary>
    internal static Dictionary<Guid, long> Distribute(IReadOnlyList<(Guid Id, long Floor, long Desired)> rows, PumiPlanRequest request)
    {
        var result = rows.ToDictionary(
            r => r.Id, r => Math.Max(r.Floor, request.Amounts.TryGetValue(r.Id, out var amount) ? amount : r.Desired));
        if (request.TotalVnd is not { } total)
        {
            return result;
        }

        var open = rows.Where(r => !request.Amounts.ContainsKey(r.Id)).ToArray();
        var room = total - result.Where(r => request.Amounts.ContainsKey(r.Key)).Sum(r => r.Value) - open.Sum(r => r.Floor);
        if (room < 0 || (open.Length == 0 && room != 0))
        {
            throw new DraftRuleException("Tổng muốn chi không khớp với các mức đã đặt hoặc số đã chi.");
        }

        if (open.Length == 0)
        {
            return result;
        }

        var weights = open.ToDictionary(r => r.Id, r => Math.Max(0, r.Desired - r.Floor));
        if (weights.Values.Sum() == 0)
        {
            weights = open.ToDictionary(r => r.Id, _ => 1L);
        }

        var sum = weights.Values.Sum();
        foreach (var row in open)
        {
            result[row.Id] = row.Floor + (long)((Int128)room * weights[row.Id] / sum) / Step * Step;
        }

        // Rounding leaves a small rest, which goes to the largest purpose so the total stays exact.
        result[weights.MaxBy(w => w.Value).Key] += total - result.Values.Sum();
        return result;
    }

    private static long RoundUp(long amount) => (amount + Step - 1) / Step * Step;
}
