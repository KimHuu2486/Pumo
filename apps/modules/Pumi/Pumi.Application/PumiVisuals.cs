// Purpose: Choose and compute the chart or diagram that fits an answer, using only figures the backend already owns.
using System.Globalization;
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Pumi;

/// <summary>Builds visuals from typed payloads. Returns null when a picture would add nothing to the sentence.</summary>
internal static class PumiVisuals
{
    internal const int MaxItems = 8;
    internal const int MaxColumns = 62;
    private const int MaxGoals = 8;
    private const int MaxFlowParts = 4;
    private const string Vnd = "vnd";
    private const string Count = "count";
    private const string OtherLabel = "Mục khác";

    /// <summary>Attaches a visual when enabled. A tool may already have chosen one from richer data.</summary>
    internal static async Task<PumiAssistantResponse> AttachAsync(
        PumiAssistantResponse response, bool enabled, ILedgerQueryFacade ledger, Guid userId, DateOnly today, CancellationToken ct)
    {
        if (!enabled)
        {
            return response.Visual is null ? response : response with { Visual = null };
        }

        return response with
        {
            Visual = response switch
            {
                { Visual: { } ready } => ready,
                { Compare: { } compare } => Compare(compare),
                { Suggestion: { } suggestion } => Suggestion(suggestion),
                { Answer: { } answer } => await ProjectionAsync(answer, ledger, userId, today, ct) ?? Answer(answer),
                _ => null
            }
        };
    }

    /// <summary>Counts money still saved and money already spent on the goal towards its target.</summary>
    internal static (long Progress, long Missing) GoalProgress(GoalSummary goal)
    {
        var progress = goal.SavedVnd + goal.SpentVnd;
        return (progress, Math.Max(0, goal.TargetVnd - progress));
    }

    /// <summary>Shows how far each goal is, the closest to its target first.</summary>
    internal static PumiVisual? Goals(IReadOnlyList<GoalSummary> goals)
    {
        var items = goals
            .Where(g => g.TargetVnd > 0)
            .Select(g => new PumiVisualItem(g.Name, GoalProgress(g).Progress, g.TargetVnd, g.Status == "completed" ? "completed" : null, g.Id))
            .OrderByDescending(i => (decimal)i.Value / i.Reference!.Value)
            .ThenBy(i => i.Label, StringComparer.Ordinal)
            .Take(MaxGoals)
            .ToArray();
        return items.Length == 0 ? null : new PumiVisual("goal", "Tiến độ mục tiêu", Vnd, items);
    }

    /// <summary>Shows where income went. Without enough income to cover spending it ranks the spending instead.</summary>
    internal static PumiVisual? Cashflow(
        long income, IReadOnlyList<PumiVisualItem> spending, (DateOnly From, DateOnly To) range)
    {
        var expense = spending.Sum(s => s.Value);
        if (income <= 0 || expense <= 0 || income < expense)
        {
            return Ranking("Chi theo mục", spending, Range(range.From, range.To));
        }

        var parts = Fold(spending, MaxFlowParts);
        if (income > expense)
        {
            parts.Add(new PumiVisualItem("Chưa chi", income - expense, Status: "left"));
        }

        return new PumiVisual("flow", "Dòng tiền thu và chi", Vnd, parts, Range(range.From, range.To), income);
    }

    /// <summary>Shows a narrow query: dates in calendar order, wallets by size.</summary>
    internal static PumiVisual? Query(
        PumiNarrowQuery query, IReadOnlyList<DailySpending> days, (DateOnly From, DateOnly To) range,
        Func<DailySpending, string> purposeOf, Func<DailySpending, string> sourceOf, Func<string, Guid?> walletOf)
    {
        var unit = query.Metric == "count" ? Count : Vnd;
        var subtitle = Range(range.From, range.To);
        if (query.GroupBy is "purpose" or "source_wallet")
        {
            var rows = query.Run(days, range.From, range.To, purposeOf, sourceOf);
            return Ranking(Capitalize(query.ValueLabel), [.. rows.Select(r => new PumiVisualItem(r.Name, r.Value, WalletId: walletOf(r.Name)))],
                subtitle, unit, foldRest: query.Metric is "total" or "count");
        }

        // A single figure becomes clearer next to the days it comes from.
        var average = query is { GroupBy: "none", Metric: "average_per_day" };
        var series = query.GroupBy == "none" ? query with { GroupBy = "day", Metric = average ? "total" : query.Metric } : query;
        string[] coarser = ["day", "week", "month"];
        var level = Array.IndexOf(coarser, series.GroupBy);
        var columns = Series(series, days, range);
        while (columns.Count > MaxColumns && level >= 0 && level < coarser.Length - 1 && series.Metric is "total" or "count" && !average)
        {
            level++;
            series = series with { GroupBy = coarser[level] };
            columns = Series(series, days, range);
        }

        return columns.Count is < 2 or > MaxColumns || columns.All(c => c.Value == 0)
            ? null
            : new PumiVisual("columns", $"{Capitalize(series.ValueLabel)} theo {series.TimeLabel}", unit, columns, subtitle,
                average ? columns.Sum(c => c.Value) / columns.Count : null, ReferenceLabel: average ? "Trung bình" : null);
    }

