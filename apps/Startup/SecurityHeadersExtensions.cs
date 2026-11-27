// Purpose: Apply forwarded-header middleware and OWASP HTTP security response headers.
using System.Net;

namespace Pumo.Api.Startup;

/// <summary>Security header and forwarded-header middleware pipeline extensions.</summary>
public static class SecurityHeadersExtensions
{
    /// <summary>Adds TestServer loopback fallback, forwarded headers and OWASP security response headers.</summary>
    public static WebApplication UsePumoSecurityHeaders(this WebApplication app)
    {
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
                headers["X-Content-Type-Options"] = "nosniff";
                headers["X-Frame-Options"] = "DENY";
                headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
                headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
                if (!app.Environment.IsDevelopment() && context.Request.IsHttps)
                {
                    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
                }

                return Task.CompletedTask;
            });
            await next();
        });

        return app;
    }
}
