// Purpose: Run the allowlisted Pumi tools for one owner with strict arguments, limits and content-free audit.
using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Recurring;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>Owner data loaded once per turn. The owner is never a tool argument.</summary>
internal sealed record PumiToolScope(
    Guid UserId,
    DateOnly Today,
    WalletSummary[] Sources,
    PurposeSummary[] Purposes,
    GoalSummary[] Goals,
    bool Planning = false,
    bool Streak = false,
    bool Forecast = false)
{
    internal WalletSummary[] ActiveSources { get; } = Sources.Where(w => w.ArchivedAt is null).ToArray();
    internal PurposeSummary[] ActivePurposes { get; } = Purposes.Where(p => p.IsActive).ToArray();
}

/// <summary>Validates and executes tool calls. Every figure comes from the existing query handlers.</summary>
internal sealed class PumiToolbox(
    PumiToolScope scope,
    ILedgerQueryFacade ledger,
    IPlanningQueryFacade planning,
    TimeProvider clock,
    PumiFactSheet facts,
    IPumiToolAudit? audit = null,
    TimeSpan? timeout = null,
    string? question = null,
    IRecurringQueryFacade? recurring = null)
{
    internal const int MaxRows = 20;
    private const int TopRows = 5;
    private const int MaxNameLength = 120;
    private const int MaxAmountsLength = 600;
    private const long MaxAmountVnd = 1_000_000_000_000_000;
    private const string PlanTool = "plan_spending";
    private const string StreakTool = "get_streak";
    private const string SearchTool = "search_transactions";
    private const string RecurringTool = "get_upcoming_recurring";
    private const string AffordabilityTool = "check_affordability";
    private const string AnomaliesTool = "get_spending_anomalies";
    private const string OpenPendingTool = "open_pending_classification";
    internal const string ForecastTool = "get_forecast";
    private static readonly TimeSpan DefaultTimeout = TimeSpan.FromMilliseconds(1000);
    private static readonly PumiAiIntentResult NoIntent = new("tool");

    private static readonly PumiToolParameter Source = new("source_wallet", "string", "Tên ví nguồn. Bỏ trống để tính mọi ví nguồn.");
    private static readonly PumiToolParameter Purpose = new("purpose", "string", "Tên ví mục đích. Bỏ trống để tính mọi ví mục đích.");

    private static readonly string[] PlanBases = ["history", "saved"];
    private static readonly string[] PlanUnits = ["period", "day"];
    private static readonly string[] PlanPeriods = ["next", "current"];

    /// <summary>The complete allowlist. Nothing else can run.</summary>
    internal static readonly IReadOnlyList<PumiToolDefinition> Definitions =
    [
        new("get_balances", "Số dư hiện tại của các ví nguồn (tiền mặt, ngân hàng).", [Source]),
        new("get_cashflow", "Tổng thu, tổng chi và các mục chi nhiều nhất trong một khoảng ngày.",
        [
            new("from", "date", "Ngày đầu", true), new("to", "date", "Ngày cuối, không sau hôm nay", true), Source, Purpose
        ]),
        new("compare_periods", "So sánh chi tiêu giữa hai khoảng ngày và mục nào tăng giảm nhiều nhất.",
        [
            new("first_from", "date", "Ngày đầu của khoảng trước", true), new("first_to", "date", "Ngày cuối của khoảng trước", true),
            new("second_from", "date", "Ngày đầu của khoảng sau", true), new("second_to", "date", "Ngày cuối của khoảng sau", true),
            Source, Purpose
        ]),
        new("get_budget_status", "Hạn mức, đã chi và còn lại của các ví mục đích trong kỳ ngân sách đang mở.", [Purpose]),
        new(ForecastTool, "Dự báo có vượt ngân sách không, tiền còn đủ bao nhiêu ngày và mỗi ngày nên chi tối đa bao nhiêu đến hết kỳ.", [Purpose]),
        new("suggest_budget", "Gợi ý cấp thêm hoặc điều chuyển ngân sách cho một ví mục đích.",
            [Purpose with { Description = "Tên ví mục đích cần thêm tiền.", Required = true }]),
        new("get_goals", "Mục tiêu tiết kiệm: số tiền cần, đang để dành, đã chi và còn thiếu.",
            [new("goal", "string", "Tên mục tiêu. Bỏ trống để xem mọi mục tiêu đang thực hiện.")]),
        new("query_transactions",
            "Chỉ dùng khi các công cụ khác không trả lời được: ngày, tuần, tháng hoặc thứ nào chi nhiều nhất hay ít nhất, " +
            "trung bình mỗi ngày, số lần thu chi, khoản lớn nhất, chi theo ví nguồn, hoặc biểu đồ chi theo ngày, tuần, tháng.",
        [
            new("metric", "string", $"Một trong: {string.Join(", ", PumiNarrowQuery.Metrics)}", true),
            new("group_by", "string", $"Một trong: {string.Join(", ", PumiNarrowQuery.Groups)}", true),
            new("from", "date", "Ngày đầu", true), new("to", "date", "Ngày cuối, không sau hôm nay", true),
            new("direction", "string", $"Một trong: {string.Join(", ", PumiNarrowQuery.Directions)}. Mặc định expense."),
            new("order", "string", $"Một trong: {string.Join(", ", PumiNarrowQuery.Orders)}. Mặc định highest."),
            Source, Purpose
        ]),
        new(PlanTool,
            "Lập hoặc điều chỉnh kế hoạch chi tiêu cho mọi ví mục đích, theo kỳ và theo ngày. Pumo hiện bảng đề xuất để người dùng sửa và tự bấm lưu.",
        [
            new("period", "string", "current là kỳ đang mở (tháng này, từ nay đến cuối tháng). next là kỳ sau và các tháng sau nữa.", true),
            new("total", "string", "Tổng tiền muốn chi, chỉ gồm chữ số, đơn vị đồng. Chỉ điền khi người dùng nêu số này."),
            new("amounts", "string", "Mức người dùng tự nêu cho từng ví mục đích, dạng Tên=số đồng; Tên=số đồng. Ví dụ: Ăn uống=2000000; Giải trí=500000."),
            new("amount_unit", "string", $"Một trong: {string.Join(", ", PlanUnits)}. Chọn day khi số người dùng nêu là cho mỗi ngày. Mặc định period."),
            new("based_on", "string", $"Một trong: {string.Join(", ", PlanBases)}. history dựa vào chi tiêu các kỳ trước, saved dựa vào kế hoạch đã lưu. Mặc định history.")
        ]),
        new(StreakTool, "Chuỗi ngày ghi chép liên tục (streak): hiện tại, dài nhất và hôm nay đã ghi chưa.", []),
        new(SearchTool,
            "Tìm các giao dịch cụ thể theo từ khóa trong ghi chú/tên cửa hàng, khoảng ngày, ví nguồn, mục đích, loại thu/chi hoặc khoảng số tiền.",
        [
            new("from", "date", "Ngày đầu", true), new("to", "date", "Ngày cuối, không sau hôm nay", true),
            new("keyword", "string", "Từ khóa trong ghi chú hoặc tên cửa hàng."),
            new("direction", "string", $"Một trong: {string.Join(", ", PumiNarrowQuery.Directions)}."),
            new("min_amount", "string", "Số tiền tối thiểu, chỉ gồm chữ số, đơn vị đồng."),
            new("max_amount", "string", "Số tiền tối đa, chỉ gồm chữ số, đơn vị đồng."),
            new("unclassified_only", "string", "Đặt true để chỉ tìm giao dịch ngân hàng đồng bộ chưa phân loại."),
            Source, Purpose
        ]),
        new(RecurringTool, "Xem các khoản thu/chi định kỳ đang quá hạn hoặc sắp đến hạn.",
        [
            new("days", "string", "Số ngày tới cần kiểm tra (1 đến 90, mặc định 30).")
        ]),
        new(AffordabilityTool, "Kiểm tra khả năng chi cho một khoản mua cụ thể: tác động lên số dư ví nguồn, ngân sách mục đích, tiền chưa phân bổ sau khi trừ lịch định kỳ và mức chi an toàn mỗi ngày.",
        [
            new("amount", "string", "Số tiền dự kiến mua, chỉ gồm chữ số, đơn vị đồng.", true),
            Source, Purpose
        ]),
        new(AnomaliesTool, "Phát hiện các mục chi tiêu tăng bất thường trong tháng hiện tại so với trung bình cùng kỳ của tối đa 3 tháng trước.",
        [
            Purpose
        ]),
        new(OpenPendingTool,
            "Mở cửa sổ phân loại các giao dịch ngân hàng chưa phân loại (hoặc một giao dịch cụ thể) ngay trên ứng dụng cho người dùng tự kiểm tra và lưu. Không tự ghi sổ.",
        [
            new("keyword", "string", "Từ khóa để mở đúng một giao dịch cụ thể (ví dụ MoMo hoặc tên người gửi). Bỏ trống để mở toàn bộ hàng chờ chưa phân loại.")
        ]),
        new("create_transaction_draft", "Dùng khi người dùng muốn ghi một khoản thu hoặc chi. Pumo tạo nháp để họ xác nhận.", [])
    ];

    /// <summary>The allowlist without features that are switched off.</summary>
    internal IReadOnlyList<PumiToolDefinition> Available { get; } =
        [.. Definitions.Where(d => (scope.Planning || d.Name != PlanTool) && (scope.Streak || d.Name != StreakTool) &&
            (scope.Forecast || d.Name != ForecastTool) && (recurring is not null || d.Name != RecurringTool))];

    /// <summary>Runs one call. Invalid calls, timeouts and business refusals become results the model can read.</summary>
    internal async Task<PumiToolResult> RunAsync(string name, JsonElement arguments, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        var started = Stopwatch.GetTimestamp();
        var definition = Available.SingleOrDefault(d => d.Name == name);
        var used = new List<string>();
        var result = Refuse("unknown_tool", "Công cụ này không tồn tại.");
        try
        {
            if (definition is not null)
            {
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                limit.CancelAfter(timeout ?? DefaultTimeout);
                try
                {
                    var values = Read(definition, arguments, used);
                    var corrected = name is "get_cashflow" or "query_transactions" && CorrectCashflowSource(values);
                    if (corrected)
                    {
                        used = [.. values.Keys];
                    }

                    // Shared EF contexts cannot be reused until cancellation has finished unwinding the query.
                    result = await ExecuteAsync(name, values, limit.Token);
                    limit.Token.ThrowIfCancellationRequested();
                    if (corrected)
                        result = result with { UseVerifiedAnswer = true };
                }
                catch (ToolArgumentException error)
                {
                    result = Refuse("invalid_arguments", error.Message);
                }
                catch (DraftRuleException error)
                {
                    result = Refuse("refused", error.Message);
                }
                catch (Exception error) when (error is OperationCanceledException ||
                    (limit.IsCancellationRequested && error.GetBaseException() is IOException or System.Net.Sockets.SocketException))
                {
                    // EF/Npgsql can wrap cancelled reads in a transient exception.
                    ct.ThrowIfCancellationRequested();
                    result = Refuse("timeout", "Chưa tra cứu kịp dữ liệu này.");
                }
            }

            return result;
        }
        finally
        {
            audit?.Record(new PumiToolAudit(
                definition?.Name ?? "unknown", used, (long)Stopwatch.GetElapsedTime(started).TotalMilliseconds, result.Rows,
                ct.IsCancellationRequested ? "cancelled" : result.Outcome));
        }
    }

    private sealed class ToolArgumentException(string message) : Exception(message);

    private bool CorrectCashflowSource(Dictionary<string, string> values)
    {
        if (question is null)
            return false;

        var text = PumiEntityResolver.Normalize(question);
        var hint = PumiEntityResolver.ExtractRequestedWalletName(text);
        if (hint is null)
            return false;

        // Only an unambiguous, exact name in this turn can override the model or conversation history.
        var sources = scope.Sources.Where(w => PumiEntityResolver.Normalize(w.Name) == hint).Take(2).ToArray();
        if (sources.Length != 1)
            return false;

        var remainder = text.Replace(hint, " ", StringComparison.Ordinal);
        if (scope.Sources.Any(w => w.Id != sources[0].Id &&
            PumiEntityResolver.ContainsWholePhrase(remainder, PumiEntityResolver.Normalize(w.Name))))
            return false;

        if (!PumiEntityResolver.HasExplicitSourceKeyword(text) &&
            scope.Purposes.Any(p => PumiEntityResolver.Normalize(p.Name) == hint))
            return false;

        var changed = !values.TryGetValue("source_wallet", out var source) || PumiEntityResolver.Normalize(source) != hint;
        if (values.ContainsKey("purpose") && PumiEntityResolver.ExtractRequestedPurposeName(text) is null &&
            !scope.Purposes.Any(p => PumiEntityResolver.ContainsWholePhrase(remainder, PumiEntityResolver.Normalize(p.Name))))
        {
            values.Remove("purpose");
            changed = true;
        }

        values["source_wallet"] = sources[0].Name;
        return changed;
    }

    private static Dictionary<string, string> Read(PumiToolDefinition definition, JsonElement arguments, List<string> used)
    {
        if (arguments.ValueKind != JsonValueKind.Object)
        {
            throw new ToolArgumentException("Tham số phải là một đối tượng.");
        }

        var values = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var property in arguments.EnumerateObject())
        {
            var parameter = definition.Parameters.SingleOrDefault(p => p.Name == property.Name)
                ?? throw new ToolArgumentException("Có tham số không được hỗ trợ.");
            if (property.Value.ValueKind == JsonValueKind.Null && !parameter.Required)
            {
                continue;
            }

            if (property.Value.ValueKind != JsonValueKind.String ||
                property.Value.GetString()!.Trim() is not { } value ||
                value.Length > (parameter.Name == "amounts" ? MaxAmountsLength : MaxNameLength))
            {
                throw new ToolArgumentException($"Tham số {parameter.Name} không hợp lệ.");
            }

            if (value.Length == 0 && !parameter.Required)
            {
                continue;
            }

            if (value.Length == 0 || !values.TryAdd(parameter.Name, value))
            {
                throw new ToolArgumentException($"Tham số {parameter.Name} không hợp lệ.");
            }

            used.Add(parameter.Name);
        }

        if (definition.Parameters.FirstOrDefault(p => p.Required && !values.ContainsKey(p.Name)) is { } missing)
        {
            throw new ToolArgumentException($"Thiếu tham số {missing.Name}.");
        }

        return values;
    }

    private Task<PumiToolResult> ExecuteAsync(string name, Dictionary<string, string> values, CancellationToken ct) => name switch
    {
        "get_balances" => GetBalancesAsync(FindSource(values, scope.ActiveSources), ct),
        "get_cashflow" => GetCashflowAsync(
            Range(values, "from", "to"), FindSource(values, scope.Sources), FindPurpose(values, scope.Purposes), ct),
        "compare_periods" => CompareAsync(
            Range(values, "first_from", "first_to"), Range(values, "second_from", "second_to"),
            FindSource(values, scope.Sources), FindPurpose(values, scope.Purposes), ct),
        "get_budget_status" => GetBudgetAsync(FindPurpose(values, scope.ActivePurposes), forecast: false, ct),
        ForecastTool => GetBudgetAsync(FindPurpose(values, scope.ActivePurposes), forecast: true, ct),
        "get_goals" => Task.FromResult(GetGoals(
            values.TryGetValue("goal", out var goal) ? Find(goal, scope.Goals, g => g.Name, "mục tiêu") : null)),
        "query_transactions" => QueryAsync(
            new PumiNarrowQuery(
                Choice(values, "metric", PumiNarrowQuery.Metrics), Choice(values, "group_by", PumiNarrowQuery.Groups),
                Choice(values, "direction", PumiNarrowQuery.Directions) == "expense",
                Choice(values, "order", PumiNarrowQuery.Orders) == "lowest"),
            Range(values, "from", "to"), FindSource(values, scope.Sources), FindPurpose(values, scope.Purposes), ct),
        PlanTool => PlanAsync(values, ct),
        StreakTool => GetStreakAsync(ct),
        SearchTool => SearchTransactionsAsync(values, ct),
        RecurringTool => GetUpcomingRecurringAsync(values, ct),
        AffordabilityTool => CheckAffordabilityAsync(values, ct),
        AnomaliesTool => GetSpendingAnomaliesAsync(values, ct),
        OpenPendingTool => OpenPendingClassificationAsync(values, ct),
        "suggest_budget" => SuggestAsync(FindPurpose(values, scope.ActivePurposes)!, ct),
        _ => Task.FromResult(new PumiToolResult(PumiToolResult.Handover, [], [], 0))
    };

    private (DateOnly From, DateOnly To) Range(Dictionary<string, string> values, string from, string to)
    {
        if (!DateOnly.TryParseExact(values[from], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var first) ||
            !DateOnly.TryParseExact(values[to], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var last))
        {
            throw new ToolArgumentException("Ngày phải có dạng năm-tháng-ngày.");
        }

        PumiEntityResolver.ValidateRange(first, last, scope.Today);
        return (first, last);
    }

    // The first option is the default of an omitted parameter.
    private static string Choice(Dictionary<string, string> values, string name, string[] options) =>
        !values.TryGetValue(name, out var value) ? options[0]
        : options.Contains(value, StringComparer.Ordinal) ? value
        : throw new ToolArgumentException($"Tham số {name} phải là một trong: {string.Join(", ", options)}.");

    private static WalletSummary? FindSource(Dictionary<string, string> values, WalletSummary[] wallets) =>
        values.TryGetValue("source_wallet", out var name) ? Find(name, wallets, w => w.Name, "ví nguồn") : null;

    private static PurposeSummary? FindPurpose(Dictionary<string, string> values, PurposeSummary[] purposes) =>
        values.TryGetValue("purpose", out var name) ? Find(name, purposes, p => p.Name, "ví mục đích") : null;

    // Names are matched only against the owner's own wallets, so another user's wallet looks nonexistent.
    private static T Find<T>(string requested, T[] items, Func<T, string> nameOf, string label) where T : class
    {
        var wanted = PumiEntityResolver.Normalize(requested);
        var exact = items.Where(i => PumiEntityResolver.Normalize(nameOf(i)) == wanted).ToArray();
        var matches = exact.Length > 0
            ? exact
            : items.Where(i => PumiEntityResolver.Normalize(nameOf(i)).Contains(wanted, StringComparison.Ordinal)).ToArray();
        if (matches.Length == 1)
        {
            return matches[0];
        }

        var names = string.Join(", ", (matches.Length > 1 ? matches : items).Take(MaxRows).Select(nameOf));
        throw new ToolArgumentException(matches.Length > 1
            ? $"Có nhiều {label} phù hợp: {names}."
            : $"Không có {label} này. Các {label} hiện có: {(names.Length == 0 ? "chưa có" : names)}.");
    }

    private PumiToolResult Refuse(string outcome, string reason)
    {
        var added = new List<PumiFact>();
        var note = facts.Cite(reason, added);
        return new PumiToolResult(outcome, added, [note], 0);
    }

    private sealed class Output(PumiFactSheet sheet)
    {
        private readonly List<PumiFact> _facts = [];
        private readonly List<string> _notes = [];

        internal void Money(string label, long value) => _facts.Add(sheet.Add(label, PumiMessageFormatter.FormatVnd(value)));
        internal void Text(string label, string value) => _facts.Add(sheet.Add(label, value));
        internal void Day(string label, DateOnly value) => Text(label, value.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture));
        internal void Note(string? sentence)
        {
            if (!string.IsNullOrWhiteSpace(sentence))
            {
                _notes.Add(sheet.Cite(sentence, _facts));
            }
        }

        internal PumiToolResult Done(int rows, (PumiInteractionKind Kind, PumiAssistantResponse Response) answer) =>
            new(PumiToolResult.Ok, _facts, _notes, rows, answer.Kind, answer.Response);
    }

    private static string Percent(decimal value) => string.Create(CultureInfo.InvariantCulture, $"{value:0.0}%");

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
            new PumiAssistantResponse("answer", string.Join(" ", lines), 0, Visual: PumiVisuals.Goals(goals))));
    }

    private static string BuildShortForecast(PumiAnswerPayload payload)
    {
        var lines = payload.Wallets.Where(w => !w.IsUnknown).Take(MaxRows).Select(w =>
        {
            var remaining = (w.AllocatedVnd ?? 0) - (w.SpentVnd ?? 0);
            return $"{w.Name} {(remaining < 0 ? "đã vượt" : "còn")} {PumiMessageFormatter.FormatVnd(Math.Abs(remaining))}";
        });
        var warnings = PumiMessageFormatter.BuildInsights(payload.Forecasts ?? [], includeSafeDaily: false)
            .Where(i => i.Status is "overspend" or "runway-low")
            .Select(i => i.Message);
        return string.Join(" ", new[] { $"{string.Join(", ", lines)}." }.Concat(warnings));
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

            if (amounts.TryGetValue(line.Id, out var wanted) && wanted != line.ProposedVnd)
            {
                output.Note($"{line.Name}: đã chi hơn mức người dùng nêu nên giữ bằng số đã chi.");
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

    // Digits only, so a wrong unit or a word such as "triệu" is refused instead of guessed.
    private static long Amount(string text, string name) =>
        long.TryParse(text.Replace(".", "", StringComparison.Ordinal).Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var amount) &&
        amount <= MaxAmountVnd
            ? amount
            : throw new ToolArgumentException($"Số tiền trong {name} chỉ được gồm chữ số, đơn vị đồng.");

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
            output.Note($"Đang hiển thị {MaxRows} giao dịch gần nhất khớp điều kiện.");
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

        var totalExpense = entries.Where(e => e.IsExpense).Sum(e => e.AmountVnd);
        var totalIncome = entries.Where(e => !e.IsExpense).Sum(e => e.AmountVnd);
        output.Text("Số giao dịch chờ phân loại", entries.Count.ToString(CultureInfo.InvariantCulture));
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
            .Concat(active
                .Where(s => s.NextDueOn <= until && !seen.Contains((s.Id, s.NextDueOn)))
                .Select(s => (s.Name, DueOn: s.NextDueOn, s.ExpectedAmountVnd, s.IsExpense)))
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

    private async Task<PumiToolResult> CheckAffordabilityAsync(Dictionary<string, string> values, CancellationToken ct)
    {
        var amount = PositiveAmount(values["amount"], "amount");
        var source = FindSource(values, scope.ActiveSources);
        var purpose = FindPurpose(values, scope.ActivePurposes);

        var sourceBalance = source is not null
            ? source.ConfirmedBalanceVnd ?? source.BalanceVnd
            : scope.ActiveSources.Sum(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd);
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
                active.Where(s => s.IsExpense && s.NextDueOn <= until && !seen.Contains((s.Id, s.NextDueOn)))
                    .Sum(s => s.ExpectedAmountVnd);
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
                var purposeRemaining = line?.RemainingVnd ?? 0;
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
                    verdict = over <= safeUnallocated
                        ? $"Vượt ngân sách {purpose.Name} nhưng còn đủ tiền chưa phân bổ an toàn để bù"
                        : $"Vượt ngân sách {purpose.Name} và thiếu tiền chưa phân bổ an toàn sau lịch định kỳ";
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

    private static long PositiveAmount(string text, string name)
    {
        var amount = Amount(text, name);
        return amount > 0 ? amount : throw new ToolArgumentException($"Số tiền trong {name} phải lớn hơn 0.");
    }

    private static string? CleanSnippet(string? raw, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return null;
        var chars = raw
            .ReplaceLineEndings(" ")
            .Where(c => !char.IsControl(c) && c is not ('{' or '}' or '[' or ']' or '<' or '>' or '`' or '*' or '#'))
            .ToArray();
        var clean = string.Join(' ', new string(chars).Split(' ', StringSplitOptions.RemoveEmptyEntries));
        if (clean.Length == 0)
            return null;
        return clean.Length <= maxLength ? clean : clean[..maxLength].TrimEnd() + "…";
    }

    private static void NoteTruncation(Output output, int total, string label = "ví")
    {
        if (total > MaxRows)
        {
            output.Note($"Danh sách còn {label} khác chưa hiển thị.");
        }
    }
}