    private static List<PumiVisualItem> Series(PumiNarrowQuery query, IReadOnlyList<DailySpending> days, (DateOnly From, DateOnly To) range)
    {
        var values = query.Run(days, range.From, range.To, _ => "", _ => "").ToDictionary(r => r.Name, r => r.Value, StringComparer.Ordinal);
        return [.. query.Buckets(range.From, range.To).Select(name => new PumiVisualItem(name, values.GetValueOrDefault(name)))];
    }

    private static PumiVisual? Answer(PumiAnswerPayload answer)
    {
        var known = answer.Wallets.Where(w => !w.IsUnknown).ToArray();
        var period = answer is { StartOn: { } start, EndOnInclusive: { } end } ? Range(start, end) : null;
        if (known.Where(w => w.WalletKind == "purpose" && w.AllocatedVnd is > 0).ToArray() is { Length: > 0 } purposes)
        {
            return Budget(purposes.Select(w => (w.WalletId, w.Name, w.AllocatedVnd ?? 0, w.SpentVnd ?? 0)), answer.Forecasts, period);
        }

        if (known.Length > 0)
        {
            return Ranking("Số dư các ví nguồn",
                [.. known.Where(w => w.BalanceVnd is > 0).Select(w => new PumiVisualItem(w.Name, w.BalanceVnd!.Value, WalletId: w.WalletId))]);
        }

        return answer is { TotalIncomeVnd: { } income, TotalExpenseVnd: { } expense } && income + expense > 0
            ? new PumiVisual("bars", "Tổng thu và tổng chi", Vnd, [new("Tổng thu", income), new("Tổng chi", expense)], period)
            : null;
    }

    // The curve must end at the spending shown in the answer, otherwise the simpler budget bar is used.
    private static async Task<PumiVisual?> ProjectionAsync(
        PumiAnswerPayload answer, ILedgerQueryFacade ledger, Guid userId, DateOnly today, CancellationToken ct)
    {
        if (answer.Wallets.Count != 1 || answer.StartOn is not { } start || answer.EndOnInclusive is not { } end || today >= end ||
            answer.Forecasts?.SingleOrDefault(f => f.PurposeId == answer.Wallets[0].WalletId) is not
            { Status: "overspend" or "runway-low", ProjectedSpendVnd: { } projected } forecast)
        {
            return null;
        }

        var byDay = (await ledger.GetDailySpendingAsync(userId, start, today.AddDays(1), ct))
            .Where(d => d.IsExpense && d.GoalId is null && d.PurposeWalletId == forecast.PurposeId)
            .ToLookup(d => d.Day, d => d.TotalVnd);
        var points = new List<PumiVisualItem>();
        long total = 0;
        for (var day = start; day <= today; day = day.AddDays(1))
        {
            total += byDay[day].Sum();
            points.Add(new PumiVisualItem(Format(day), total));
        }

        return points.Count < 2 || total != forecast.SpentVnd
            ? null
            : new PumiVisual("projection", $"Nhịp chi {forecast.Name}", Vnd, points, Range(start, end), forecast.AllocatedVnd,
                "Đã chi", "Ngân sách", new PumiVisualProjection(start, today, end, projected, forecast.ExceedOn));
    }

