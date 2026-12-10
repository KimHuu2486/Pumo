// Purpose: Expose HTTP endpoints for per-user SePay OAuth 2.0 connection, read-only status, explicit healing, sync and webhooks.
using System.Net;
using System.Security.Claims;
using System.Text.Json;
using FluentValidation;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Ledger.Api;

/// <summary>HTTP endpoints for per-user SePay OAuth 2.0 connection, bank account sync and per-user webhooks.</summary>
public static class SePayEndpoints
{
    private const string Provider = SePayConnectionService.Provider;
    private static readonly string[] MobileCallbackQueryKeys = ["code", "state", "error", "error_description"];

    /// <summary>Maps authenticated SePay OAuth, read-only status, explicit heal, account listing, linking and sync endpoints.</summary>
    public static void MapSePayEndpoints(
        this IEndpointRouteBuilder app,
        bool xePayEnabled,
        string stateSigningKey,
        string? publicWebhookBaseUrl,
        IReadOnlyCollection<string>? allowedRedirectOrigins = null,
        IReadOnlyCollection<string>? allowedRedirectUris = null,
        bool isDevelopment = false)
    {
        var stateService = new SePayOAuthStateService(
            stateSigningKey,
            publicWebhookBaseUrl,
            allowedRedirectOrigins,
            allowedRedirectUris,
            isDevelopment);

        var routes = app.MapGroup("/api/v1/sepay")
            .WithTags("SePay")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
            .RequireRateLimiting("authenticated-api");

        routes.AddEndpointFilter(async (context, next) =>
        {
            try
            {
                return await next(context);
            }
            catch (HttpRequestException error)
            {
                var logger = context.HttpContext.RequestServices
                    .GetService(typeof(ILoggerFactory)) as ILoggerFactory;
                logger?.CreateLogger("Pumo.Ledger.SePay")
                    .LogWarning(error, "SePay upstream HTTP failure on {Path}: {Message}", context.HttpContext.Request.Path, error.Message);
                return Results.Problem("SePay chưa phản hồi.", statusCode: StatusCodes.Status502BadGateway);
            }
        });

        routes.MapGet("/status", (
            ClaimsPrincipal principal,
            SePayConnectionService connections,
            CancellationToken ct) =>
            connections.GetStatusAsync(RequestOwner.GetId(principal), xePayEnabled, ct));

        routes.MapPost("/heal", (
            HttpContext httpContext,
            ClaimsPrincipal principal,
            SePayConnectionService connections,
            BankSynchronization bank,
            CancellationToken ct) =>
            bank.HealSePayConnectionAsync(
                RequestOwner.GetId(principal),
                connections,
                ResolvePublicWebhookBaseUrl(publicWebhookBaseUrl, httpContext.Request, isDevelopment),
                xePayEnabled,
                ct));

        routes.MapPost("/oauth/start", async (
            ClaimsPrincipal principal,
            StartSePayOAuthRequest request,
            SePayConnectionService connections,
            TimeProvider clock,
            CancellationToken ct) =>
        {
            if (!connections.IsConfigured)
            {
                return Results.Problem(
                    "Máy chủ chưa cấu hình SePay OAuth 2.0 (cần SePay:ClientId và SePay:ClientSecret).",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var redirectUri = stateService.ValidateRedirectUri(request.RedirectUri);
            var ownerId = RequestOwner.GetId(principal);
            var state = stateService.BuildState(ownerId, redirectUri, clock.GetUtcNow());
            var verifier = await connections.RegisterOAuthStateAsync(ownerId, state, ct);
            var authorizeUrl = connections.BuildAuthorizeUrl(redirectUri, state);
            return TypedResults.Ok(new StartSePayOAuthResponse(authorizeUrl, state, verifier));
        });

        routes.MapPost("/oauth/complete", async (
            HttpContext httpContext,
            ClaimsPrincipal principal,
            CompleteSePayOAuthRequest request,
            SePayConnectionService connections,
            TimeProvider clock,
            CancellationToken ct) =>
        {
            if (!connections.IsConfigured)
            {
                return Results.Problem(
                    "Máy chủ chưa cấu hình SePay OAuth 2.0 (cần SePay:ClientId và SePay:ClientSecret).",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var redirectUri = stateService.ValidateRedirectUri(request.RedirectUri);
            var ownerId = RequestOwner.GetId(principal);
            stateService.VerifyStateOrThrow(request.State, ownerId, redirectUri, clock.GetUtcNow());
            await connections.ConsumeOAuthStateAsync(ownerId, request.State, request.CodeVerifier, ct);

            var effectiveWebhookBaseUrl = ResolvePublicWebhookBaseUrl(publicWebhookBaseUrl, httpContext.Request, isDevelopment);
            try
            {
                var status = await connections.CompleteOAuthAsync(
                    ownerId,
                    request.Code,
                    redirectUri,
                    effectiveWebhookBaseUrl,
                    xePayEnabled,
                    ct);
                return TypedResults.Ok(status);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                return Results.Problem("SePay phản hồi quá chậm. Vui lòng thử lại.", statusCode: StatusCodes.Status502BadGateway);
            }
        });

        routes.MapDelete("/connection", async (ClaimsPrincipal principal, SePayConnectionService connections, CancellationToken ct) =>
        {
            await connections.DisconnectAsync(RequestOwner.GetId(principal), ct);
            return TypedResults.NoContent();
        });

        routes.MapGet("/accounts", async (
            ClaimsPrincipal principal,
            SePayConnectionService connections,
            BankSynchronization bank,
            CancellationToken ct) =>
        {
            if (!connections.IsConfigured)
            {
                return Results.Problem(
                    "Máy chủ chưa cấu hình SePay OAuth 2.0.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            return TypedResults.Ok(await bank.ListAvailableSePayAccountsAsync(RequestOwner.GetId(principal), connections, ct));
        });

        routes.MapPost("/links", async (
            HttpContext httpContext,
            ClaimsPrincipal principal,
            LinkBankAccountRequest request,
            SePayConnectionService connections,
            BankSynchronization bank,
            CancellationToken ct) =>
        {
            if (!connections.IsConfigured)
            {
                return Results.Problem(
                    "Máy chủ chưa cấu hình SePay OAuth 2.0.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var ownerId = RequestOwner.GetId(principal);
            var linked = await bank.LinkSePayAccountAsync(
                ownerId,
                connections,
                request.AccountId,
                request.ExistingWalletId,
                request.Name,
                request.ExpectedManualBalanceVnd,
                request.InitialBalanceVnd,
                ct);
            await connections.EnsureWebhookRegisteredAsync(
                ownerId,
                ResolvePublicWebhookBaseUrl(publicWebhookBaseUrl, httpContext.Request, isDevelopment),
                ct,
                forceRefresh: true);
            return TypedResults.Ok(linked);
        });

        routes.MapPost("/links/{walletId:guid}/sync", async (
            HttpContext httpContext,
            ClaimsPrincipal principal,
            Guid walletId,
            [FromQuery] long? confirmedBalanceVnd,
            SePayConnectionService connections,
            BankSynchronization bank,
            CancellationToken ct) =>
        {
            if (!connections.IsConfigured)
            {
                return Results.Problem(
                    "Máy chủ chưa cấu hình SePay OAuth 2.0.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var ownerId = RequestOwner.GetId(principal);
            var gateway = connections.CreateUserGateway(ownerId);
            if (confirmedBalanceVnd.HasValue)
            {
                InputRules.OpeningBalance.ValidateAndThrow(confirmedBalanceVnd.Value);
            }

            try
            {
                await connections.EnsureWebhookRegisteredAsync(
                    ownerId,
                    ResolvePublicWebhookBaseUrl(publicWebhookBaseUrl, httpContext.Request, isDevelopment),
                    ct);
                return TypedResults.Ok(await bank.SynchronizeAsync(ownerId, walletId, Provider, gateway, ct, confirmedBalanceVnd));
            }
            catch (Exception error) when (error is HttpRequestException or JsonException or FluentValidation.ValidationException ||
                                          (error is OperationCanceledException && !ct.IsCancellationRequested))
            {
                await bank.NotifySyncFailureAsync(ownerId, walletId, ct);
                return Results.Problem("Chưa đồng bộ được SePay. Vui lòng thử lại.", statusCode: StatusCodes.Status502BadGateway);
            }
        });
    }

    /// <summary>Maps anonymous SePay mobile OAuth deep-link callback and per-user webhook endpoints.</summary>
    public static void MapSePayWebhook(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/v1/sepay/oauth/mobile-callback", (HttpContext context) =>
            {
                var query = context.Request.Query;
                var pairs = new List<string>(4);
                foreach (var key in MobileCallbackQueryKeys)
                {
                    var raw = query[key].ToString();
                    if (!string.IsNullOrWhiteSpace(raw))
                    {
                        pairs.Add($"{key}={Uri.EscapeDataString(raw)}");
                    }
                }

                var deepLink = pairs.Count > 0
                    ? $"vn.pumo.finance://oauth/sepay?{string.Join("&", pairs)}"
                    : "vn.pumo.finance://oauth/sepay";
                var htmlEncodedHref = WebUtility.HtmlEncode(deepLink);
                var jsSafeUrl = JsonSerializer.Serialize(deepLink);

                context.Response.Headers["Referrer-Policy"] = "no-referrer";
                context.Response.Headers["Cache-Control"] = "no-store";
                var html = $$"""
                    <!doctype html>
                    <html lang="vi">
                      <head>
                        <meta charset="UTF-8" />
                        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
                        <meta name="referrer" content="no-referrer" />
                        <title>Kết nối SePay · Pumo</title>
                      </head>
                      <body style="margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#f6f8f7;color:#163026">
                        <main style="max-width:420px;padding:24px;border-radius:16px;background:#fff;text-align:center">
                          <h1 style="margin:0 0 8px;font-size:18px">Đang quay lại ứng dụng Pumo…</h1>
                          <p style="margin:0 0 16px;font-size:14px;color:#466055">Nếu ứng dụng không tự mở, hãy bấm nút bên dưới.</p>
                          <a href="{{htmlEncodedHref}}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#00583b;color:#fff;text-decoration:none;font-weight:600">Mở ứng dụng Pumo</a>
                        </main>
                        <script>window.location.replace({{jsSafeUrl}});</script>
                      </body>
                    </html>
                    """;
                return Results.Content(html, "text/html; charset=utf-8");
            })
            .AllowAnonymous()
            .WithTags("SePay");

        app.MapPost("/api/v1/sepay/webhook/{userId:guid}", (
                Guid userId,
                HttpRequest request,
                SePayConnectionService connections,
                BankSynchronization bank,
                CancellationToken ct) =>
                ReceiveWebhookAsync(userId, request, connections, bank, ct))
            .WithTags("SePay")
            .WithMetadata(new RequestSizeLimitAttribute(32_768))
            .RequireRateLimiting("sepay-webhook");
    }

    private static async Task<IResult> ReceiveWebhookAsync(
        Guid userId,
        HttpRequest request,
        SePayConnectionService connections,
        BankSynchronization bank,
        CancellationToken ct)
    {
        if (!TryExtractApiKey(request, out var suppliedKey) ||
            !await connections.VerifyWebhookSecretAsync(userId, suppliedKey, ct))
        {
            return Results.Unauthorized();
        }

        JsonDocument? doc;
        try
        {
            doc = await JsonDocument.ParseAsync(request.Body, cancellationToken: ct);
        }
        catch (JsonException)
        {
            return Results.BadRequest();
        }

        using (doc)
        {
            if (!await bank.ApplySePayWebhookAsync(userId, doc.RootElement, ct))
            {
                return Results.BadRequest();
            }

            return Results.Ok(new { success = true });
        }
    }

    private static string? ResolvePublicWebhookBaseUrl(
        string? configuredBaseUrl,
        HttpRequest request,
        bool allowRequestHostFallback)
    {
        if (!string.IsNullOrWhiteSpace(configuredBaseUrl))
        {
            return configuredBaseUrl.Trim();
        }

        if (allowRequestHostFallback &&
            request.IsHttps &&
            request.Host.HasValue &&
            !string.Equals(request.Host.Host, "localhost", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(request.Host.Host, "127.0.0.1", StringComparison.Ordinal))
        {
            return $"{request.Scheme}://{request.Host.Value}";
        }

        return null;
    }

    private static bool TryExtractApiKey(HttpRequest request, out string apiKey)
    {
        apiKey = "";
        if (!request.Headers.TryGetValue("Authorization", out var headers) || headers.Count != 1)
        {
            return false;
        }

        var raw = headers[0]?.Trim();
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        const string prefix = "Apikey ";
        if (!raw.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        apiKey = raw[prefix.Length..].Trim();
        return !string.IsNullOrWhiteSpace(apiKey);
    }
}
