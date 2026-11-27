// Purpose: Expose HTTP Minimal API endpoints for wallets, transactions, internal transfers, XePay and multi-user SePay OAuth 2.0 banking sync.
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Ledger.Api;

/// <summary>HTTP presentation endpoints for the Ledger bounded context.</summary>
public static class LedgerEndpoints
{
    public static void MapLedgerEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/ledger")
            .WithTags("Ví và giao dịch")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User));

        MapWallets(routes);
        MapTransactions(routes);
        MapTransfers(routes);
    }

    private static void MapWallets(RouteGroupBuilder routes)
    {
        routes.MapGet("/source-wallets", (ClaimsPrincipal principal, WalletService wallets, CancellationToken ct) =>
            wallets.ListWalletsAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/source-wallets", async (ClaimsPrincipal principal, CreateSourceWalletRequest request, WalletService wallets, CancellationToken ct) =>
            TypedResults.Created((string?)null, await wallets.CreateWalletAsync(
                RequestOwner.GetId(principal), request.Name, request.OpeningBalanceVnd, ct,
                request.SourceType, request.Color, request.Icon)));

        routes.MapPut("/source-wallets/{id:guid}", (ClaimsPrincipal principal, Guid id, UpdateWalletRequest request, WalletService wallets, CancellationToken ct) =>
            wallets.UpdateSourceAsync(RequestOwner.GetId(principal), id, request.Name, request.SourceType, request.Color, request.Icon, ct));

        routes.MapPost("/source-wallets/{id:guid}/archive", (ClaimsPrincipal principal, Guid id, WalletService wallets, CancellationToken ct) =>
            wallets.ArchiveAsync(RequestOwner.GetId(principal), id, ct));

        routes.MapPost("/source-wallets/{id:guid}/restore", async (ClaimsPrincipal principal, Guid id, RestoreRequest request,
            WalletService wallets, BankSynchronization bank, SePayConnectionService sePayConnections, IServiceProvider services, CancellationToken ct) =>
        {
            var owner = RequestOwner.GetId(principal);
            var wallet = await wallets.RestoreAsync(owner, id, request.Name, ct);
            if (wallet.ProviderAccountId is not null && wallet.Provider is not null)
            {
                IBankGateway? gateway = string.Equals(wallet.Provider, SePayConnectionService.Provider, StringComparison.OrdinalIgnoreCase)
                    ? (sePayConnections.IsConfigured ? sePayConnections.CreateUserGateway(owner) : null)
                    : services.GetService(typeof(IBankGateway)) as IBankGateway;
                try
                {
                    if (gateway is null) throw new HttpRequestException("Cổng ngân hàng chưa được cấu hình.");
                    wallet = await bank.SynchronizeAsync(owner, id, wallet.Provider, gateway, ct);
                }
                catch (Exception error) when (error is HttpRequestException or LedgerRuleException ||
                    error is OperationCanceledException && !ct.IsCancellationRequested)
                {
                    await bank.NotifySyncFailureAsync(owner, id, ct);
                }
            }
            return wallet;
        });

        routes.MapPost("/source-wallets/{id:guid}/unlink", (ClaimsPrincipal principal, Guid id, UnlinkRequest request, WalletService wallets, CancellationToken ct) =>
            wallets.UnlinkAsync(RequestOwner.GetId(principal), id, request.AccountId, request.BalanceVnd, ct));

        routes.MapGet("/purpose-wallets", (ClaimsPrincipal principal, WalletService wallets, CancellationToken ct) =>
            wallets.ListPurposesAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/purpose-wallets", async (ClaimsPrincipal principal, CreatePurposeWalletRequest request, WalletService wallets, CancellationToken ct) =>
            TypedResults.Created((string?)null, await wallets.CreatePurposeAsync(
                RequestOwner.GetId(principal), request.Name, ct, request.Color, request.Icon)));

        routes.MapPut("/purpose-wallets/{id:guid}", (ClaimsPrincipal principal, Guid id, UpdateWalletRequest request, WalletService wallets, CancellationToken ct) =>
            wallets.UpdatePurposeAsync(RequestOwner.GetId(principal), id, request.Name, request.IsActive, request.Color, request.Icon, ct));

        routes.MapPut("/purpose-wallets/{id:guid}/status", (ClaimsPrincipal principal, Guid id, SetPurposeStatusRequest request, WalletService wallets, CancellationToken ct) =>
            wallets.SetPurposeStatusAsync(RequestOwner.GetId(principal), id, request.IsActive, ct));
    }

    private static void MapTransactions(RouteGroupBuilder routes)
    {
        routes.MapGet("/transactions", (ClaimsPrincipal principal, int? limit, int? offset, LedgerService ledger, CancellationToken ct) =>
            ledger.ListEntriesAsync(RequestOwner.GetId(principal), limit ?? 50, ct, offset ?? 0));

        routes.MapGet("/report", (ClaimsPrincipal principal, DateOnly startOn, DateOnly endOnExclusive, LedgerReports reports, CancellationToken ct) =>
            reports.ReportAsync(RequestOwner.GetId(principal), startOn, endOnExclusive, ct));

        routes.MapPost("/transactions", async (ClaimsPrincipal principal, CreateTransactionRequest request, LedgerService ledger, CancellationToken ct) =>
            TypedResults.Ok(await ledger.RecordAsync(
                RequestOwner.GetId(principal), request.RequestId, request.SourceWalletId,
                request.PurposeWalletId, request.IsExpense, request.AmountVnd, request.OccurredAt, request.Note, ct)));

        routes.MapPut("/transactions/{id:guid}/classification", (ClaimsPrincipal principal, Guid id, ClassifyTransactionRequest request, LedgerService ledger, CancellationToken ct) =>
            ledger.ClassifyAsync(RequestOwner.GetId(principal), id, request.PurposeWalletId, ct));

        routes.MapPut("/transactions/{id:guid}", async (ClaimsPrincipal principal, Guid id, EditManualEntryRequest request, LedgerService ledger, CancellationToken ct) =>
            TypedResults.Ok(await ledger.ChangeManualAsync(
                RequestOwner.GetId(principal), id, request.AmountVnd, request.OccurredAt,
                request.PurposeWalletId, request.Note, false, ct, request.SourceWalletId)));

        routes.MapDelete("/transactions/{id:guid}", async (ClaimsPrincipal principal, Guid id, LedgerService ledger, CancellationToken ct) =>
        {
            await ledger.ChangeManualAsync(RequestOwner.GetId(principal), id, null, null, null, null, true, ct);
            return TypedResults.NoContent();
        });
    }

    private static void MapTransfers(RouteGroupBuilder routes)
    {
        routes.MapPost("/internal-transfers/manual", async (ClaimsPrincipal principal, CreateManualTransferRequest request, LedgerTransfers transfers, CancellationToken ct) =>
            TypedResults.Ok(new TransferResult(await transfers.TransferManualAsync(
                RequestOwner.GetId(principal), request.RequestId, request.FromWalletId, request.ToWalletId,
                request.AmountVnd, request.OccurredAt, request.Note, ct))));

        routes.MapPost("/internal-transfers/pair", async (ClaimsPrincipal principal, PairTransferRequest request, LedgerTransfers transfers, CancellationToken ct) =>
            TypedResults.Ok(new TransferResult(await transfers.PairTransferAsync(
                RequestOwner.GetId(principal), request.OutgoingId, request.IncomingId, ct))));

        routes.MapPost("/internal-transfers/manual-counterpart", async (ClaimsPrincipal principal, CreateCounterpartRequest request, LedgerTransfers transfers, CancellationToken ct) =>
            TypedResults.Ok(new TransferResult(await transfers.CreateManualCounterpartAsync(
                RequestOwner.GetId(principal), request.LinkedEntryId, request.ManualWalletId, ct))));
    }
}

