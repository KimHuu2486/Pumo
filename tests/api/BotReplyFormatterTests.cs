// Purpose: Check shared chat layout and platform-specific confirmation guidance.
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class BotReplyFormatterTests
{
    [Fact]
    public void Answer_preserves_context_without_repeating_wallets_or_disclosing_unknown_balances()
    {
        var answer = new PumiAnswerPayload("Ví", null, null, null, null, null, 0, 0, true, "Chờ đối soát.",
            [new(Guid.NewGuid(), "Tiền mặt", "source", 500_000, null, null, null, null, false, null),
             new(Guid.NewGuid(), "Thẻ", "source", 800_000, null, null, null, null, true, "Chờ đối soát.")]);
        var response = new PumiAssistantResponse("answer", "Tiền mặt: 500.000 ₫.\nThẻ đang chờ đối soát.", 3, Answer: answer);
        Assert.Equal(response.Message + "\n\nHôm nay · 3/15 lượt Pumi", BotReplyFormatter.FormatAssistantReply(response));
        var fallback = BotReplyFormatter.FormatAssistantReply(response with { Message = "" });
        Assert.Contains("• Tiền mặt: 500.000 ₫.\n• Thẻ", fallback);
        Assert.DoesNotContain("800.000", fallback);
    }

    [Fact]
    public void Separate_cashflow_rows_and_keep_quota_after_truncation()
    {
        var day = new DateOnly(2026, 12, 31);
        var answer = new PumiAnswerPayload("Tất cả ví", null, day, day, 900_000, 30_000, 0, 0, false, null, []);
        var response = new PumiAssistantResponse("answer", "", 2, Answer: answer);
        Assert.Contains("\n• Tổng thu 900.000 ₫\n• Tổng chi 30.000 ₫", BotReplyFormatter.FormatAssistantReply(response));
        var longReply = response with { Message = string.Concat(Enumerable.Repeat("😄", 1100)) };
        var text = BotReplyFormatter.FormatAssistantReply(longReply);
        Assert.True(text.Length <= 1800);
        Assert.EndsWith("…\n\nHôm nay · 2/15 lượt Pumi", text);
        Assert.DoesNotContain("�", System.Text.Encoding.UTF8.GetString(System.Text.Encoding.UTF8.GetBytes(text)));
        Assert.DoesNotContain("…", BotReplyFormatter.FormatAssistantReply(longReply, telegram: true));
    }

    [Fact]
    public void Draft_keeps_action_separate_from_notes_and_matches_the_keyboard()
    {
        var draft = new DraftSummary(Guid.NewGuid(), 30_000, true, false, null,
            Note: "Ăn sáng\n" + new string('a', 1900),
            CandidateSourceWallets: [new(Guid.NewGuid(), "Tiền mặt", "source"), new(Guid.NewGuid(), "Thẻ", "source")]);
        var zalo = BotReplyFormatter.FormatDraftPrompt(draft);
        Assert.Contains("Chi · 30.000 ₫\nGhi chú: Ăn sáng ", zalo);
        Assert.Contains("\n1. Tiền mặt\n2. Thẻ\n\nNhắn “ok 1”", zalo);
        var telegram = BotReplyFormatter.FormatDraftPrompt(draft, inlineButtons: true);
        Assert.Contains("Chọn ví bên dưới", telegram);
        Assert.DoesNotContain("ok 1", telegram);
        Assert.DoesNotContain("để lưu", BotReplyFormatter.FormatDraftPrompt(draft with { AmountVnd = 0 }, inlineButtons: true));
        Assert.Contains("Chưa có ví nguồn", BotReplyFormatter.FormatDraftPrompt(draft with { CandidateSourceWallets = [] }));
    }
}
