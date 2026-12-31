// Purpose: Present private Pumi replies as plain text for Zalo and Telegram.
using System.Text;

namespace Pumo.Pumi;

public static class BotReplyFormatter
{
    internal const int ZaloLimit = 1800;
    internal const int TelegramLimit = 4000;
    internal const int InlineWalletLimit = 6;

    internal static string Help(string channel) =>
        "Nhắn Pumi\n• Chi ăn sáng 30k\n• Ví tiền mặt còn bao nhiêu?\n\n" +
        "Lệnh nhanh\n/sodu · Số dư các ví\n/ngansach · Ngân sách kỳ này\n\n" +
        $"/luot · Lượt dùng hôm nay\n/moi · Hội thoại mới\n/ngat · Ngắt kết nối {channel}";

    /// <summary>Keep the action visible even when the note or wallet list is long.</summary>
    public static string FormatDraftPrompt(DraftSummary draft, string? fallbackMessage = null, bool inlineButtons = false)
    {
        var sb = new StringBuilder("📝 Bản nháp · Chưa ghi sổ\n");
        AppendTransaction(sb, draft);
        if (draft.AmountVnd is null or <= 0 || !draft.IsExpense.HasValue)
        {
            if (!string.IsNullOrWhiteSpace(fallbackMessage)) sb.Append('\n').Append(fallbackMessage.Trim());
            return WithFooter(sb.ToString(), inlineButtons
                ? "Mở Pumo để bổ sung thông tin hoặc bấm Hủy."
                : "Mở Pumo để bổ sung thông tin hoặc nhắn “hủy”.", ZaloLimit);
        }

        var wallets = draft.CandidateSourceWallets ?? [];
        var selected = draft.SourceWalletId is Guid id
            ? wallets.FirstOrDefault(w => w.Id == id)
            : wallets.Count == 1 ? wallets[0] : null;
        if (selected is not null) sb.Append("\nVí: ").Append(SingleLine(selected.Name));

        if (draft.SourceWalletId is null && wallets.Count == 0)
        {
            return WithFooter(sb.ToString(), "Chưa có ví nguồn phù hợp. Mở Pumo để chọn ví hoặc nhắn “hủy”.", ZaloLimit);
        }

        if (draft.SourceWalletId is null && wallets.Count > 1)
        {
            if (inlineButtons && wallets.Count <= InlineWalletLimit)
            {
                return WithFooter(sb.ToString(), "Chọn ví bên dưới để lưu hoặc bấm Hủy.", ZaloLimit);
            }
            sb.Append("\n\nChọn ví nguồn");
            for (var i = 0; i < Math.Min(wallets.Count, 10); i++)
            {
                sb.Append($"\n{i + 1}. ").Append(SingleLine(wallets[i].Name));
            }
            if (wallets.Count > 10) sb.Append($"\nCòn {wallets.Count - 10} ví khác trên Pumo.");
            return WithFooter(sb.ToString(), "Nhắn “ok 1” để lưu vào ví số 1, đổi số để chọn ví khác. Nhắn “hủy” để bỏ qua.", ZaloLimit);
        }

        return WithFooter(sb.ToString(), inlineButtons
            ? "Bấm Lưu giao dịch hoặc Hủy bên dưới."
            : "Nhắn “ok” để lưu hoặc “hủy” để bỏ qua.", ZaloLimit);
    }

    /// <summary>Keep the complete assistant narrative, including multi-tool answers. Use typed data only as a fallback.</summary>
    public static string FormatAssistantReply(PumiAssistantResponse response, bool telegram = false)
    {
        var text = response.Message?.Trim();
        if (string.IsNullOrWhiteSpace(text))
        {
            text = PumiMessageFormatter.NormalizeResponseFromTypedPayload(response).Message;
        }
        if (string.IsNullOrWhiteSpace(text)) text = "Pumi chưa có câu trả lời phù hợp.";
        return WithFooter(text, $"Hôm nay · {response.UsageToday}/{DraftService.DailyQuota} lượt Pumi", telegram ? TelegramLimit : ZaloLimit);
    }

    /// <summary>Show the booked amount first and identify the wallet that actually received the entry.</summary>
    public static string FormatSavedConfirmation(DraftSummary draft, string? walletName)
    {
        var sb = new StringBuilder("✅ Đã lưu giao dịch\n");
        AppendTransaction(sb, draft);
        if (!string.IsNullOrWhiteSpace(walletName)) sb.Append("\nVí: ").Append(SingleLine(walletName));
        return Truncate(sb.ToString());
    }

    private static void AppendTransaction(StringBuilder sb, DraftSummary draft)
    {
        var kind = draft.IsExpense switch { true => "Chi", false => "Thu", null => "Giao dịch" };
        sb.Append(kind).Append(" · ").Append(draft.AmountVnd is > 0
            ? PumiMessageFormatter.FormatVnd(draft.AmountVnd.Value)
            : "Chưa rõ số tiền");
        if (!string.IsNullOrWhiteSpace(draft.Note)) sb.Append("\nGhi chú: ").Append(SingleLine(draft.Note));
        if (draft.OccurredDate.HasValue) sb.Append($"\nNgày: {draft.OccurredDate.Value:dd/MM/yyyy}");
    }

    internal static string SingleLine(string value) => Truncate(value.Trim().ReplaceLineEndings(" "), 120);

    private static string WithFooter(string body, string footer, int limit) =>
        $"{Truncate(body, limit - footer.Length - 2)}\n\n{footer}";

    internal static string Truncate(string text, int limit = ZaloLimit)
    {
        if (text.Length <= limit) return text;
        var end = limit - 1;
        if (char.IsHighSurrogate(text[end - 1])) end--;
        return string.Concat(text.AsSpan(0, end), "…");
    }
}
