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
internal sealed partial class PumiToolbox(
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

    // Digits only (or valid vi-VN dot-grouped thousands), so decimals like "100000.0" are refused instead of scaled.
    private static long Amount(string text, string name)
    {
        var trimmed = text.Trim();
        var digits = System.Text.RegularExpressions.Regex.IsMatch(trimmed, @"^\d{1,3}(?:\.\d{3})+$")
            ? trimmed.Replace(".", "", StringComparison.Ordinal)
            : trimmed;
        return digits.All(char.IsAsciiDigit) &&
               long.TryParse(digits, NumberStyles.None, CultureInfo.InvariantCulture, out var amount) &&
               amount <= MaxAmountVnd
            ? amount
            : throw new ToolArgumentException($"Số tiền trong {name} chỉ được gồm chữ số, đơn vị đồng.");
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
