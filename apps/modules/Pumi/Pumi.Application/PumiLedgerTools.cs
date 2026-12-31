// Purpose: Implement ledger balance, cashflow, comparison, search and pending-queue tools for PumiToolbox.
using System.Globalization;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Recurring;
using Pumo.Shared;

namespace Pumo.Pumi;

internal sealed partial class PumiToolbox
{
    private async Task<PumiToolResult> GetBalancesAsync(WalletSummary? wallet, CancellationToken ct)
    {
        var answer = await new PumiQueryHandlers(ledger, planning, clock).HandleBalanceAsync(
            scope.UserId, "", scope.Today, NoIntent with { SourceWalletHint = wallet?.Name },
            wallet is null ? scope.ActiveSources : [wallet], [], [], null, ct);
        var payload = answer.Response.Answer!;
        var output = new Output(facts);
        foreach (var item in payload.Wallets.Take(MaxRows))
        {
            if (item.IsUnknown)
            {
                output.Note($"{item.Name}: chưa xác nhận số dư, {item.StatusNote}.");
            }
            else
            {
                output.Money($"{item.Name}, số dư", item.BalanceVnd ?? 0);
            }
        }

        if (payload.Wallets.Count > 1)
        {
            output.Money(payload.HasUnknownData ? "Tổng các ví đã xác nhận" : "Tổng số dư các ví nguồn", payload.Wallets.Sum(w => w.BalanceVnd ?? 0));
        }

        output.Note(payload.UnknownReason);
        NoteTruncation(output, payload.Wallets.Count);
        return output.Done(Math.Min(payload.Wallets.Count, MaxRows), answer);
    }

    private async Task<PumiToolResult> GetCashflowAsync(
        (DateOnly From, DateOnly To) range, WalletSummary? source, PurposeSummary? purpose, CancellationToken ct)
    {
        var answer = await new PumiQueryHandlers(ledger, planning, clock).HandleCashflowAsync(
            scope.UserId, "", scope.Today,
            NoIntent with { FirstFrom = range.From, FirstTo = range.To, SourceWalletHint = source?.Name, PurposeOrGoalHint = purpose?.Name },
            source is null ? scope.Sources : [source], purpose is null ? scope.Purposes : [purpose], ct);
        var payload = answer.Response.Answer!;
        var output = new Output(facts);
        output.Note($"Phạm vi: {payload.ScopeLabel}.");
        output.Day("Từ ngày", range.From);
        output.Day("Đến ngày", range.To);
        output.Money("Tổng thu", payload.TotalIncomeVnd ?? 0);
        output.Money("Tổng chi", payload.TotalExpenseVnd ?? 0);

        var purposeNames = scope.Purposes.ToDictionary(p => p.Id, p => p.Name);
        var goalNames = scope.Goals.ToDictionary(g => g.Id, g => g.Name);
        var all = (await ledger.GetScopedReportAsync(scope.UserId, range.From, range.To.AddDays(1), source?.Id, purpose?.Id, ct))
            .Where(g => g.IsExpense)
            .GroupBy(g => PumiEntityResolver.ResolveGroupLabel(g, purposeNames, goalNames))
            .Select(g => (g.Key.Name, Total: g.Sum(x => x.TotalVnd), g.First().PurposeWalletId))
            .OrderByDescending(g => g.Total)
            .ThenBy(g => g.Name, StringComparer.Ordinal)
            .ToArray();
        var rows = all.Take(TopRows).ToArray();
        foreach (var (name, total, _) in rows)
        {
            output.Money($"{name}, đã chi", total);
        }

        output.Note(payload.UnknownReason);
        var visual = PumiVisuals.Cashflow(
            payload.TotalIncomeVnd ?? 0, [.. all.Select(r => new PumiVisualItem(r.Name, r.Total, WalletId: r.PurposeWalletId))], range);
        return output.Done(rows.Length, (answer.Kind, answer.Response with { Visual = visual }));
    }