/// <summary>HTTP endpoints bridging XePay bank accounts, reconciliation and HMAC-signed webhooks.</summary>
public static class XePayEndpoints
{
    private const string Provider = "xepay";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static void MapXePayEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/xepay")
            .WithTags("XePay")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User));

        routes.AddEndpointFilter(async (context, next) =>
        {
            try
            {
                return await next(context);
            }
            catch (HttpRequestException)
            {
                return Results.Problem("XePay chưa phản hồi.", statusCode: StatusCodes.Status502BadGateway);
            }
        });

        routes.MapGet("/accounts", async (ClaimsPrincipal principal, IBankGateway gateway, BankSynchronization bank, CancellationToken ct) =>
        {
            var ownerId = RequestOwner.GetId(principal);
            var linked = await bank.LinkedAccountIdsAsync(Provider, ct);
            var accounts = await gateway.ListAccountsAsync(ct);
            return accounts.Where(account => IsVisible(account.Id, ownerId) && !linked.Contains(account.Id)).ToArray();
        });

        routes.MapPost("/accounts", async (ClaimsPrincipal principal, CreateXePayAccountRequest request, IBankSimulatorGateway simulator, CancellationToken ct) =>
            TypedResults.Ok(await simulator.OpenAccountAsync(
                RequestOwner.GetId(principal), request.Institution, request.Name, request.OpeningBalanceVnd, ct)));

        routes.MapPost("/links", async (ClaimsPrincipal principal, LinkXePayRequest request, IBankGateway gateway, BankSynchronization bank, CancellationToken ct) =>
        {
            var ownerId = RequestOwner.GetId(principal);
            if (!IsVisible(request.AccountId, ownerId))
            {
                throw new LedgerRuleException("Không tìm thấy tài khoản XePay có thể liên kết.");
            }

            var account = await gateway.ReadAccountAsync(request.AccountId, ct);
            if (request.ExpectedProviderBalanceVnd is long expected && account.BalanceVnd != expected)
            {
                throw new LedgerRuleException("Số dư XePay đã thay đổi. Mở lại liên kết để xác nhận số dư mới.");
            }

            return TypedResults.Ok(await bank.LinkAsync(
                ownerId, Provider, account, ct,
                request.ExistingWalletId, request.Name, request.ExpectedManualBalanceVnd));
        });

        routes.MapPost("/links/{walletId:guid}/sync", async (ClaimsPrincipal principal, Guid walletId, IBankGateway gateway, BankSynchronization bank, CancellationToken ct) =>
        {
            var ownerId = RequestOwner.GetId(principal);
            try
            {
                return TypedResults.Ok(await bank.SynchronizeAsync(ownerId, walletId, Provider, gateway, ct));
            }
            catch (Exception error) when (error is HttpRequestException ||
                                          (error is OperationCanceledException && !ct.IsCancellationRequested))
            {
                await bank.NotifySyncFailureAsync(ownerId, walletId, ct);
                return Results.Problem("Chưa đồng bộ được. Vui lòng thử lại.", statusCode: StatusCodes.Status502BadGateway);
            }
        });
    }

    public static void MapXePayWebhook(this IEndpointRouteBuilder app, string webhookKey)
    {
        var signingKey = Encoding.UTF8.GetBytes(webhookKey);
        app.MapPost("/api/v1/xepay/webhook", (HttpRequest request, BankSynchronization bank, CancellationToken ct) =>
                ReceiveWebhookAsync(request, bank, signingKey, ct))
            .WithTags("XePay")
            .WithMetadata(new RequestSizeLimitAttribute(16_384));
    }

    private static async Task<IResult> ReceiveWebhookAsync(
        HttpRequest request,
        BankSynchronization bank,
        byte[] signingKey,
        CancellationToken ct)
    {
        if (!request.Headers.TryGetValue("X-XePay-Signature", out var signature) ||
            signature.Count != 1 ||
            signature[0] is not { Length: 64 } suppliedSignature)
        {
            return Results.Unauthorized();
        }

        using var reader = new StreamReader(request.Body);
        var json = await reader.ReadToEndAsync(ct);
        var hash = HMACSHA256.HashData(signingKey, Encoding.UTF8.GetBytes(json));
        var expectedSignature = Encoding.ASCII.GetBytes(Convert.ToHexString(hash));
        if (!CryptographicOperations.FixedTimeEquals(expectedSignature, Encoding.ASCII.GetBytes(suppliedSignature)))
        {
            return Results.Unauthorized();
        }

        BankMovement? movement;
        try
        {
            movement = JsonSerializer.Deserialize<BankMovement>(json, JsonOptions);
        }
        catch (JsonException)
        {
            return Results.BadRequest();
        }

        if (movement is null)
        {
            return Results.BadRequest();
        }

        await bank.ApplyMovementAsync(Provider, movement, ct);
        return Results.NoContent();
    }

    private static bool IsVisible(string? id, Guid ownerId)
    {
        var parts = id?.Split('-');
        return parts is { Length: 1 or 2 } ||
               (parts is { Length: 3 } && parts[1] == ownerId.ToString("N"));
    }
}

