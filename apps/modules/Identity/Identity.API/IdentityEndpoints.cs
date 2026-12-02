// Purpose: Configure JWT Bearer authentication, OpenAPI security metadata and Identity/Moderation HTTP endpoints.
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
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
                IssuerSigningKey = key,
                ValidateIssuerSigningKey = true,
                ValidateLifetime = true,
                ClockSkew = TimeSpan.Zero,
                RoleClaimType = "role",
                NameClaimType = JwtRegisteredClaimNames.Sub,
                ValidAlgorithms = [SecurityAlgorithms.HmacSha256]
            };
            options.Events = new JwtBearerEvents
            {
                OnTokenValidated = async context =>
                {
                    var sessions = context.HttpContext.RequestServices.GetRequiredService<SessionService>();
                    if (!Guid.TryParse(context.Principal?.FindFirstValue("sub"), out var account) ||
                        !Guid.TryParse(context.Principal?.FindFirstValue("sid"), out var session) ||
                        context.Principal?.FindFirstValue("role") is not { } role ||
                        !await sessions.IsActiveAsync(account, session, role, context.HttpContext.RequestAborted))
                    {
                        context.Fail("Inactive Pumo session.");
                    }
                }
            };
        });
    }

    internal static string Sign(SessionSummary session, SymmetricSecurityKey key)
    {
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

    internal static string ResolveDeviceLabel(HttpContext context, string? clientProvidedLabel)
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

        return session is null
            ? Results.Unauthorized()
            : Results.Ok(new TokenResponse(IdentityAuthentication.Sign(session, key), session.ExpiresAt));
    }

    public static void MapLocalIdentityEndpoints(
        this IEndpointRouteBuilder app,
        Func<bool> isOtpEmailReady,
        Func<VerificationCode, bool, CancellationToken, Task> sendOtp,
        string? googleClientId = null)
    {
        var routes = app.MapGroup("/api/v1/identity").WithTags("Tài khoản");
        var otpRequests = routes.MapGroup("").AddEndpointFilter(async (context, next) =>
        {
            if (!isOtpEmailReady())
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

        otpRequests.MapPost("/registration/request", async (RegisterAccountRequest request, VerificationService verification, CancellationToken ct) =>
        {
            await verification.RequestCodeAsync(request.Email, request.Name, request.Password, false, ct,
                (issued, token) => sendOtp(issued, false, token));
            return Results.NoContent();
        }).RequireRateLimiting("auth");

        routes.MapPost("/registration/confirm", (ConfirmOtpRequest request, VerificationService verification, CancellationToken ct) =>
            verification.ConfirmCodeAsync(request.Email, request.Code, null, false, ct))
            .RequireRateLimiting("auth");

        otpRequests.MapPost("/password/reset/request", async (RequestResetRequest request, VerificationService verification, CancellationToken ct) =>
        {
            await verification.RequestCodeAsync(request.Email, null, null, true, ct,
                (issued, token) => sendOtp(issued, true, token));
            return Results.NoContent();
        }).RequireRateLimiting("auth");

        routes.MapPost("/password/reset/confirm", (ConfirmOtpRequest request, VerificationService verification, CancellationToken ct) =>
            verification.ConfirmCodeAsync(request.Email, request.Code, request.NewPassword, true, ct))
            .RequireRateLimiting("auth");

        routes.MapPost("/login", async (
            LoginAccountRequest request,
            SessionService sessions,
            SymmetricSecurityKey key,
            HttpContext context,
            CancellationToken ct) =>
        {
            var deviceId = ReadDeviceId(context);
            var session = await sessions.LoginAsync(request.Email, request.Password, request.Moderator, ct, deviceId);
            if (session is not null)
            {
                await sessions.RecordSessionDeviceAsync(
                    session.AccountId,
                    session.Id,
                    ResolveDeviceLabel(context, request.DeviceLabel),
                    ct);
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
            var session = await sessions.LoginGoogleAsync(identity.Subject, identity.Email, identity.Name,
                authoritative, deviceId, ct);
            if (session is not null)
            {
                await sessions.RecordSessionDeviceAsync(
                    session.AccountId,
                    session.Id,
                    ResolveDeviceLabel(context, request.DeviceLabel),
                    ct);
            }
            return FinishLogin(context, deviceId, session, key);
        }).RequireRateLimiting("auth").Produces<TokenResponse>().Produces(StatusCodes.Status401Unauthorized);

        routes.MapPost("/logout", async (LogoutRequest request, ClaimsPrincipal user, SessionService sessions, CancellationToken ct) =>
        {
            var sessionId = RequestOwner.GetSessionId(user);
            await sessions.RevokeAsync(RequestOwner.GetId(user), request.AllDevices ? null : sessionId, ct);
            return TypedResults.NoContent();
        }).RequireAuthorization();

        routes.MapGet("/sessions", (ClaimsPrincipal user, SessionService sessions, CancellationToken ct) =>
            sessions.ListActiveAsync(RequestOwner.GetId(user), RequestOwner.GetSessionId(user), ct))
            .RequireAuthorization();

        routes.MapDelete("/sessions/{id:guid}", async (Guid id, ClaimsPrincipal user, SessionService sessions, CancellationToken ct) =>
        {
            var revoked = await sessions.RevokeAsync(RequestOwner.GetId(user), id, ct);
            return revoked > 0 ? Results.NoContent() : Results.NotFound();
        }).RequireAuthorization();

        routes.MapDelete("/sessions", async (bool? keepCurrent, ClaimsPrincipal user, SessionService sessions, CancellationToken ct) =>
        {
            if (keepCurrent == true)
            {
                await sessions.RevokeOthersAsync(RequestOwner.GetId(user), RequestOwner.GetSessionId(user), ct);
            }
            else
            {
                await sessions.RevokeAsync(RequestOwner.GetId(user), null, ct);
            }
            return TypedResults.NoContent();
        }).RequireAuthorization();

        routes.MapGet("/profile", (ClaimsPrincipal user, AccountService accounts, CancellationToken ct) =>
            accounts.ProfileAsync(RequestOwner.GetId(user), null, ct)).RequireAuthorization();

        routes.MapPut("/profile", (UpdateProfileRequest request, ClaimsPrincipal user, AccountService accounts, CancellationToken ct) =>
            accounts.ProfileAsync(RequestOwner.GetId(user), request.Name ?? "", ct)).RequireAuthorization();

        routes.MapPut("/profile/avatar", async (
            IFormFile file,
            ClaimsPrincipal user,
            AccountService accounts,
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

            var etag = $"\"{avatar.UpdatedAt.ToUnixTimeMilliseconds()}\"";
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
            CancellationToken ct) =>
        {
            await accounts.DeleteAvatarAsync(RequestOwner.GetId(user), ct);
            return TypedResults.NoContent();
        }).RequireAuthorization()
          .RequireRateLimiting("avatar-write")
          .Produces(StatusCodes.Status204NoContent);

        routes.MapPut("/password", async (ChangePasswordRequest request, ClaimsPrincipal user, AccountService accounts, CancellationToken ct) =>
        {
            await accounts.ChangePasswordAsync(RequestOwner.GetId(user), request.CurrentPassword, request.NewPassword, ct);
            return TypedResults.NoContent();
        }).RequireAuthorization()
          .RequireRateLimiting("auth");
    }

    public static void MapModerationEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/mod")
            .WithTags("Mod")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.Mod));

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
            return Results.Ok(await moderation.SetLockAsync(moderatorId, id, request.Locked, request.Reason, ct));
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
            // TODO(ncnhh, #115): Gỡ bắt NotImplementedException sau khi hoàn thiện ModerationService.ListUserActivityAsync.
            try
            {
                return Results.Ok(await moderation.ListUserActivityAsync(userId, eventKind, limit ?? 100, ct));
            }
            catch (NotImplementedException)
            {
                return Results.Problem(
                    detail: "Nhật ký hoạt động User trên máy chủ đang chờ cài đặt (#115).",
                    statusCode: StatusCodes.Status501NotImplemented);
            }
        })
        .Produces<List<UserActivityEntry>>()
        .ProducesProblem(StatusCodes.Status501NotImplemented);

        routes.MapGet("/alerts", async (
            string? status,
            ModerationService moderation,
            CancellationToken ct) =>
        {
            // TODO(ncnhh, #115): Gỡ bắt NotImplementedException sau khi hoàn thiện ModerationService.ListAlertsAsync.
            try
            {
                return Results.Ok(await moderation.ListAlertsAsync(status, ct));
            }
            catch (NotImplementedException)
            {
                return Results.Problem(
                    detail: "Danh sách cảnh báo bất thường trên máy chủ đang chờ cài đặt (#115).",
                    statusCode: StatusCodes.Status501NotImplemented);
            }
        })
        .Produces<List<ModAlertSummary>>()
        .ProducesProblem(StatusCodes.Status501NotImplemented);

        routes.MapPut("/alerts/{id:guid}/resolution", async (
            ClaimsPrincipal principal,
            Guid id,
            ResolveModAlertRequest request,
            ModerationService moderation,
            CancellationToken ct) =>
        {
            // TODO(ncnhh, #115): Gỡ bắt NotImplementedException sau khi hoàn thiện ModerationService.ResolveAlertAsync.
            try
            {
                var moderatorId = RequestOwner.GetId(principal);
                return Results.Ok(await moderation.ResolveAlertAsync(moderatorId, id, request.Decision, request.Reason, ct));
            }
            catch (NotImplementedException)
            {
                return Results.Problem(
                    detail: "Xử lý cảnh báo bất thường trên máy chủ đang chờ cài đặt (#115).",
                    statusCode: StatusCodes.Status501NotImplemented);
            }
        })
        .Produces<ModAlertSummary>()
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity)
        .ProducesProblem(StatusCodes.Status501NotImplemented);
    }
}

internal sealed record RegisterAccountRequest(string Email, string Name, string Password);
public sealed class OtpDeliveryException(Exception cause) : Exception("OTP email delivery failed.", cause);

internal sealed record ConfirmOtpRequest(string Email, string Code, string? NewPassword);
internal sealed record RequestResetRequest(string Email);
internal sealed record LoginAccountRequest(string Email, string Password, bool Moderator = false, string? DeviceLabel = null);
internal sealed record TokenResponse(string AccessToken, DateTimeOffset ExpiresAt);
internal sealed record LogoutRequest(bool AllDevices = false);
internal sealed record UpdateProfileRequest(string? Name);
internal sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);
internal sealed record LockAccountRequest(bool Locked, string Reason);
internal sealed record ResolveModAlertRequest(string Decision, string Reason);
