// Purpose: Share pairing regexes, validation error formatting, request ID derivation and draft helpers across bot services.
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Pumo.BuildingBlocks;
using Pumo.Shared;

namespace Pumo.Pumi;

internal static partial class PumiBotCommon
{
    public static bool IsPairingCommand(string text, bool allowStartCommand)
    {
        var trimmed = text.Trim();
        var lower = trimmed.ToLowerInvariant();
        if (allowStartCommand)
        {
            return TelegramLinkCommandPattern().IsMatch(trimmed) ||
                BotQuickCommands.NormalizeSlashCommand(lower) is "/ngat" or "/unlink";
        }

        return ZaloLinkCommandPattern().IsMatch(trimmed) || lower is "/ngat" or "/unlink";
    }

    public static string FirstValidationMessage(FluentValidation.ValidationException ex) =>
        ex.Errors.Select(e => e.ErrorMessage).FirstOrDefault(m => !string.IsNullOrWhiteSpace(m)) ?? ex.Message;

    public static Guid DeriveRequestId(string keyPrefix, string? rawKey)
    {
        if (string.IsNullOrWhiteSpace(rawKey)) return Guid.NewGuid();
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"{keyPrefix}:{rawKey.Trim()}"));
        return new Guid(hash.AsSpan(0, 16));
    }

    public static string TrimLabel(string name, int maxLength) =>
        BotReplyFormatter.Truncate(name.Trim(), maxLength);

    public static async Task<bool> CancelDraftAsync(
        PumiAssistantService assistant,
        DraftWorkflow draftWorkflow,
        Guid userId,
        Guid draftId,
        CancellationToken ct)
    {
        var alreadySaved = false;
        try
        {
            alreadySaved = (await assistant.ReadDraftAsync(userId, draftId, ct)).TransactionId.HasValue;
        }
        catch (DraftRuleException)
        {
            // Missing draft: fall through to the cancel path, which clears the pointer.
        }

        if (!alreadySaved)
        {
            try
            {
                await draftWorkflow.CancelAsync(userId, draftId, ct);
            }
            catch (DraftRuleException)
            {
                // Draft may already be cancelled or confirmed on web; clear the stale pointer cleanly.
            }
        }

        return alreadySaved;
    }

    public static async Task<(PumiAssistantResponse? Response, string? ErrorMessage)> TryQueryAssistantAsync(
        PumiAssistantService assistant,
        Guid userId,
        Guid requestId,
        string text,
        Guid conversationId,
        CancellationToken ct)
    {
        try
        {
            var response = await assistant.QueryAsync(userId, requestId, text.Trim(), ct, conversationId);
            return (response, null);
        }
        catch (DomainRuleException ex)
        {
            return (null, ex.Message);
        }
        catch (FluentValidation.ValidationException ex)
        {
            return (null, FirstValidationMessage(ex));
        }
        catch (PumiProviderBusyException ex)
        {
            return (null, $"Pumi đang bận, bạn thử lại sau {ex.RetryAfterSeconds} giây nhé.");
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException && !ct.IsCancellationRequested)
        {
            return (null, "Pumi tạm thời chưa phản hồi được. Bạn thử lại sau ít phút nhé.");
        }
    }

    public static (Guid? WalletId, string? ErrorMessage, string? ErrorToast) ResolveDraftSourceWallet(
        DraftSummary draft,
        int? walletIndex,
        string? walletPrefix = null)
    {
        var wallets = draft.CandidateSourceWallets ?? [];
        if (walletPrefix is not null)
        {
            var matched = wallets
                .Where(w => w.Id.ToString("N").StartsWith(walletPrefix, StringComparison.OrdinalIgnoreCase))
                .ToList();
            return matched.Count == 1
                ? (matched[0].Id, null, null)
                : (null, "Ví này không còn trong danh sách lựa chọn. Hãy chọn lại ví nguồn.", "Ví không hợp lệ.");
        }

        if (walletIndex.HasValue)
        {
            if (wallets.Count == 0 && draft.SourceWalletId.HasValue)
            {
                return (draft.SourceWalletId.Value, null, null);
            }
            if (walletIndex.Value <= wallets.Count)
            {
                return (wallets[walletIndex.Value - 1].Id, null, null);
            }
            var notFound = wallets.Count > 0
                ? $"Không có ví số {walletIndex.Value}. Hãy chọn từ 1 đến {wallets.Count}."
                : $"Không có ví số {walletIndex.Value}.";
            return (null, notFound, "Ví không hợp lệ.");
        }

        if (draft.SourceWalletId.HasValue)
        {
            return (draft.SourceWalletId.Value, null, null);
        }
        if (wallets.Count == 1)
        {
            return (wallets[0].Id, null, null);
        }
        return (null, null, null);
    }

    [GeneratedRegex(@"^/?(?:start|ketnoi|link)\s+(?<code>[A-Za-z0-9]{6,12})\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    public static partial Regex TelegramLinkCommandPattern();

    [GeneratedRegex(@"^/?(?:ketnoi|link)\s+(?<code>[A-Za-z0-9]{6,12})\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    public static partial Regex ZaloLinkCommandPattern();

    [GeneratedRegex(@"^(?:ok|xác\s+nhận|xac\s+nhan|lưu|luu|đồng\s+ý|dong\s+y)(?:\s+(?<idx>\d{1,2}))?\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    public static partial Regex ConfirmCommandPattern();
}
