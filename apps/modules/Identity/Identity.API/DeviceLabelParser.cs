// Purpose: Parse and sanitize human-readable session device labels from client hints and User-Agent headers.
using Microsoft.AspNetCore.Http;

namespace Pumo.Identity.Api;

internal static class DeviceLabelParser
{
    internal static string Resolve(HttpContext context, string? clientProvidedLabel)
    {
        if (!string.IsNullOrWhiteSpace(clientProvidedLabel))
        {
            var sanitized = new string(clientProvidedLabel.Trim().Where(ch => !char.IsControl(ch)).ToArray()).Trim();
            if (sanitized.Length > 0)
            {
                return sanitized.Length <= 120 ? sanitized : sanitized[..120].TrimEnd();
            }
        }

        var ua = context.Request.Headers.UserAgent.ToString();
        var chUa = context.Request.Headers["Sec-CH-UA"].ToString();
        var chPlatform = context.Request.Headers["Sec-CH-UA-Platform"].ToString().Trim('"', ' ');

        var browser = chUa.Contains("Brave", StringComparison.OrdinalIgnoreCase) || ua.Contains("Brave", StringComparison.OrdinalIgnoreCase)
            ? "Brave"
            : chUa.Contains("Microsoft Edge", StringComparison.OrdinalIgnoreCase) || ua.Contains("Edg/", StringComparison.OrdinalIgnoreCase) || ua.Contains("EdgiOS/", StringComparison.OrdinalIgnoreCase) || ua.Contains("EdgA/", StringComparison.OrdinalIgnoreCase)
                ? "Edge"
                : chUa.Contains("Opera", StringComparison.OrdinalIgnoreCase) || ua.Contains("OPR/", StringComparison.OrdinalIgnoreCase)
                    ? "Opera"
                    : ua.Contains("Firefox/", StringComparison.OrdinalIgnoreCase) || ua.Contains("FxiOS/", StringComparison.OrdinalIgnoreCase)
                        ? "Firefox"
                        : ua.Contains("CriOS/", StringComparison.OrdinalIgnoreCase) || chUa.Contains("Google Chrome", StringComparison.OrdinalIgnoreCase) || ua.Contains("Chrome/", StringComparison.OrdinalIgnoreCase)
                            ? "Chrome"
                            : ua.Contains("Safari/", StringComparison.OrdinalIgnoreCase)
                                ? "Safari"
                                : "";

        var platform = !string.IsNullOrWhiteSpace(chPlatform) && !string.Equals(chPlatform, "Unknown", StringComparison.OrdinalIgnoreCase)
            ? chPlatform
            : ua.Contains("iPhone", StringComparison.OrdinalIgnoreCase)
                ? "iPhone"
                : ua.Contains("iPad", StringComparison.OrdinalIgnoreCase)
                    ? "iPad"
                    : ua.Contains("Android", StringComparison.OrdinalIgnoreCase)
                        ? "Android"
                        : ua.Contains("Windows", StringComparison.OrdinalIgnoreCase)
                            ? "Windows"
                            : ua.Contains("Macintosh", StringComparison.OrdinalIgnoreCase) || ua.Contains("Mac OS X", StringComparison.OrdinalIgnoreCase)
                                ? "macOS"
                                : ua.Contains("Linux", StringComparison.OrdinalIgnoreCase)
                                    ? "Linux"
                                    : "";

        if (!string.IsNullOrEmpty(browser) && !string.IsNullOrEmpty(platform))
        {
            return $"{browser} trên {platform}";
        }

        if (!string.IsNullOrEmpty(browser))
        {
            return browser;
        }

        if (!string.IsNullOrEmpty(platform))
        {
            return $"Thiết bị {platform}";
        }

        return "Trình duyệt Web";
    }
}