    private async Task<PumiToolResult> QueryAsync(
        PumiNarrowQuery query, (DateOnly From, DateOnly To) range, WalletSummary? source, PurposeSummary? purpose, CancellationToken ct)
    {
        // A one-direction total cannot answer a request for both income and expenses.
        // Keep the validated date range and filters, and return the backend's complete card.
        if (source is not null && query.Metric == "total" && query.GroupBy == "none" &&
            question is not null && PumiIntentClassifier.CombinedCashflowQuestion().IsMatch(question))
        {
            var cashflow = await GetCashflowAsync(range, source, purpose, ct);
            return cashflow with { UseVerifiedAnswer = true };
        }

        // The card shows the totals of the same scope.
        var answer = await new PumiQueryHandlers(ledger, planning, clock).HandleCashflowAsync(
            scope.UserId, "", scope.Today,
            NoIntent with { FirstFrom = range.From, FirstTo = range.To, SourceWalletHint = source?.Name, PurposeOrGoalHint = purpose?.Name },
            source is null ? scope.Sources : [source], purpose is null ? scope.Purposes : [purpose], ct);
        var days = (await ledger.GetDailySpendingAsync(scope.UserId, range.From, range.To.AddDays(1), ct))
            .Where(d => (source is null || d.SourceWalletId == source.Id) && (purpose is null || d.PurposeWalletId == purpose.Id))
            .ToArray();
        var purposeNames = scope.Purposes.ToDictionary(p => p.Id, p => p.Name);
        var goalNames = scope.Goals.ToDictionary(g => g.Id, g => g.Name);
        var sourceNames = scope.Sources.ToDictionary(w => w.Id, w => w.Name);
        string PurposeOf(DailySpending d) => PumiEntityResolver.ResolveGroupLabel(
            new SpendingGroup(d.PurposeWalletId, d.GoalId, d.IsExpense, d.TotalVnd), purposeNames, goalNames).Name;
        string SourceOf(DailySpending d) => sourceNames.GetValueOrDefault(d.SourceWalletId, "Ví đã xóa");
        var rows = query.Run(days, range.From, range.To, PurposeOf, SourceOf);
        var visual = PumiVisuals.Query(query, days, range, PurposeOf, SourceOf, name => query.GroupBy == "purpose"
            ? scope.Purposes.FirstOrDefault(p => p.Name == name)?.Id
            : scope.Sources.FirstOrDefault(w => w.Name == name)?.Id);

        var output = new Output(facts);
        output.Note($"Phạm vi: {answer.Response.Answer!.ScopeLabel}.");
        output.Day("Từ ngày", range.From);
        output.Day("Đến ngày", range.To);
        if (rows.Count == 0)
        {
            output.Note($"Không có khoản {(query.Expense ? "chi" : "thu")} nào trong phạm vi này.");
        }
        else if (query.GroupsByTime)
        {
            output.Note(query.Lowest ? "Xếp từ thấp đến cao, chỉ tính lúc có phát sinh." : "Xếp từ cao đến thấp.");
        }

        for (var i = 0; i < Math.Min(rows.Count, TopRows); i++)
        {
            var prefix = query.GroupBy == "none" ? "" : query.GroupsByTime ? $"{PumiFactSheet.RankLabel}{i + 1}, " : $"{rows[i].Name}, ";
            if (query.GroupsByTime)
            {
                output.Text($"{prefix}{query.TimeLabel}", rows[i].Name);
            }

            var label = prefix + query.ValueLabel;
            if (query.Metric == "count")
            {
                output.Text(label, $"{rows[i].Value} lần");
            }
            else
            {
                output.Money(label, rows[i].Value);
            }
        }

        output.Note(answer.Response.Answer.UnknownReason);
        return output.Done(Math.Min(rows.Count, TopRows), (answer.Kind, answer.Response with { Visual = visual })) with { Fallback = BuildShortQuery(query, rows, range, answer.Response.Answer.ScopeLabel) };
    }

    // The card shows only totals, so the template states the queried figures.
    private static string BuildShortQuery(
        PumiNarrowQuery query, IReadOnlyList<PumiNarrowQuery.Row> rows, (DateOnly From, DateOnly To) range, string? scopeLabel)
    {
        var where = $"{scopeLabel} ({range.From:dd/MM/yyyy}–{range.To:dd/MM/yyyy})";
        if (rows.Count == 0)
        {
            return $"{where}: không có khoản {(query.Expense ? "chi" : "thu")} nào.";
        }

        var lines = rows.Take(TopRows).Select(r =>
        {
            var value = query.Metric == "count" ? $"{r.Value} lần" : PumiMessageFormatter.FormatVnd(r.Value);
            return r.Name.Length == 0 ? value : $"{(query.GroupBy is "week" or "month" ? $"{query.TimeLabel} " : "")}{r.Name}: {value}";
        });
        return $"{where}, {query.ValueLabel}: {string.Join("; ", lines)}.";
    }

