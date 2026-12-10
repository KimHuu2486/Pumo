// Purpose: Apply forwarded-header middleware and OWASP HTTP security response headers.
using System.Net;

namespace Pumo.Api.Startup;

/// <summary>Security header and forwarded-header middleware pipeline extensions.</summary>
public static class SecurityHeadersExtensions
{
    /// <summary>Adds TestServer loopback fallback, forwarded headers and OWASP security response headers.</summary>
    public static WebApplication UsePumoSecurityHeaders(this WebApplication app)
    {
        ArgumentNullException.ThrowIfNull(app);
        app.Use((context, next) =>
        {
            // In-memory TestServer pipes omit RemoteIpAddress; treat them as local loopback proxy.
            context.Connection.RemoteIpAddress ??= IPAddress.Loopback;
            return next();
        });
        app.UseForwardedHeaders();
        app.Use(async (context, next) =>
        {
            context.Response.OnStarting(() =>
            {
                var headers = context.Response.Headers;
                SetIfAbsent(headers, "X-Content-Type-Options", "nosniff");
                SetIfAbsent(headers, "X-Frame-Options", "DENY");
                SetIfAbsent(headers, "Referrer-Policy", "strict-origin-when-cross-origin");
                SetIfAbsent(headers, "Permissions-Policy", "camera=(), microphone=(), geolocation=()");

                var path = context.Request.Path;
                var isAvatarRead = path.StartsWithSegments("/api/v1/identity/profile/avatar") &&
                                   (HttpMethods.IsGet(context.Request.Method) || HttpMethods.IsHead(context.Request.Method));
                if ((path.StartsWithSegments("/api/v1/identity") && !isAvatarRead) ||
                    path.StartsWithSegments("/api/v1/mod"))
                {
                    SetIfAbsent(headers, "Cache-Control", "no-store");
                }

                if (path.StartsWithSegments("/api/v1/sepay/oauth/mobile-callback"))
                {
                    SetIfAbsent(
                        headers,
                        "Content-Security-Policy",
                        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
                }
                else if (path.StartsWithSegments("/api") || path.StartsWithSegments("/health"))
                {
                    SetIfAbsent(headers, "Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
                }

                if (!app.Environment.IsDevelopment() && context.Request.IsHttps)
                {
                    SetIfAbsent(headers, "Strict-Transport-Security", "max-age=31536000; includeSubDomains");
                }

                return Task.CompletedTask;
            });
            await next();
        });

        return app;
    }

    private static void SetIfAbsent(IHeaderDictionary headers, string name, string value)
    {
        if (!headers.ContainsKey(name))
        {
            headers[name] = value;
        }
    }
}
