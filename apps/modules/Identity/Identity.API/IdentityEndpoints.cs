// Purpose: Configure JWT Bearer authentication, OpenAPI security metadata and Identity/Moderation HTTP endpoints.
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Identity.Api;

/// <summary>JWT signing, validation and OpenAPI security scheme configuration.</summary>
public static class IdentityAuthentication
{
    private const string Issuer = "Pumo";

    public static void AddBearerDocumentation(this OpenApiOptions options)
    {
        options.AddDocumentTransformer((document, _, _) =>
        {
            document.Components ??= new OpenApiComponents();
            document.Components.SecuritySchemes ??= new Dictionary<string, IOpenApiSecurityScheme>();
            document.Components.SecuritySchemes["Bearer"] = new OpenApiSecurityScheme
            {
                Type = SecuritySchemeType.Http,
                Scheme = "bearer",
                BearerFormat = "JWT"
            };
            return Task.CompletedTask;
        });

        options.AddOperationTransformer((operation, context, _) =>
        {
            if (context.Description.ActionDescriptor.EndpointMetadata.OfType<IAuthorizeData>().Any())
            {
                operation.Security ??= [];
                operation.Security.Add(new OpenApiSecurityRequirement
                {
                    [new OpenApiSecuritySchemeReference("Bearer", context.Document)] = []
                });
            }

            return Task.CompletedTask;
        });
    }

    public static void AddPumoAuthentication(this IServiceCollection services, string signingKey)
    {
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(signingKey));
        if (key.KeySize < 256)
        {
            throw new InvalidOperationException("Identity:SigningKey must contain at least 32 bytes.");
        }

        services.AddSingleton(key);
        services.AddAuthorization();
        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>
        {
            options.MapInboundClaims = false;
            options.TokenValidationParameters = new TokenValidationParameters
            {
                ValidIssuer = Issuer,
                ValidAudience = Issuer,
                ValidateIssuer = true,
                ValidateAudience = true,
                IssuerSigningKey = key,
                ValidateIssuerSigningKey = true,
                ValidateLifetime = true,
                RequireExpirationTime = true,
                RequireSignedTokens = true,
                ClockSkew = TimeSpan.Zero,
                RoleClaimType = "role",
                NameClaimType = JwtRegisteredClaimNames.Sub,
                ValidAlgorithms = [SecurityAlgorithms.HmacSha256]
            };
            options.Events = new JwtBearerEvents
            {
                OnMessageReceived = context =>
                {
                    context.Token = BrowserSession.Read(context.Request);
                    return Task.CompletedTask;
                },
                OnTokenValidated = context =>
                {
                    if (!Guid.TryParse(context.Principal?.FindFirstValue("sub"), out _) ||
                        !Guid.TryParse(context.Principal?.FindFirstValue("sid"), out _) ||
                        string.IsNullOrWhiteSpace(context.Principal?.FindFirstValue("role")) ||
                        !BrowserSession.Matches(context.Request, context.Principal))
                    {
                        context.Fail("Malformed Pumo session claims.");
                    }

                    return Task.CompletedTask;
                }
            };
        });
    }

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

    /// <summary>Signs a revocable session access JWT using HMAC-SHA256.</summary>
    public static string Sign(SessionSummary session, SymmetricSecurityKey key)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(key);
        var token = new JwtSecurityToken(
            Issuer,
            Issuer,
            [
                new Claim("sub", session.AccountId.ToString()),
                new Claim("sid", session.Id.ToString()),
                new Claim("role", session.Role)
            ],
            expires: session.ExpiresAt.UtcDateTime,
            signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));

        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}

/// <summary>HTTP endpoints for account verification, session authentication, profile and moderation.</summary>
public static class IdentityEndpoints
{
    private const string DeviceHeaderName = "X-Pumo-Device";

    private static string ReadDeviceId(HttpContext context)
    {
        var headerValue = context.Request.Headers[DeviceHeaderName].ToString();
        if (Guid.TryParse(headerValue, out var headerId) && headerId != Guid.Empty)
        {
            return headerId.ToString("N");
        }

        if (Guid.TryParse(context.Request.Cookies["pumo-device"], out var cookieId) && cookieId != Guid.Empty)
        {
            return cookieId.ToString("N");
        }

        return Guid.NewGuid().ToString("N");
    }

    private sealed record GoogleLoginRequest(string Credential, string? DeviceLabel = null);
    private sealed record ZaloOAuthStartRequest(string RedirectUri, string? Mode = null);
    private sealed record ZaloOAuthStartResponse(string AuthorizeUrl, string State, string CodeVerifier);
    private sealed record ZaloOAuthCompleteRequest(
        string Code,
        string State,
        string RedirectUri,
        string? CodeVerifier = null,
        string? DeviceLabel = null);
    private const string ZaloPkceCookieName = "pumo-zalo-pkce";