    private async Task<PumiToolResult> CompareAsync(
        (DateOnly From, DateOnly To) first, (DateOnly From, DateOnly To) second,
        WalletSummary? source, PurposeSummary? purpose, CancellationToken ct)
    {
        var payload = await new PumiQueryHandlers(ledger, planning, clock).ComputeComparisonPayloadAsync(
            scope.UserId, first.From, first.To, second.From, second.To, source?.Id, purpose?.Id,
            scope.Sources, scope.Purposes, scope.Goals, ct);
        var output = new Output(facts);
        output.Note($"Phạm vi: {payload.ScopeLabel}.");
        output.Text("Khoảng trước", $"{first.From:dd/MM/yyyy}–{first.To:dd/MM/yyyy}");
        output.Text("Khoảng sau", $"{second.From:dd/MM/yyyy}–{second.To:dd/MM/yyyy}");
        output.Money("Chi khoảng trước", payload.FirstExpenseVnd);
        output.Money("Chi khoảng sau", payload.SecondExpenseVnd);
        output.Money(payload.DifferenceVnd < 0 ? "Khoảng sau chi ít hơn" : "Khoảng sau chi nhiều hơn", Math.Abs(payload.DifferenceVnd));
        if (payload.ChangePercent is { } change)
        {
            output.Text(change < 0 ? "Tỷ lệ giảm" : "Tỷ lệ tăng", Percent(Math.Abs(change)));
        }

        var rows = payload.Contributions.Where(c => c.DeltaVnd != 0).Take(TopRows).ToArray();
        foreach (var item in rows)
        {
            output.Money($"{item.Name}, {(item.DeltaVnd < 0 ? "giảm" : "tăng")}", Math.Abs(item.DeltaVnd));
        }

        output.Note(payload.IncompleteReason);
        return output.Done(rows.Length, (PumiInteractionKind.Comparison,
            new PumiAssistantResponse("compare", PumiMessageFormatter.BuildComparisonMessage(payload), 0, Compare: payload)));
    }

