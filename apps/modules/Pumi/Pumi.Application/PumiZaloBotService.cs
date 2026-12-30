// Purpose: Coordinate Zalo Pumi Bot account pairing, webhook idempotency, draft confirmation and assistant Q&A.
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>Exception thrown when Zalo Pumi Bot endpoints are called while the bot integration is not configured.</summary>
public sealed class ZaloBotUnavailableException(string message = "Trợ lý Pumi trên Zalo chưa được cấu hình.") : Exception(message);

/// <summary>Normalized incoming text message extracted from a Zalo Bot Platform webhook payload.</summary>
public sealed record ZaloBotIncomingMessage(
    string? MessageId,
    string ChatId,
    string ChatType,
    string SenderId,
    string? SenderName,
    string Text);

/// <summary>Outbound client and webhook signature verifier for the Zalo Bot Platform API.</summary>
public interface IZaloBotClient
{
    /// <summary>True when both bot token and webhook secret are configured.</summary>
    bool IsConfigured { get; }

    /// <summary>Optional public bot username displayed in pairing instructions.</summary>
    string? BotUsername { get; }

    /// <summary>Performs constant-time verification of the <c>X-Bot-Api-Secret-Token</c> header.</summary>
    bool VerifyWebhookSecret(string? providedSecret);

    /// <summary>Sends a plain-text reply to the specified Zalo chat.</summary>
    Task SendMessageAsync(string chatId, string text, CancellationToken ct = default);
}

/// <summary>Persistence port for Zalo Pumi Bot account links, pairing codes and processed message IDs.</summary>
public interface IZaloBotStore : IBotDeliveryStore
{
    Task<ZaloBotLink?> FindLinkByUserAsync(Guid userId, CancellationToken ct);
    Task<ZaloBotLink?> FindLinkByChatAsync(string chatId, CancellationToken ct);
    Task<ZaloBotLink?> FindLinkByZaloUserAsync(string zaloUserId, CancellationToken ct);
    Task UpsertLinkAsync(ZaloBotLink link, CancellationToken ct);
    Task<bool> UpdateConversationAsync(ZaloBotLink link, Guid nextConversation, CancellationToken ct);
    Task<bool> ConsumeCodeAsync(Guid userId, string hash, DateTimeOffset now, CancellationToken ct);
    Task DeleteLinkAsync(Guid userId, CancellationToken ct);
    Task UpsertLinkCodeAsync(ZaloBotLinkCode code, CancellationToken ct);
    Task<ZaloBotLinkCode?> FindLinkCodeByHashAsync(string codeHash, CancellationToken ct);
    Task DeleteLinkCodeAsync(Guid userId, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}

/// <summary>Application service powering Zalo Pumi Bot pairing, quick expense logging and Q&amp;A via existing Pumi workflows.</summary>
public sealed partial class PumiZaloBotService(
    IUnitOfWork unitOfWork,
    IZaloBotStore store,
    PumiAssistantService assistant,
    DraftWorkflow draftWorkflow,
    DraftService drafts,
    TimeProvider clock,
    ILedgerQueryFacade ledger,
    IPlanningQueryFacade planning,
    IZaloBotClient? botClient = null)
{
    private const string UnlinkedGuidance =
        "Bạn chưa kết nối tài khoản Pumo.\nMở Pumo → Cài đặt → Trợ lý Pumi trên Zalo → Tạo mã kết nối, rồi gửi /ketnoi <MÃ> vào đây.";

    private const string LinkedHelp =
        "Bạn có thể nhắn tự nhiên với Pumi, ví dụ:\n• Ăn sáng 30k\n• Đổ xăng 50k\n• Ví tiền mặt còn bao nhiêu?\n\nLệnh nhanh:\n• /sodu — xem số dư các ví nguồn\n• /ngansach — xem ngân sách kỳ hiện tại\n• /moi — bắt đầu hội thoại mới\n• /luot — xem lượt dùng hôm nay\n• /ngat — ngắt kết nối Zalo";

    /// <summary>Returns the authenticated user's Zalo Pumi Bot pairing status.</summary>
    public async Task<ZaloBotStatusResponse> GetStatusAsync(Guid userId, CancellationToken ct = default)
    {
        if (botClient?.IsConfigured != true)
        {
            return new ZaloBotStatusResponse(false, false);
        }

        var link = await store.FindLinkByUserAsync(userId, ct);
        return link is null
            ? new ZaloBotStatusResponse(true, false, botClient.BotUsername)
            : new ZaloBotStatusResponse(
                true,
                true,
                botClient.BotUsername,
                link.DisplayName,
                link.LinkedAt,
                link.LastInteractionAt,
                link.AlertsEnabled);
    }

    /// <summary>Updates whether proactive Pumo alerts are delivered to the user's linked Zalo chat.</summary>
    public async Task<ZaloBotStatusResponse> SetAlertsEnabledAsync(Guid userId, bool enabled, CancellationToken ct = default)
    {
        if (botClient?.IsConfigured != true)
        {
            throw new ZaloBotUnavailableException();
        }

        ZaloBotLink? updated = null;
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var link = await store.FindLinkByUserAsync(userId, token)
                ?? throw new KeyNotFoundException("Bạn chưa kết nối tài khoản Zalo.");
            link.AlertsEnabled = enabled;
            await store.UpsertLinkAsync(link, token);
            await store.SaveChangesAsync(token);
            updated = link;
        }, ct: ct);

