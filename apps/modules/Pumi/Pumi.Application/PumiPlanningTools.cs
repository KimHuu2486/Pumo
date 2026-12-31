// Purpose: Implement budget, goal, forecast, spending-plan and recurring tools for PumiToolbox.
using System.Globalization;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Recurring;
using Pumo.Shared;

namespace Pumo.Pumi;

internal sealed partial class PumiToolbox
{
    private async Task<PumiToolResult> GetBudgetAsync(PurposeSummary? purpose, bool forecast, CancellationToken ct)
    {
        // The handler recognises "mỗi ngày" and prepares the direct daily answer used as the template.
        var answer = await new PumiQueryHandlers(ledger, planning, clock).HandleBalanceAsync(
            scope.UserId, (purpose is null ? "tất cả ví mục đích" : "") + (forecast ? " mỗi ngày" : ""), scope.Today,
            NoIntent with { PurposeOrGoalHint = purpose?.Name },
            [], purpose is null ? scope.ActivePurposes : [purpose], [], forecast ? new PumiForecastReader(ledger) : null, ct);
        var payload = answer.Response.Answer!;
        var output = new Output(facts);
        if (payload.EndOnInclusive is { } end && payload.StartOn is { } start)
        {
            output.Day("Kỳ bắt đầu", start);
            output.Day("Kỳ kết thúc", end);
        }

        if (payload.DailyDaysRemaining is { } days)
        {
            output.Text("Số ngày còn lại sau hôm nay", $"{days} ngày");
        }

        foreach (var item in payload.Wallets.Where(w => !w.IsUnknown).OrderBy(w => w.RemainingVnd).Take(MaxRows))
        {
            // The stored remaining amount stops at zero, so overspending comes from the two totals.
            var remaining = (item.AllocatedVnd ?? 0) - (item.SpentVnd ?? 0);
            output.Money($"{item.Name}, {(remaining < 0 ? "đã vượt" : "còn lại")}", Math.Abs(remaining));
            if (!forecast)
            {
                output.Money($"{item.Name}, được cấp", item.AllocatedVnd ?? 0);
                output.Money($"{item.Name}, đã chi", item.SpentVnd ?? 0);
            }
            else
            {
                AddForecast(output, item, remaining, payload);
            }
        }

        if (!forecast && purpose is null &&
            (await planning.GetBudgetOverviewAsync(scope.UserId, ct)).Budget is { } budget)
        {
            output.Money(PumiFactSheet.UnallocatedLabel, budget.AvailableVnd);
        }

        output.Note(payload.UnknownReason);
        NoteTruncation(output, payload.Wallets.Count);
        var result = output.Done(Math.Min(payload.Wallets.Count, MaxRows), answer);

        // The combined template repeats every purpose three times, so a forecast of all of them gets a short one.
        return forecast && purpose is null ? result with { Fallback = BuildShortForecast(payload) } : result;
    }

    // Goals are loaded with the owner's scope, so this tool reads nothing more and changes nothing.
    private PumiToolResult GetGoals(GoalSummary? goal)
    {
        var goals = goal is null ? scope.Goals.Where(g => g.Status == "active").ToArray() : [goal];
        var output = new Output(facts);
        var lines = new List<string>();
        foreach (var item in goals.Take(MaxRows))
        {
            var (progress, missing) = PumiVisuals.GoalProgress(item);
            var completed = item.Status == "completed";
            output.Money($"{item.Name}, số tiền mục tiêu", item.TargetVnd);
            output.Money($"{item.Name}, đang để dành", item.SavedVnd);
            if (item.SpentVnd > 0)
            {
                output.Money($"{item.Name}, đã chi từ mục tiêu", item.SpentVnd);
            }

            if (completed)
            {
                output.Note($"{item.Name}: mục tiêu đã hoàn thành.");
            }
            else if (missing == 0)
            {
                output.Note($"{item.Name}: đã đủ số tiền mục tiêu.");
            }
            else
            {
                output.Money($"{item.Name}, còn thiếu", missing);
            }

            var state = completed ? "đã hoàn thành" : missing == 0 ? "đã đủ" : $"còn thiếu {PumiMessageFormatter.FormatVnd(missing)}";
            lines.Add($"{item.Name}: đạt {PumiMessageFormatter.FormatVnd(progress)} trên {PumiMessageFormatter.FormatVnd(item.TargetVnd)}, {state}.");
        }

        if (goals.Length == 0)
        {
            lines.Add("Bạn chưa có mục tiêu tiết kiệm nào đang thực hiện.");
            output.Note(lines[0]);
        }

        NoteTruncation(output, goals.Length, "mục tiêu");
        return output.Done(Math.Min(goals.Length, MaxRows), (PumiInteractionKind.BalanceQuery,
            new PumiAssistantResponse("answer", string.Join("\n", lines), 0, Visual: PumiVisuals.Goals(goals))));
    }

