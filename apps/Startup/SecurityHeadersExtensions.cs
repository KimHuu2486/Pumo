// Purpose: Apply forwarded-header middleware, OWASP HTTP security response headers, and post-rate-limit session validation.
using System.Net;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Pumo.Identity;

namespace Pumo.Api.Startup;

/// <summary>Security header, forwarded-header, and post-rate-limit session validation middleware extensions.</summary>
public static class SecurityHeadersExtensions
{
    /// <summary>
    /// Verifies server-side session liveness in PostgreSQL strictly after <c>UseRateLimiter()</c> and only on endpoints
    /// requiring authorization so rate-limited floods never trigger database session queries before HTTP 429 rejection.
    /// </summary>
    public static IApplicationBuilder UsePumoSessionValidation(this IApplicationBuilder app)
    {
        ArgumentNullException.ThrowIfNull(app);
        return app.Use(async (context, next) =>
        {
            if (context.User.Identity?.IsAuthenticated == true)
            {
                var endpoint = context.GetEndpoint();
                if (endpoint?.Metadata.GetMetadata<IAllowAnonymous>() is null &&
                    endpoint?.Metadata.GetMetadata<IAuthorizeData>() is not null)
                {
                    var sessions = context.RequestServices.GetRequiredService<SessionService>();
                    if (!Guid.TryParse(context.User.FindFirstValue("sub"), out var accountId) ||
                        !Guid.TryParse(context.User.FindFirstValue("sid"), out var sessionId) ||
                        context.User.FindFirstValue("role") is not { } role ||
                        !await sessions.IsActiveAsync(accountId, sessionId, role, context.RequestAborted))
                    {
                        context.User = new ClaimsPrincipal(new ClaimsIdentity());
                        await context.ChallengeAsync(JwtBearerDefaults.AuthenticationScheme);
                        return;
                    }
                }
            }

            await next();
        });
    }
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
                if (path.StartsWithSegments("/api/v1/identity"))
                {
                    SetIfAbsent(headers, "Cache-Control", "no-store");
                }

                if ((path.StartsWithSegments("/api") && !path.StartsWithSegments("/api/v1/sepay/oauth/mobile-callback")) ||
                    path.StartsWithSegments("/health"))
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