/// <summary>HTTP endpoints for per-user SePay OAuth 2.0 connection, bank account sync and per-user webhooks.</summary>
public static class SePayEndpoints
{
    private const string Provider = SePayConnectionService.Provider;
    private static readonly TimeSpan StateLifetime = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan VietnamOffset = TimeSpan.FromHours(7);
    private static readonly string[] DateTimeFormats =
    [
        "yyyy-MM-dd HH:mm:ss",
        "yyyy-MM-dd'T'HH:mm:ss",
        "yyyy-MM-dd HH:mm:ss.fff",
        "yyyy-MM-dd'T'HH:mm:ss.fff"
    ];

    public static void MapSePayEndpoints(
        this IEndpointRouteBuilder app,
        bool xePayEnabled,
        string stateSigningKey,
        string? publicWebhookBaseUrl,
        IReadOnlyCollection<string>? allowedRedirectOrigins = null,
        IReadOnlyCollection<string>? allowedRedirectUris = null,
        bool isDevelopment = false)
    {
        var signingKeyBytes = SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.sepay.oauth.state.v1:{stateSigningKey}"));
        var normalizedOrigins = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (allowedRedirectOrigins is not null)
        {
            foreach (var rawOrigin in allowedRedirectOrigins)
            {
                if (Uri.TryCreate(rawOrigin?.Trim(), UriKind.Absolute, out var parsedOrigin) &&
                    (parsedOrigin.Scheme == Uri.UriSchemeHttps || parsedOrigin.Scheme == Uri.UriSchemeHttp))
                {
                    normalizedOrigins.Add(parsedOrigin.GetLeftPart(UriPartial.Authority));
                }
            }
        }

        var normalizedExplicitUris = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (allowedRedirectUris is not null)
        {
            foreach (var rawUri in allowedRedirectUris)
            {
                if (Uri.TryCreate(rawUri?.Trim(), UriKind.Absolute, out var parsedUri) &&
                    (parsedUri.Scheme == Uri.UriSchemeHttps || parsedUri.Scheme == Uri.UriSchemeHttp) &&
                    string.IsNullOrEmpty(parsedUri.Query) &&
                    string.IsNullOrEmpty(parsedUri.Fragment))
                {
                    normalizedExplicitUris.Add(parsedUri.AbsoluteUri);
                }
            }
        }

        string? publicWebhookOrigin = null;
        if (!string.IsNullOrWhiteSpace(publicWebhookBaseUrl) &&
            Uri.TryCreate(publicWebhookBaseUrl.Trim(), UriKind.Absolute, out var webhookBaseUri) &&
            (webhookBaseUri.Scheme == Uri.UriSchemeHttps || webhookBaseUri.Scheme == Uri.UriSchemeHttp))
        {
            publicWebhookOrigin = webhookBaseUri.GetLeftPart(UriPartial.Authority);
        }

        var routes = app.MapGroup("/api/v1/sepay")
            .WithTags("SePay")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User));

        routes.AddEndpointFilter(async (context, next) =>
        {
            try
            {
                return await next(context);
            }
            catch (HttpRequestException error)
            {
                var logger = context.HttpContext.RequestServices
                    .GetService(typeof(Microsoft.Extensions.Logging.ILoggerFactory)) as Microsoft.Extensions.Logging.ILoggerFactory;
                logger?.CreateLogger("Pumo.Ledger.SePay")
                    .LogWarning(error, "SePay upstream HTTP failure on {Path}: {Message}", context.HttpContext.Request.Path, error.Message);
                return Results.Problem("SePay chưa phản hồi.", statusCode: StatusCodes.Status502BadGateway);
            }
        });

        routes.MapGet("/status", async (
            HttpContext httpContext,
            ClaimsPrincipal principal,
            SePayConnectionService connections,
            WalletService wallets,
            BankSynchronization bank,
            CancellationToken ct) =>
        {
            var ownerId = RequestOwner.GetId(principal);
            var effectiveWebhookBaseUrl = ResolvePublicWebhookBaseUrl(publicWebhookBaseUrl, httpContext.Request, isDevelopment);
            using var healCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            healCts.CancelAfter(TimeSpan.FromSeconds(5));
            try
            {
                var newlyHealed = await connections.EnsureWebhookRegisteredAsync(ownerId, effectiveWebhookBaseUrl, healCts.Token);
                if (newlyHealed)
                {
                    var userWallets = await wallets.ListWalletsAsync(ownerId, healCts.Token);
                    var gateway = connections.CreateUserGateway(ownerId);
                    foreach (var wallet in userWallets.Where(w =>
                                 w.ArchivedAt is null &&
                                 w.DeletedAt is null &&
                                 string.Equals(w.Provider, Provider, StringComparison.OrdinalIgnoreCase)))
                    {
                        try
                        {
                            await bank.SynchronizeAsync(ownerId, wallet.Id, Provider, gateway, healCts.Token);
                        }
                        catch (Exception error) when (error is HttpRequestException or LedgerRuleException ||
                                                      (error is OperationCanceledException && !ct.IsCancellationRequested))
                        {
                            // Best-effort passive backfill after healing webhook registration.
                        }
                    }
                }
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                // Keep GET /status responsive when upstream SePay healing exceeds the 5-second budget.
            }

            return await connections.GetStatusAsync(ownerId, xePayEnabled, ct);
        });

        routes.MapPost("/oauth/start", (
            ClaimsPrincipal principal,
            StartSePayOAuthRequest request,
            SePayConnectionService connections,
            TimeProvider clock) =>
        {
            if (!connections.IsConfigured)
            {
                return Results.Problem(
                    "Máy chủ chưa cấu hình SePay OAuth 2.0 (cần SePay:ClientId và SePay:ClientSecret).",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var redirectUri = ValidateRedirectUri(
                request.RedirectUri,
                normalizedOrigins,
                normalizedExplicitUris,
                publicWebhookOrigin,
                isDevelopment);
            var ownerId = RequestOwner.GetId(principal);
            var state = BuildState(ownerId, redirectUri, signingKeyBytes, clock.GetUtcNow());
            var authorizeUrl = connections.BuildAuthorizeUrl(redirectUri, state);
            return TypedResults.Ok(new StartSePayOAuthResponse(authorizeUrl, state));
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

            var redirectUri = ValidateRedirectUri(
                request.RedirectUri,
                normalizedOrigins,
                normalizedExplicitUris,
                publicWebhookOrigin,
                isDevelopment);
            var ownerId = RequestOwner.GetId(principal);
            if (!VerifyState(request.State, ownerId, redirectUri, signingKeyBytes, clock.GetUtcNow()))
            {
                throw new LedgerRuleException("Phiên xác thực SePay không hợp lệ hoặc đã hết hạn. Vui lòng thử kết nối lại.");
            }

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

            var ownerId = RequestOwner.GetId(principal);
            var linked = await bank.LinkedAccountIdsAsync(Provider, ct);
            var gateway = connections.CreateUserGateway(ownerId);
            var accounts = await gateway.ListAccountsAsync(ct);
            return TypedResults.Ok(accounts.Where(account => !linked.Contains(account.Id)).ToArray());
        });

        routes.MapPost("/links", async (
            HttpContext httpContext,
            ClaimsPrincipal principal,
            LinkXePayRequest request,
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
            if (request.ExistingWalletId is null && request.InitialBalanceVnd is null)
            {
                throw new LedgerRuleException("Nhập số dư ban đầu hợp lệ khi liên kết tài khoản SePay.");
            }

            var gateway = connections.CreateUserGateway(ownerId);
            var account = await gateway.ReadAccountAsync(request.AccountId, ct);

            var linked = await bank.LinkAsync(
                ownerId, Provider, account, ct,
                request.ExistingWalletId, request.Name, request.ExpectedManualBalanceVnd,
                request.InitialBalanceVnd);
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
            await connections.EnsureWebhookRegisteredAsync(
                ownerId,
                ResolvePublicWebhookBaseUrl(publicWebhookBaseUrl, httpContext.Request, isDevelopment),
                ct);
            var gateway = connections.CreateUserGateway(ownerId);
            try
            {
                return TypedResults.Ok(await bank.SynchronizeAsync(ownerId, walletId, Provider, gateway, ct));
            }
            catch (Exception error) when (error is HttpRequestException ||
                                          (error is OperationCanceledException && !ct.IsCancellationRequested))
            {
                await bank.NotifySyncFailureAsync(ownerId, walletId, ct);
                return Results.Problem("Chưa đồng bộ được SePay. Vui lòng thử lại.", statusCode: StatusCodes.Status502BadGateway);
            }
        });
    }

    public static void MapSePayWebhook(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/v1/sepay/oauth/mobile-callback", (HttpContext context) =>
            {
                var query = context.Request.Query;
                var pairs = new List<string>(4);
                foreach (var key in new[] { "code", "state", "error", "error_description" })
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
                var htmlEncodedHref = System.Net.WebUtility.HtmlEncode(deepLink);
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
            .WithMetadata(new RequestSizeLimitAttribute(32_768));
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
            if (!TryParseWebhookMovement(doc.RootElement, out var movement, out var subAccount))
            {
                return Results.BadRequest();
            }

            await bank.ApplyMovementAsync(Provider, movement, ct, expectedOwnerId: userId);
            if (!string.IsNullOrWhiteSpace(subAccount) &&
                !string.Equals(subAccount, movement.AccountId, StringComparison.OrdinalIgnoreCase))
            {
                await bank.ApplyMovementAsync(Provider, movement with { AccountId = subAccount }, ct, expectedOwnerId: userId);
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

    private static bool TryParseWebhookMovement(JsonElement root, out BankMovement movement, out string? subAccount)
    {
        movement = default!;
        subAccount = null;
        if (root.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        var rawId = ReadId(root, "id");
        var rawSubAccount = ReadString(root, "subAccount") ?? ReadString(root, "sub_account");
        subAccount = string.IsNullOrWhiteSpace(rawSubAccount) ? null : rawSubAccount.Trim();
        var accountNumber = ReadString(root, "accountNumber")
            ?? ReadString(root, "account_number")
            ?? subAccount;
        var transferType = ReadString(root, "transferType") ?? ReadString(root, "transfer_type");
        var transferAmount = ReadVnd(root, "transferAmount");
        if (transferAmount <= 0)
        {
            transferAmount = ReadVnd(root, "transfer_amount");
        }

        if (string.IsNullOrWhiteSpace(rawId) ||
            string.IsNullOrWhiteSpace(accountNumber) ||
            transferAmount <= 0)
        {
            return false;
        }

        bool isExpense;
        if (string.Equals(transferType, "out", StringComparison.OrdinalIgnoreCase))
        {
            isExpense = true;
        }
        else if (string.Equals(transferType, "in", StringComparison.OrdinalIgnoreCase))
        {
            isExpense = false;
        }
        else
        {
            return false;
        }

        var rawDate = ReadString(root, "transactionDate") ?? ReadString(root, "transaction_date");
        if (!TryParseVietnamTimestamp(rawDate, out var occurredAt))
        {
            return false;
        }

        var rawNote = ReadString(root, "content")
            ?? ReadString(root, "transaction_content")
            ?? ReadString(root, "description");
        var note = string.IsNullOrWhiteSpace(rawNote)
            ? null
            : (rawNote.Length <= 200 ? rawNote : rawNote[..200]);

        movement = new BankMovement(
            $"sepay:{rawId}",
            accountNumber.Trim(),
            transferAmount,
            isExpense,
            0,
            occurredAt,
            note,
            HasAuthoritativeBalance: false);
        return true;
    }

    private static string ValidateRedirectUri(
        string? redirectUri,
        HashSet<string> allowedOrigins,
        HashSet<string> explicitUris,
        string? publicWebhookOrigin,
        bool isDevelopment)
    {
        if (string.IsNullOrWhiteSpace(redirectUri) ||
            !Uri.TryCreate(redirectUri.Trim(), UriKind.Absolute, out var uri) ||
            !string.IsNullOrEmpty(uri.Query) ||
            !string.IsNullOrEmpty(uri.Fragment))
        {
            throw new LedgerRuleException("Redirect URI SePay không hợp lệ.");
        }

        var schemeAllowed = isDevelopment
            ? uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps
            : uri.Scheme == Uri.UriSchemeHttps;
        if (!schemeAllowed)
        {
            throw new LedgerRuleException("Redirect URI SePay không hợp lệ.");
        }

        if (explicitUris.Contains(uri.AbsoluteUri))
        {
            return uri.AbsoluteUri;
        }

        var origin = uri.GetLeftPart(UriPartial.Authority);
        var isWebCallbackPath =
            uri.AbsolutePath.EndsWith("/sepay-callback.html", StringComparison.OrdinalIgnoreCase) ||
            uri.AbsolutePath.EndsWith("/sepay-callback", StringComparison.OrdinalIgnoreCase);
        if (isWebCallbackPath &&
            (allowedOrigins.Contains(origin) || (isDevelopment && IsDevelopmentLocalOrigin(uri))))
        {
            return uri.AbsoluteUri;
        }

        var isMobileCallbackPath = string.Equals(
            uri.AbsolutePath,
            "/api/v1/sepay/oauth/mobile-callback",
            StringComparison.OrdinalIgnoreCase);
        if (isMobileCallbackPath &&
            ((!string.IsNullOrWhiteSpace(publicWebhookOrigin) &&
              string.Equals(origin, publicWebhookOrigin, StringComparison.OrdinalIgnoreCase)) ||
             allowedOrigins.Contains(origin) ||
             (isDevelopment && IsDevelopmentLocalOrigin(uri))))
        {
            return uri.AbsoluteUri;
        }

        throw new LedgerRuleException("Redirect URI SePay không được phép.");
    }

    private static bool IsDevelopmentLocalOrigin(Uri uri)
    {
        if (uri.Host is "localhost" or "127.0.0.1")
        {
            return true;
        }

        if (IPAddress.TryParse(uri.Host, out var hostIp) && hostIp.AddressFamily == AddressFamily.InterNetwork)
        {
            var bytes = hostIp.GetAddressBytes();
            return bytes[0] == 10 ||
                   (bytes[0] == 192 && bytes[1] == 168) ||
                   (bytes[0] == 172 && bytes[1] is >= 16 and <= 31);
        }

        return false;
    }

    private static string BuildState(Guid ownerId, string redirectUri, byte[] signingKey, DateTimeOffset now)
    {
        var expiresUnix = now.Add(StateLifetime).ToUnixTimeSeconds();
        var nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(12)).ToLowerInvariant();
        var redirectHash = Base64UrlEncode(SHA256.HashData(Encoding.UTF8.GetBytes(redirectUri)));
        var payload = $"{ownerId:N}|{expiresUnix}|{nonce}|{redirectHash}";
        var encodedPayload = Base64UrlEncode(Encoding.UTF8.GetBytes(payload));
        var signature = Base64UrlEncode(HMACSHA256.HashData(signingKey, Encoding.UTF8.GetBytes(encodedPayload)));
        return $"{encodedPayload}.{signature}";
    }

    private static bool VerifyState(string? state, Guid expectedOwnerId, string expectedRedirectUri, byte[] signingKey, DateTimeOffset now)
    {
        if (string.IsNullOrWhiteSpace(state))
        {
            return false;
        }

        var dot = state.IndexOf('.');
        if (dot <= 0 || dot >= state.Length - 1)
        {
            return false;
        }

        var encodedPayload = state[..dot];
        var suppliedSignature = state[(dot + 1)..];
        var expectedSignature = Base64UrlEncode(HMACSHA256.HashData(signingKey, Encoding.UTF8.GetBytes(encodedPayload)));
        var expectedSigBytes = Encoding.ASCII.GetBytes(expectedSignature);
        var suppliedSigBytes = Encoding.ASCII.GetBytes(suppliedSignature);
        if (expectedSigBytes.Length != suppliedSigBytes.Length ||
            !CryptographicOperations.FixedTimeEquals(expectedSigBytes, suppliedSigBytes))
        {
            return false;
        }

        string payload;
        try
        {
            payload = Encoding.UTF8.GetString(Base64UrlDecode(encodedPayload));
        }
        catch (FormatException)
        {
            return false;
        }

        var parts = payload.Split('|');
        if (parts.Length != 4 ||
            !Guid.TryParseExact(parts[0], "N", out var ownerId) ||
            ownerId != expectedOwnerId ||
            !long.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out var expiresUnix) ||
            now.ToUnixTimeSeconds() > expiresUnix)
        {
            return false;
        }

        var expectedRedirectHash = Base64UrlEncode(SHA256.HashData(Encoding.UTF8.GetBytes(expectedRedirectUri)));
        return string.Equals(parts[3], expectedRedirectHash, StringComparison.Ordinal);
    }

    private static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] Base64UrlDecode(string input)
    {
        var padded = input.Replace('-', '+').Replace('_', '/');
        padded = (padded.Length % 4) switch
        {
            2 => padded + "==",
            3 => padded + "=",
            _ => padded
        };
        return Convert.FromBase64String(padded);
    }

    private static bool TryParseVietnamTimestamp(string? raw, out DateTimeOffset timestamp)
    {
        timestamp = default;
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        var trimmed = raw.Trim();
        if (DateTimeOffset.TryParse(
                trimmed,
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AllowWhiteSpaces,
                out var explicitOffset) &&
            (trimmed.EndsWith('Z') || trimmed.Contains('+', StringComparison.Ordinal) ||
             (trimmed.Length > 19 && trimmed[19..].Contains('-', StringComparison.Ordinal))))
        {
            timestamp = explicitOffset;
            return true;
        }

        if (DateTime.TryParseExact(trimmed, DateTimeFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var local))
        {
            timestamp = new DateTimeOffset(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), VietnamOffset);
            return true;
        }

        return false;
    }

    private static string? ReadString(JsonElement obj, string propertyName) =>
        obj.TryGetProperty(propertyName, out var prop) && prop.ValueKind == JsonValueKind.String
            ? prop.GetString()?.Trim()
            : null;

    private static string? ReadId(JsonElement obj, string propertyName)
    {
        if (!obj.TryGetProperty(propertyName, out var prop))
        {
            return null;
        }

        return prop.ValueKind switch
        {
            JsonValueKind.String => prop.GetString()?.Trim(),
            JsonValueKind.Number => prop.GetRawText(),
            _ => null
        };
    }

    private static long ReadVnd(JsonElement obj, string propertyName) =>
        TryReadNullableVnd(obj, propertyName, out var value) ? value : 0;

    private static bool TryReadNullableVnd(JsonElement obj, string propertyName, out long value)
    {
        value = 0;
        if (!obj.TryGetProperty(propertyName, out var prop) || prop.ValueKind == JsonValueKind.Null)
        {
            return false;
        }

        if (prop.ValueKind == JsonValueKind.Number)
        {
            if (prop.TryGetInt64(out var integer))
            {
                value = integer;
                return true;
            }

            if (prop.TryGetDecimal(out var dec))
            {
                value = (long)decimal.Round(dec, 0, MidpointRounding.AwayFromZero);
                return true;
            }
        }
        else if (prop.ValueKind == JsonValueKind.String)
        {
            var text = prop.GetString()?.Trim();
            if (!string.IsNullOrEmpty(text) &&
                decimal.TryParse(text, NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed))
            {
                value = (long)decimal.Round(parsed, 0, MidpointRounding.AwayFromZero);
                return true;
            }
        }

        return false;
    }
}

