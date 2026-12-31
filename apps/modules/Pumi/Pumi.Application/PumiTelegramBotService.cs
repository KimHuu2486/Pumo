// Purpose: Coordinate Telegram Pumi Bot account pairing, deep links, inline confirmations, webhook idempotency and assistant Q&A.
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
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
    string? CallbackData = null,
    string? SenderUsername = null);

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
    IPlanningQueryFacade? planning = null,
    TelegramGroupExpenseService? groupExpenses = null)
{
    private const string UnlinkedGuidance =
        "Bạn chưa kết nối tài khoản Pumo.\nMở Pumo → Cài đặt → Trợ lý Pumi trên Telegram → Tạo mã kết nối, rồi bấm nút mở Telegram hoặc gửi /start <MÃ> vào đây.";

    private static readonly string LinkedHelp = BotReplyFormatter.Help("Telegram");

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

        // Route explicit group expense commands, grp: callbacks, and bot mentions; ignore ordinary chatter.
        if (string.Equals(incoming.ChatType, "group", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(incoming.ChatType, "supergroup", StringComparison.OrdinalIgnoreCase))
        {
            if (groupExpenses is null || !groupExpenses.IsRelevant(incoming))
            {
                return;
            }

            await BotDelivery.RunAsync(store, incoming.DedupKey, incoming.ChatId, clock,
                _ => Task.FromResult<(Guid?, DateTimeOffset?)>((null, null)),
                () => groupExpenses.BuildReplyAsync(incoming, ct),
                async reply =>
                {
                    if (reply.Toast is not null && !string.IsNullOrWhiteSpace(incoming.CallbackQueryId))
                        await botClient.AnswerCallbackQueryAsync(incoming.CallbackQueryId, reply.Toast, ct);
                    if (!string.IsNullOrWhiteSpace(reply.Text))
                        await botClient.SendMessageAsync(incoming.ChatId, reply.Text, reply.Keyboard, ct);
                }, ct, onRejected);
            return;
        }

        // Ignore other non-private chat types (such as channels).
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
        LinkCommandPattern().IsMatch(text.Trim()) || BotQuickCommands.NormalizeSlashCommand(text.Trim().ToLowerInvariant()) is "/ngat" or "/unlink";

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
            var (reply, cancelToast) = await HandleCancelDraftWithToastAsync(link, draftId, ct);
            return new BotReply(reply, Toast: cancelToast);
        }

        int? walletIndex = null;
        string? walletPrefix = null;
        if (match.Groups["idx"].Success)
        {
            var token = match.Groups["idx"].Value;
            if (token.Length <= 2)
            {
                // Legacy numeric index.
                if (int.TryParse(token, NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) && parsed is >= 1 and <= 20)
                    walletIndex = parsed;
            }
            else
            {
                walletPrefix = token;
            }
        }

        var (confirmReply, confirmKeyboard, toast) = await HandleConfirmDraftAsync(link, draftId, walletIndex, ct, walletPrefix);
        return new BotReply(confirmReply, confirmKeyboard, toast);
    }

    private async Task<(string Reply, IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? Keyboard)> BuildReplyAsync(
        TelegramBotIncomingUpdate incoming,
        CancellationToken ct)
    {
        var text = incoming.Text!.Trim();
        var lower = text.ToLowerInvariant();
        var command = BotQuickCommands.NormalizeSlashCommand(lower);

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

        if (command is "/sodu" or "/ngansach")
        {
            if (ledger is null || (command == "/ngansach" && planning is null))
            {
                var question = command == "/sodu"
                    ? "Cho tôi xem nhanh số dư các ví nguồn hiện tại."
                    : "Cho tôi xem tình hình ngân sách tháng này.";
                return await HandleAssistantQueryAsync(link, incoming with { Text = question }, ct);
            }

            var reply = command == "/sodu"
                ? await BotQuickCommands.BalanceAsync(link.UserId, ledger, clock, ct)
                : await BotQuickCommands.BudgetAsync(link.UserId, ledger, planning!, ct);
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct, activityOnly: true);
            return (BotReplyFormatter.Truncate(reply, BotReplyFormatter.TelegramLimit), null);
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

    private async Task<string> HandleCancelDraftAsync(TelegramBotLink link, Guid draftId, CancellationToken ct) =>
        (await HandleCancelDraftWithToastAsync(link, draftId, ct)).Reply;

    private async Task<(string Reply, string Toast)> HandleCancelDraftWithToastAsync(TelegramBotLink link, Guid draftId, CancellationToken ct)
    {
        var alreadySaved = false;
        try
        {
            alreadySaved = (await assistant.ReadDraftAsync(link.UserId, draftId, ct)).TransactionId.HasValue;
        }
        catch (DraftRuleException)
        {
            // Missing draft: fall through to the cancel path, which clears the pointer.
        }

        if (!alreadySaved)
        {
            try
            {
                await draftWorkflow.CancelAsync(link.UserId, draftId, ct);
            }
            catch (DraftRuleException)
            {
                // Draft may already be cancelled or confirmed on web; clear the stale pointer cleanly.
            }
        }

        if (link.PendingDraftId == draftId)
        {
            link.PendingDraftId = null;
        }
        link.LastInteractionAt = clock.GetUtcNow();
        await UpdateLinkAsync(link, ct);
        return alreadySaved
            ? ("Bản nháp này đã được lưu trước đó rồi, không thể hủy.", "Bản nháp này đã được lưu trước đó rồi, không thể hủy.")
            : ("Đã hủy bản nháp giao dịch.", "Đã hủy bản nháp.");
    }

    private async Task<(string Reply, IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? Keyboard, string Toast)> HandleConfirmDraftAsync(
        TelegramBotLink link,
        Guid draftId,
        int? walletIndex,
        CancellationToken ct,
        string? walletPrefix = null)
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
        if (walletPrefix is not null)
        {
            var matched = wallets.Where(w => w.Id.ToString("N").StartsWith(walletPrefix, StringComparison.OrdinalIgnoreCase)).ToList();
            if (matched.Count != 1)
            {
                return ("Ví này không còn trong danh sách lựa chọn. Hãy chọn lại ví nguồn.", BuildDraftKeyboard(draft), "Ví không hợp lệ.");
            }
            sourceWalletId = matched[0].Id;
        }
        else if (walletIndex.HasValue)
        {
            if (wallets.Count == 0 && draft.SourceWalletId.HasValue)
            {
                sourceWalletId = draft.SourceWalletId.Value;
            }
            else if (walletIndex.Value <= wallets.Count)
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
            return (BotReplyFormatter.FormatDraftPrompt(draft, inlineButtons: true), BuildDraftKeyboard(draft), "Hãy chọn ví nguồn.");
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
            return (BotReplyFormatter.FormatSavedConfirmation(confirmed, walletName), null, "Đã lưu giao dịch!");
        }
        catch (DraftRuleException ex)
        {
            if (link.PendingDraftId == draftId) link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct);
            return (ex.Message, null, "Chưa thể lưu giao dịch.");
        }
        catch (DomainRuleException ex)
        {
            // Keep PendingDraftId so the user can fix the cause and retry.
            return (ex.Message, wallets.Count > 1 ? BuildDraftKeyboard(draft) : null, "Chưa thể lưu giao dịch.");
        }
        catch (FluentValidation.ValidationException ex)
        {
            return (FirstValidationMessage(ex), wallets.Count > 1 ? BuildDraftKeyboard(draft) : null, "Chưa thể lưu giao dịch.");
        }
    }

    private static string FirstValidationMessage(FluentValidation.ValidationException ex) =>
        ex.Errors.Select(e => e.ErrorMessage).FirstOrDefault(m => !string.IsNullOrWhiteSpace(m)) ?? ex.Message;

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
        catch (DomainRuleException ex)
        {
            return (ex.Message, null);
        }
        catch (FluentValidation.ValidationException ex)
        {
            return (FirstValidationMessage(ex), null);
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
            return (BotReplyFormatter.FormatDraftPrompt(draft, response.Message, inlineButtons: true), BuildDraftKeyboard(draft));
        }

        await UpdateLinkAsync(link, ct, activityOnly: true);
        return (BotReplyFormatter.FormatAssistantReply(response, telegram: true), null);
    }

    private static IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? BuildDraftKeyboard(DraftSummary draft)
    {
        var wallets = draft.CandidateSourceWallets ?? [];
        if (draft.AmountVnd is null or <= 0 || !draft.IsExpense.HasValue ||
            (!draft.SourceWalletId.HasValue && wallets.Count == 0))
        {
            return [[new TelegramInlineButton("❌ Hủy", $"cancel:{draft.Id:N}")]];
        }
        if (draft.SourceWalletId.HasValue || wallets.Count == 1)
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
        var limit = Math.Min(wallets.Count, BotReplyFormatter.InlineWalletLimit);
        for (var i = 0; i < limit; i += 2)
        {
            var row = new List<TelegramInlineButton>
            {
                new($"Lưu ({TrimLabel(wallets[i].Name)})", $"ok:{draft.Id:N}:{WalletKey(wallets[i])}")
            };
            if (i + 1 < limit)
            {
                row.Add(new TelegramInlineButton($"Lưu ({TrimLabel(wallets[i + 1].Name)})", $"ok:{draft.Id:N}:{WalletKey(wallets[i + 1])}"));
            }
            rows.Add(row);
        }
        rows.Add([new TelegramInlineButton("❌ Hủy", $"cancel:{draft.Id:N}")]);
        return rows;
    }

    private static string WalletKey(PumiNamedOption wallet) => wallet.Id.ToString("N")[..8];

    private static string TrimLabel(string name)
    {
        var trimmed = name.Trim();
        return BotReplyFormatter.Truncate(trimmed, 18);
    }

    private Task UpdateLinkAsync(TelegramBotLink link, CancellationToken ct, bool reset = false, bool activityOnly = false) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(link.UserId, AdvisoryLockNamespaces.Owner, token);
            if (activityOnly)
            {
                // A draft may have changed while the balance or budget query was running.
                var current = await store.FindLinkByUserAsync(link.UserId, token);
                if (current is null || current.ConversationId != link.ConversationId)
                    throw new PairingChangedException();
                link.PendingDraftId = current.PendingDraftId;
            }
            var nextConversation = reset ? Guid.NewGuid() : link.ConversationId;
            if (!await store.UpdateConversationAsync(link, nextConversation, token))
                throw new PairingChangedException();
        }, ct: ct);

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

    [GeneratedRegex(@"^(?<action>ok|cancel):(?<draftId>[0-9a-fA-F-]{32,36})(?::(?<idx>\d{1,2}|[0-9a-fA-F]{8}))?$", RegexOptions.CultureInvariant, 250)]
    private static partial Regex CallbackDataPattern();
}