    private static string? BuildShortForecast(PumiAnswerPayload payload)
    {
        var lines = payload.Wallets.Where(w => !w.IsUnknown).Take(MaxRows).Select(w =>
        {
            var remaining = (w.AllocatedVnd ?? 0) - (w.SpentVnd ?? 0);
            return $"{w.Name} {(remaining < 0 ? "đã vượt" : "còn")} {PumiMessageFormatter.FormatVnd(Math.Abs(remaining))}";
        }).ToArray();
        var warnings = PumiMessageFormatter.BuildInsights(payload.Forecasts ?? [], includeSafeDaily: false)
            .Where(i => i.Status is "overspend" or "runway-low")
            .Select(i => i.Message)
            .ToArray();
        if (lines.Length == 0 && warnings.Length == 0)
        {
            return null;
        }

        return lines.Length == 0
            ? string.Join("\n\n", warnings)
            : string.Join("\n\n", warnings.Prepend(string.Join("\n", lines)));
    }

    private static void AddForecast(Output output, PumiWalletBalanceFact item, long remaining, PumiAnswerPayload payload)
    {
        if (remaining > 0 && payload.DailyDaysRemaining is > 0 and var left)
        {
            output.Money($"{item.Name}, {PumiFactSheet.DailyLimitLabel}", remaining / left);
        }

        var forecast = payload.Forecasts?.FirstOrDefault(f => f.PurposeId == item.WalletId);
        if (forecast is null)
        {
            output.Note($"{item.Name}: chưa đủ dữ liệu chi tiêu để dự báo.");
            return;
        }

        switch (forecast.Status)
        {
            case "exceeded":
                output.Note($"{item.Name}: đã vượt ngân sách.");
                break;
            case "exhausted":
                output.Note($"{item.Name}: đã dùng hết ngân sách.");
                break;
            case "overspend" when forecast is { ExceedOn: { } day, ProjectedOverspendVnd: { } excess }:
                output.Note($"{item.Name}: theo nhịp chi hiện tại có khả năng vượt ngân sách trước khi hết kỳ.");
                output.Day($"{item.Name}, {PumiFactSheet.FirstDayOverLabel}", day);
                output.Money($"{item.Name}, {PumiFactSheet.ProjectedExcessLabel}", excess);
                break;
            case "runway-low" when forecast.RunwayDays is { } days:
                output.Note($"{item.Name}: theo mức chi gần đây có khả năng hết tiền trước khi hết kỳ.");
                output.Text($"{item.Name}, số ngày còn đủ tiền", $"{days} ngày");
                break;
            default:
                output.Note($"{item.Name}: theo nhịp chi hiện tại chưa có dấu hiệu vượt ngân sách.");
                break;
        }
    }

    private async Task<PumiToolResult> SuggestAsync(PurposeSummary purpose, CancellationToken ct)
    {
        // The handler matches by name, so the resolved target goes first among all candidates.
        var answer = await new PumiBudgetSuggestionHandler(ledger, planning).HandleAsync(
            scope.UserId, "", scope.Today, NoIntent with { PurposeOrGoalHint = purpose.Name },
            scope.ActiveSources, scope.ActivePurposes, null, ct);
        if (answer.Response.Suggestion is not { } payload)
        {
            return Refuse("refused", answer.Response.Message);
        }

        var output = new Output(facts);
        output.Note(PumiMessageFormatter.BuildSuggestionMessage(payload));
        var rows = payload.Lines.OrderByDescending(l => l.AllocatedVnd - l.SpentVnd).Take(TopRows).ToArray();
        foreach (var line in rows)
        {
            var left = line.AllocatedVnd - line.SpentVnd;
            output.Money($"{line.Name}, {(left < 0 ? "đã vượt" : "chưa chi")}", Math.Abs(left));
        }

        return output.Done(rows.Length, answer);
    }

