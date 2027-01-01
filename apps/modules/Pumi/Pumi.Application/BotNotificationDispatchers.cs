// Purpose: Forward newly activated inbox notifications to opted-in private bot chats.
using Pumo.Notifications;

namespace Pumo.Pumi;

/// <summary>Best-effort dispatcher pushing newly activated notifications to a user's linked Telegram Bot chat.</summary>
public sealed class PumiTelegramNotificationDispatcher(
    ITelegramBotStore store,
    ITelegramBotClient? botClient = null) : INotificationBotDispatcher
{
    /// <inheritdoc />
    public Task TryNotifyAsync(Guid userId, string kind, string title, string message, CancellationToken ct = default) =>
        BotAlertFormatter.TrySendAsync(
            botClient?.IsConfigured == true,
            async token =>
            {
                var link = await store.FindLinkByUserAsync(userId, token);
                return link is { AlertsEnabled: true } && !string.IsNullOrWhiteSpace(link.TelegramChatId)
                    ? link.TelegramChatId
                    : null;
            },
            (chatId, text, token) => botClient!.SendMessageAsync(chatId, text, ct: token),
            kind,
            title,
            message,
            3500,
            ct);
}

/// <summary>Best-effort dispatcher pushing newly activated notifications to a user's linked Zalo Bot chat.</summary>
public sealed class PumiZaloNotificationDispatcher(
    IZaloBotStore store,
    IZaloBotClient? botClient = null) : INotificationBotDispatcher
{
    /// <inheritdoc />
    public Task TryNotifyAsync(Guid userId, string kind, string title, string message, CancellationToken ct = default) =>
        BotAlertFormatter.TrySendAsync(
            botClient?.IsConfigured == true,
            async token =>
            {
                var link = await store.FindLinkByUserAsync(userId, token);
                return link is { AlertsEnabled: true } && !string.IsNullOrWhiteSpace(link.ZaloChatId)
                    ? link.ZaloChatId
                    : null;
            },
            (chatId, text, token) => botClient!.SendMessageAsync(chatId, text, ct: token),
            kind,
            title,
            message,
            BotReplyFormatter.ZaloLimit,
            ct);
}

internal static class BotAlertFormatter
{
    public static async Task TrySendAsync(
        bool configured,
        Func<CancellationToken, Task<string?>> resolveChatId,
        Func<string, string, CancellationToken, Task> send,
        string kind,
        string title,
        string message,
        int maxLength,
        CancellationToken ct)
    {
        if (!configured) return;
        try
        {
            var chatId = await resolveChatId(ct);
            if (string.IsNullOrWhiteSpace(chatId)) return;

            var text = Format(kind, title, message, maxLength);
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(4));
            await send(chatId, text, timeoutCts.Token);
        }
        catch
        {
            // Proactive bot alerts are best-effort and must never break notification publishing.
        }
    }

    /// <summary>Formats a plain-text Vietnamese alert within the destination length limit.</summary>
    public static string Format(string kind, string title, string message, int maxLength)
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

        if (combined.Length <= maxLength) return combined;
        var end = maxLength - 1;
        if (char.IsHighSurrogate(combined[end - 1])) end--;
        return string.Concat(combined.AsSpan(0, end), "…");
    }
}