        return new ZaloBotStatusResponse(
            true,
            true,
            botClient.BotUsername,
            updated!.DisplayName,
            updated.LinkedAt,
            updated.LastInteractionAt,
            updated.AlertsEnabled);
    }

    /// <summary>Generates a single-use 10-minute pairing code for the authenticated user.</summary>
    public async Task<ZaloBotLinkCodeResponse> CreateLinkCodeAsync(Guid userId, CancellationToken ct = default)
    {
        if (botClient?.IsConfigured != true)
        {
            throw new ZaloBotUnavailableException();
        }

        var now = clock.GetUtcNow();
        var code = ZaloBotLinkCodeGenerator.GenerateCode();
        var hash = ZaloBotLinkCodeGenerator.HashCode(code);
        var expiresAt = now.Add(ZaloBotLinkCodeGenerator.DefaultLifetime);

        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            await store.UpsertLinkCodeAsync(new ZaloBotLinkCode
            {
                UserId = userId,
                CodeHash = hash,
                ExpiresAt = expiresAt,
                CreatedAt = now
            }, token);
            await store.SaveChangesAsync(token);
        }, ct: ct);

        return new ZaloBotLinkCodeResponse(code, expiresAt, botClient.BotUsername, $"/ketnoi {code}");
    }

    /// <summary>Removes any Zalo Pumi Bot pairing and pending pairing code for the authenticated user.</summary>
    public Task UnlinkAsync(Guid userId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            await store.DeleteLinkAsync(userId, token);
            await store.DeleteLinkCodeAsync(userId, token);
            await store.SaveChangesAsync(token);
        }, ct: ct);

    /// <summary>Processes one incoming private text message from the Zalo Bot webhook idempotently.</summary>
    public async Task HandleWebhookMessageAsync(ZaloBotIncomingMessage incoming, CancellationToken ct = default, Action<int>? onRejected = null)
    {
        if (botClient?.IsConfigured != true)
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(incoming.ChatId) || string.IsNullOrWhiteSpace(incoming.Text))
        {
            return;
        }

        // Only handle private 1-1 chats so group conversations are never spammed unexpectedly.
        if (!string.IsNullOrWhiteSpace(incoming.ChatType) &&
            !string.Equals(incoming.ChatType, "private", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        await BotDelivery.RunAsync(store, incoming.MessageId, incoming.ChatId, clock,
            async token =>
            {
                var link = await store.FindLinkByChatAsync(incoming.ChatId, token);
                return (link?.UserId, link?.LinkedAt);
            },
            async () => new BotReply(await BuildReplyAsync(incoming, ct), PairingCommand: IsPairingCommand(incoming.Text)),
            async reply =>
            {
                if (!string.IsNullOrWhiteSpace(reply.Text))
                    await botClient.SendMessageAsync(incoming.ChatId, reply.Text, ct);
            }, ct, onRejected);
    }

    private static bool IsPairingCommand(string text) =>
        LinkCommandPattern().IsMatch(text.Trim()) || text.Trim().ToLowerInvariant() is "/ngat" or "/unlink";

    private async Task<string> BuildReplyAsync(ZaloBotIncomingMessage incoming, CancellationToken ct)
    {
        var text = incoming.Text.Trim();
        var lower = text.ToLowerInvariant();

        var linkMatch = LinkCommandPattern().Match(text);
        if (linkMatch.Success)
        {
            return await HandleLinkCommandAsync(incoming, linkMatch.Groups["code"].Value, ct);
        }

        var link = await store.FindLinkByChatAsync(incoming.ChatId, ct);

        if (lower is "/start" or "/help" or "trợ giúp" or "tro giup")
        {
            return link is null ? UnlinkedGuidance : LinkedHelp;
        }

        if (link is null)
        {
            return UnlinkedGuidance;
        }

        if (lower is "/ngat" or "/unlink")
        {
            await UnlinkAsync(link.UserId, ct);
            return "Đã ngắt kết nối tài khoản Pumo khỏi Zalo. Gửi /ketnoi <MÃ> khi bạn muốn kết nối lại.";
        }

        if (lower is "/moi" or "/reset")
        {
            link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct, reset: true);
            return "Đã bắt đầu cuộc trò chuyện mới với Pumi.";
        }

        if (lower is "/luot" or "/quota")
        {
            var used = await drafts.CountTodayAsync(link.UserId, ct);
            return $"Hôm nay bạn đã dùng {used}/{DraftService.DailyQuota} lượt Pumi.";
        }

        var command = BotQuickCommands.NormalizeSlashCommand(lower);
        if (command is "/sodu" or "/ngansach")
        {
            var reply = command == "/sodu"
                ? await BotQuickCommands.BalanceAsync(link.UserId, ledger, ct)
                : await BotQuickCommands.BudgetAsync(link.UserId, ledger, planning, ct);
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct, activityOnly: true);
            return ZaloBotReplyFormatter.Truncate(reply);
        }

        if (link.PendingDraftId is Guid pendingDraftId)
        {
            if (lower is "hủy" or "huy" or "cancel" or "bỏ" or "bo")
            {
                return await HandleCancelDraftAsync(link, pendingDraftId, ct);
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
                return await HandleConfirmDraftAsync(link, pendingDraftId, walletIndex, ct);
            }
        }

        return await HandleAssistantQueryAsync(link, incoming, ct);
    }

    private async Task<string> HandleLinkCommandAsync(ZaloBotIncomingMessage incoming, string rawCode, CancellationToken ct)
    {
        var hash = ZaloBotLinkCodeGenerator.HashCode(rawCode);
        var now = clock.GetUtcNow();

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync($"zalo-bot:{incoming.ChatId}", AdvisoryLockNamespaces.IdentityLookup, token);

            var code = await store.FindLinkCodeByHashAsync(hash, token);
            if (code is null || code.ExpiresAt <= now)
            {
                return "Mã kết nối không hợp lệ hoặc đã hết hạn. Hãy tạo mã mới trong Cài đặt trên Pumo.";
            }

            await unitOfWork.AcquireOwnerLockAsync(code.UserId, AdvisoryLockNamespaces.Owner, token);

            var existingChat = await store.FindLinkByChatAsync(incoming.ChatId, token);
            if (existingChat is not null && existingChat.UserId != code.UserId)
            {
                return "Tài khoản Zalo này đang liên kết với một tài khoản Pumo khác. Hãy gửi /ngat trước khi đổi tài khoản.";
            }

            var senderId = string.IsNullOrWhiteSpace(incoming.SenderId) ? incoming.ChatId : incoming.SenderId.Trim();
            var existingUser = await store.FindLinkByZaloUserAsync(senderId, token);
            if (existingUser is not null && existingUser.UserId != code.UserId)
            {
                return "Tài khoản Zalo này đang liên kết với một tài khoản Pumo khác. Hãy gửi /ngat trước khi đổi tài khoản.";
            }

            // Revalidate and consume exactly this unexpired code under the owner lock.
            if (!await store.ConsumeCodeAsync(code.UserId, hash, clock.GetUtcNow(), token))
                return "Mã kết nối không hợp lệ hoặc đã hết hạn. Hãy tạo mã mới trong Cài đặt trên Pumo.";

            var displayName = string.IsNullOrWhiteSpace(incoming.SenderName) ? null : incoming.SenderName.Trim();
            await store.UpsertLinkAsync(new ZaloBotLink
            {
                UserId = code.UserId,
                ZaloChatId = incoming.ChatId.Trim(),
                ZaloUserId = senderId,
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

    private async Task<string> HandleCancelDraftAsync(ZaloBotLink link, Guid draftId, CancellationToken ct)
    {
        try
        {
            await draftWorkflow.CancelAsync(link.UserId, draftId, ct);
        }
        catch (DraftRuleException)
        {
            // Draft may already be cancelled or confirmed on web; clear the stale pointer cleanly.
        }

        link.PendingDraftId = null;
        link.LastInteractionAt = clock.GetUtcNow();
        await UpdateLinkAsync(link, ct);
        return "Đã hủy bản nháp giao dịch.";
    }

    private async Task<string> HandleConfirmDraftAsync(ZaloBotLink link, Guid draftId, int? walletIndex, CancellationToken ct)
    {
        DraftSummary draft;
        try
        {
            draft = await assistant.ReadDraftAsync(link.UserId, draftId, ct);
        }
        catch (DraftRuleException)
        {
            link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct);
            return "Không tìm thấy bản nháp cần lưu. Bạn hãy nhắn lại giao dịch nhé.";
        }

        if (draft.Cancelled || draft.TransactionId.HasValue)
        {
            link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct);
            return draft.TransactionId.HasValue
                ? "Bản nháp này đã được lưu trước đó rồi."
                : "Bản nháp này đã bị hủy trước đó.";
        }

        if (!draft.AmountVnd.HasValue || draft.AmountVnd <= 0 || !draft.IsExpense.HasValue)
        {
            return "Bản nháp chưa đủ số tiền hoặc loại thu/chi. Bạn mở Pumo Web để bổ sung trước khi lưu nhé.";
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
                return $"Không có ví số {walletIndex.Value}. Hãy chọn từ 1 đến {wallets.Count}.";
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
            return ZaloBotReplyFormatter.FormatDraftPrompt(draft);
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

            link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct);

            var walletName = wallets.FirstOrDefault(w => w.Id == sourceWalletId.Value)?.Name;
            return ZaloBotReplyFormatter.FormatSavedConfirmation(confirmed, walletName);
        }
        catch (DraftRuleException ex)
        {
            link.PendingDraftId = null;
            link.LastInteractionAt = clock.GetUtcNow();
            await UpdateLinkAsync(link, ct);
            return ex.Message;
        }
    }

    private async Task<string> HandleAssistantQueryAsync(ZaloBotLink link, ZaloBotIncomingMessage incoming, CancellationToken ct)
    {
        var requestId = DeriveRequestId(incoming.MessageId);
        PumiAssistantResponse response;
        try
        {
            response = await assistant.QueryAsync(link.UserId, requestId, incoming.Text.Trim(), ct, link.ConversationId);
        }
        catch (DraftRuleException ex)
        {
            return ex.Message;
        }
        catch (PumiProviderBusyException ex)
        {
            return $"Pumi đang bận, bạn thử lại sau {ex.RetryAfterSeconds} giây nhé.";
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException && !ct.IsCancellationRequested)
        {
            return "Pumi tạm thời chưa phản hồi được. Bạn thử lại sau ít phút nhé.";
        }

        link.LastInteractionAt = clock.GetUtcNow();
        if (string.Equals(response.Kind, "draft", StringComparison.OrdinalIgnoreCase) && response.Draft is { } draft)
        {
            link.PendingDraftId = draft.Id;
            await UpdateLinkAsync(link, ct);
            return ZaloBotReplyFormatter.FormatDraftPrompt(draft, response.Message);
        }

        await UpdateLinkAsync(link, ct);
        return ZaloBotReplyFormatter.FormatAssistantReply(response);
    }

    private Task UpdateLinkAsync(ZaloBotLink link, CancellationToken ct, bool reset = false, bool activityOnly = false) =>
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

    private static Guid DeriveRequestId(string? messageId)
    {
        if (string.IsNullOrWhiteSpace(messageId))
        {
            return Guid.NewGuid();
        }

        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"zalo-bot-msg:{messageId.Trim()}"));
        return new Guid(hash.AsSpan(0, 16));
    }

    [GeneratedRegex(@"^/?(?:ketnoi|link)\s+(?<code>[A-Za-z0-9]{6,12})\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex LinkCommandPattern();

    [GeneratedRegex(@"^(?:ok|xác\s+nhận|xac\s+nhan|lưu|luu|đồng\s+ý|dong\s+y)(?:\s+(?<idx>\d{1,2}))?\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex ConfirmCommandPattern();
}

/// <summary>Formats Pumi drafts and assistant responses into concise Vietnamese plain text for Zalo chat.</summary>
public static class ZaloBotReplyFormatter
{
    internal const int MaxLength = 1800;
    private static readonly CultureInfo ViCulture = CultureInfo.GetCultureInfo("vi-VN");

    /// <summary>Formats an integer VND amount using Vietnamese thousand separators.</summary>
    public static string FormatVnd(long amount) =>
        $"{amount.ToString("#,##0", ViCulture)} đ";

    /// <summary>Formats a recognized transaction draft with confirmation instructions.</summary>
    public static string FormatDraftPrompt(DraftSummary draft, string? fallbackMessage = null)
    {
        var kind = draft.IsExpense switch
        {
            true => "Chi",
            false => "Thu",
            null => "Giao dịch"
        };
        var amount = draft.AmountVnd.HasValue ? FormatVnd(draft.AmountVnd.Value) : "chưa rõ số tiền";
        var sb = new StringBuilder();
        sb.Append($"📝 Pumi nhận diện: {kind} {amount}");
        if (!string.IsNullOrWhiteSpace(draft.Note))
        {
            sb.Append($" — {draft.Note.Trim()}");
        }
        if (draft.OccurredDate.HasValue)
        {
            sb.Append($"\nNgày: {draft.OccurredDate.Value:dd/MM/yyyy}");
        }

        if (!draft.AmountVnd.HasValue || !draft.IsExpense.HasValue)
        {
            if (!string.IsNullOrWhiteSpace(fallbackMessage))
            {
                sb.Append('\n').Append(fallbackMessage.Trim());
            }
            sb.Append("\nBạn mở Pumo Web để bổ sung trước khi lưu, hoặc trả lời \"hủy\".");
            return Truncate(sb.ToString());
        }

        if (draft.SourceWalletId is Guid selectedId &&
            draft.CandidateSourceWallets?.FirstOrDefault(w => w.Id == selectedId) is { } selectedWallet)
        {
            sb.Append($"\nVí: {selectedWallet.Name}");
            sb.Append("\nTrả lời \"ok\" để lưu hoặc \"hủy\" để bỏ qua.");
            return Truncate(sb.ToString());
        }

        var wallets = draft.CandidateSourceWallets;
        if (wallets is { Count: > 1 })
        {
            sb.Append("\nChọn ví nguồn:");
            var limit = Math.Min(wallets.Count, 10);
            for (var i = 0; i < limit; i++)
            {
                sb.Append($"\n{i + 1}. {wallets[i].Name}");
            }
            sb.Append("\nTrả lời \"ok 1\" (theo số thứ tự ví) để lưu hoặc \"hủy\" để bỏ qua.");
            return Truncate(sb.ToString());
        }

        if (wallets is { Count: 1 })
        {
            sb.Append($"\nVí: {wallets[0].Name}");
        }
        sb.Append("\nTrả lời \"ok\" để lưu hoặc \"hủy\" để bỏ qua.");
        return Truncate(sb.ToString());
    }

    /// <summary>Formats a non-draft Pumi assistant response into concise Vietnamese chat text.</summary>
    public static string FormatAssistantReply(PumiAssistantResponse response)
    {
        var sb = new StringBuilder();
        var message = string.IsNullOrWhiteSpace(response.Message) ? "Pumi chưa có câu trả lời phù hợp." : response.Message.Trim();
        sb.Append(message);

        if (response.Answer?.Wallets is { Count: > 0 } wallets)
        {
            var limit = Math.Min(wallets.Count, 6);
            for (var i = 0; i < limit; i++)
            {
                var w = wallets[i];
                var value = w.BalanceVnd ?? w.RemainingVnd;
                if (value.HasValue)
                {
                    sb.Append($"\n• {w.Name}: {FormatVnd(value.Value)}");
                }
            }
        }

        if (response.Compare is { } cmp)
        {
            sb.Append($"\n• {cmp.FirstFrom:dd/MM}-{cmp.FirstTo:dd/MM}: {FormatVnd(cmp.FirstExpenseVnd)}");
            sb.Append($"\n• {cmp.SecondFrom:dd/MM}-{cmp.SecondTo:dd/MM}: {FormatVnd(cmp.SecondExpenseVnd)}");
        }

        if (response.Suggestion is { SuggestedAmountVnd: > 0 } s && !string.IsNullOrWhiteSpace(s.TargetPurposeName))
        {
            sb.Append($"\nGợi ý: {FormatVnd(s.SuggestedAmountVnd.Value)} cho {s.TargetPurposeName}");
        }

        sb.Append($"\n({response.UsageToday}/15 lượt hôm nay)");
        return Truncate(sb.ToString());
    }

    /// <summary>Formats a confirmation message after saving a draft transaction to Ledger.</summary>
    public static string FormatSavedConfirmation(DraftSummary draft, string? walletName)
    {
        var kind = draft.IsExpense == false ? "Thu" : "Chi";
        var amount = draft.AmountVnd.HasValue ? FormatVnd(draft.AmountVnd.Value) : "";
        var wallet = string.IsNullOrWhiteSpace(walletName) ? "" : $" ({walletName})";
        var note = string.IsNullOrWhiteSpace(draft.Note) ? "" : $" — {draft.Note.Trim()}";
        return Truncate($"✅ Đã lưu giao dịch: {kind} {amount}{wallet}{note}");
    }

    internal static string Truncate(string text)
    {
        if (text.Length <= MaxLength) return text;
        var end = MaxLength - 1;
        if (char.IsHighSurrogate(text[end - 1])) end--;
        return string.Concat(text.AsSpan(0, end), "…");
    }
}