internal sealed record RestoreRequest(string? Name);
internal sealed record UnlinkRequest(string AccountId, long BalanceVnd);
internal sealed record CreateSourceWalletRequest(string Name, long OpeningBalanceVnd, string? SourceType, string? Color, string? Icon);
internal sealed record CreatePurposeWalletRequest(string Name, string? Color, string? Icon);
internal sealed record UpdateWalletRequest(string? Name, string? SourceType, bool? IsActive, string? Color, string? Icon);
internal sealed record SetPurposeStatusRequest(bool IsActive);
internal sealed record CreateTransactionRequest(Guid RequestId, Guid SourceWalletId, Guid? PurposeWalletId, bool IsExpense, long AmountVnd, DateTimeOffset OccurredAt, string? Note);
internal sealed record ClassifyTransactionRequest(Guid? PurposeWalletId);
internal sealed record EditManualEntryRequest(long AmountVnd, DateTimeOffset OccurredAt, Guid? PurposeWalletId, string? Note, Guid? SourceWalletId = null);
internal sealed record PairTransferRequest(Guid OutgoingId, Guid IncomingId);
internal sealed record CreateCounterpartRequest(Guid LinkedEntryId, Guid ManualWalletId);
internal sealed record CreateManualTransferRequest(Guid RequestId, Guid FromWalletId, Guid ToWalletId, long AmountVnd, DateTimeOffset OccurredAt, string? Note);
internal sealed record TransferResult(Guid TransferId);
internal sealed record CreateXePayAccountRequest(string Institution, string Name, long OpeningBalanceVnd);
internal sealed record LinkXePayRequest(string AccountId, Guid? ExistingWalletId, string? Name, long? ExpectedManualBalanceVnd, long? ExpectedProviderBalanceVnd, long? InitialBalanceVnd = null);
internal sealed record StartSePayOAuthRequest(string RedirectUri);
internal sealed record StartSePayOAuthResponse(string AuthorizeUrl, string State);
internal sealed record CompleteSePayOAuthRequest(string Code, string State, string RedirectUri);