    private static string? ResolveZaloCodeVerifier(HttpContext context, string? supplied)
    {
        if (!string.IsNullOrWhiteSpace(supplied)) return supplied.Trim();
        return context.Request.Cookies.TryGetValue(ZaloPkceCookieName, out var cookieVerifier) &&
               !string.IsNullOrWhiteSpace(cookieVerifier)
            ? cookieVerifier.Trim()
            : null;
    }

    private static void ClearZaloPkceCookie(HttpContext context) =>
        context.Response.Cookies.Delete(ZaloPkceCookieName, new CookieOptions
        {
            HttpOnly = true,
            Secure = context.Request.IsHttps,
            SameSite = context.Request.IsHttps ? SameSiteMode.None : SameSiteMode.Lax,
            Path = "/api/v1/identity/zalo"
        });

    private static IResult FinishLogin(HttpContext context, string deviceId, SessionSummary? session, SymmetricSecurityKey key)
    {
        if (session is not null)
        {
            context.Response.Headers[DeviceHeaderName] = deviceId;
            context.Response.Cookies.Append("pumo-device", deviceId, new CookieOptions
            {
                HttpOnly = true,
                Secure = context.Request.IsHttps,
                SameSite = context.Request.IsHttps ? SameSiteMode.None : SameSiteMode.Lax,
                MaxAge = TimeSpan.FromDays(365),
                Path = "/"
            });
        }

        if (session is null)
            return Results.Unauthorized();

        var jwt = IdentityAuthentication.Sign(session, key);
        return context.Request.Headers[BrowserSession.Header].ToString() == "login"
            ? BrowserSession.Issue(context, jwt, session.Id, session.ExpiresAt)
            : Results.Ok(new TokenResponse(jwt, session.ExpiresAt));
    }

