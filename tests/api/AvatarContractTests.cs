// Purpose: Verify avatar magic-byte detection and HTTP 401/413/415 contracts without requiring PostgreSQL.
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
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
using Pumo.Notifications;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Database-free contract tests for avatar image validation and HTTP status codes.</summary>
public sealed class AvatarContractTests
{
    /// <summary>Verifies DetectImageContentType recognizes JPEG, PNG and WebP signatures and rejects text.</summary>
    [Fact]
    public void DetectImageContentTypeRecognizesSupportedMagicBytesOnly()
    {
        byte[] jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        byte[] png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00];
        byte[] webp = [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];
        byte[] text = Encoding.UTF8.GetBytes("hello.png");

        Assert.Equal("image/jpeg", AccountService.DetectImageContentType(jpeg));
        Assert.Equal("image/png", AccountService.DetectImageContentType(png));
        Assert.Equal("image/webp", AccountService.DetectImageContentType(webp));
        Assert.Null(AccountService.DetectImageContentType(text));
    }

    /// <summary>Verifies GET /profile/avatar requires authentication and returns 401 when anonymous.</summary>
    [Fact]
    public async Task GetAvatarRequiresAuthentication()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        RegisterIdentityServices(builder.Services);
        builder.Services.AddAuthentication("Test")
            .AddScheme<AuthenticationSchemeOptions, AnonymousAuthHandler>("Test", null);
        builder.Services.AddAuthorization();
        builder.Services.AddRateLimiter(_ => { });

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapLocalIdentityEndpoints(() => false, (_, _, _) => Task.CompletedTask);
        await app.StartAsync();

        using var client = app.GetTestClient();
        using var response = await client.GetAsync("/api/v1/identity/profile/avatar");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    /// <summary>Verifies PUT /profile/avatar returns 415 for spoofed image bytes and 413 for payloads over 128 KiB.</summary>
    [Fact]
    public async Task PutAvatarRejectsUnsupportedFormatAndOversizedPayload()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        RegisterIdentityServices(builder.Services);
        builder.Services.AddAuthentication("Test")
            .AddScheme<AuthenticationSchemeOptions, FakeAvatarUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();
        builder.Services.AddRateLimiter(_ => { });

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapLocalIdentityEndpoints(() => false, (_, _, _) => Task.CompletedTask);
        await app.StartAsync();

        using var client = app.GetTestClient();

        using (var invalidForm = BuildAvatarMultipart("fake.png", "image/png", Encoding.UTF8.GetBytes("not a png")))
        using (var invalidResponse = await client.PutAsync("/api/v1/identity/profile/avatar", invalidForm))
        {
            Assert.Equal(HttpStatusCode.UnsupportedMediaType, invalidResponse.StatusCode);
        }

        var oversized = new byte[200 * 1024];
        oversized[0] = 0x89;
        oversized[1] = 0x50;
        oversized[2] = 0x4E;
        oversized[3] = 0x47;
        oversized[4] = 0x0D;
        oversized[5] = 0x0A;
        oversized[6] = 0x1A;
        oversized[7] = 0x0A;
        using (var largeForm = BuildAvatarMultipart("large.png", "image/png", oversized))
        using (var largeResponse = await client.PutAsync("/api/v1/identity/profile/avatar", largeForm))
        {
            Assert.Equal(HttpStatusCode.RequestEntityTooLarge, largeResponse.StatusCode);
        }
    }

    private static void RegisterIdentityServices(IServiceCollection services)
    {
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton(new SymmetricSecurityKey(new byte[32]));
        services.AddModulePostgres("Host=127.0.0.1;Port=5432;Database=pumo_contract_test;Username=postgres;Password=postgres");
        services.AddNotificationsModule(new ConfigurationBuilder().Build());
        services.AddIdentityModule();
    }

    private static MultipartFormDataContent BuildAvatarMultipart(string fileName, string contentType, byte[] data)
    {
        var content = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(data);
        fileContent.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        content.Add(fileContent, "file", fileName);
        return content;
    }

    private sealed class AnonymousAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync() =>
            Task.FromResult(AuthenticateResult.NoResult());
    }

    private sealed class FakeAvatarUserAuthHandler(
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
