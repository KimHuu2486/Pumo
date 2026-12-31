// Purpose: Implement streak, affordability and spending-anomaly insight tools for PumiToolbox.
using System.Globalization;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Recurring;
using Pumo.Shared;

namespace Pumo.Pumi;

internal sealed partial class PumiToolbox
{
    private async Task<PumiToolResult> GetStreakAsync(CancellationToken ct)
    {
        var streak = await PumiStreakService.ReadAsync(ledger, scope.UserId, scope.Today, ct);
        var output = new Output(facts);
        output.Text("Chuỗi ghi chép hiện tại", $"{streak.Days} ngày");
        output.Text("Chuỗi ghi chép dài nhất trong một năm qua", $"{streak.BestDays} ngày");
        var today = streak.LoggedToday
            ? "Hôm nay đã có ghi chép."
            : streak.Days > 0 ? "Hôm nay chưa ghi. Ghi một khoản hôm nay để giữ chuỗi." : "Hôm nay chưa ghi. Ghi một khoản để bắt đầu chuỗi mới.";
        output.Note(today);
        return output.Done(1, (PumiInteractionKind.CashflowQuery, new PumiAssistantResponse(
            "answer", $"Chuỗi ghi chép hiện tại {streak.Days} ngày, dài nhất trong một năm qua {streak.BestDays} ngày. {today}", 0)));
    }

