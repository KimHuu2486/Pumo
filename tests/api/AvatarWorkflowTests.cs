// Purpose: Verify PostgreSQL avatar persistence, validation, cascade deletion and HTTP ETag caching workflows.
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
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

/// <summary>PostgreSQL integration tests for AccountAvatar storage, validation, deletion and HTTP caching.</summary>
public sealed class AvatarWorkflowTests : PostgresWorkflowTests
{
    private static byte[] MakeValidWebp(int sizeBytes) => AvatarImageSamples.WebpLossy(256, 256, sizeBytes);

    private async Task<AccountSummary> CreateUserAsync(string email)
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var code = await verification.RequestCodeAsync(email, "Avatar User", "PumoTest!2026", false, default);
        return await verification.ConfirmCodeAsync(code!.Email, code.Code, null, false, default);
    }

    /// <summary>Verifies SetAvatarAsync stores valid WebP bytes, exposes AvatarUpdatedAt, enforces limits/format and clears on DeleteAvatarAsync.</summary>
    [PostgresFact]
    public async Task SetGetValidateAndDeleteAvatarLifecycleWorks()
    {
        var user = await CreateUserAsync("avatar-lifecycle@example.com");
        var webp = MakeValidWebp(1024);

        await using var scope = services.CreateAsyncScope();
        var accounts = scope.ServiceProvider.GetRequiredService<AccountService>();

        var initialProfile = await accounts.ProfileAsync(user.Id, null, default);
        Assert.Null(initialProfile.AvatarUpdatedAt);
        Assert.Null(await accounts.GetAvatarAsync(user.Id, default));

        var updated = await accounts.SetAvatarAsync(user.Id, webp, default);
        Assert.NotNull(updated.AvatarUpdatedAt);

        var stored = await accounts.GetAvatarAsync(user.Id, default);
        Assert.NotNull(stored);
        Assert.Equal("image/webp", stored!.ContentType);
        Assert.Equal(webp, stored.Image);

        var profile = await accounts.ProfileAsync(user.Id, null, default);
        Assert.NotNull(profile.AvatarUpdatedAt);

        var oversized = MakeValidWebp(AccountAvatar.MaxBytes + 1);
        await Assert.ThrowsAsync<AvatarTooLargeException>(() => accounts.SetAvatarAsync(user.Id, oversized, default));

        var spoofedPng = Encoding.UTF8.GetBytes("fake png text");
        await Assert.ThrowsAsync<AvatarFormatException>(() => accounts.SetAvatarAsync(user.Id, spoofedPng, default));

        await accounts.DeleteAvatarAsync(user.Id, default);
        Assert.Null(await accounts.GetAvatarAsync(user.Id, default));

        var afterDelete = await accounts.ProfileAsync(user.Id, null, default);
        Assert.Null(afterDelete.AvatarUpdatedAt);
    }

    /// <summary>Verifies parallel first uploads all succeed and leave one row holding one of the uploaded images.</summary>
    [PostgresFact]
    public async Task ParallelFirstUploadsDoNotCollideOnThePrimaryKey()
    {
        var user = await CreateUserAsync("avatar-parallel@example.com");
        var uploads = Enumerable.Range(0, 8).Select(index => MakeValidWebp(256 + index)).ToArray();
        using var start = new SemaphoreSlim(0);

        var pending = uploads.Select(async bytes =>
        {
            await using var uploadScope = services.CreateAsyncScope();
            var accounts = uploadScope.ServiceProvider.GetRequiredService<AccountService>();
            await start.WaitAsync();
            await accounts.SetAvatarAsync(user.Id, bytes, default);
        }).ToArray();
        start.Release(uploads.Length);
        await Task.WhenAll(pending);

        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<IdentityDbContext>();
        var stored = await db.AccountAvatars.AsNoTracking().SingleAsync(x => x.AccountId == user.Id);
        Assert.Contains(uploads, bytes => bytes.SequenceEqual(stored.Image));
    }

    /// <summary>Verifies deleting an account cascades and removes its stored avatar row.</summary>
    [PostgresFact]
    public async Task DeletingAccountCascadesToAccountAvatar()
    {
        var user = await CreateUserAsync("avatar-cascade@example.com");
        var webp = MakeValidWebp(512);

        await using (var setup = services.CreateAsyncScope())
        {
            var accounts = setup.ServiceProvider.GetRequiredService<AccountService>();
            await accounts.SetAvatarAsync(user.Id, webp, default);
        }

        await using (var deleteScope = services.CreateAsyncScope())
        {
            var db = deleteScope.ServiceProvider.GetRequiredService<IdentityDbContext>();
            var removed = await db.Accounts.Where(x => x.Id == user.Id).ExecuteDeleteAsync(default);
            Assert.Equal(1, removed);
            var remainingAvatars = await db.AccountAvatars.CountAsync(x => x.AccountId == user.Id, default);
            Assert.Equal(0, remainingAvatars);
        }
    }

    /// <summary>Verifies HTTP PUT, GET with ETag/Cache-Control, conditional 304 and DELETE endpoints against PostgreSQL.</summary>
    [PostgresFact]
    public async Task HttpAvatarEndpointsSupportPutGetEtag304AndDelete()
    {
        var user = await CreateUserAsync("avatar-http@example.com");
        var webp = MakeValidWebp(1024);

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddSingleton(new SymmetricSecurityKey(new byte[32]));
        builder.Services.AddModulePostgres(testConnection);
        builder.Services.AddNotificationsModule(new ConfigurationBuilder().Build());
        builder.Services.AddIdentityModule();
        builder.Services.AddSingleton(new FixedUserId(user.Id));
        builder.Services.AddAuthentication("Test")
            .AddScheme<AuthenticationSchemeOptions, FixedUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();
        builder.Services.AddRateLimiter(_ => { });

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapLocalIdentityEndpoints();
        await app.StartAsync();

        using var client = app.GetTestClient();

        using (var notFoundResponse = await client.GetAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.NotFound, notFoundResponse.StatusCode);
        }

        using (var form = new MultipartFormDataContent())
        {
            var filePart = new ByteArrayContent(webp);
            filePart.Headers.ContentType = new MediaTypeHeaderValue("image/webp");
            form.Add(filePart, "file", "avatar.webp");
            using var putResponse = await client.PutAsync("/api/v1/identity/profile/avatar", form);
            Assert.Equal(HttpStatusCode.OK, putResponse.StatusCode);
            using var doc = JsonDocument.Parse(await putResponse.Content.ReadAsStringAsync());
            Assert.Equal(JsonValueKind.String, doc.RootElement.GetProperty("avatarUpdatedAt").ValueKind);
        }

        string etag;
        using (var getResponse = await client.GetAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.OK, getResponse.StatusCode);
            Assert.Equal("image/webp", getResponse.Content.Headers.ContentType?.MediaType);
            Assert.Equal(webp, await getResponse.Content.ReadAsByteArrayAsync());
            Assert.NotNull(getResponse.Headers.ETag);
            etag = getResponse.Headers.ETag!.Tag;
            var cacheControl = getResponse.Headers.CacheControl;
            Assert.NotNull(cacheControl);
            Assert.True(cacheControl!.Private);
            Assert.Equal(TimeSpan.Zero, cacheControl.MaxAge);
            Assert.True(cacheControl.MustRevalidate);
        }

        using (var headRequest = new HttpRequestMessage(HttpMethod.Head, "/api/v1/identity/profile/avatar"))
        using (var headResponse = await client.SendAsync(headRequest))
        {
            Assert.Equal(HttpStatusCode.MethodNotAllowed, headResponse.StatusCode);
            Assert.Null(headResponse.Headers.ETag);
        }

        using (var conditionalRequest = new HttpRequestMessage(HttpMethod.Get, "/api/v1/identity/profile/avatar"))
        {
            conditionalRequest.Headers.TryAddWithoutValidation("If-None-Match", etag);
            using var notModified = await client.SendAsync(conditionalRequest);
            Assert.Equal(HttpStatusCode.NotModified, notModified.StatusCode);
        }

        using (var deleteResponse = await client.DeleteAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.NoContent, deleteResponse.StatusCode);
            await using var activityScope = services.CreateAsyncScope();
            var db = activityScope.ServiceProvider.GetRequiredService<IdentityDbContext>();
            Assert.Equal(2, await db.UserActivities.CountAsync(x => x.AccountId == user.Id && x.Event == UserActivityEvents.ProfileUpdate));
        }

        using (var afterDelete = await client.GetAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.NotFound, afterDelete.StatusCode);
        }
    }

    /// <summary>Verifies ETag changes when image bytes change within the same timestamp tick and does not return stale 304.</summary>
    [PostgresFact]
    public async Task HttpAvatarEtagChangesWhenBytesChangeWithinSameMillisecond()
    {
        var user = await CreateUserAsync("avatar-etag-same-ms@example.com");
        var fixedClock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 23, 10, 0, 0, TimeSpan.Zero));
        var webp1 = MakeValidWebp(512);
        var webp2 = MakeValidWebp(512);
        webp2[^1] = 0x7F;

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton<TimeProvider>(fixedClock);
        builder.Services.AddSingleton(new SymmetricSecurityKey(new byte[32]));
        builder.Services.AddModulePostgres(testConnection);
        builder.Services.AddNotificationsModule(new ConfigurationBuilder().Build());
        builder.Services.AddIdentityModule();
        builder.Services.AddSingleton(new FixedUserId(user.Id));
        builder.Services.AddAuthentication("Test")
            .AddScheme<AuthenticationSchemeOptions, FixedUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();
        builder.Services.AddRateLimiter(_ => { });

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapLocalIdentityEndpoints();
        await app.StartAsync();

        using var client = app.GetTestClient();

        using (var form1 = new MultipartFormDataContent())
        {
            var part1 = new ByteArrayContent(webp1);
            part1.Headers.ContentType = new MediaTypeHeaderValue("image/webp");
            form1.Add(part1, "file", "a1.webp");
            using var put1 = await client.PutAsync("/api/v1/identity/profile/avatar", form1);
            Assert.Equal(HttpStatusCode.OK, put1.StatusCode);
        }

        string etag1;
        using (var get1 = await client.GetAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.OK, get1.StatusCode);
            etag1 = get1.Headers.ETag!.Tag;
        }

        using (var form2 = new MultipartFormDataContent())
        {
            var part2 = new ByteArrayContent(webp2);
            part2.Headers.ContentType = new MediaTypeHeaderValue("image/webp");
            form2.Add(part2, "file", "a2.webp");
            using var put2 = await client.PutAsync("/api/v1/identity/profile/avatar", form2);
            Assert.Equal(HttpStatusCode.OK, put2.StatusCode);
        }

        using var req2 = new HttpRequestMessage(HttpMethod.Get, "/api/v1/identity/profile/avatar");
        req2.Headers.TryAddWithoutValidation("If-None-Match", etag1);
        using var get2 = await client.SendAsync(req2);
        Assert.Equal(HttpStatusCode.OK, get2.StatusCode);
        Assert.NotEqual(etag1, get2.Headers.ETag!.Tag);
    }

    /// <summary>Starts the identity HTTP surface on PostgreSQL with every request authenticated as <paramref name="userId"/>.</summary>
    private async Task<WebApplication> StartAvatarAppAsync(Guid userId)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddSingleton(new SymmetricSecurityKey(new byte[32]));
        builder.Services.AddModulePostgres(testConnection);
        builder.Services.AddNotificationsModule(new ConfigurationBuilder().Build());
        builder.Services.AddIdentityModule();
        builder.Services.AddSingleton(new FixedUserId(userId));
        builder.Services.AddAuthentication("Test")
            .AddScheme<AuthenticationSchemeOptions, FixedUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();
        builder.Services.AddRateLimiter(_ => { });

        var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapLocalIdentityEndpoints();
        await app.StartAsync();
        return app;
    }

    private static async Task<HttpStatusCode> PutAvatarAsync(
        HttpClient client,
        byte[] bytes,
        string mime = "image/png",
        string route = "/api/v1/identity/profile/avatar",
        IDictionary<string, string>? extraHeaders = null,
        IDictionary<string, string>? extraFormFields = null)
    {
        using var form = new MultipartFormDataContent();
        var filePart = new ByteArrayContent(bytes);
        filePart.Headers.ContentType = new MediaTypeHeaderValue(mime);
        form.Add(filePart, "file", "avatar");
        foreach (var (key, value) in extraFormFields ?? new Dictionary<string, string>())
        {
            form.Add(new StringContent(value), key);
        }

        using var request = new HttpRequestMessage(HttpMethod.Put, route) { Content = form };
        foreach (var (key, value) in extraHeaders ?? new Dictionary<string, string>())
        {
            request.Headers.TryAddWithoutValidation(key, value);
        }

        using var response = await client.SendAsync(request);
        return response.StatusCode;
    }

    /// <summary>Verifies TC-019 boundaries over HTTP: 128 KiB and 1024x1024 are accepted, 128 KiB + 1 byte and 1025 pixels on either side return 413, in every supported format.</summary>
    [PostgresFact]
    public async Task HttpAvatarBoundaries_Accept128KiBAnd1024Px_AndRejectOneOverInEveryFormat()
    {
        var user = await CreateUserAsync("avatar-bva@example.com");
        await using var app = await StartAvatarAppAsync(user.Id);
        using var client = app.GetTestClient();

        Assert.Equal(HttpStatusCode.OK, await PutAvatarAsync(client, AvatarImageSamples.WebpLossy(256, 256, 131_072), "image/webp"));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, await PutAvatarAsync(client, AvatarImageSamples.WebpLossy(256, 256, 131_073), "image/webp"));

        (string Format, string Mime, Func<int, int, byte[]> Build)[] formats =
        [
            ("png-IHDR", "image/png", AvatarImageSamples.Png),
            ("jpeg-SOF0", "image/jpeg", (w, h) => AvatarImageSamples.Jpeg(w, h, 0xC0)),
            ("jpeg-SOF2", "image/jpeg", (w, h) => AvatarImageSamples.Jpeg(w, h, 0xC2)),
            ("webp-VP8", "image/webp", (w, h) => AvatarImageSamples.WebpLossy(w, h)),
            ("webp-VP8L", "image/webp", AvatarImageSamples.WebpLossless),
            ("webp-VP8X", "image/webp", AvatarImageSamples.WebpExtended)
        ];

        foreach (var (format, mime, build) in formats)
        {
            Assert.True(
                HttpStatusCode.OK == await PutAvatarAsync(client, build(1024, 1024), mime),
                $"{format} 1024x1024 must be accepted");
            Assert.True(
                HttpStatusCode.RequestEntityTooLarge == await PutAvatarAsync(client, build(1025, 1024), mime),
                $"{format} 1025x1024 must return 413");
            Assert.True(
                HttpStatusCode.RequestEntityTooLarge == await PutAvatarAsync(client, build(1024, 1025), mime),
                $"{format} 1024x1025 must return 413");
        }
    }

    /// <summary>Verifies NFR-01: one account can never read, overwrite or delete another account's avatar, whatever identifier it sends.</summary>
    [PostgresFact]
    public async Task HttpAvatar_AccountCannotReadOverwriteOrDeleteAnotherAccountsAvatar()
    {
        var owner = await CreateUserAsync("avatar-owner@example.com");
        var intruder = await CreateUserAsync("avatar-intruder@example.com");
        var ownerAvatar = AvatarImageSamples.WebpLossy(256, 256, 64);
        var intruderAvatar = AvatarImageSamples.WebpLossy(128, 128, 96);

        await using var ownerApp = await StartAvatarAppAsync(owner.Id);
        await using var intruderApp = await StartAvatarAppAsync(intruder.Id);
        using var ownerClient = ownerApp.GetTestClient();
        using var intruderClient = intruderApp.GetTestClient();

        Assert.Equal(HttpStatusCode.OK, await PutAvatarAsync(ownerClient, ownerAvatar, "image/webp"));

        // Read: the intruder has no avatar of their own and cannot reach the owner's through identifiers in query, header or route
        var spoofedHeaders = new Dictionary<string, string>
        {
            ["X-User-Id"] = owner.Id.ToString(),
            ["X-Account-Id"] = owner.Id.ToString(),
            ["X-Test-Sub"] = owner.Id.ToString()
        };
        foreach (var route in new[]
        {
            "/api/v1/identity/profile/avatar",
            $"/api/v1/identity/profile/avatar?userId={owner.Id}&accountId={owner.Id}",
            $"/api/v1/identity/profile/avatar/{owner.Id}"
        })
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, route);
            foreach (var (key, value) in spoofedHeaders)
            {
                request.Headers.TryAddWithoutValidation(key, value);
            }

            using var response = await intruderClient.SendAsync(request);
            Assert.True(response.StatusCode == HttpStatusCode.NotFound, $"GET {route}: {response.StatusCode}");
        }

        // Write: the intruder uploading with the owner's identifiers only changes the intruder's own avatar
        Assert.Equal(
            HttpStatusCode.OK,
            await PutAvatarAsync(
                intruderClient,
                intruderAvatar,
                "image/webp",
                $"/api/v1/identity/profile/avatar?userId={owner.Id}&accountId={owner.Id}",
                spoofedHeaders,
                new Dictionary<string, string> { ["userId"] = owner.Id.ToString(), ["accountId"] = owner.Id.ToString() }));

        using (var ownerRead = await ownerClient.GetAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.OK, ownerRead.StatusCode);
            Assert.Equal(ownerAvatar, await ownerRead.Content.ReadAsByteArrayAsync());
        }

        using (var intruderRead = await intruderClient.GetAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(intruderAvatar, await intruderRead.Content.ReadAsByteArrayAsync());
        }

        // Delete: removing the intruder's own avatar leaves the owner's untouched, and the owner is the only one who can remove it
        using (var intruderDelete = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/identity/profile/avatar?userId={owner.Id}"))
        {
            foreach (var (key, value) in spoofedHeaders)
            {
                intruderDelete.Headers.TryAddWithoutValidation(key, value);
            }

            using var response = await intruderClient.SendAsync(intruderDelete);
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        }

        using (var ownerStillThere = await ownerClient.GetAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.OK, ownerStillThere.StatusCode);
            Assert.Equal(ownerAvatar, await ownerStillThere.Content.ReadAsByteArrayAsync());
        }

        using (var intruderGone = await intruderClient.GetAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.NotFound, intruderGone.StatusCode);
        }

        using (var ownerDelete = await ownerClient.DeleteAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.NoContent, ownerDelete.StatusCode);
        }
    }

    private sealed class FixedTimeProvider(DateTimeOffset fixedUtc) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => fixedUtc;
    }

    private sealed record FixedUserId(Guid Id);

    private sealed class FixedUserAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        FixedUserId fixedUser)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = new ClaimsIdentity(
                [
                    new Claim("sub", fixedUser.Id.ToString()),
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
