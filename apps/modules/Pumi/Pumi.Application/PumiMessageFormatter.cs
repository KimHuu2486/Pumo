// Purpose: Format authoritative Vietnamese Pumi assistant messages directly from typed backend payloads.
using System.Globalization;
using System.Text;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

internal static class PumiMessageFormatter
{
    internal static PumiNamedOption ToSourceOption(WalletSummary w) =>
        new(w.Id, w.Name, "source", w.ConfirmedBalanceVnd ?? w.BalanceVnd, w.AwaitingReconciliation);

    internal static PumiNamedOption ToManualSourceOption(WalletSummary w) =>
        new(w.Id, w.Name, "source", w.BalanceVnd);

    internal static PumiNamedOption ToPurposeOption(PurposeSummary p) =>
        new(p.Id, p.Name, "purpose");

    internal static PumiNamedOption ToGoalOption(GoalSummary g) =>
        new(g.Id, g.Name, "goal", g.SavedVnd);
    internal static string SanitizeClarifyReason(string? reason, string fallback) =>
        !string.IsNullOrWhiteSpace(reason) && reason.Any(c => c > 127)
            ? reason.Trim()
            : fallback;

    internal static PumiAssistantResponse BuildClarifyResponse(
        string reason,
        IReadOnlyList<string> missingFields,
        IReadOnlyList<PumiNamedOption> wallets,
        IReadOnlyList<PumiNamedOption> purposes,
        IReadOnlyList<PumiNamedOption> goals) =>
        new(
            "clarify",
            reason,
            0,
            Clarify: new PumiClarifyPayload(reason, missingFields, wallets, purposes, goals));

    internal static string BuildDraftMessage(
        DraftSummary draft,
        IReadOnlyList<PumiNamedOption>? candidateSources,
        bool savedSourceUnavailable = false)
    {
        if (savedSourceUnavailable)
        {
            return "Các lựa chọn ví nguồn trước đó không còn khả dụng. Vui lòng chủ động chọn ví nguồn khác và kiểm tra lại thông tin trước khi xác nhận ghi sổ.";
        }

        if (candidateSources is { Count: > 1 })
        {
            return "Có nhiều ví nguồn phù hợp. Hãy chọn ví nguồn và kiểm tra lại thông tin trước khi xác nhận ghi sổ.";
        }

        if (draft.MissingFields is { Count: > 0 })
        {
            return $"Pumi chưa nhận đủ {string.Join(", ", draft.MissingFields)}. Hãy bổ sung và kiểm tra trước khi xác nhận, hoặc hủy nháp.";
        }

        return "Kiểm tra thông tin giao dịch nháp trước khi xác nhận ghi sổ.";
    }

    internal static PumiAssistantResponse NormalizeResponseFromTypedPayload(PumiAssistantResponse response) =>
        response.Kind switch
        {
            "answer" when response.Answer is { } answer =>
                response with { Message = BuildAnswerMessageFromPayload(answer) },
            "compare" when response.Compare is { } compare =>
                response with { Message = BuildComparisonMessage(compare) },
            "suggestion" when response.Suggestion is { } suggestion =>
                response with { Message = BuildSuggestionMessage(suggestion) },
            _ => response
        };

    internal static string BuildBalanceAnswerMessage(PumiAnswerPayload payload)
    {
        if (payload.Wallets.Count == 0)
        {
            return payload.UnknownReason ?? "Chưa có dữ liệu ví để hiển thị.";
        }

        var parts = payload.Wallets.Select(w =>
        {
            if (w.WalletKind == "purpose")
            {
                return w.IsUnknown
                    ? $"{w.Name}: {w.StatusNote}"
                    : $"{w.Name} ({w.StatusNote}): thực cấp {FormatVnd(w.AllocatedVnd ?? 0)}, đã chi {FormatVnd(w.SpentVnd ?? 0)}, còn lại {FormatVnd(w.RemainingVnd ?? 0)}.";
            }

            if (w.IsUnknown)
            {
                return $"{w.Name}: chưa xác nhận số dư ({w.StatusNote}).";
            }

            var timeNote = w.AsOf.HasValue ? $" (cập nhật lúc {FormatVietnamTime(w.AsOf.Value)})" : "";
            return $"{w.Name}: {FormatVnd(w.BalanceVnd ?? 0)}{timeNote}.";
        });

        var result = payload.Wallets.Count == 1 ? parts.Single() : "• " + string.Join("\n• ", parts);
        if (payload.HasUnknownData && payload.UnknownReason is not null && !result.Contains(payload.UnknownReason, StringComparison.Ordinal))
        {
            result = $"{result}\n\n{payload.UnknownReason}";
        }

        var daily = BuildDailyAmounts(payload);
        return daily.Length == 0
            ? AppendForecasts(result, payload.Forecasts)
            : AppendForecasts($"{daily}\n\n{result}", payload.Forecasts, includeSafeDaily: false);
    }