    private async Task<PumiToolResult> CheckAffordabilityAsync(Dictionary<string, string> values, CancellationToken ct)
    {
        var amount = PositiveAmount(values["amount"], "amount");
        var source = FindSource(values, scope.ActiveSources);
        var purpose = FindPurpose(values, scope.ActivePurposes);

        var now = clock.GetUtcNow();
        var includedSources = source is not null
            ? [source]
            : scope.ActiveSources.Where(w => w.ExcludeBalanceUntil is null || w.ExcludeBalanceUntil <= now).ToArray();
        var sourceBalance = includedSources.Sum(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd);
        var sourceLabel = source is not null ? $"ví {source.Name}" : "tổng các ví nguồn";

        var overview = await planning.GetBudgetOverviewAsync(scope.UserId, ct);
        var openPeriod = overview?.OpenPeriod is { } p && scope.Today >= p.StartOn && scope.Today < p.EndOnExclusive ? p : null;
        var until = openPeriod is not null ? openPeriod.EndOnExclusive.AddDays(-1) : scope.Today.AddDays(30);

        long upcomingRecurring = 0;
        if (recurring is not null)
        {
            var pending = await recurring.ListPendingOccurrencesDueUntilAsync(scope.UserId, until, ct);
            var active = await recurring.ListActiveSchedulesAsync(scope.UserId, ct);
            var seen = pending.Select(x => (x.ScheduleId, x.DueOn)).ToHashSet();
            upcomingRecurring = pending.Where(x => x.IsExpense).Sum(x => x.ExpectedAmountVnd) +
                ExpandActiveSchedules(active, until, seen)
                    .Where(x => x.IsExpense)
                    .Sum(x => x.ExpectedAmountVnd);
        }

        var output = new Output(facts);
        output.Money("Số tiền dự kiến mua", amount);
        output.Money($"Số dư hiện tại {sourceLabel}", sourceBalance);
        var balanceAfter = sourceBalance - amount;
        if (balanceAfter >= 0)
            output.Money($"Số dư {sourceLabel} sau khi mua", balanceAfter);
        else
            output.Money($"Số tiền còn thiếu trên {sourceLabel}", -balanceAfter);

        if (upcomingRecurring > 0)
            output.Money("Chi định kỳ sắp đến hạn", upcomingRecurring);

        var notes = new List<string>();
        if (source is { ExcludeBalanceUntil: { } excluded } && excluded > now)
        {
            notes.Add($"Ví {source.Name} đang chờ đối soát hoặc chưa được tính vào số dư xác nhận.");
        }
        else if (includedSources.Any(w => w.AwaitingReconciliation))
        {
            notes.Add("Một số ví nguồn đang chờ đối soát số dư, kết quả có thể thay đổi sau khi đối soát.");
        }

        var verdict = balanceAfter >= 0 ? "Đủ số dư để chi" : "Không đủ số dư để chi";
        if (openPeriod is not null && overview?.Budget is { } budget)
        {
            var daysLeft = openPeriod.EndOnExclusive.DayNumber - scope.Today.DayNumber;
            var unallocated = budget.AvailableVnd;
            var safeUnallocated = Math.Max(0, unallocated - upcomingRecurring);
            output.Money(PumiFactSheet.UnallocatedLabel, unallocated);
            output.Money("Tiền chưa phân bổ an toàn sau lịch định kỳ", safeUnallocated);

            if (purpose is not null)
            {
                var line = budget.Lines.FirstOrDefault(l => l.PurposeId == purpose.Id);
                var purposeRemaining = (line?.AllocatedVnd ?? 0) - (line?.SpentVnd ?? 0);
                output.Money($"{purpose.Name}, còn lại", purposeRemaining);
                var afterPurpose = purposeRemaining - amount;
                if (afterPurpose >= 0)
                {
                    output.Money($"{purpose.Name}, còn lại sau khi mua", afterPurpose);
                    if (daysLeft > 0)
                        output.Money($"{purpose.Name}, " + PumiFactSheet.DailyLimitLabel, afterPurpose / daysLeft);
                }
                else
                {
                    var over = -afterPurpose;
                    output.Money($"{purpose.Name}, vượt ngân sách sau khi mua", over);
                    var budgetNote = over <= safeUnallocated
                        ? $"Vượt ngân sách {purpose.Name} nhưng còn đủ tiền chưa phân bổ an toàn để bù"
                        : $"Vượt ngân sách {purpose.Name} và thiếu tiền chưa phân bổ an toàn sau lịch định kỳ";
                    if (balanceAfter >= 0)
                        verdict = budgetNote;
                    else
                        notes.Add(budgetNote + ".");
                }
            }
            else if (amount > safeUnallocated && balanceAfter >= 0)
            {
                verdict = "Đủ số dư tổng nhưng vượt tiền chưa phân bổ an toàn sau khi trừ lịch định kỳ";
            }
        }
        else if (balanceAfter >= 0 && balanceAfter < upcomingRecurring)
        {
            verdict = "Đủ số dư hiện tại nhưng sau khi mua sẽ thiếu tiền cho các khoản định kỳ sắp tới";
        }

        notes.Add($"Kết luận: {verdict}.");
        foreach (var note in notes)
            output.Note(note);

        var message = $"Mô phỏng khoản chi {PumiMessageFormatter.FormatVnd(amount)} từ {sourceLabel}: " +
            $"{(balanceAfter >= 0 ? $"còn lại {PumiMessageFormatter.FormatVnd(balanceAfter)}" : $"thiếu {PumiMessageFormatter.FormatVnd(-balanceAfter)}")}" +
            $"{(upcomingRecurring > 0 ? $" (chi định kỳ sắp tới {PumiMessageFormatter.FormatVnd(upcomingRecurring)})" : "")}. {verdict}.";
        return output.Done(1, (PumiInteractionKind.BudgetSuggestion, new PumiAssistantResponse("answer", message, 0)));
    }

