// Purpose: Coordinate Telegram Pumi Bot account pairing, deep links, inline confirmations, webhook idempotency and assistant Q&A.
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>Exception thrown when Telegram Pumi Bot endpoints are called while the bot integration is not configured.</summary>
public sealed class TelegramBotUnavailableException(string message = "Trợ lý Pumi trên Telegram chưa được cấu hình.") : Exception(message);

/// <summary>One inline keyboard button sent with a Telegram Bot reply.</summary>
public sealed record TelegramInlineButton(string Text, string CallbackData);

/// <summary>Normalized incoming text message or inline button callback extracted from a Telegram Bot API update.</summary>
public sealed record TelegramBotIncomingUpdate(
    string? DedupKey,
    string ChatId,
    string ChatType,
    string SenderId,
    string? SenderName,
    string? Text,
    string? CallbackQueryId = null,
    string? CallbackData = null);

/// <summary>Outbound client and webhook signature verifier for the Telegram Bot API.</summary>
public interface ITelegramBotClient
{
    /// <summary>True when both bot token and webhook secret are configured.</summary>
    bool IsConfigured { get; }

    /// <summary>Optional public bot username displayed in pairing links and instructions.</summary>
    string? BotUsername { get; }

    /// <summary>Performs constant-time verification of the <c>X-Telegram-Bot-Api-Secret-Token</c> header.</summary>
    bool VerifyWebhookSecret(string? providedSecret);

    /// <summary>Sends a plain-text reply with optional inline keyboard buttons to the specified Telegram chat.</summary>
    Task SendMessageAsync(
        string chatId,
        string text,
        IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? inlineKeyboard = null,
        CancellationToken ct = default);

    /// <summary>Acknowledges an inline keyboard button press so Telegram stops showing the loading spinner.</summary>
    Task AnswerCallbackQueryAsync(string callbackQueryId, string? text = null, CancellationToken ct = default);
}

/// <summary>Persistence port for Telegram Pumi Bot account links, pairing codes and processed update IDs.</summary>
public interface ITelegramBotStore : IBotDeliveryStore
{
    Task<TelegramBotLink?> FindLinkByUserAsync(Guid userId, CancellationToken ct);
    Task<TelegramBotLink?> FindLinkByChatAsync(string chatId, CancellationToken ct);
    Task<TelegramBotLink?> FindLinkByTelegramUserAsync(string telegramUserId, CancellationToken ct);
    Task UpsertLinkAsync(TelegramBotLink link, CancellationToken ct);
    Task<bool> UpdateConversationAsync(TelegramBotLink link, Guid nextConversation, CancellationToken ct);
    Task<bool> ConsumeCodeAsync(Guid userId, string hash, DateTimeOffset now, CancellationToken ct);
    Task DeleteLinkAsync(Guid userId, CancellationToken ct);
    Task UpsertLinkCodeAsync(TelegramBotLinkCode code, CancellationToken ct);
    Task<TelegramBotLinkCode?> FindLinkCodeByHashAsync(string codeHash, CancellationToken ct);
    Task DeleteLinkCodeAsync(Guid userId, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}

/// <summary>Application service powering Telegram Pumi Bot pairing, inline draft confirmation and Q&amp;A via existing Pumi workflows.</summary>
public sealed partial class PumiTelegramBotService(
    IUnitOfWork unitOfWork,
    ITelegramBotStore store,
    PumiAssistantService assistant,
    DraftWorkflow draftWorkflow,
    DraftService drafts,
    TimeProvider clock,
    ITelegramBotClient? botClient = null,
    ILedgerQueryFacade? ledger = null,
    IPlanningQueryFacade? planning = null)
{
    private const int MaxInlineWalletButtons = 6;

    private const string UnlinkedGuidance =
        "Bạn chưa kết nối tài khoản Pumo.\nMở Pumo → Cài đặt → Trợ lý Pumi trên Telegram → Tạo mã kết nối, rồi bấm nút mở Telegram hoặc gửi /start <MÃ> vào đây.";

    private const string LinkedHelp =
        "Bạn có thể nhắn tự nhiên với Pumi, ví dụ:\n• Chi ăn sáng 30k\n• Chi đổ xăng 50k\n• Ví tiền mặt còn bao nhiêu?\n\nLệnh nhanh:\n• /sodu — xem nhanh số dư ví nguồn\n• /ngansach — xem ngân sách tháng này\n• /moi — bắt đầu hội thoại mới\n• /luot — xem lượt dùng hôm nay\n• /ngat — ngắt kết nối Telegram";

    /// <summary>Returns the authenticated user's Telegram Pumi Bot pairing status.</summary>
    public async Task<TelegramBotStatusResponse> GetStatusAsync(Guid userId, CancellationToken ct = default)
    {
        if (botClient?.IsConfigured != true)
        {
            return new TelegramBotStatusResponse(false, false);
        }

        var link = await store.FindLinkByUserAsync(userId, ct);
        return link is null
            ? new TelegramBotStatusResponse(true, false, botClient.BotUsername)
            : new TelegramBotStatusResponse(
                true,
                true,
                botClient.BotUsername,
                link.DisplayName,
                link.LinkedAt,
                link.LastInteractionAt,
                link.AlertsEnabled);
    }

    /// <summary>Updates whether proactive Pumo alerts are delivered to the user's linked Telegram chat.</summary>
    public async Task<TelegramBotStatusResponse> SetAlertsEnabledAsync(Guid userId, bool enabled, CancellationToken ct = default)
    {
        if (botClient?.IsConfigured != true)
        {
            throw new TelegramBotUnavailableException();
        }

        TelegramBotLink? updated = null;
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var link = await store.FindLinkByUserAsync(userId, token)
                ?? throw new KeyNotFoundException("Bạn chưa kết nối tài khoản Telegram.");
            link.AlertsEnabled = enabled;
            await store.UpsertLinkAsync(link, token);
            await store.SaveChangesAsync(token);
            updated = link;
        }, ct: ct);