    private async Task<PumiToolResult> SearchTransactionsAsync(Dictionary<string, string> values, CancellationToken ct)
    {
        var range = Range(values, "from", "to");
        var keyword = values.TryGetValue("keyword", out var rawKeyword) ? rawKeyword : null;
        bool? isExpense = values.TryGetValue("direction", out var rawDir)
            ? Choice(values, "direction", PumiNarrowQuery.Directions) == "expense"
            : null;
        long? minAmount = values.TryGetValue("min_amount", out var rawMin) ? PositiveAmount(rawMin, "min_amount") : null;
        long? maxAmount = values.TryGetValue("max_amount", out var rawMax) ? PositiveAmount(rawMax, "max_amount") : null;
        if (minAmount.HasValue && maxAmount.HasValue && minAmount.Value > maxAmount.Value)
        {
            throw new ToolArgumentException("min_amount không được lớn hơn max_amount.");
        }

        var source = FindSource(values, scope.Sources);
        var purpose = FindPurpose(values, scope.Purposes);
        bool? isClassified = values.TryGetValue("unclassified_only", out var rawUnclassified)
            ? rawUnclassified.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? false
                : rawUnclassified.Equals("false", StringComparison.OrdinalIgnoreCase)
                    ? null
                    : throw new ToolArgumentException("unclassified_only chỉ nhận true hoặc false.")
            : null;
        var entries = await ledger.SearchEntriesAsync(
            scope.UserId, range.From, range.To.AddDays(1), keyword, source?.Id, purpose?.Id,
            isExpense, minAmount, maxAmount, MaxRows, ct, isClassified);

        var output = new Output(facts);
        if (entries.Count == 0)
        {
            output.Note("Không tìm thấy giao dịch phù hợp trong khoảng thời gian đã chọn.");
            return output.Done(0, (PumiInteractionKind.CashflowQuery, new PumiAssistantResponse(
                "answer", "Không tìm thấy giao dịch phù hợp trong khoảng thời gian đã chọn.", 0)));
        }

        var totalExpense = entries.Where(e => e.IsExpense).Sum(e => e.AmountVnd);
        var totalIncome = entries.Where(e => !e.IsExpense).Sum(e => e.AmountVnd);
        var pendingCount = entries.Count(e => !e.IsClassified);
        var unclassifiedOnly = isClassified == false;

        output.Text("Số giao dịch tìm thấy", entries.Count.ToString(CultureInfo.InvariantCulture));
        if (totalExpense > 0)
        {
            output.Money("Tổng chi tìm thấy", totalExpense);
        }

        if (totalIncome > 0)
        {
            output.Money("Tổng thu tìm thấy", totalIncome);
        }

        if (entries.Count == MaxRows)
        {
            output.Note($"Tổng trên chỉ tính từ {MaxRows} giao dịch gần nhất khớp điều kiện.");
        }

        var shown = entries.Take(10).ToArray();
        var lines = new List<string>(shown.Length);
        foreach (var entry in shown)
        {
            var day = DateOnly.FromDateTime(entry.OccurredAt.ToOffset(BusinessCalendar.Offset).DateTime);
            var dayText = day.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
            var amountText = PumiMessageFormatter.FormatVnd(entry.AmountVnd);
            var dirLabel = entry.IsExpense ? "Chi" : "Thu";
            var sourceName = scope.Sources.FirstOrDefault(w => w.Id == entry.SourceWalletId)?.Name;
            var purposeName = entry.PurposeWalletId is { } pid ? scope.Purposes.FirstOrDefault(p => p.Id == pid)?.Name : null;
            var cleanNote = CleanSnippet(entry.Note, 60);
            output.Day($"Ngày giao dịch {cleanNote ?? dirLabel}", day);
            output.Money($"{dirLabel} {cleanNote ?? purposeName ?? sourceName ?? "giao dịch"}", entry.AmountVnd);
            var context = purposeName ?? sourceName;
            var labelSuffix = context is null ? "" : $" ({context})";
            lines.Add($"- {dayText}: {dirLabel} {amountText}{(cleanNote is null ? "" : $" — {cleanNote}")}{labelSuffix}");
            output.Note($"{dayText} | {dirLabel}{(cleanNote is null ? "" : $" {cleanNote}")} | {amountText}{labelSuffix}");
        }

        if (entries.Count > shown.Length)
        {
            output.Note($"Còn {entries.Count - shown.Length} giao dịch khác chưa hiển thị.");
        }

        var summary = FormatDirectionSummary(totalExpense, totalIncome);
        var heading = unclassifiedOnly
            ? $"Tìm thấy {entries.Count} giao dịch chưa phân loại ({summary}):"
            : $"Tìm thấy {entries.Count} giao dịch ({summary}):";
        var message = $"{heading}\n{string.Join('\n', lines)}";
        var visual = BuildTransactionsVisual(entries, unclassifiedOnly, autoOpen: false);
        return output.Done(entries.Count, (PumiInteractionKind.CashflowQuery,
            new PumiAssistantResponse("answer", message, 0, Visual: visual)));
    }