    /// <summary>Answers "how much per day" directly for each purpose with confirmed figures.</summary>
    private static string BuildDailyAmounts(PumiAnswerPayload payload)
    {
        if (payload.DailyDaysRemaining is not { } days || payload.EndOnInclusive is not { } end)
        {
            return "";
        }

        return string.Join("\n", payload.Wallets
            .Where(w => w is { WalletKind: "purpose", IsUnknown: false, RemainingVnd: not null })
            .Select(w => Math.Min(w.RemainingVnd!.Value, (w.AllocatedVnd ?? 0) - (w.SpentVnd ?? 0)) switch
            {
                < 0 and var over => $"{w.Name} đã vượt ngân sách {FormatVnd(-over)}, không còn tiền để chia cho các ngày còn lại.",
                0 when w.AllocatedVnd is null or 0 => $"{w.Name} chưa được cấp ngân sách trong kỳ này.",
                0 => $"{w.Name} đã dùng hết ngân sách kỳ này.",
                var left when days == 0 => $"Hôm nay là ngày cuối kỳ, {w.Name} còn {FormatVnd(left)}.",
                var left => FormattableString.Invariant(
                    $"Từ mai đến hết kỳ ({end:dd/MM}) còn {days} ngày, {w.Name} còn {FormatVnd(left)}, tức khoảng {FormatVnd(left / days)} mỗi ngày.")
            }));
    }

    internal static string BuildCashflowAnswerMessage(PumiAnswerPayload payload)
    {
        var rangeLabel = $"{payload.StartOn:dd/MM/yyyy}–{payload.EndOnInclusive:dd/MM/yyyy}";
        var hasEntries = (payload.TotalIncomeVnd ?? 0) > 0 ||
                         (payload.TotalExpenseVnd ?? 0) > 0 ||
                         payload.UnclassifiedExpenseVnd > 0 ||
                         payload.GoalExpenseVnd > 0;
        if (!hasEntries && !payload.HasUnknownData)
        {
            return $"{payload.ScopeLabel} ({rangeLabel}): Không phát sinh giao dịch trong phạm vi đã chọn.";
        }

        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture,
            $"{payload.ScopeLabel} ({rangeLabel})\n• Tổng thu {FormatVnd(payload.TotalIncomeVnd ?? 0)}\n• Tổng chi {FormatVnd(payload.TotalExpenseVnd ?? 0)}\n\nĐã loại chuyển nội bộ.");
        if (payload.UnclassifiedExpenseVnd > 0 || payload.GoalExpenseVnd > 0)
        {
            sb.Append(CultureInfo.InvariantCulture,
                $"\nTrong đó chi chưa phân loại {FormatVnd(payload.UnclassifiedExpenseVnd)}, chi bằng tiền mục tiêu {FormatVnd(payload.GoalExpenseVnd)}.");
        }

        if (payload.HasUnknownData && payload.UnknownReason is not null)
        {
            sb.Append("\n\n").Append(payload.UnknownReason);
        }