    private static PumiVisual? Budget(
        IEnumerable<(Guid Id, string Name, long Allocated, long Spent)> lines, IReadOnlyList<PumiPurposeForecast>? forecasts, string? period)
    {
        var items = lines.Where(l => l.Allocated > 0)
            .OrderByDescending(l => (double)l.Spent / l.Allocated)
            .Take(MaxItems)
            .Select(l => new PumiVisualItem(l.Name, l.Spent, l.Allocated,
                l.Spent > l.Allocated ? "exceeded"
                    : l.Spent == l.Allocated ? "exhausted"
                    : forecasts?.FirstOrDefault(f => f.PurposeId == l.Id)?.Status, l.Id))
            .ToArray();
        return items.Length == 0 ? null : new PumiVisual("budget", "Đã chi so với ngân sách", Vnd, items, period, ValueLabel: "Đã chi", ReferenceLabel: "Ngân sách");
    }

    private static PumiVisual? Compare(PumiComparePayload compare)
    {
        var rows = compare.Contributions.Where(c => c.FirstPeriodVnd > 0 || c.SecondPeriodVnd > 0)
            .OrderByDescending(c => Math.Max(c.FirstPeriodVnd, c.SecondPeriodVnd))
            .ThenBy(c => c.Name, StringComparer.Ordinal)
            .Take(MaxItems)
            .Select(c => new PumiVisualItem(c.Name, c.SecondPeriodVnd, c.FirstPeriodVnd))
            .ToArray();
        if (rows.Length < 2)
        {
            rows = [new PumiVisualItem(rows.Length == 1 ? rows[0].Label : "Tổng chi", compare.SecondExpenseVnd, compare.FirstExpenseVnd)];
        }

        return compare.FirstExpenseVnd + compare.SecondExpenseVnd <= 0
            ? null
            : new PumiVisual("compare", "So sánh chi giữa hai khoảng", Vnd, rows,
                ValueLabel: Range(compare.SecondFrom, compare.SecondTo), ReferenceLabel: Range(compare.FirstFrom, compare.FirstTo));
    }

    private static PumiVisual? Suggestion(PumiSuggestionPayload suggestion)
    {
        var period = suggestion is { PeriodStart: { } start, PeriodEnd: { } end } ? Range(start, end) : null;
        var target = suggestion.Lines.FirstOrDefault(l => l.PurposeId == suggestion.TargetPurposeId);
        if (suggestion is not { CanApply: true, SuggestedAmountVnd: > 0 and var amount } || target is null)
        {
            return Budget(suggestion.Lines.Select(l => (l.PurposeId, l.Name, l.AllocatedVnd, l.SpentVnd)), suggestion.Forecasts, period);
        }

        var from = suggestion.Lines.FirstOrDefault(l => l.PurposeId == suggestion.FromPurposeId);
        var before = from is null ? suggestion.AvailableUnallocatedVnd : from.AllocatedVnd - from.SpentVnd;
        var left = target.AllocatedVnd - target.SpentVnd;
        return new PumiVisual("transfer", "Gợi ý điều chỉnh ngân sách", Vnd,
            [
                new PumiVisualItem(from?.Name ?? "Chưa phân bổ", before, before - amount, WalletId: from?.PurposeId),
                new PumiVisualItem(target.Name, left, left + amount, WalletId: target.PurposeId)
            ], period, amount);
    }

    private static PumiVisual? Ranking(
        string title, IReadOnlyList<PumiVisualItem> items, string? subtitle = null, string unit = Vnd, bool foldRest = true)
    {
        var rows = foldRest ? Fold(items, MaxItems - 1) : [.. items.OrderByDescending(i => i.Value).Take(MaxItems)];
        return rows.Count < 2 ? null : new PumiVisual("bars", title, unit, rows, subtitle);
    }

    // The largest parts stay visible and the rest becomes one part, so the total is kept.
    private static List<PumiVisualItem> Fold(IReadOnlyList<PumiVisualItem> items, int keep)
    {
        var ordered = items.Where(i => i.Value > 0).OrderByDescending(i => i.Value).ThenBy(i => i.Label, StringComparer.Ordinal).ToList();
        if (ordered.Count <= keep + 1)
        {
            return ordered;
        }

        var rest = ordered.Skip(keep).Sum(i => i.Value);
        return [.. ordered.Take(keep), new PumiVisualItem(OtherLabel, rest, Status: "other")];
    }

    private static string Capitalize(string text) => char.ToUpper(text[0], CultureInfo.InvariantCulture) + text[1..];

    private static string Range(DateOnly from, DateOnly to) => from == to ? Format(from) : $"{Format(from)}–{Format(to)}";

    private static string Format(DateOnly day) => day.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
}
