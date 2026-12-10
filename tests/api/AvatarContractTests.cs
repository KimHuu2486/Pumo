// Purpose: Verify avatar magic-byte detection and HTTP 401/413/415 contracts without requiring PostgreSQL.
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Pumo.Api.Startup;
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
        app.MapLocalIdentityEndpoints();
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
        app.MapLocalIdentityEndpoints();
        await app.StartAsync();

        using var client = app.GetTestClient();

        using (var invalidForm = BuildAvatarMultipart("fake.png", "image/png", Encoding.UTF8.GetBytes("not a png")))
        using (var invalidResponse = await client.PutAsync("/api/v1/identity/profile/avatar", invalidForm))
        {
            Assert.Equal(HttpStatusCode.UnsupportedMediaType, invalidResponse.StatusCode);
        }

        using (var missingFile = new MultipartFormDataContent())
        {
            missingFile.Add(new StringContent("not a file"), "description");
            using var response = await client.PutAsync("/api/v1/identity/profile/avatar", missingFile);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }

        using (var invalidBoundary = new StringContent("not multipart"))
        {
            invalidBoundary.Headers.ContentType = new MediaTypeHeaderValue("multipart/form-data");
            using var response = await client.PutAsync("/api/v1/identity/profile/avatar", invalidBoundary);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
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

    /// <summary>Verifies PUT /profile/avatar returns 413 for frames wider or taller than 1024 pixels in every format.</summary>
    [Fact]
    public async Task PutAvatarRejectsFramesLargerThan1024PixelsInEveryFormat()
    {
        await using var app = await StartAvatarAppAsync();
        using var client = app.GetTestClient();
        (string Name, byte[] Bytes)[] oversized =
        [
            ("png-wide", AvatarImageSamples.Png(1025, 32)),
            ("png-tall", AvatarImageSamples.Png(32, 1025)),
            ("jpeg", AvatarImageSamples.Jpeg(1025, 32)),
            ("jpeg-progressive", AvatarImageSamples.Jpeg(32, 4000, 0xC2)),
            ("webp-lossy", AvatarImageSamples.WebpLossy(1025, 32)),
            ("webp-lossless", AvatarImageSamples.WebpLossless(32, 1025)),
            ("webp-extended", AvatarImageSamples.WebpExtended(4096, 4096))
        ];

        foreach (var (name, bytes) in oversized)
        {
            using var form = BuildAvatarMultipart(name, "image/png", bytes);
            using var response = await client.PutAsync("/api/v1/identity/profile/avatar", form);
            Assert.True(response.StatusCode == HttpStatusCode.RequestEntityTooLarge, $"{name}: {response.StatusCode}");
        }
    }

    /// <summary>Verifies PUT /profile/avatar returns 415 when a supported signature has no readable frame size.</summary>
    [Fact]
    public async Task PutAvatarRejectsImagesWithoutReadableDimensions()
    {
        await using var app = await StartAvatarAppAsync();
        using var client = app.GetTestClient();
        byte[] webpSignatureOnly = [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];
        var unknownWebpChunk = AvatarImageSamples.WebpExtended(32, 32);
        unknownWebpChunk[15] = (byte)'Z';
        var interFrame = AvatarImageSamples.WebpLossy(32, 32);
        interFrame[20] = 0x01;
        (string Name, byte[] Bytes)[] unreadable =
        [
            ("webp-signature-only", webpSignatureOnly),
            ("webp-unknown-chunk", unknownWebpChunk),
            ("webp-inter-frame", interFrame),
            ("png-truncated", AvatarImageSamples.Png(32, 32)[..20]),
            ("png-zero-width", AvatarImageSamples.Png(0, 32)),
            ("jpeg-signature-only", [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]),
            ("jpeg-scan-before-frame", [0xFF, 0xD8, 0xFF, 0xDA, 0x00, 0x02, 0xFF, 0xD9])
        ];

        foreach (var (name, bytes) in unreadable)
        {
            using var form = BuildAvatarMultipart(name, "image/png", bytes);
            using var response = await client.PutAsync("/api/v1/identity/profile/avatar", form);
            Assert.True(response.StatusCode == HttpStatusCode.UnsupportedMediaType, $"{name}: {response.StatusCode}");
        }
    }

    /// <summary>Verifies WebP VP8X validation rejects oversized inner frames (413), animated WebP, imageless containers and invalid VP8X chunk size while accepting valid static VP8X.</summary>
    [Fact]
    public async Task PutAvatarRejectsVp8xOversizedInnerFrameAnimatedWebpAndImagelessContainer()
    {
        await using var app = await StartAvatarAppAsync();
        using var client = app.GetTestClient();

        // 1. Canvas 256x256 hiding an inner 2048x2048 VP8L frame -> 413
        var oversizedInner = AvatarImageSamples.WebpVp8x(256, 256, 0x00, AvatarImageSamples.Vp8lChunk(2048, 2048));
        using (var form = BuildAvatarMultipart("bomb.webp", "image/webp", oversizedInner))
        using (var resp = await client.PutAsync("/api/v1/identity/profile/avatar", form))
        {
            Assert.Equal(HttpStatusCode.RequestEntityTooLarge, resp.StatusCode);
        }

        // 2. Animated flag (0x02), imageless VP8X container, invalid VP8X chunk size = 12 -> 415
        (string Name, byte[] Bytes)[] invalidVp8x =
        [
            ("animated-webp", AvatarImageSamples.WebpVp8x(256, 256, 0x02, AvatarImageSamples.Vp8lChunk(256, 256))),
            ("imageless-vp8x", AvatarImageSamples.WebpVp8x(256, 256, 0x00)),
            ("bad-vp8x-size", AvatarImageSamples.WebpVp8xWithHeaderSize(256, 256, 0x00, 12, AvatarImageSamples.Vp8lChunk(256, 256)))
        ];

        foreach (var (name, bytes) in invalidVp8x)
        {
            using var form = BuildAvatarMultipart(name, "image/webp", bytes);
            using var resp = await client.PutAsync("/api/v1/identity/profile/avatar", form);
            Assert.True(resp.StatusCode == HttpStatusCode.UnsupportedMediaType, $"{name}: {resp.StatusCode}");
        }

        // 3. Valid static VP8X with ALPH (odd payload length) + VP8 256x256 and boundary 1024x1024 VP8L
        var validAlphVp8 = AvatarImageSamples.WebpVp8x(
            256, 256, 0x10, AvatarImageSamples.AlphChunk(), AvatarImageSamples.Vp8Chunk(256, 256));
        Assert.True(AvatarImageInspector.TryReadDimensions(validAlphVp8, "image/webp", out var w1, out var h1));
        Assert.Equal((256, 256), (w1, h1));

        var validBoundary = AvatarImageSamples.WebpVp8x(
            1024, 1024, 0x00, AvatarImageSamples.Vp8lChunk(1024, 1024));
        Assert.True(AvatarImageInspector.TryReadDimensions(validBoundary, "image/webp", out var w2, out var h2));
        Assert.Equal((1024, 1024), (w2, h2));
    }

    /// <summary>Verifies avatar writes are limited to 10 per minute for each signed-in account, not for the shared IP.</summary>
    [Fact]
    public async Task AvatarWritesAreRateLimitedPerAccount()
    {
        await using var app = await StartAvatarAppAsync(withProductionRateLimits: true);
        using var client = app.GetTestClient();
        var first = Guid.NewGuid();

        for (var attempt = 1; attempt <= 10; attempt++)
        {
            using var allowed = await PutInvalidAvatarAsync(client, first);
            Assert.Equal(HttpStatusCode.UnsupportedMediaType, allowed.StatusCode);
        }

        using var blocked = await PutInvalidAvatarAsync(client, first);
        Assert.Equal(HttpStatusCode.TooManyRequests, blocked.StatusCode);

        using var otherAccount = await PutInvalidAvatarAsync(client, Guid.NewGuid());
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, otherAccount.StatusCode);
    }

    /// <summary>Verifies no avatar route consumes the IP-wide "auth" budget that login and OTP depend on.</summary>
    [Fact]
    public async Task AvatarRoutesUseDedicatedRateLimitPolicies()
    {
        await using var app = await StartAvatarAppAsync();

        var policies = ((IEndpointRouteBuilder)app).DataSources
            .SelectMany(source => source.Endpoints)
            .OfType<RouteEndpoint>()
            .Where(endpoint => endpoint.RoutePattern.RawText == "/api/v1/identity/profile/avatar")
            .ToDictionary(
                endpoint => endpoint.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Single(),
                endpoint => endpoint.Metadata.GetMetadata<EnableRateLimitingAttribute>()!.PolicyName);

        Assert.Equal("avatar-read", policies["GET"]);
        Assert.Equal("avatar-write", policies["PUT"]);
        Assert.Equal("avatar-write", policies["DELETE"]);
    }

    private static async Task<WebApplication> StartAvatarAppAsync(bool withProductionRateLimits = false)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        RegisterIdentityServices(builder.Services);
        builder.Services.AddAuthentication("Test")
            .AddScheme<AuthenticationSchemeOptions, FakeAvatarUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();
        if (withProductionRateLimits)
        {
            builder.Services.AddPumoRateLimiting(new ConfigurationBuilder().Build(), isDevelopment: false);
        }
        else
        {
            builder.Services.AddRateLimiter(_ => { });
        }

        var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        if (withProductionRateLimits)
        {
            app.UseRateLimiter();
        }

        app.UseAuthorization();
        app.MapLocalIdentityEndpoints();
        await app.StartAsync();
        return app;
    }

    private static async Task<HttpResponseMessage> PutInvalidAvatarAsync(HttpClient client, Guid accountId)
    {
        using var form = BuildAvatarMultipart("fake.png", "image/png", Encoding.UTF8.GetBytes("not a png"));
        using var request = new HttpRequestMessage(HttpMethod.Put, "/api/v1/identity/profile/avatar") { Content = form };
        request.Headers.Add("X-Test-Sub", accountId.ToString());
        return await client.SendAsync(request);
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
                    new Claim("sub", Request.Headers.TryGetValue("X-Test-Sub", out var subject) ? subject.ToString() : Guid.NewGuid().ToString()),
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