        return new TelegramBotStatusResponse(
            true,
            true,
            botClient.BotUsername,
            updated!.DisplayName,
            updated.LinkedAt,
            updated.LastInteractionAt,
            updated.AlertsEnabled);
    }

    /// <summary>Generates a single-use 10-minute pairing code and Telegram deep link for the authenticated user.</summary>
    public async Task<TelegramBotLinkCodeResponse> CreateLinkCodeAsync(Guid userId, CancellationToken ct = default)
    {
        if (botClient?.IsConfigured != true)
        {
            throw new TelegramBotUnavailableException();
        }

        var now = clock.GetUtcNow();
        var code = TelegramBotLinkCodeGenerator.GenerateCode();
        var hash = TelegramBotLinkCodeGenerator.HashCode(code);
        var expiresAt = now.Add(TelegramBotLinkCodeGenerator.DefaultLifetime);
        var username = botClient.BotUsername?.Trim().TrimStart('@');
        var deepLink = string.IsNullOrWhiteSpace(username) ? null : $"https://t.me/{Uri.EscapeDataString(username)}?start={code}";

        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            await store.UpsertLinkCodeAsync(new TelegramBotLinkCode
            {
                UserId = userId,
                CodeHash = hash,
                ExpiresAt = expiresAt,
                CreatedAt = now
            }, token);
            await store.SaveChangesAsync(token);
        }, ct: ct);

        return new TelegramBotLinkCodeResponse(code, expiresAt, botClient.BotUsername, $"/start {code}", deepLink);
    }

    /// <summary>Removes any Telegram Pumi Bot pairing and pending pairing code for the authenticated user.</summary>
    public Task UnlinkAsync(Guid userId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            await store.DeleteLinkAsync(userId, token);
            await store.DeleteLinkCodeAsync(userId, token);
            await store.SaveChangesAsync(token);
        }, ct: ct);

    /// <summary>Processes one incoming private Telegram message or inline button callback idempotently.</summary>
    public async Task HandleWebhookUpdateAsync(TelegramBotIncomingUpdate incoming, CancellationToken ct = default, Action<int>? onRejected = null)
    {
        if (botClient?.IsConfigured != true || string.IsNullOrWhiteSpace(incoming.ChatId))
        {
            return;
        }

        // Only handle private 1-1 chats so group conversations are never spammed unexpectedly.
        if (!string.IsNullOrWhiteSpace(incoming.ChatType) &&
            !string.Equals(incoming.ChatType, "private", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        await BotDelivery.RunAsync(store, incoming.DedupKey, incoming.ChatId, clock,
            async token =>
            {
                var link = await store.FindLinkByChatAsync(incoming.ChatId, token);
                return (link?.UserId, link?.LinkedAt);
            },
            async () =>
            {
                if (!string.IsNullOrWhiteSpace(incoming.CallbackData))
                    return await HandleCallbackQueryAsync(incoming, ct);
                if (string.IsNullOrWhiteSpace(incoming.Text)) return new BotReply(null);
                var (text, keyboard) = await BuildReplyAsync(incoming, ct);
                return new BotReply(text, keyboard, PairingCommand: IsPairingCommand(incoming.Text));
            },
            async reply =>
            {
                if (reply.Toast is not null && !string.IsNullOrWhiteSpace(incoming.CallbackQueryId))
                    await botClient.AnswerCallbackQueryAsync(incoming.CallbackQueryId, reply.Toast, ct);
                if (!string.IsNullOrWhiteSpace(reply.Text))
                    await botClient.SendMessageAsync(incoming.ChatId, reply.Text, reply.Keyboard, ct);
            }, ct, onRejected);
    }

    private static bool IsPairingCommand(string text) =>
        LinkCommandPattern().IsMatch(text.Trim()) || NormalizeSlashCommand(text.Trim().ToLowerInvariant()) is "/ngat" or "/unlink";

    private async Task<BotReply> HandleCallbackQueryAsync(TelegramBotIncomingUpdate incoming, CancellationToken ct)
    {
        var link = await store.FindLinkByChatAsync(incoming.ChatId, ct);
        if (link is null)
            return new BotReply(UnlinkedGuidance, Toast: "Bạn chưa kết nối tài khoản Pumo.");

        var match = CallbackDataPattern().Match(incoming.CallbackData!.Trim());
        if (!match.Success || !Guid.TryParse(match.Groups["draftId"].Value, out var draftId))
        {
            return new BotReply(null, Toast: "Thao tác không hợp lệ.");
        }

        var action = match.Groups["action"].Value.ToLowerInvariant();
        if (action == "cancel")
        {
            var reply = await HandleCancelDraftAsync(link, draftId, ct);
            return new BotReply(reply, Toast: "Đã hủy bản nháp.");
        }

        int? walletIndex = null;
        if (match.Groups["idx"].Success &&
            int.TryParse(match.Groups["idx"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) &&
            parsed is >= 1 and <= 20)
        {
            walletIndex = parsed;
        }

        var (confirmReply, confirmKeyboard, toast) = await HandleConfirmDraftAsync(link, draftId, walletIndex, ct);
        return new BotReply(confirmReply, confirmKeyboard, toast);
    }

    private async Task<(string Reply, IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? Keyboard)> BuildReplyAsync(
        TelegramBotIncomingUpdate incoming,
        CancellationToken ct)
    {
        var text = incoming.Text!.Trim();
        var lower = text.ToLowerInvariant();
        var command = NormalizeSlashCommand(lower);

        var linkMatch = LinkCommandPattern().Match(text);
        if (linkMatch.Success)
        {
            return (await HandleLinkCommandAsync(incoming, linkMatch.Groups["code"].Value, ct), null);
        }

        var link = await store.FindLinkByChatAsync(incoming.ChatId, ct);

        if (command is "/start" or "/help" || lower is "trợ giúp" or "tro giup")
        {
            return (link is null ? UnlinkedGuidance : LinkedHelp, null);
        }

        if (link is null)
        {
            return (UnlinkedGuidance, null);
        }

        if (command is "/ngat" or "/unlink")
        {
            await UnlinkAsync(link.UserId, ct);
            return ("Đã ngắt kết nối tài khoản Pumo khỏi Telegram. Mở Cài đặt trên Pumo để kết nối lại bất kỳ lúc nào.", null);
        }

        if (command is "/moi" or "/reset")
        {
            link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct, reset: true);
            return ("Đã bắt đầu cuộc trò chuyện mới với Pumi.", null);
        }

        if (command is "/luot" or "/quota")
        {
            var used = await drafts.CountTodayAsync(link.UserId, ct);
            return ($"Hôm nay bạn đã dùng {used}/{DraftService.DailyQuota} lượt Pumi.", null);
        }

        if (command == "/sodu")
        {
            return ledger is null
                ? await HandleAssistantQueryAsync(link, incoming with { Text = "Cho tôi xem nhanh số dư các ví nguồn hiện tại." }, ct)
                : (await HandleBalanceCommandAsync(link, ct), null);
        }

        if (command == "/ngansach")
        {
            return planning is null || ledger is null
                ? await HandleAssistantQueryAsync(link, incoming with { Text = "Cho tôi xem tình hình ngân sách tháng này." }, ct)
                : (await HandleBudgetCommandAsync(link, ct), null);
        }

        if (link.PendingDraftId is Guid pendingDraftId)
        {
            if (lower is "hủy" or "huy" or "cancel" or "bỏ" or "bo")
            {
                return (await HandleCancelDraftAsync(link, pendingDraftId, ct), null);
            }

            var confirmMatch = ConfirmCommandPattern().Match(text);
            if (confirmMatch.Success)
            {
                int? walletIndex = null;
                if (confirmMatch.Groups["idx"].Success &&
                    int.TryParse(confirmMatch.Groups["idx"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) &&
                    parsed is >= 1 and <= 20)
                {
                    walletIndex = parsed;
                }
                var (reply, keyboard, _) = await HandleConfirmDraftAsync(link, pendingDraftId, walletIndex, ct);
                return (reply, keyboard);
            }
        }

        return await HandleAssistantQueryAsync(link, incoming, ct);
    }

    private async Task<string> HandleLinkCommandAsync(TelegramBotIncomingUpdate incoming, string rawCode, CancellationToken ct)
    {
        var hash = TelegramBotLinkCodeGenerator.HashCode(rawCode);
        var now = clock.GetUtcNow();

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync($"telegram-bot:{incoming.ChatId}", AdvisoryLockNamespaces.IdentityLookup, token);

            var code = await store.FindLinkCodeByHashAsync(hash, token);
            if (code is null || code.ExpiresAt <= now)
            {
                return "Mã kết nối không hợp lệ hoặc đã hết hạn. Hãy tạo mã mới trong Cài đặt trên Pumo.";
            }

            await unitOfWork.AcquireOwnerLockAsync(code.UserId, AdvisoryLockNamespaces.Owner, token);

            var existingChat = await store.FindLinkByChatAsync(incoming.ChatId, token);
            if (existingChat is not null && existingChat.UserId != code.UserId)
            {
                return "Tài khoản Telegram này đang liên kết với một tài khoản Pumo khác. Hãy gửi /ngat trước khi đổi tài khoản.";
            }

            var senderId = string.IsNullOrWhiteSpace(incoming.SenderId) ? incoming.ChatId : incoming.SenderId.Trim();
            var existingUser = await store.FindLinkByTelegramUserAsync(senderId, token);
            if (existingUser is not null && existingUser.UserId != code.UserId)
            {
                return "Tài khoản Telegram này đang liên kết với một tài khoản Pumo khác. Hãy gửi /ngat trước khi đổi tài khoản.";
            }

            // Revalidate and consume exactly this unexpired code under the owner lock.
            if (!await store.ConsumeCodeAsync(code.UserId, hash, clock.GetUtcNow(), token))
                return "Mã kết nối không hợp lệ hoặc đã hết hạn. Hãy tạo mã mới trong Cài đặt trên Pumo.";

            var displayName = string.IsNullOrWhiteSpace(incoming.SenderName) ? null : incoming.SenderName.Trim();
            await store.UpsertLinkAsync(new TelegramBotLink
            {
                UserId = code.UserId,
                TelegramChatId = incoming.ChatId.Trim(),
                TelegramUserId = senderId,
                DisplayName = displayName,
                ConversationId = Guid.NewGuid(),
                PendingDraftId = null,
                LinkedAt = now,
                LastInteractionAt = now
            }, token);
            await store.SaveChangesAsync(token);

            return $"✅ Đã kết nối Pumo thành công!\n\n{LinkedHelp}";
        }, ct: ct);
    }

    private async Task<string> HandleCancelDraftAsync(TelegramBotLink link, Guid draftId, CancellationToken ct)
    {
        try
        {
            await draftWorkflow.CancelAsync(link.UserId, draftId, ct);
        }
        catch (DraftRuleException)
        {
            // Draft may already be cancelled or confirmed on web; clear the stale pointer cleanly.
        }

        if (link.PendingDraftId == draftId)
        {
            link.PendingDraftId = null;
        }
        link.LastInteractionAt = clock.GetUtcNow();
        await UpdateLinkAsync(link, ct);
        return "Đã hủy bản nháp giao dịch.";
    }

    private async Task<(string Reply, IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? Keyboard, string Toast)> HandleConfirmDraftAsync(
        TelegramBotLink link,
        Guid draftId,
        int? walletIndex,
        CancellationToken ct)
    {
        DraftSummary draft;
        try
        {
            draft = await assistant.ReadDraftAsync(link.UserId, draftId, ct);
        }
        catch (DraftRuleException)
        {
            if (link.PendingDraftId == draftId) link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct);
            return ("Không tìm thấy bản nháp cần lưu. Bạn hãy nhắn lại giao dịch nhé.", null, "Không tìm thấy bản nháp.");
        }

        if (draft.Cancelled || draft.TransactionId.HasValue)
        {
            if (link.PendingDraftId == draftId) link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct);
            var msg = draft.TransactionId.HasValue
                ? "Bản nháp này đã được lưu trước đó rồi."
                : "Bản nháp này đã bị hủy trước đó.";
            return (msg, null, msg);
        }

        if (!draft.AmountVnd.HasValue || draft.AmountVnd <= 0 || !draft.IsExpense.HasValue)
        {
            return ("Bản nháp chưa đủ số tiền hoặc loại thu/chi. Bạn mở Pumo Web để bổ sung trước khi lưu nhé.", null, "Thiếu số tiền hoặc loại giao dịch.");
        }

        var wallets = draft.CandidateSourceWallets ?? [];
        Guid? sourceWalletId = null;
        if (walletIndex.HasValue)
        {
            if (walletIndex.Value <= wallets.Count)
            {
                sourceWalletId = wallets[walletIndex.Value - 1].Id;
            }
            else
            {
                var notFound = $"Không có ví số {walletIndex.Value}. Hãy chọn từ 1 đến {wallets.Count}.";
                return (notFound, BuildDraftKeyboard(draft), "Ví không hợp lệ.");
            }
        }
        else if (draft.SourceWalletId.HasValue)
        {
            sourceWalletId = draft.SourceWalletId.Value;
        }
        else if (wallets.Count == 1)
        {
            sourceWalletId = wallets[0].Id;
        }

        if (!sourceWalletId.HasValue)
        {
            return (ZaloBotReplyFormatter.FormatDraftPrompt(draft), BuildDraftKeyboard(draft), "Hãy chọn ví nguồn.");
        }

        var occurredDate = draft.OccurredDate ?? BusinessCalendar.Today(clock);
        var occurredAt = BusinessCalendar.StartOfDayUtc(occurredDate);
        try
        {
            var confirmed = await draftWorkflow.ConfirmAsync(
                link.UserId,
                draftId,
                sourceWalletId.Value,
                draft.PurposeWalletId,
                draft.GoalId,
                draft.IsExpense.Value,
                draft.AmountVnd.Value,
                occurredAt,
                draft.Note,
                ct);

            if (link.PendingDraftId == draftId) link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct);

            var walletName = wallets.FirstOrDefault(w => w.Id == sourceWalletId.Value)?.Name;
            return (ZaloBotReplyFormatter.FormatSavedConfirmation(confirmed, walletName), null, "Đã lưu giao dịch!");
        }
        catch (DraftRuleException ex)
        {
            if (link.PendingDraftId == draftId) link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct);
            return (ex.Message, null, "Chưa thể lưu giao dịch.");
        }
    }

    private async Task<(string Reply, IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? Keyboard)> HandleAssistantQueryAsync(
        TelegramBotLink link,
        TelegramBotIncomingUpdate incoming,
        CancellationToken ct)
    {
        var requestId = DeriveRequestId(incoming.DedupKey);
        PumiAssistantResponse response;
        try
        {
            response = await assistant.QueryAsync(link.UserId, requestId, incoming.Text!.Trim(), ct, link.ConversationId);
        }
        catch (DraftRuleException ex)
        {
            return (ex.Message, null);
        }
        catch (PumiProviderBusyException ex)
        {
            return ($"Pumi đang bận, bạn thử lại sau {ex.RetryAfterSeconds} giây nhé.", null);
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException && !ct.IsCancellationRequested)
        {
            return ("Pumi tạm thời chưa phản hồi được. Bạn thử lại sau ít phút nhé.", null);
        }

        link.LastInteractionAt = clock.GetUtcNow();
        if (string.Equals(response.Kind, "draft", StringComparison.OrdinalIgnoreCase) && response.Draft is { } draft)
        {
            link.PendingDraftId = draft.Id;
            await UpdateLinkAsync(link, ct);
            return (ZaloBotReplyFormatter.FormatDraftPrompt(draft, response.Message), BuildDraftKeyboard(draft));
        }

        await UpdateLinkAsync(link, ct);
        return (ZaloBotReplyFormatter.FormatAssistantReply(response), null);
    }

    private static IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? BuildDraftKeyboard(DraftSummary draft)
    {
        if (!draft.AmountVnd.HasValue || draft.AmountVnd <= 0 || !draft.IsExpense.HasValue)
        {
            return [[new TelegramInlineButton("❌ Hủy", $"cancel:{draft.Id:N}")]];
        }

        var wallets = draft.CandidateSourceWallets ?? [];
        if (draft.SourceWalletId.HasValue || wallets.Count <= 1)
        {
            return
            [
                [
                    new TelegramInlineButton("✅ Lưu giao dịch", $"ok:{draft.Id:N}"),
                    new TelegramInlineButton("❌ Hủy", $"cancel:{draft.Id:N}")
                ]
            ];
        }

        var rows = new List<IReadOnlyList<TelegramInlineButton>>();
        var limit = Math.Min(wallets.Count, MaxInlineWalletButtons);
        for (var i = 0; i < limit; i += 2)
        {
            var row = new List<TelegramInlineButton>
            {
                new($"Lưu ({TrimLabel(wallets[i].Name)})", $"ok:{draft.Id:N}:{i + 1}")
            };
            if (i + 1 < limit)
            {
                row.Add(new TelegramInlineButton($"Lưu ({TrimLabel(wallets[i + 1].Name)})", $"ok:{draft.Id:N}:{i + 2}"));
            }
            rows.Add(row);
        }
        rows.Add([new TelegramInlineButton("❌ Hủy", $"cancel:{draft.Id:N}")]);
        return rows;
    }

    private static string TrimLabel(string name)
    {
        var trimmed = name.Trim();
        return trimmed.Length <= 18 ? trimmed : string.Concat(trimmed.AsSpan(0, 17), "…");
    }

    private Task UpdateLinkAsync(TelegramBotLink link, CancellationToken ct, bool reset = false) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(link.UserId, AdvisoryLockNamespaces.Owner, token);
            var nextConversation = reset ? Guid.NewGuid() : link.ConversationId;
            if (!await store.UpdateConversationAsync(link, nextConversation, token))
                throw new PairingChangedException();
        }, ct: ct);

    private async Task<string> HandleBalanceCommandAsync(TelegramBotLink link, CancellationToken ct)
    {
        var wallets = await ledger!.ListSourceWalletsAsync(link.UserId, ct);
        var unclassified = await ledger.CountUnclassifiedEntriesAsync(link.UserId, ct);
        link.LastInteractionAt = clock.GetUtcNow();
        await UpdateLinkAsync(link, ct);

        var active = wallets
            .Where(w => w.ArchivedAt is null && w.DeletedAt is null)
            .OrderByDescending(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd)
            .ToList();

        if (active.Count == 0)
        {
            return "Bạn chưa có ví nguồn nào đang hoạt động. Mở Pumo để tạo ví nhé.";
        }

        var total = active.Sum(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd);
        var sb = new StringBuilder();
        sb.Append("💰 Tổng số dư ví nguồn: ").Append(FormatVnd(total));
        foreach (var w in active.Take(10))
        {
            sb.Append("\n• ").Append(w.Name).Append(": ").Append(FormatVnd(w.ConfirmedBalanceVnd ?? w.BalanceVnd));
        }

        if (active.Count > 10)
        {
            sb.Append($"\n• … và {active.Count - 10} ví khác");
        }

        if (unclassified > 0)
        {
            sb.Append($"\n\n⚠️ Có {unclassified} giao dịch chờ phân loại trên Pumo.");
        }

        return sb.ToString();
    }

    private async Task<string> HandleBudgetCommandAsync(TelegramBotLink link, CancellationToken ct)
    {
        var overview = await planning!.GetBudgetOverviewAsync(link.UserId, ct);
        var purposes = await ledger!.ListPurposeWalletsAsync(link.UserId, ct);
        link.LastInteractionAt = clock.GetUtcNow();
        await UpdateLinkAsync(link, ct);

        if (overview.Budget is null)
        {
            return "Chưa có kỳ ngân sách đang mở. Mở Pumo → Ngân sách để bắt đầu kỳ mới nhé.";
        }

        var budgeted = overview.Budget.Lines
            .Where(l => l.AllocatedVnd > 0)
            .OrderByDescending(l => l.SpentVnd)
            .ToList();

        if (budgeted.Count == 0)
        {
            return "Kỳ hiện tại chưa có ví mục đích nào được phân bổ ngân sách.";
        }

        var purposeNames = purposes.ToDictionary(p => p.Id, p => p.Name);
        var totalAllocated = budgeted.Sum(l => l.AllocatedVnd);
        var totalSpent = budgeted.Sum(l => l.SpentVnd);
        var totalRemaining = totalAllocated - totalSpent;
        var pct = (int)Math.Round(totalSpent * 100m / totalAllocated);
        var start = overview.Budget.StartOn.ToString("dd/MM", CultureInfo.InvariantCulture);
        var end = overview.Budget.EndOnExclusive.AddDays(-1).ToString("dd/MM", CultureInfo.InvariantCulture);

        var sb = new StringBuilder();
        sb.Append($"📊 Ngân sách kỳ {start} – {end}");
        sb.Append($"\nĐã chi: {FormatVnd(totalSpent)} / {FormatVnd(totalAllocated)} ({pct}%)");
        sb.Append(totalRemaining < 0
            ? $"\nVượt ngân sách: {FormatVnd(-totalRemaining)}"
            : $"\nCòn lại: {FormatVnd(totalRemaining)}");
        sb.Append('\n');

        foreach (var line in budgeted.Take(10))
        {
            var name = purposeNames.GetValueOrDefault(line.PurposeId, "Ví mục đích");
            if (line.RemainingVnd < 0)
            {
                sb.Append($"\n🚨 {name}: {FormatVnd(line.SpentVnd)} / {FormatVnd(line.AllocatedVnd)} (vượt {FormatVnd(-line.RemainingVnd)})");
            }
            else if (line.SpentVnd * 100m / line.AllocatedVnd >= 80m)
            {
                sb.Append($"\n⚠️ {name}: {FormatVnd(line.SpentVnd)} / {FormatVnd(line.AllocatedVnd)} (còn {FormatVnd(line.RemainingVnd)})");
            }
            else
            {
                sb.Append($"\n• {name}: {FormatVnd(line.SpentVnd)} / {FormatVnd(line.AllocatedVnd)} (còn {FormatVnd(line.RemainingVnd)})");
            }
        }

        if (budgeted.Count > 10)
        {
            sb.Append($"\n• … và {budgeted.Count - 10} mục khác");
        }

        return sb.ToString();
    }

    private static string FormatVnd(long amount)
    {
        var formatted = amount.ToString("#,0", CultureInfo.InvariantCulture).Replace(',', '.');
        return $"{formatted} ₫";
    }

    private static string NormalizeSlashCommand(string lower)
    {
        if (!lower.StartsWith('/'))
        {
            return lower;
        }

        var spaceIndex = lower.IndexOf(' ');
        var token = spaceIndex >= 0 ? lower[..spaceIndex] : lower;
        var atIndex = token.IndexOf('@');
        return atIndex >= 0 ? token[..atIndex] : token;
    }

    private static Guid DeriveRequestId(string? dedupKey)
    {
        if (string.IsNullOrWhiteSpace(dedupKey))
        {
            return Guid.NewGuid();
        }

        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"telegram-bot-msg:{dedupKey.Trim()}"));
        return new Guid(hash.AsSpan(0, 16));
    }

    [GeneratedRegex(@"^/?(?:start|ketnoi|link)\s+(?<code>[A-Za-z0-9]{6,12})\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex LinkCommandPattern();

    [GeneratedRegex(@"^(?:ok|xác\s+nhận|xac\s+nhan|lưu|luu|đồng\s+ý|dong\s+y)(?:\s+(?<idx>\d{1,2}))?\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex ConfirmCommandPattern();

    [GeneratedRegex(@"^(?<action>ok|cancel):(?<draftId>[0-9a-fA-F-]{32,36})(?::(?<idx>\d{1,2}))?$", RegexOptions.CultureInvariant, 250)]
    private static partial Regex CallbackDataPattern();
}

/// <summary>Best-effort dispatcher pushing newly activated notifications to a user's linked Telegram Bot chat.</summary>
public sealed class PumiTelegramNotificationDispatcher(
    ITelegramBotStore store,
    ITelegramBotClient? botClient = null) : INotificationTelegramDispatcher
{
    private const int MaxAlertLength = 3500;

    /// <inheritdoc />
    public async Task TryNotifyAsync(Guid userId, string kind, string title, string message, CancellationToken ct = default)
    {
        if (botClient?.IsConfigured != true)
        {
            return;
        }

        try
        {
            var link = await store.FindLinkByUserAsync(userId, ct);
            if (link is null || !link.AlertsEnabled || string.IsNullOrWhiteSpace(link.TelegramChatId))
            {
                return;
            }

            var text = FormatAlertMessage(kind, title, message);
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(4));
            await botClient.SendMessageAsync(link.TelegramChatId, text, ct: timeoutCts.Token);
        }
        catch
        {
            // Proactive Telegram alerts are best-effort and must never break notification publishing.
        }
    }

    /// <summary>Formats a plain-text Vietnamese Telegram alert message capped safely under Telegram's limit.</summary>
    public static string FormatAlertMessage(string kind, string title, string message)
    {
        var emoji = kind switch
        {
            NotificationKinds.BudgetExceeded
                or NotificationKinds.Overdue
                or NotificationKinds.FundsShortfall
                or NotificationKinds.AllocationShortfall
                or NotificationKinds.SyncError => "🚨",
            NotificationKinds.BudgetNear
                or NotificationKinds.ForecastOverspend
                or NotificationKinds.RunwayLow => "⚠️",
            NotificationKinds.Upcoming
                or NotificationKinds.Due => "📅",
            NotificationKinds.Unclassified => "🏦",
            NotificationKinds.PasswordChanged
                or NotificationKinds.NewDevice => "🔐",
            _ => "🔔"
        };

        var cleanTitle = (title ?? "").Trim();
        var cleanMessage = (message ?? "").Trim();
        var combined = string.IsNullOrEmpty(cleanMessage)
            ? $"{emoji} {cleanTitle}"
            : $"{emoji} {cleanTitle}\n\n{cleanMessage}";

        return combined.Length <= MaxAlertLength
            ? combined
            : string.Concat(combined.AsSpan(0, MaxAlertLength - 1), "…");
    }
}
