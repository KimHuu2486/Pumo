// Purpose: Best-effort recording of sanitized user activity from HTTP endpoints without ever failing the request (FR-1-12, FR-1-13).
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Pumo.Identity.Api;

/// <summary>Swallowing wrapper so activity logging problems never break sign-in, profile or rate-limit responses.</summary>
public static class ActivityLog
{
    internal static async Task RecordAsync(HttpContext context, Guid userId, string eventKind, string category)
    {
        try
        {
            var moderation = context.RequestServices.GetRequiredService<ModerationService>();
            await moderation.RecordUserActivityAsync(
                userId, eventKind, category, DeviceLabelParser.Resolve(context, null), ClientIp(context), CancellationToken.None);
        }
        catch (Exception ex)
        {
            Warn(context, ex);
        }
    }

    internal static async Task LoginAsync(HttpContext context, string email, bool success, string deviceLabel)
    {
        try
        {
            var moderation = context.RequestServices.GetRequiredService<ModerationService>();
            await moderation.RecordLoginOutcomeAsync(email, success, deviceLabel, ClientIp(context), CancellationToken.None);
        }
        catch (Exception ex)
        {
            Warn(context, ex);
        }
    }

    /// <summary>Records a 429 rejection for the authenticated subject, if any.</summary>
    public static async Task RecordRateLimitedAsync(HttpContext context)
    {
        try
        {
            if (!Guid.TryParse(context.User.FindFirst("sub")?.Value, out var userId))
            {
                return;
            }

            var moderation = context.RequestServices.GetRequiredService<ModerationService>();
            await moderation.RecordRateLimitRejectionAsync(
                userId, DeviceLabelParser.Resolve(context, null), ClientIp(context), CancellationToken.None);
        }
        catch (Exception ex)
        {
            Warn(context, ex);
        }
    }

    private static string ClientIp(HttpContext context) =>
        context.Connection.RemoteIpAddress?.ToString() ?? "";

    private static void Warn(HttpContext context, Exception ex) =>
        context.RequestServices.GetService<ILogger<ModerationService>>()
            ?.LogWarning(ex, "Không ghi được nhật ký hoạt động User.");
}