    private async Task<PumiToolResult> PlanAsync(Dictionary<string, string> values, CancellationToken ct)
    {
        var amounts = new Dictionary<Guid, long>();
        foreach (var part in values.GetValueOrDefault("amounts", "").Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var split = part.LastIndexOf('=');
            if (split <= 0)
            {
                throw new ToolArgumentException("Tham số amounts phải có dạng Tên=số đồng; Tên=số đồng.");
            }

            var purpose = Find(part[..split], scope.ActivePurposes, p => p.Name, "ví mục đích");
            if (!amounts.TryAdd(purpose.Id, Amount(part[(split + 1)..], "amounts")))
            {
                throw new ToolArgumentException("Mỗi ví mục đích chỉ được nêu một mức.");
            }
        }

        var plan = await new PumiBudgetPlanner(ledger, planning).ProposeAsync(scope.UserId, scope.Today, scope.ActivePurposes,
            new PumiPlanRequest(
                Choice(values, "period", PlanPeriods) == "current",
                values.TryGetValue("total", out var total) ? Amount(total, "total") : null,
                amounts, Choice(values, "based_on", PlanBases) == "saved", Choice(values, "amount_unit", PlanUnits) == "day"), ct);

        var output = new Output(facts);
        var sum = plan.Lines.Sum(l => l.ProposedVnd);
        var unspent = plan.Lines.Sum(l => Math.Max(0, l.ProposedVnd - l.SpentVnd));
        output.Note(plan.Current ? "Đề xuất này điều chỉnh kỳ đang mở." : "Đề xuất này dùng cho kỳ sau và các kỳ tiếp theo cho đến khi người dùng đổi.");
        output.Note("Chưa lưu gì. Người dùng sửa số trong bảng rồi bấm lưu.");
        output.Day("Kế hoạch bắt đầu", plan.From);
        output.Day("Kế hoạch kết thúc", plan.Until);
        output.Text(plan.Current ? "Số ngày còn lại sau hôm nay" : "Số ngày của kỳ kế hoạch", $"{plan.Days} ngày");
        output.Money("Tổng dự kiến chi cả kỳ", sum);
        if (plan.Days > 0)
        {
            output.Money($"Tổng {PumiFactSheet.DailyLimitLabel}", unspent / plan.Days);
        }

        foreach (var line in plan.Lines.OrderByDescending(l => l.ProposedVnd).Take(MaxRows))
        {
            output.Money($"{line.Name}, dự kiến chi", line.ProposedVnd);
            if (plan.Days > 0)
            {
                output.Money($"{line.Name}, {PumiFactSheet.DailyLimitLabel}", Math.Max(0, line.ProposedVnd - line.SpentVnd) / plan.Days);
            }

            if (plan.Current && line.ProposedVnd != line.CurrentVnd)
            {
                output.Money($"{line.Name}, đang được cấp", line.CurrentVnd);
            }

            var perDayUnit = Choice(values, "amount_unit", PlanUnits) == "day";
            if (amounts.TryGetValue(line.Id, out var wanted))
            {
                var expected = perDayUnit
                    ? long.CreateSaturating((Int128)wanted * plan.Days + (plan.Current ? line.SpentVnd : 0))
                    : wanted;
                if (plan.Current && line.ProposedVnd > expected)
                {
                    output.Note($"{line.Name}: đã chi hơn mức người dùng nêu nên giữ bằng số đã chi.");
                }
            }
        }

        var message = $"{(plan.Current ? "Đề xuất cho kỳ này" : "Kế hoạch kỳ sau")} từ {plan.From:dd/MM/yyyy} đến {plan.Until:dd/MM/yyyy}: " +
            $"tổng {PumiMessageFormatter.FormatVnd(sum)}. Bạn sửa số ngay trong bảng rồi bấm lưu.";
        if (plan.LeftVnd is < 0 and var missing)
        {
            output.Money("Còn thiếu để cấp đủ", -missing);
            output.Note("Tiền chưa phân bổ không đủ cho đề xuất này, cần giảm bớt trước khi lưu.");
            message += $" Hiện còn thiếu {PumiMessageFormatter.FormatVnd(-missing)}, bạn cần giảm bớt trước khi lưu.";
        }

        if (!plan.Current && plan.UsualIncomeVnd > 0)
        {
            output.Money("Thu nhập trung bình mỗi kỳ trước", plan.UsualIncomeVnd);
            if (sum + plan.GoalsVnd > plan.UsualIncomeVnd)
            {
                output.Note("Tổng dự kiến chi và tiền để dành cho mục tiêu cao hơn thu nhập trung bình các kỳ trước.");
                message += " Tổng này cao hơn thu nhập trung bình các kỳ trước.";
            }
        }

        if (plan.HistoryPeriods == 0)
        {
            output.Note("Chưa có kỳ trước để tham khảo mức chi thường ngày.");
        }

        if (plan.ReplacesSaved)
        {
            output.Note("Đã có kế hoạch lưu cho kỳ sau. Bấm lưu sẽ thay kế hoạch đó.");
        }

        NoteTruncation(output, plan.Lines.Count);
        return output.Done(Math.Min(plan.Lines.Count, MaxRows),
            (PumiInteractionKind.BudgetSuggestion, new PumiAssistantResponse("answer", message, 0, Plan: plan)));
    }

