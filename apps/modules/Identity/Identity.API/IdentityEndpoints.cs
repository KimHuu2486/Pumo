// Purpose: Configure JWT Bearer authentication, OpenAPI security metadata and Identity/Moderation HTTP endpoints.
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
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
    public static void MapLocalIdentityEndpoints(this IEndpointRouteBuilder app, bool exposeDebugOtp = true)
    {
        var routes = app.MapGroup("/api/v1/identity").WithTags("Tài khoản");

        routes.MapPost("/registration/request", async (RegisterAccountRequest request, VerificationService verification, CancellationToken ct) =>
        {
            var issued = await verification.RequestCodeAsync(request.Email, request.Name, request.Password, false, ct);
            return exposeDebugOtp ? issued : null;
        });

        routes.MapPost("/registration/confirm", (ConfirmOtpRequest request, VerificationService verification, CancellationToken ct) =>
            verification.ConfirmCodeAsync(request.Email, request.Code, null, false, ct));

        routes.MapPost("/password/reset/request", async (RequestResetRequest request, VerificationService verification, CancellationToken ct) =>
        {
            var issued = await verification.RequestCodeAsync(request.Email, null, null, true, ct);
            return exposeDebugOtp ? issued : null;
        });

        routes.MapPost("/password/reset/confirm", (ConfirmOtpRequest request, VerificationService verification, CancellationToken ct) =>
            verification.ConfirmCodeAsync(request.Email, request.Code, request.NewPassword, true, ct));

        routes.MapPost("/login", async (
            LoginAccountRequest request,
            SessionService sessions,
            SymmetricSecurityKey key,
            HttpContext context,
            CancellationToken ct) =>
        {
            var deviceId = context.Request.Cookies["pumo-device"];
            if (!Guid.TryParseExact(deviceId, "N", out _))
            {
                deviceId = Guid.NewGuid().ToString("N");
            }

            var session = await sessions.LoginAsync(request.Email, request.Password, request.Moderator, ct, deviceId);
            if (session is not null)
            {
                context.Response.Cookies.Append("pumo-device", deviceId, new CookieOptions
                {
                    HttpOnly = true,
                    Secure = context.Request.IsHttps,
                    SameSite = SameSiteMode.Lax,
                    MaxAge = TimeSpan.FromDays(365),
                    Path = "/"
                });
            }

            return session is null
                ? Results.Unauthorized()
                : Results.Ok(new TokenResponse(IdentityAuthentication.Sign(session, key), session.ExpiresAt));
        }).Produces<TokenResponse>().Produces(StatusCodes.Status401Unauthorized);

        routes.MapPost("/logout", async (LogoutRequest request, ClaimsPrincipal user, SessionService sessions, CancellationToken ct) =>
        {
            var sessionId = RequestOwner.GetSessionId(user);
            await sessions.RevokeAsync(RequestOwner.GetId(user), request.AllDevices ? null : sessionId, ct);
            return TypedResults.NoContent();
        }).RequireAuthorization();

        routes.MapGet("/profile", (ClaimsPrincipal user, AccountService accounts, CancellationToken ct) =>
            accounts.ProfileAsync(RequestOwner.GetId(user), null, ct)).RequireAuthorization();

        routes.MapPut("/profile", (UpdateProfileRequest request, ClaimsPrincipal user, AccountService accounts, CancellationToken ct) =>
            accounts.ProfileAsync(RequestOwner.GetId(user), request.Name ?? "", ct)).RequireAuthorization();

        routes.MapPut("/password", async (ChangePasswordRequest request, ClaimsPrincipal user, AccountService accounts, CancellationToken ct) =>
        {
            await accounts.ChangePasswordAsync(RequestOwner.GetId(user), request.CurrentPassword, request.NewPassword, ct);
            return TypedResults.NoContent();
        }).RequireAuthorization();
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
    }
}

internal sealed record RegisterAccountRequest(string Email, string Name, string Password);
internal sealed record ConfirmOtpRequest(string Email, string Code, string? NewPassword);
internal sealed record RequestResetRequest(string Email);
internal sealed record LoginAccountRequest(string Email, string Password, bool Moderator = false);
internal sealed record TokenResponse(string AccessToken, DateTimeOffset ExpiresAt);
internal sealed record LogoutRequest(bool AllDevices = false);
internal sealed record UpdateProfileRequest(string? Name);
internal sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);
internal sealed record LockAccountRequest(bool Locked, string Reason);