    private async Task<PumiToolResult> OpenPendingClassificationAsync(Dictionary<string, string> values, CancellationToken ct)
    {
        var keyword = values.TryGetValue("keyword", out var rawKeyword) && !string.IsNullOrWhiteSpace(rawKeyword)
            ? rawKeyword.Trim()
            : null;
        var entries = await ledger.SearchEntriesAsync(
            scope.UserId, scope.Today.AddDays(-90), scope.Today.AddDays(1), keyword, null, null,
            null, null, null, MaxRows, ct, isClassified: false);
        if (keyword is not null && entries.Count == 0)
        {
            entries = await ledger.SearchEntriesAsync(
                scope.UserId, scope.Today.AddDays(-90), scope.Today.AddDays(1), null, null, null,
                null, null, null, MaxRows, ct, isClassified: false);
            keyword = null;
        }

        var output = new Output(facts);
        if (entries.Count == 0)
        {
            output.Note("Hiện không có giao dịch nào đang chờ phân loại.");
            return output.Done(0, (PumiInteractionKind.CashflowQuery, new PumiAssistantResponse(
                "answer", "Hiện không có giao dịch nào đang chờ phân loại.", 0)));
        }

        var totalUnclassified = keyword is null ? await ledger.CountUnclassifiedEntriesAsync(scope.UserId, ct) : entries.Count;
        var totalExpense = entries.Where(e => e.IsExpense).Sum(e => e.AmountVnd);
        var totalIncome = entries.Where(e => !e.IsExpense).Sum(e => e.AmountVnd);
        output.Text("Số giao dịch chờ phân loại", Math.Max(totalUnclassified, entries.Count).ToString(CultureInfo.InvariantCulture));
        if (entries.Count == MaxRows)
        {
            output.Note($"Tổng trên chỉ tính từ {MaxRows} giao dịch gần nhất chờ phân loại.");
        }
        if (totalExpense > 0)
        {
            output.Money("Tổng chi chờ phân loại", totalExpense);
        }

        if (totalIncome > 0)
        {
            output.Money("Tổng thu chờ phân loại", totalIncome);
        }

        var directId = keyword is not null && entries.Count == 1 ? entries[0].Id : (Guid?)null;
        var visual = BuildTransactionsVisual(entries, unclassifiedOnly: true, autoOpen: true, directTransactionId: directId);
        var message = directId is not null
            ? "Đã mở giao dịch chờ phân loại để bạn kiểm tra và lưu."
            : $"Đã mở danh sách {entries.Count} giao dịch chờ phân loại để bạn chọn và phân loại.";
        output.Note(message);
        return output.Done(entries.Count, (PumiInteractionKind.CashflowQuery,
            new PumiAssistantResponse("answer", message, 0, Visual: visual)));
    }

    private static string FormatDirectionSummary(long totalExpense, long totalIncome)
    {
        var parts = new List<string>(2);
        if (totalExpense > 0)
        {
            parts.Add($"Chi {PumiMessageFormatter.FormatVnd(totalExpense)}");
        }

        if (totalIncome > 0)
        {
            parts.Add($"Thu {PumiMessageFormatter.FormatVnd(totalIncome)}");
        }

        return parts.Count > 0 ? string.Join(" · ", parts) : "0 ₫";
    }

    private PumiVisual BuildTransactionsVisual(
        IReadOnlyList<EntrySummary> entries, bool unclassifiedOnly, bool autoOpen, Guid? directTransactionId = null)
    {
        var totalExpense = entries.Where(e => e.IsExpense).Sum(e => e.AmountVnd);
        var totalIncome = entries.Where(e => !e.IsExpense).Sum(e => e.AmountVnd);
        var items = entries.Take(6).Select(entry =>
        {
            var day = DateOnly.FromDateTime(entry.OccurredAt.ToOffset(BusinessCalendar.Offset).DateTime);
            var dayText = day.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
            var sourceName = scope.Sources.FirstOrDefault(w => w.Id == entry.SourceWalletId)?.Name ?? "Ví nguồn";
            var purposeName = entry.PurposeWalletId is { } pid
                ? scope.Purposes.FirstOrDefault(p => p.Id == pid)?.Name
                : null;
            var label = CleanSnippet(entry.Note, 60) ?? (entry.IsExpense ? "Chi tiêu" : "Thu nhập");
            var detail = purposeName is null ? $"{dayText} · {sourceName}" : $"{dayText} · {purposeName} · {sourceName}";
            var status = (entry.IsClassified ? "" : "pending-") + (entry.IsExpense ? "expense" : "income");
            return new PumiVisualItem(label, entry.AmountVnd, null, status, entry.SourceWalletId, entry.Id, detail);
        }).ToArray();

        var pendingCount = entries.Count(e => !e.IsClassified);
        PumiVisualAction? action = directTransactionId is { } id
            ? new PumiVisualAction("open_transaction", 1, id, autoOpen)
            : pendingCount > 0
                ? new PumiVisualAction("open_pending_queue", pendingCount, AutoOpen: autoOpen)
                : null;

        var title = unclassifiedOnly
            ? $"{entries.Count} giao dịch chưa phân loại"
            : $"{entries.Count} giao dịch tìm thấy";
        return new PumiVisual(
            "transactions",
            title,
            "vnd",
            items,
            FormatDirectionSummary(totalExpense, totalIncome),
            Action: action);
    }
}