    private async Task<PumiToolResult> GetUpcomingRecurringAsync(Dictionary<string, string> values, CancellationToken ct)
    {
        if (recurring is null)
        {
            return Refuse("unknown_tool", "Công cụ này chưa được bật.");
        }

        var days = 30;
        if (values.TryGetValue("days", out var rawDays) &&
            (!int.TryParse(rawDays, NumberStyles.None, CultureInfo.InvariantCulture, out days) || days is < 1 or > 90))
        {
            throw new ToolArgumentException("days phải từ 1 đến 90.");
        }

        var until = scope.Today.AddDays(days);
        var pending = await recurring.ListPendingOccurrencesDueUntilAsync(scope.UserId, until, ct);
        var active = await recurring.ListActiveSchedulesAsync(scope.UserId, ct);
        var seen = pending.Select(p => (p.ScheduleId, p.DueOn)).ToHashSet();
        var items = pending
            .Select(p => (p.Name, p.DueOn, p.ExpectedAmountVnd, p.IsExpense))
            .Concat(ExpandActiveSchedules(active, until, seen))
            .OrderBy(i => i.DueOn)
            .ThenBy(i => i.Name, StringComparer.Ordinal)
            .ToArray();

        var output = new Output(facts);
        if (items.Length == 0)
        {
            var empty = $"Không có khoản định kỳ nào quá hạn hoặc đến hạn trong {days} ngày tới.";
            output.Note(empty);
            return output.Done(0, (PumiInteractionKind.CashflowQuery, new PumiAssistantResponse("answer", empty, 0)));
        }

        var expenseTotal = items.Where(i => i.IsExpense).Sum(i => i.ExpectedAmountVnd);
        var incomeTotal = items.Where(i => !i.IsExpense).Sum(i => i.ExpectedAmountVnd);
        output.Text("Số khoản định kỳ", items.Length.ToString(CultureInfo.InvariantCulture));
        if (expenseTotal > 0)
            output.Money("Tổng chi định kỳ dự kiến", expenseTotal);
        if (incomeTotal > 0)
            output.Money("Tổng thu định kỳ dự kiến", incomeTotal);

        var shown = items.Take(10).ToArray();
        var lines = new List<string>(shown.Length);
        foreach (var item in shown)
        {
            var cleanName = CleanSnippet(item.Name, 60) ?? "Khoản định kỳ";
            var dayText = item.DueOn.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
            var status = item.DueOn < scope.Today ? "quá hạn" : item.DueOn == scope.Today ? "đến hạn hôm nay" : "sắp đến hạn";
            var dirLabel = item.IsExpense ? "chi" : "thu";
            output.Money($"{cleanName}, {dirLabel} định kỳ", item.ExpectedAmountVnd);
            output.Day($"{cleanName}, hạn", item.DueOn);
            var amountText = PumiMessageFormatter.FormatVnd(item.ExpectedAmountVnd);
            lines.Add($"- {dayText} ({status}): {cleanName} — {amountText}");
            output.Note($"{dayText} ({status}) | {cleanName} | {amountText}");
        }

        if (items.Length > shown.Length)
        {
            output.Note($"Còn {items.Length - shown.Length} khoản định kỳ khác chưa hiển thị.");
        }

        var summary = expenseTotal > 0
            ? $"Có {items.Length} khoản định kỳ (tổng chi dự kiến {PumiMessageFormatter.FormatVnd(expenseTotal)}):"
            : $"Có {items.Length} khoản định kỳ:";
        return output.Done(items.Length, (PumiInteractionKind.CashflowQuery, new PumiAssistantResponse("answer", $"{summary}\n{string.Join('\n', lines)}", 0)));
    }

    internal static IEnumerable<(string Name, DateOnly DueOn, long ExpectedAmountVnd, bool IsExpense)> ExpandActiveSchedules(
        IEnumerable<ScheduleSummary> schedules,
        DateOnly until,
        HashSet<(Guid ScheduleId, DateOnly DueOn)> seen)
    {
        foreach (var s in schedules)
        {
            if (s.Interval <= 0 || s.NextDueOn > until) continue;
            var first = s.FirstDueOn;
            var current = s.NextDueOn;
            var guard = 0;
            while (current <= until && guard++ < 120)
            {
                if (!seen.Contains((s.Id, current)))
                {
                    yield return (s.Name, current, s.ExpectedAmountVnd, s.IsExpense);
                }

                var next = s.Frequency switch
                {
                    "daily" => current.AddDays(s.Interval),
                    "weekly" => current.AddDays(7 * s.Interval),
                    "monthly" => first.AddMonths((current.Year - first.Year) * 12 + current.Month - first.Month + s.Interval),
                    _ => first.AddYears(current.Year - first.Year + s.Interval)
                };
                if (next <= current) break;
                current = next;
            }
        }
    }
}