    /// <summary>Maps local account registration, password recovery, login, Google/Zalo OAuth, session and profile endpoints.</summary>
    public static void MapLocalIdentityEndpoints(
        this IEndpointRouteBuilder app,
        string? googleClientId = null,
        string? zaloStateSigningKey = null,
        IReadOnlyCollection<string>? allowedZaloRedirectOrigins = null,
        IReadOnlyCollection<string>? allowedZaloRedirectUris = null,
        bool isDevelopment = false)
    {
        var zaloStateService = string.IsNullOrWhiteSpace(zaloStateSigningKey)
            ? null
            : new ZaloOAuthStateService(
                zaloStateSigningKey,
                allowedZaloRedirectOrigins,
                allowedZaloRedirectUris,
                isDevelopment);
        var routes = app.MapGroup("/api/v1/identity")
            .WithTags("Tài khoản");
        var otpRequests = routes.MapGroup("").AddEndpointFilter(async (context, next) =>
        {
            var otpSender = context.HttpContext.RequestServices.GetRequiredService<IOtpEmailSender>();
            if (!otpSender.IsConfigured)
            {
                return Results.Problem("Tạm thời chưa gửi được email xác minh. Vui lòng thử lại.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            try { return await next(context); }
            catch (OtpDeliveryException)
            {
                return Results.Problem("Tạm thời chưa gửi được email xác minh. Vui lòng thử lại.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }
        });
        routes.MapGet("/google/config", () => Results.Ok(new { clientId = googleClientId }));
        routes.MapGet("/zalo/config", (HttpContext context) =>
        {
            var zaloAuth = context.RequestServices.GetService<IZaloAuthClient>();
            return Results.Ok(new { enabled = zaloAuth?.IsConfigured == true });
        });

        routes.MapPost("/zalo/start", async (
            ZaloOAuthStartRequest request,
            SessionService sessions,
            TimeProvider clock,
            HttpContext context,
            CancellationToken ct) =>
        {
            var zaloAuth = context.RequestServices.GetService<IZaloAuthClient>();
            if (zaloAuth is not { IsConfigured: true } || zaloStateService is null)
            {
                return Results.Problem("Đăng nhập Zalo chưa được cấu hình.", statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var mode = string.Equals(request.Mode, "link", StringComparison.OrdinalIgnoreCase) ? "link" : "login";
            var ownerId = Guid.Empty;
            if (mode == "link")
            {
                if (context.User.Identity?.IsAuthenticated != true)
                {
                    return Results.Unauthorized();
                }

                if (!context.User.IsInRole(AccountRoleNames.User))
                {
                    return Results.Forbid();
                }

                ownerId = RequestOwner.GetId(context.User);
                var sessionId = RequestOwner.GetSessionId(context.User);
                if (sessionId == Guid.Empty || !await sessions.IsActiveAsync(ownerId, sessionId, AccountRoleNames.User, ct))
                {
                    return Results.Unauthorized();
                }
            }

            var redirectUri = zaloStateService.ValidateRedirectUri(request.RedirectUri);
            var pkce = ZaloOAuthStateService.GeneratePkcePair();
            var state = zaloStateService.BuildState(mode, ownerId, redirectUri, pkce.CodeVerifier, clock.GetUtcNow());
            var authorizeUrl = zaloAuth.BuildAuthorizeUrl(redirectUri, pkce.CodeChallenge, state);
            context.Response.Cookies.Append(ZaloPkceCookieName, pkce.CodeVerifier, new CookieOptions
            {
                HttpOnly = true,
                Secure = context.Request.IsHttps,
                SameSite = context.Request.IsHttps ? SameSiteMode.None : SameSiteMode.Lax,
                MaxAge = TimeSpan.FromMinutes(10),
                Path = "/api/v1/identity/zalo"
            });
            return TypedResults.Ok(new ZaloOAuthStartResponse(authorizeUrl, state, pkce.CodeVerifier));
        }).RequireRateLimiting("auth")
          .Produces<ZaloOAuthStartResponse>()
          .ProducesProblem(StatusCodes.Status503ServiceUnavailable);

        routes.MapPost("/zalo/complete", async (
            ZaloOAuthCompleteRequest request,
            SessionService sessions,
            SymmetricSecurityKey key,
            TimeProvider clock,
            HttpContext context,
            CancellationToken ct) =>
        {
            var zaloAuth = context.RequestServices.GetService<IZaloAuthClient>();
            if (zaloAuth is not { IsConfigured: true } || zaloStateService is null)
            {
                return Results.Problem("Đăng nhập Zalo chưa được cấu hình.", statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            if (string.IsNullOrWhiteSpace(request.Code) || request.Code.Length > 4096)
            {
                return Results.Unauthorized();
            }

            var redirectUri = zaloStateService.ValidateRedirectUri(request.RedirectUri);
            var codeVerifier = ResolveZaloCodeVerifier(context, request.CodeVerifier);
            ClearZaloPkceCookie(context);
            zaloStateService.VerifyState(request.State, "login", Guid.Empty, redirectUri, codeVerifier ?? "", clock.GetUtcNow());

            ZaloIdentityPayload? identity;
            try
            {
                identity = await zaloAuth.ExchangeCodeAsync(request.Code, codeVerifier!, ct);
            }
            catch (ExternalAuthUnavailableException)
            {
                return Results.Problem("Dịch vụ xác thực Zalo tạm thời không sẵn sàng. Vui lòng thử lại.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            if (identity is null || string.IsNullOrWhiteSpace(identity.Subject))
            {
                return Results.Unauthorized();
            }

            var deviceId = ReadDeviceId(context);
            var deviceLabel = DeviceLabelParser.Resolve(context, request.DeviceLabel);
            var session = await sessions.LoginZaloAsync(identity.Subject, identity.Name, deviceId, ct, deviceLabel);
            if (session is not null)
            {
                await ActivityLog.RecordAsync(context, session.AccountId, UserActivityEvents.LoginSuccess, "authentication");
            }

            return FinishLogin(context, deviceId, session, key);
        }).RequireRateLimiting("auth")
          .Produces<TokenResponse>()
          .Produces(StatusCodes.Status401Unauthorized)
          .ProducesProblem(StatusCodes.Status503ServiceUnavailable);

        routes.MapPost("/zalo/link", async (
            ZaloOAuthCompleteRequest request,
            ClaimsPrincipal user,
            AccountService accounts,
            TimeProvider clock,
            HttpContext context,
            CancellationToken ct) =>
        {
            var zaloAuth = context.RequestServices.GetService<IZaloAuthClient>();
            if (zaloAuth is not { IsConfigured: true } || zaloStateService is null)
            {
                return Results.Problem("Đăng nhập Zalo chưa được cấu hình.", statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var userId = RequestOwner.GetId(user);
            var redirectUri = zaloStateService.ValidateRedirectUri(request.RedirectUri);
            var codeVerifier = ResolveZaloCodeVerifier(context, request.CodeVerifier);
            ClearZaloPkceCookie(context);
            zaloStateService.VerifyState(request.State, "link", userId, redirectUri, codeVerifier ?? "", clock.GetUtcNow());

            ZaloIdentityPayload? identity;
            try
            {
                identity = await zaloAuth.ExchangeCodeAsync(request.Code, codeVerifier!, ct);
            }
            catch (ExternalAuthUnavailableException)
            {
                return Results.Problem("Dịch vụ xác thực Zalo tạm thời không sẵn sàng. Vui lòng thử lại.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            if (identity is null || string.IsNullOrWhiteSpace(identity.Subject))
            {
                return Results.Problem("Không thể xác thực tài khoản Zalo.", statusCode: StatusCodes.Status422UnprocessableEntity);
            }

            var summary = await accounts.LinkZaloAsync(userId, identity.Subject, ct);
            await ActivityLog.RecordAsync(context, userId, UserActivityEvents.ProfileUpdate, "profile");
            return Results.Ok(summary);
        }).RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
          .RequireRateLimiting("authenticated-api")
          .Produces<AccountSummary>()
          .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

        routes.MapDelete("/zalo/link", async (
            ClaimsPrincipal user,
            AccountService accounts,
            HttpContext context,
            CancellationToken ct) =>
        {
            var userId = RequestOwner.GetId(user);
            var summary = await accounts.UnlinkZaloAsync(userId, ct);
            await ActivityLog.RecordAsync(context, userId, UserActivityEvents.ProfileUpdate, "profile");
            return Results.Ok(summary);
        }).RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
          .RequireRateLimiting("authenticated-api")
          .Produces<AccountSummary>()
          .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

        routes.MapGet("/telegram/config", (HttpContext context) =>
        {
            var verifier = context.RequestServices.GetService<ITelegramAuthVerifier>();
            return verifier is { IsConfigured: true }
                ? Results.Ok(new { enabled = true, botId = verifier.BotId, botUsername = verifier.BotUsername })
                : Results.Ok(new { enabled = false, botId = (string?)null, botUsername = (string?)null });
        });

        routes.MapPost("/telegram/complete", async (
            TelegramLoginRequest request,
            SessionService sessions,
            SymmetricSecurityKey key,
            TimeProvider clock,
            HttpContext context,
            CancellationToken ct) =>
        {
            var verifier = context.RequestServices.GetService<ITelegramAuthVerifier>();
            if (verifier is not { IsConfigured: true })
            {
                return Results.Problem("Đăng nhập Telegram chưa được cấu hình.", statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var identity = verifier.Verify(
                new TelegramAuthPayload(
                    request.Id,
                    request.FirstName,
                    request.LastName,
                    request.Username,
                    request.PhotoUrl,
                    request.AuthDate,
                    request.Hash ?? ""),
                clock.GetUtcNow());
            if (identity is null)
            {
                return Results.Unauthorized();
            }

            var deviceId = ReadDeviceId(context);
            var deviceLabel = DeviceLabelParser.Resolve(context, request.DeviceLabel);
            var session = await sessions.LoginTelegramAsync(identity.Subject, identity.Name, deviceId, ct, deviceLabel);
            if (session is not null)
            {
                await ActivityLog.RecordAsync(context, session.AccountId, UserActivityEvents.LoginSuccess, "authentication");
            }

            return FinishLogin(context, deviceId, session, key);
        }).RequireRateLimiting("auth")
          .Produces<TokenResponse>()
          .Produces(StatusCodes.Status401Unauthorized)
          .ProducesProblem(StatusCodes.Status503ServiceUnavailable);

        routes.MapPost("/telegram/link", async (
            TelegramLoginRequest request,
            ClaimsPrincipal user,
            AccountService accounts,
            TimeProvider clock,
            HttpContext context,
            CancellationToken ct) =>
        {
            var verifier = context.RequestServices.GetService<ITelegramAuthVerifier>();
            if (verifier is not { IsConfigured: true })
            {
                return Results.Problem("Đăng nhập Telegram chưa được cấu hình.", statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var identity = verifier.Verify(
                new TelegramAuthPayload(
                    request.Id,
                    request.FirstName,
                    request.LastName,
                    request.Username,
                    request.PhotoUrl,
                    request.AuthDate,
                    request.Hash ?? ""),
                clock.GetUtcNow());
            if (identity is null)
            {
                return Results.Problem("Không thể xác thực tài khoản Telegram.", statusCode: StatusCodes.Status422UnprocessableEntity);
            }

            var userId = RequestOwner.GetId(user);
            var summary = await accounts.LinkTelegramAsync(userId, identity.Subject, ct);
            await ActivityLog.RecordAsync(context, userId, UserActivityEvents.ProfileUpdate, "profile");
            return Results.Ok(summary);
        }).RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
          .RequireRateLimiting("authenticated-api")
          .Produces<AccountSummary>()
          .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

        routes.MapDelete("/telegram/link", async (
            ClaimsPrincipal user,
            AccountService accounts,
            HttpContext context,
            CancellationToken ct) =>
        {
            var userId = RequestOwner.GetId(user);
            var summary = await accounts.UnlinkTelegramAsync(userId, ct);
            await ActivityLog.RecordAsync(context, userId, UserActivityEvents.ProfileUpdate, "profile");
            return Results.Ok(summary);
        }).RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
          .RequireRateLimiting("authenticated-api")
          .Produces<AccountSummary>()
          .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

        otpRequests.MapPost("/email/link/request", async (RequestResetRequest request, VerificationService verification,
            IOtpEmailSender sender, ClaimsPrincipal user, CancellationToken ct) =>
        {
            await verification.RequestEmailLinkAsync(RequestOwner.GetId(user), RequestOwner.GetSessionId(user),
                request.Email, (issued, token) => sender.SendOtpAsync(issued, false, token), ct);
            return Results.NoContent();
        }).RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User)).RequireRateLimiting("auth");

        routes.MapPost("/email/link/confirm", (ConfirmOtpRequest request, VerificationService verification,
            ClaimsPrincipal user, CancellationToken ct) =>
            verification.ConfirmEmailLinkAsync(RequestOwner.GetId(user), RequestOwner.GetSessionId(user),
                request.Email, request.Code, request.NewPassword, ct))
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User)).RequireRateLimiting("auth");

        routes.MapPost("/google/link", async (GoogleLoginRequest request, IGoogleTokenVerifier verifier,
            AccountService accounts, ClaimsPrincipal user, CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(googleClientId))
                return Results.Problem("Google chưa được cấu hình.", statusCode: StatusCodes.Status503ServiceUnavailable);
            if (string.IsNullOrWhiteSpace(request.Credential) || request.Credential.Length > 16384)
                throw new IdentityRuleException("Thông tin xác thực Google không hợp lệ.");
            GoogleIdentityPayload? identity;
            try { identity = await verifier.VerifyAsync(request.Credential, googleClientId, ct); }
            catch (ExternalAuthUnavailableException)
            {
                return Results.Problem("Không thể xác thực Google lúc này.", statusCode: StatusCodes.Status503ServiceUnavailable);
            }
            if (identity is null || !identity.EmailVerified || string.IsNullOrWhiteSpace(identity.Subject) ||
                string.IsNullOrWhiteSpace(identity.Email) || !(identity.Email.EndsWith("@gmail.com", StringComparison.OrdinalIgnoreCase) ||
                identity.Email.EndsWith("@googlemail.com", StringComparison.OrdinalIgnoreCase) || !string.IsNullOrWhiteSpace(identity.HostedDomain)))
                throw new IdentityRuleException("Hãy dùng tài khoản Gmail hoặc Google Workspace đã xác minh.");
            return Results.Ok(await accounts.LinkGoogleAsync(RequestOwner.GetId(user), identity.Subject, identity.Email, ct));
        }).RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User)).RequireRateLimiting("auth");

        otpRequests.MapPost("/registration/request", async (RegisterAccountRequest request, VerificationService verification, IOtpEmailSender otpSender, HttpContext context, CancellationToken ct) =>
        {
            await verification.RequestCodeAsync(request.Email, request.Name, request.Password, false, ct,
                (issued, token) => otpSender.SendOtpAsync(issued, isPasswordReset: false, token),
                otpSender.SendRegistrationWarningAsync,
                ClientIpPartition.ResolveClientIpPartitionKey(context),
                context.Request.Headers[DeviceHeaderName].ToString());
            return Results.NoContent();
        }).RequireRateLimiting("auth");

        routes.MapPost("/registration/confirm", (ConfirmOtpRequest request, VerificationService verification, HttpContext context, CancellationToken ct) =>
            verification.ConfirmCodeAsync(request.Email, request.Code, null, false, ct,
                context.Request.Headers[DeviceHeaderName].ToString()))
            .RequireRateLimiting("auth");

        otpRequests.MapPost("/password/reset/request", async (RequestResetRequest request, VerificationService verification, IOtpEmailSender otpSender, CancellationToken ct) =>
        {
            await verification.RequestCodeAsync(request.Email, null, null, true, ct,
                (issued, token) => otpSender.SendOtpAsync(issued, isPasswordReset: true, token));
            return Results.NoContent();
        }).RequireRateLimiting("auth");

        routes.MapPost("/password/reset/confirm", async (ConfirmOtpRequest request, VerificationService verification, HttpContext context, CancellationToken ct) =>
        {
            var summary = await verification.ConfirmCodeAsync(request.Email, request.Code, request.NewPassword, true, ct);
            await ActivityLog.RecordAsync(context, summary.Id, UserActivityEvents.PasswordReset, "authentication");
            return summary;
        }).RequireRateLimiting("auth");

        routes.MapPost("/login", async (
            LoginAccountRequest request,
            SessionService sessions,
            SymmetricSecurityKey key,
            HttpContext context,
            CancellationToken ct) =>
        {
            var deviceId = ReadDeviceId(context);
            var deviceLabel = DeviceLabelParser.Resolve(context, request.DeviceLabel);
            var (session, evaluated) = await sessions.AuthenticateAsync(
                request.Email, request.Password, request.Moderator, ct, deviceId, deviceLabel);
            if (evaluated)
            {
                await ActivityLog.LoginAsync(context, request.Email, session is not null, deviceLabel);
            }

            return FinishLogin(context, deviceId, session, key);
        }).RequireRateLimiting("auth").Produces<TokenResponse>().Produces(StatusCodes.Status401Unauthorized);

        routes.MapPost("/google", async (GoogleLoginRequest request, SessionService sessions,
            IGoogleTokenVerifier googleVerifier, SymmetricSecurityKey key, HttpContext context, CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(googleClientId))
                return Results.Problem("Đăng nhập Google chưa được cấu hình.", statusCode: StatusCodes.Status503ServiceUnavailable);
            if (string.IsNullOrWhiteSpace(request.Credential) || request.Credential.Length > 16384)
                return Results.Unauthorized();
            GoogleIdentityPayload? identity;
            try
            {
                identity = await googleVerifier.VerifyAsync(request.Credential, googleClientId, ct);
            }
            catch (ExternalAuthUnavailableException)
            {
                return Results.Problem("Dịch vụ xác thực Google tạm thời không sẵn sàng. Vui lòng thử lại.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }
            if (identity is null || !identity.EmailVerified || string.IsNullOrWhiteSpace(identity.Subject) || string.IsNullOrWhiteSpace(identity.Email))
                return Results.Unauthorized();
            var authoritative = identity.Email.EndsWith("@gmail.com", StringComparison.OrdinalIgnoreCase) ||
                identity.Email.EndsWith("@googlemail.com", StringComparison.OrdinalIgnoreCase) ||
                !string.IsNullOrWhiteSpace(identity.HostedDomain);
            var deviceId = ReadDeviceId(context);
            var deviceLabel = DeviceLabelParser.Resolve(context, request.DeviceLabel);
            var session = await sessions.LoginGoogleAsync(identity.Subject, identity.Email, identity.Name,
                authoritative, deviceId, ct, deviceLabel);
            if (session is not null)
            {
                // Log by account id: the Google email may differ from the stored one after an email change.
                await ActivityLog.RecordAsync(context, session.AccountId, UserActivityEvents.LoginSuccess, "authentication");
            }
            else
            {
                await ActivityLog.LoginAsync(context, identity.Email, false, deviceLabel);
            }

            return FinishLogin(context, deviceId, session, key);
        }).RequireRateLimiting("auth").Produces<TokenResponse>().Produces(StatusCodes.Status401Unauthorized);

        routes.MapPost("/session-cookie", (HttpContext context) => BrowserSession.Migrate(context))
            .RequireAuthorization()
            .RequireRateLimiting("authenticated-api");

        routes.MapPost("/logout", async (LogoutRequest request, ClaimsPrincipal user, SessionService sessions, HttpContext context, CancellationToken ct) =>
        {
            var userId = RequestOwner.GetId(user);
            var sessionId = RequestOwner.GetSessionId(user);
            await sessions.RevokeAsync(userId, request.AllDevices ? null : sessionId, ct);
            BrowserSession.Clear(context);
            if (user.IsInRole(AccountRoleNames.User))
            {
                await ActivityLog.RecordAsync(context, userId, UserActivityEvents.Logout, "authentication");
            }
            return TypedResults.NoContent();
        }).RequireAuthorization()
          .RequireRateLimiting("authenticated-api");

        routes.MapGet("/sessions", (ClaimsPrincipal user, SessionService sessions, CancellationToken ct) =>
            sessions.ListActiveAsync(RequestOwner.GetId(user), RequestOwner.GetSessionId(user), ct))
            .RequireAuthorization()
            .RequireRateLimiting("authenticated-api");

        routes.MapDelete("/sessions/{id:guid}", async (Guid id, ClaimsPrincipal user, SessionService sessions, HttpContext context, CancellationToken ct) =>
        {
            var userId = RequestOwner.GetId(user);
            if (await sessions.RevokeAsync(userId, id, ct) == 0)
                return Results.NotFound();

            if (id == RequestOwner.GetSessionId(user))
                BrowserSession.Clear(context);
            if (user.IsInRole(AccountRoleNames.User))
                await ActivityLog.RecordAsync(context, userId, UserActivityEvents.Logout, "authentication");
            return Results.NoContent();
        }).RequireAuthorization()
          .RequireRateLimiting("authenticated-api");

        routes.MapDelete("/sessions", async (bool? keepCurrent, ClaimsPrincipal user, SessionService sessions, HttpContext context, CancellationToken ct) =>
        {
            var userId = RequestOwner.GetId(user);
            var revoked = keepCurrent == true
                ? await sessions.RevokeOthersAsync(userId, RequestOwner.GetSessionId(user), ct)
                : await sessions.RevokeAsync(userId, null, ct);
            if (keepCurrent != true)
                BrowserSession.Clear(context);
            if (revoked > 0 && user.IsInRole(AccountRoleNames.User))
                await ActivityLog.RecordAsync(context, userId, UserActivityEvents.Logout, "authentication");
            return TypedResults.NoContent();
        }).RequireAuthorization()
          .RequireRateLimiting("authenticated-api");

        routes.MapGet("/profile", (ClaimsPrincipal user, AccountService accounts, CancellationToken ct) =>
            accounts.ProfileAsync(RequestOwner.GetId(user), null, ct))
            .RequireAuthorization()
            .RequireRateLimiting("authenticated-api");

        routes.MapPut("/profile", async (UpdateProfileRequest request, ClaimsPrincipal user, AccountService accounts, HttpContext context, CancellationToken ct) =>
        {
            var userId = RequestOwner.GetId(user);
            var profile = await accounts.ProfileAsync(userId, request.Name ?? "", ct);
            if (user.IsInRole(AccountRoleNames.User))
            {
                await ActivityLog.RecordAsync(context, userId, UserActivityEvents.ProfileUpdate, "profile");
            }
            return profile;
        }).RequireAuthorization()
          .RequireRateLimiting("authenticated-api");

        routes.MapPut("/profile/avatar", async (
            IFormFile file,
            ClaimsPrincipal user,
            AccountService accounts,
            HttpContext context,
            CancellationToken ct) =>
        {
            if (file.Length > AccountAvatar.MaxBytes)
            {
                return Results.Problem(
                    detail: "Ảnh vượt quá 128 KiB sau khi nén.",
                    statusCode: StatusCodes.Status413PayloadTooLarge);
            }

            await using var buffer = new MemoryStream(capacity: (int)Math.Min(Math.Max(file.Length, 0), AccountAvatar.MaxBytes));
            await using var stream = file.OpenReadStream();
            var chunk = new byte[8192];
            int read;
            while ((read = await stream.ReadAsync(chunk, ct)) > 0)
            {
                if (buffer.Length + read > AccountAvatar.MaxBytes)
                {
                    return Results.Problem(
                        detail: "Ảnh vượt quá 128 KiB sau khi nén.",
                        statusCode: StatusCodes.Status413PayloadTooLarge);
                }

                buffer.Write(chunk, 0, read);
            }

            try
            {
                var summary = await accounts.SetAvatarAsync(RequestOwner.GetId(user), buffer.ToArray(), ct);
                if (user.IsInRole(AccountRoleNames.User))
                    await ActivityLog.RecordAsync(context, RequestOwner.GetId(user), UserActivityEvents.ProfileUpdate, "profile");
                return Results.Ok(summary);
            }
            catch (AvatarTooLargeException ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: StatusCodes.Status413PayloadTooLarge);
            }
            catch (AvatarFormatException ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: StatusCodes.Status415UnsupportedMediaType);
            }
        }).RequireAuthorization()
          .RequireRateLimiting("avatar-write")
          .DisableAntiforgery()
          .WithMetadata(new RequestSizeLimitAttribute(262_144))
          .Produces<AccountSummary>()
          .ProducesProblem(StatusCodes.Status413PayloadTooLarge)
          .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        routes.MapGet("/profile/avatar", async (
            ClaimsPrincipal user,
            AccountService accounts,
            HttpContext context,
            CancellationToken ct) =>
        {
            var avatar = await accounts.GetAvatarAsync(RequestOwner.GetId(user), ct);
            if (avatar is null)
            {
                return Results.NotFound();
            }

            var hashPrefix = Convert.ToHexStringLower(SHA256.HashData(avatar.Image).AsSpan(0, 8));
            var etag = $"\"{avatar.UpdatedAt.UtcTicks}-{hashPrefix}\"";
            context.Response.Headers.CacheControl = "private, max-age=0, must-revalidate";
            context.Response.Headers.ETag = etag;

            var ifNoneMatch = context.Request.Headers.IfNoneMatch.ToString();
            if (!string.IsNullOrWhiteSpace(ifNoneMatch))
            {
                foreach (var rawTag in ifNoneMatch.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                {
                    var normalized = rawTag.StartsWith("W/", StringComparison.Ordinal) ? rawTag[2..] : rawTag;
                    if (normalized == "*" || string.Equals(normalized, etag, StringComparison.Ordinal))
                    {
                        return Results.StatusCode(StatusCodes.Status304NotModified);
                    }
                }
            }

            return Results.File(avatar.Image, avatar.ContentType);
        }).RequireAuthorization()
          .RequireRateLimiting("avatar-read")
          .Produces(StatusCodes.Status200OK)
          .Produces(StatusCodes.Status304NotModified)
          .Produces(StatusCodes.Status404NotFound);

        routes.MapDelete("/profile/avatar", async (
            ClaimsPrincipal user,
            AccountService accounts,
            HttpContext context,
            CancellationToken ct) =>
        {
            await accounts.DeleteAvatarAsync(RequestOwner.GetId(user), ct);
            if (user.IsInRole(AccountRoleNames.User))
                await ActivityLog.RecordAsync(context, RequestOwner.GetId(user), UserActivityEvents.ProfileUpdate, "profile");
            return TypedResults.NoContent();
        }).RequireAuthorization()
          .RequireRateLimiting("avatar-write")
          .Produces(StatusCodes.Status204NoContent);

        routes.MapPut("/password", async (ChangePasswordRequest request, ClaimsPrincipal user, AccountService accounts, HttpContext context, CancellationToken ct) =>
        {
            var userId = RequestOwner.GetId(user);
            await accounts.ChangePasswordAsync(userId, request.CurrentPassword, request.NewPassword, ct);
            BrowserSession.Clear(context);
            if (user.IsInRole(AccountRoleNames.User))
            {
                await ActivityLog.RecordAsync(context, userId, UserActivityEvents.PasswordChange, "authentication");
            }
            return TypedResults.NoContent();
        }).RequireAuthorization()
          .RequireRateLimiting("auth");
    }

    public static void MapModerationEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/mod")
            .WithTags("Mod")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.Mod))
            .RequireRateLimiting("authenticated-api");

        routes.MapGet("/accounts", (string? query, ModerationService moderation, CancellationToken ct) =>
            moderation.SearchAsync(query, ct));

        routes.MapGet("/history", (ModerationService moderation, CancellationToken ct) =>
            moderation.ModHistoryAsync(ct));

        routes.MapPut("/accounts/{id:guid}/lock", async (
            ClaimsPrincipal principal,
            Guid id,
            LockAccountRequest request,
            ModerationService moderation,
            CancellationToken ct) =>
        {
            var moderatorId = RequestOwner.GetId(principal);
            if (request.Locked is not { } locked)
            {
                throw new IdentityRuleException("Thiếu trường locked.");
            }

            return Results.Ok(await moderation.SetLockAsync(moderatorId, id, locked, request.Reason, ct));
        })
        .Produces<AccountSummary>()
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

        routes.MapGet("/activity", async (
            Guid? userId,
            string? eventKind,
            int? limit,
            ModerationService moderation,
            CancellationToken ct) =>
        {
            return Results.Ok(await moderation.ListUserActivityAsync(userId, eventKind, limit ?? 100, ct));
        })
        .Produces<List<UserActivityEntry>>();

        routes.MapGet("/alerts", async (
            string? status,
            ModerationService moderation,
            CancellationToken ct) =>
        {
            return Results.Ok(await moderation.ListAlertsAsync(status, ct));
        })
        .Produces<List<ModAlertSummary>>();

        routes.MapPut("/alerts/{id:guid}/resolution", async (
            ClaimsPrincipal principal,
            Guid id,
            ResolveModAlertRequest request,
            ModerationService moderation,
            CancellationToken ct) =>
        {
            var moderatorId = RequestOwner.GetId(principal);
            return Results.Ok(await moderation.ResolveAlertAsync(moderatorId, id, request.Decision, request.Reason, ct));
        })
        .Produces<ModAlertSummary>()
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity);
    }
}

internal sealed record RegisterAccountRequest(string Email, string Name, string Password);

internal sealed record ConfirmOtpRequest(string Email, string Code, string? NewPassword);
internal sealed record RequestResetRequest(string Email);
internal sealed record LoginAccountRequest(string Email, string Password, bool Moderator = false, string? DeviceLabel = null);
internal sealed record TokenResponse(string AccessToken, DateTimeOffset ExpiresAt);
internal sealed record LogoutRequest(bool AllDevices = false);
internal sealed record UpdateProfileRequest(string? Name);
internal sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);
internal sealed record LockAccountRequest(bool? Locked, string Reason);
internal sealed record ResolveModAlertRequest(string Decision, string Reason);
internal sealed record TelegramLoginRequest(
    long Id,
    string? FirstName,
    string? LastName,
    string? Username,
    string? PhotoUrl,
    long AuthDate,
    string? Hash,
    string? DeviceLabel = null);
