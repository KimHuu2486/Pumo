// Purpose: Verify session and OTP expiry boundaries over HTTP using a fake clock (NFR-01, TC-001, TC-028).
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Boundary tests for session lifetime (Mod 24h, User 30d) and OTP lifetime (5 minutes).</summary>
public sealed class SessionExpiryBoundaryTests : LedgerPlanningApiWorkflowTests
{
    private const string Password = "PumoTest!2026";
    private static readonly DateTimeOffset Start = DateTimeOffset.Parse("2027-01-04T00:00:00Z");

    /// <summary>Verifies a User session works at +29d23h59m and is rejected at +30d.</summary>
    [PostgresFact]
    public async Task UserSession_ExpiresExactlyAfterThirtyDays()
    {
        await RegisterVerifiedUserAsync("expiry-user@example.com", "Exp", Password);
        var clock = new FakeTimeProvider(Start);
        await using var factory = CreateApiFactory(builder => builder.ConfigureTestServices(s =>
        {
            s.Replace(ServiceDescriptor.Singleton<TimeProvider>(clock));
            s.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme,
                o => o.TokenValidationParameters.LifetimeValidator = (_, expires, _, _) => expires > clock.GetUtcNow().UtcDateTime);
        }));
        using var http = factory.CreateClient();
        await LoginApiClientAsync(http, "expiry-user@example.com", Password);

        clock.Advance(TimeSpan.FromDays(30) - TimeSpan.FromMinutes(1));
        using var before = await http.GetAsync("/api/v1/identity/sessions");
        Assert.Equal(HttpStatusCode.OK, before.StatusCode);
        clock.Advance(TimeSpan.FromMinutes(1));
        using var after = await http.GetAsync("/api/v1/identity/sessions");
        Assert.Equal(HttpStatusCode.Unauthorized, after.StatusCode);
    }

    /// <summary>Verifies a Mod session works at +23h59m59s and is rejected at +24h.</summary>
    [PostgresFact]
    public async Task ModSession_ExpiresExactlyAfterTwentyFourHours()
    {
        const string modEmail = "expiry-mod@pumo.vn";
        await using (var scope = services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<ModerationService>()
                .EnsureBootstrapModeratorAsync(modEmail, Password, "Moderator", default);
        }

        var clock = new FakeTimeProvider(Start);
        await using var factory = CreateApiFactory(builder => builder.ConfigureTestServices(s =>
        {
            s.Replace(ServiceDescriptor.Singleton<TimeProvider>(clock));
            s.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme,
                o => o.TokenValidationParameters.LifetimeValidator = (_, expires, _, _) => expires > clock.GetUtcNow().UtcDateTime);
        }));
        using var http = factory.CreateClient();
        var login = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/identity/login",
            new { email = modEmail, password = Password, moderator = true });
        http.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());

        clock.Advance(TimeSpan.FromHours(24) - TimeSpan.FromSeconds(1));
        using var before = await http.GetAsync("/api/v1/mod/alerts");
        Assert.Equal(HttpStatusCode.OK, before.StatusCode);
        clock.Advance(TimeSpan.FromSeconds(1));
        using var after = await http.GetAsync("/api/v1/mod/alerts");
        Assert.Equal(HttpStatusCode.Unauthorized, after.StatusCode);
    }

    /// <summary>Verifies an OTP is accepted at +4m59s and rejected at +5m00s.</summary>
    [PostgresFact]
    public async Task Otp_ExpiresExactlyAfterFiveMinutes()
    {
        var clock = new FakeTimeProvider(Start);
        await using var factory = CreateApiFactory(builder => builder.ConfigureTestServices(s =>
        {
            s.Replace(ServiceDescriptor.Singleton<TimeProvider>(clock));
            s.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme,
                o => o.TokenValidationParameters.LifetimeValidator = (_, expires, _, _) => expires > clock.GetUtcNow().UtcDateTime);
        }));
        using var http = factory.CreateClient();
        foreach (var (email, offset, expected) in new[]
                 {
                     ("otp-ok@example.com", TimeSpan.FromSeconds(299), HttpStatusCode.OK),
                     ("otp-late@example.com", TimeSpan.FromSeconds(300), HttpStatusCode.UnprocessableEntity)
                 })
        {
            string code;
            await using (var scope = factory.Services.CreateAsyncScope())
            {
                code = (await scope.ServiceProvider.GetRequiredService<VerificationService>()
                    .RequestCodeAsync(email, "Otp", Password, false, default))!.Code;
            }

            clock.Advance(offset);
            using var response = await http.PostAsJsonAsync("/api/v1/identity/registration/confirm", new { email, code });
            Assert.Equal(expected, response.StatusCode);
        }
    }
}
