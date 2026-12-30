// Purpose: Forward newly activated inbox notifications to opted-in private bot chats.
using Pumo.Notifications;

namespace Pumo.Pumi;

/// <summary>Best-effort dispatcher pushing newly activated notifications to a user's linked Telegram Bot chat.</summary>
public sealed class PumiTelegramNotificationDispatcher(
    ITelegramBotStore store,
    ITelegramBotClient? botClient = null) : INotificationBotDispatcher
{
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

            var text = BotAlertFormatter.Format(kind, title, message, 3500);
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(4));
            await botClient.SendMessageAsync(link.TelegramChatId, text, ct: timeoutCts.Token);
        }
        catch
        {
            // Proactive Telegram alerts are best-effort and must never break notification publishing.
        }
    }
}

/// <summary>Best-effort dispatcher pushing newly activated notifications to a user's linked Zalo Bot chat.</summary>
public sealed class PumiZaloNotificationDispatcher(
    IZaloBotStore store,
    IZaloBotClient? botClient = null) : INotificationBotDispatcher
{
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
            if (link is null || !link.AlertsEnabled || string.IsNullOrWhiteSpace(link.ZaloChatId))
            {
                return;
            }

            var text = BotAlertFormatter.Format(kind, title, message, ZaloBotReplyFormatter.MaxLength);
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(4));
            await botClient.SendMessageAsync(link.ZaloChatId, text, ct: timeoutCts.Token);
        }
        catch
        {
            // Proactive Zalo alerts are best-effort and must never break notification publishing.
        }
    }
}

internal static class BotAlertFormatter
{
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
