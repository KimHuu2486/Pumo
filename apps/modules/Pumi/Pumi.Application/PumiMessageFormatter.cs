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

        var result = string.Join(" ", parts);
        if (payload.HasUnknownData && payload.UnknownReason is not null && !result.Contains(payload.UnknownReason, StringComparison.Ordinal))
        {
            result = $"{result} {payload.UnknownReason}";
        }

        return result;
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
            $"{payload.ScopeLabel} ({rangeLabel}): Tổng thu {FormatVnd(payload.TotalIncomeVnd ?? 0)}, tổng chi {FormatVnd(payload.TotalExpenseVnd ?? 0)} (đã loại chuyển nội bộ).");
        if (payload.UnclassifiedExpenseVnd > 0 || payload.GoalExpenseVnd > 0)
        {
            sb.Append(CultureInfo.InvariantCulture,
                $" Trong đó chi chưa phân loại {FormatVnd(payload.UnclassifiedExpenseVnd)}, chi bằng tiền mục tiêu {FormatVnd(payload.GoalExpenseVnd)}.");
        }

        if (payload.HasUnknownData && payload.UnknownReason is not null)
        {
            sb.Append(' ').Append(payload.UnknownReason);
        }

        return sb.ToString();
    }

    internal static string BuildComparisonMessage(PumiComparePayload payload)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture,
            $"So sánh trên cùng phạm vi ({payload.ScopeLabel}, đã loại chuyển nội bộ): Kỳ đầu ({payload.FirstFrom:dd/MM/yyyy}–{payload.FirstTo:dd/MM/yyyy}) chi {FormatVnd(payload.FirstExpenseVnd)}; kỳ sau ({payload.SecondFrom:dd/MM/yyyy}–{payload.SecondTo:dd/MM/yyyy}) chi {FormatVnd(payload.SecondExpenseVnd)}; chênh lệch {(payload.DifferenceVnd > 0 ? "+" : "")}{FormatVnd(payload.DifferenceVnd)}. ");
        sb.Append(payload.BaseIsZero
            ? "Kỳ gốc bằng 0 nên chỉ nêu chênh lệch bằng tiền, không tính tỷ lệ phần trăm. "
            : string.Create(CultureInfo.InvariantCulture, $"Biến động {payload.ChangePercent:0.0}%. "));

        if (payload.Contributions.Count > 0)
        {
            var top = string.Join("; ", payload.Contributions.Take(3).Select(c => $"{c.Name}: {(c.DeltaVnd > 0 ? "+" : "")}{FormatVnd(c.DeltaVnd)}"));
            sb.Append(CultureInfo.InvariantCulture, $"Các khoản đóng góp chính: {top}. ");
        }

        if (payload.UnclassifiedExpenseVnd > 0 || payload.GoalExpenseVnd > 0)
        {
            sb.Append(CultureInfo.InvariantCulture, $"Lưu ý gồm chi chưa phân loại ({FormatVnd(payload.UnclassifiedExpenseVnd)}) và chi bằng tiền mục tiêu ({FormatVnd(payload.GoalExpenseVnd)}). ");
        }

        if (payload.HasIncompleteData && payload.IncompleteReason is not null)
        {
            sb.Append(payload.IncompleteReason);
        }

        return sb.ToString().Trim();
    }

    internal static string BuildSuggestionMessage(PumiSuggestionPayload payload)
    {
        if (!payload.CanApply)
        {
            return payload.Basis;
        }

        var source = payload.FromPurposeId.HasValue
            ? $"từ phần chưa chi của {payload.FromPurposeName}"
            : "từ tiền chưa phân bổ";
        return $"Gợi ý điều chỉnh {FormatVnd(payload.SuggestedAmountVnd ?? 0)} {source} sang {payload.TargetPurposeName}. Căn cứ: {payload.Basis} Mở Phân bổ để kiểm tra và xác nhận.";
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
