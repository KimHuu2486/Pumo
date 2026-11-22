// Purpose: Verify Identity Google/SMTP OTP and Pumi receipt OCR HTTP scaffold contracts without Postgres.
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.BuildingBlocks.Web;
using Pumo.Identity;
using Pumo.Identity.Api;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Pumi.Api;
using Pumo.Recurring;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class ScaffoldContractTests
{
    private static void RegisterScaffoldModules(IServiceCollection services)
    {
        services.AddSingleton(TimeProvider.System);
        services.AddModulePostgres("Host=127.0.0.1;Port=5432;Database=pumo_contract_test;Username=postgres;Password=postgres");
        services.AddNotificationsModule(new ConfigurationBuilder().Build());
        services.AddIdentityModule();
        services.AddLedgerModule();
        services.AddPlanningModule();
        services.AddRecurringModule();
        services.AddPumiModule();
    }

    /// <summary>Verifies that GET /api/v1/identity/google/config exposes the configured client ID and POST /google fails with 503 when unconfigured.</summary>
    /// <returns>A task that completes after checking both responses.</returns>
    [Fact]
    public async Task GoogleConfigAndUnconfiguredGoogleLoginFollowContract()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        RegisterScaffoldModules(builder.Services);
        builder.Services.AddSingleton(new SymmetricSecurityKey(new byte[32]));
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.MapLocalIdentityEndpoints(() => false, (_, _, _) => Task.CompletedTask, googleClientId: null);
        await app.StartAsync();

        using var client = app.GetTestClient();
        using var configResponse = await client.GetAsync("/api/v1/identity/google/config");
        Assert.Equal(HttpStatusCode.OK, configResponse.StatusCode);
        using var configJson = JsonDocument.Parse(await configResponse.Content.ReadAsStringAsync());
        Assert.Equal(JsonValueKind.Null, configJson.RootElement.GetProperty("clientId").ValueKind);

        using var otpResponse = await client.PostAsJsonAsync("/api/v1/identity/registration/request", new
        {
            email = "user@example.com",
            name = "Test",
            password = "Password!123"
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, otpResponse.StatusCode);

        using var googleResponse = await client.PostAsJsonAsync("/api/v1/identity/google", new
        {
            credential = "fake-token"
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, googleResponse.StatusCode);
    }

    /// <summary>Verifies that POST /api/v1/pumi/drafts/receipt rejects invalid image bytes with 400 and returns 503 when Gemini is not configured.</summary>
    /// <returns>A task that completes after checking both responses.</returns>
    [Fact]
    public async Task PumiReceiptEndpointValidatesImageAndMissingGeminiConfiguration()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        RegisterScaffoldModules(builder.Services);
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, FakeUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapPumiEndpoints();
        await app.StartAsync();

        using var client = app.GetTestClient();

        using var invalidImage = await client.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", new
        {
            requestId = Guid.NewGuid(),
            mimeType = "image/png",
            image = Convert.ToBase64String(new byte[] { 1, 2, 3, 4 })
        });
        Assert.Equal(HttpStatusCode.BadRequest, invalidImage.StatusCode);

        var validPngHeader = new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0 };
        using var missingGemini = await client.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", new
        {
            requestId = Guid.NewGuid(),
            mimeType = "image/png",
            image = Convert.ToBase64String(validPngHeader)
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, missingGemini.StatusCode);
    }

    private sealed class FakeUserAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = new ClaimsIdentity(
                [
                    new Claim("sub", Guid.NewGuid().ToString()),
                    new Claim("sid", Guid.NewGuid().ToString()),
                    new Claim("role", AccountRoleNames.User)
                ],
                "Test",
                "sub",
                "role");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "Test")));
        }
    }
}
