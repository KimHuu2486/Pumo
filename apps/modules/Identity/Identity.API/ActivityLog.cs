// Purpose: Best-effort recording of sanitized user activity from HTTP endpoints without ever failing the request (FR-1-12, FR-1-13).
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Identity.Api;

/// <summary>Swallowing wrapper so activity logging problems never break sign-in, profile or rate-limit responses.</summary>
public static class ActivityLog
{
    internal static async Task RecordAsync(HttpContext context, Guid userId, string eventKind, string category)
    {
        try
        {
            var moderation = context.RequestServices.GetService<ModerationService>();
            if (moderation is null)
            {
                return;
            }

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
            var moderation = context.RequestServices.GetService<ModerationService>();
            if (moderation is null)
            {
                return;
            }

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

            if (!context.User.IsInRole(AccountRoleNames.User))
            {
                return;
            }

            var moderation = context.RequestServices.GetService<ModerationService>();
            if (moderation is null)
            {
                return;
            }

            await moderation.RecordRateLimitRejectionAsync(
                userId, DeviceLabelParser.Resolve(context, null), ClientIp(context), CancellationToken.None);
        }
        catch (Exception ex)
        {
            Warn(context, ex);
        }
    }

    /// <summary>Records a sanitized module-category business activity after a successful authenticated User mutation.</summary>
    public static async Task TryRecordBusinessMutationAsync(HttpContext context)
    {
        try
        {
            if (context.Response.StatusCode is < 200 or >= 300)
            {
                return;
            }

            var method = context.Request.Method;
            if (!HttpMethods.IsPost(method) &&
                !HttpMethods.IsPut(method) &&
                !HttpMethods.IsPatch(method) &&
                !HttpMethods.IsDelete(method))
            {
                return;
            }

            if (!context.User.IsInRole(AccountRoleNames.User) ||
                !Guid.TryParse(context.User.FindFirst("sub")?.Value, out var userId))
            {
                return;
            }

            var category = ResolveBusinessCategory(context.Request.Path.Value);
            if (category is null)
            {
                return;
            }

            var recorder = context.RequestServices.GetService<IUserActivityRecorder>();
            if (recorder is null)
            {
                return;
            }

            await recorder.RecordBusinessCategoryAsync(
                userId,
                category,
                DeviceLabelParser.Resolve(context, null),
                ClientIp(context),
                CancellationToken.None);
        }
        catch (Exception ex)
        {
            Warn(context, ex);
        }
    }

    private static string? ResolveBusinessCategory(string? path)
    {
        if (string.IsNullOrEmpty(path) || !path.StartsWith("/api/v1/", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        if (path.StartsWith("/api/v1/ledger/source-wallets", StringComparison.OrdinalIgnoreCase) ||
            path.StartsWith("/api/v1/ledger/purpose-wallets", StringComparison.OrdinalIgnoreCase) ||
            (path.StartsWith("/api/v1/sepay/", StringComparison.OrdinalIgnoreCase) &&
             !path.Contains("/webhook", StringComparison.OrdinalIgnoreCase)) ||
            (path.StartsWith("/api/v1/xepay/", StringComparison.OrdinalIgnoreCase) &&
             !path.Contains("/webhook", StringComparison.OrdinalIgnoreCase)))
        {
            return "wallet";
        }

        if (path.StartsWith("/api/v1/ledger/", StringComparison.OrdinalIgnoreCase))
        {
            return "transaction";
        }

        if (path.StartsWith("/api/v1/planning/", StringComparison.OrdinalIgnoreCase))
        {
            return "planning";
        }

        if (path.StartsWith("/api/v1/recurring/", StringComparison.OrdinalIgnoreCase) &&
            !path.EndsWith("/occurrences/generate", StringComparison.OrdinalIgnoreCase))
        {
            return "schedule";
        }

        if (path.StartsWith("/api/v1/notifications/", StringComparison.OrdinalIgnoreCase))
        {
            return "notification";
        }

        if (path.StartsWith("/api/v1/pumi/", StringComparison.OrdinalIgnoreCase))
        {
            return "pumi";
        }

        return null;
    }

    private static string ClientIp(HttpContext context)
    {
        var ip = context.Connection.RemoteIpAddress?.ToString();
        return string.IsNullOrWhiteSpace(ip) ? "unknown" : ip;
    }

    private static void Warn(HttpContext context, Exception ex) =>
        context.RequestServices.GetService<ILogger<ModerationService>>()
            ?.LogWarning(ex, "Không ghi được nhật ký hoạt động User.");
}