        return sb.ToString();
    }

    internal static string BuildComparisonMessage(PumiComparePayload payload)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture,
            $"Phạm vi: {payload.ScopeLabel}, đã loại chuyển nội bộ.\n• Kỳ đầu ({payload.FirstFrom:dd/MM/yyyy}–{payload.FirstTo:dd/MM/yyyy}) chi {FormatVnd(payload.FirstExpenseVnd)}\n• Kỳ sau ({payload.SecondFrom:dd/MM/yyyy}–{payload.SecondTo:dd/MM/yyyy}) chi {FormatVnd(payload.SecondExpenseVnd)}\n\nChênh lệch {(payload.DifferenceVnd > 0 ? "+" : "")}{FormatVnd(payload.DifferenceVnd)}. ");
        sb.Append(payload.BaseIsZero
            ? "Kỳ gốc bằng 0 nên chỉ nêu chênh lệch bằng tiền, không tính tỷ lệ phần trăm."
            : string.Create(CultureInfo.InvariantCulture, $"Biến động {payload.ChangePercent:0.0}%."));

        if (payload.Contributions.Count > 0)
        {
            var top = string.Join("\n• ", payload.Contributions.Take(3).Select(c => $"{c.Name}: {(c.DeltaVnd > 0 ? "+" : "")}{FormatVnd(c.DeltaVnd)}"));
            sb.Append(CultureInfo.InvariantCulture, $"\nCác khoản đóng góp chính\n• {top}");
        }

        if (payload.UnclassifiedExpenseVnd > 0 || payload.GoalExpenseVnd > 0)
        {
            sb.Append(CultureInfo.InvariantCulture, $"\nLưu ý gồm chi chưa phân loại ({FormatVnd(payload.UnclassifiedExpenseVnd)}) và chi bằng tiền mục tiêu ({FormatVnd(payload.GoalExpenseVnd)}).");
        }

        if (payload.HasIncompleteData && payload.IncompleteReason is not null)
        {
            sb.Append("\n").Append(payload.IncompleteReason);
        }

        return sb.ToString().Trim();
    }

    internal static string BuildSuggestionMessage(PumiSuggestionPayload payload)
    {
        if (!payload.CanApply)
        {
            return AppendForecasts(payload.Basis, payload.Forecasts);
        }

        var source = payload.FromPurposeId.HasValue
            ? $"từ phần chưa chi của {payload.FromPurposeName}"
            : "từ tiền chưa phân bổ";
        var message = $"Gợi ý điều chỉnh {FormatVnd(payload.SuggestedAmountVnd ?? 0)} {source} sang {payload.TargetPurposeName}.\n\nCăn cứ: {payload.Basis}\n\nMở Phân bổ để kiểm tra và xác nhận.";
        return AppendForecasts(message, payload.Forecasts);
    }

    private static string AppendForecasts(
        string message, IReadOnlyList<PumiPurposeForecast>? forecasts, bool includeSafeDaily = true)
    {
        if (forecasts is not { Count: > 0 })
        {
            return message;
        }

        var sb = new StringBuilder(message);
        foreach (var insight in BuildInsights(forecasts, includeSafeDaily))
        {
            sb.Append("\n\n").Append(insight.Message);
        }

        return sb.ToString();
    }

    /// <summary>Shares the warning order, limit and wording between chat and the insights strip.</summary>
    internal static IEnumerable<PumiInsight> BuildInsights(
        IReadOnlyList<PumiPurposeForecast> forecasts, bool includeSafeDaily = true)
    {
        var warnings = forecasts
            .Where(f => f.Status != "on-track")
            .OrderBy(f => f.Status switch
            {
                "exceeded" => 0,
                "exhausted" => 1,
                "overspend" => 2,
                "runway-low" => 3,
                _ => 4
            })
            .ThenBy(f => f.Name, StringComparer.Ordinal)
            .Take(3);

        foreach (var f in warnings)
        {
            var warning = f.Status switch
            {
                "exceeded" when f.ProjectedOverspendVnd is { } excess =>
                    $"{f.Name} đã vượt ngân sách {FormatVnd(excess)}.",
                "exhausted" => $"{f.Name} đã dùng hết ngân sách kỳ này.",
                "overspend" when f.ExceedOn is { } date && f.ProjectedOverspendVnd is { } projected =>
                    FormattableString.Invariant($"Theo nhịp chi hiện tại, {f.Name} có khả năng vượt ngân sách từ khoảng ngày {date:dd/MM/yyyy}, đến cuối kỳ vượt khoảng {FormatVnd(projected)}."),
                "runway-low" when f.RunwayDays is { } days =>
                    FormattableString.Invariant($"Theo mức chi 14 ngày gần đây, {f.Name} còn đủ khoảng {days} ngày, trong khi kỳ này còn {f.DaysRemaining} ngày."),
                _ => null
            };
            if (warning is null)
            {
                continue;
            }

            if (includeSafeDaily && f.SafeDailySpendVnd is { } safe)
            {
                warning += $" Để đủ đến cuối kỳ, nên chi tối đa khoảng {FormatVnd(safe)} mỗi ngày.";
            }

            yield return new PumiInsight(f.PurposeId, f.Status, warning, f);
        }
    }

    internal static string FormatVnd(long value) =>
        string.Format(CultureInfo.GetCultureInfo("vi-VN"), "{0:N0} ₫", value);

    internal static string FormatVietnamTime(DateTimeOffset value) =>
        value.ToOffset(BusinessCalendar.Offset).ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture);

    private static string BuildAnswerMessageFromPayload(PumiAnswerPayload payload) =>
        payload.TotalIncomeVnd.HasValue || payload.TotalExpenseVnd.HasValue
            ? BuildCashflowAnswerMessage(payload)
            : BuildBalanceAnswerMessage(payload);
}