    private async Task<PumiToolResult> GetSpendingAnomaliesAsync(Dictionary<string, string> values, CancellationToken ct)
    {
        var filterPurpose = FindPurpose(values, scope.Purposes);
        var monthStart = new DateOnly(scope.Today.Year, scope.Today.Month, 1);
        var elapsedDays = scope.Today.DayNumber - monthStart.DayNumber + 1;
        var currentRows = await ledger.GetDailySpendingAsync(scope.UserId, monthStart, scope.Today.AddDays(1), ct);
        var currentByPurpose = currentRows
            .Where(r => r.IsExpense && r.PurposeWalletId.HasValue && (filterPurpose is null || r.PurposeWalletId == filterPurpose.Id))
            .GroupBy(r => r.PurposeWalletId!.Value)
            .ToDictionary(g => g.Key, g => g.Sum(x => x.TotalVnd));

        var historyTotals = new Dictionary<Guid, List<long>>();
        for (var offset = 1; offset <= 3; offset++)
        {
            var prevStart = monthStart.AddMonths(-offset);
            var daysInPrev = DateTime.DaysInMonth(prevStart.Year, prevStart.Month);
            var prevEnd = prevStart.AddDays(Math.Min(elapsedDays, daysInPrev));
            var prevRows = await ledger.GetDailySpendingAsync(scope.UserId, prevStart, prevEnd, ct);
            var byPurpose = prevRows
                .Where(r => r.IsExpense && r.PurposeWalletId.HasValue && (filterPurpose is null || r.PurposeWalletId == filterPurpose.Id))
                .GroupBy(r => r.PurposeWalletId!.Value);
            foreach (var group in byPurpose)
            {
                if (!historyTotals.TryGetValue(group.Key, out var list))
                {
                    list = [];
                    historyTotals[group.Key] = list;
                }

                list.Add(group.Sum(x => x.TotalVnd));
            }
        }

        var anomalies = new List<(string Name, long Current, long Baseline, long Delta, decimal Pct)>();
        foreach (var (pid, current) in currentByPurpose)
        {
            if (!historyTotals.TryGetValue(pid, out var past) || past.Count == 0)
                continue;
            var baseline = past.Sum() / past.Count;
            if (baseline <= 0 || current <= baseline)
                continue;
            var delta = current - baseline;
            var pct = (decimal)delta * 100m / baseline;
            if (pct >= 25m)
            {
                var name = scope.Purposes.FirstOrDefault(p => p.Id == pid)?.Name ?? "Mục khác";
                anomalies.Add((name, current, baseline, delta, pct));
            }
        }

        var unclassifiedCount = await ledger.CountUnclassifiedEntriesAsync(scope.UserId, ct);
        var output = new Output(facts);
        if (unclassifiedCount > 0)
        {
            output.Text("Số giao dịch chưa phân loại", unclassifiedCount.ToString(CultureInfo.InvariantCulture));
            output.Note($"Có {unclassifiedCount} giao dịch ngân hàng chưa phân loại nên chưa tính vào cơ cấu chi theo mục đích.");
        }

        if (anomalies.Count == 0)
        {
            var note = historyTotals.Count == 0
                ? "Chưa đủ dữ liệu các tháng trước để so sánh mức chi bất thường."
                : "Chưa phát hiện mục chi tiêu nào tăng bất thường (từ 25% trở lên) so với trung bình các tháng trước.";
            output.Note(note);
            return output.Done(0, (PumiInteractionKind.CashflowQuery, new PumiAssistantResponse("answer", note, 0)));
        }

        var ordered = anomalies.OrderByDescending(a => a.Delta).Take(5).ToArray();
        output.Text("Số mục chi tăng bất thường", ordered.Length.ToString(CultureInfo.InvariantCulture));
        var lines = new List<string>(ordered.Length);
        foreach (var item in ordered)
        {
            output.Money($"{item.Name}, đã chi tháng này", item.Current);
            output.Money($"{item.Name}, trung bình cùng kỳ trước", item.Baseline);
            output.Money($"{item.Name}, tăng", item.Delta);
            output.Text($"{item.Name}, tỷ lệ tăng", Percent(item.Pct));
            lines.Add($"- {item.Name}: {PumiMessageFormatter.FormatVnd(item.Current)} so với trung bình {PumiMessageFormatter.FormatVnd(item.Baseline)} (+{PumiMessageFormatter.FormatVnd(item.Delta)}, +{Percent(item.Pct)})");
        }

        var summary = $"Phát hiện {ordered.Length} mục chi tăng bất thường trong tháng này:\n{string.Join('\n', lines)}";
        if (unclassifiedCount > 0)
            summary += $"\n(Lưu ý: còn {unclassifiedCount} giao dịch ngân hàng chưa phân loại.)";
        return output.Done(ordered.Length, (PumiInteractionKind.CashflowQuery, new PumiAssistantResponse("answer", summary, 0)));
    }
}
