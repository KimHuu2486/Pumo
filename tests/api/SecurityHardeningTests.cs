// Purpose: Verify Production SePay key separation, OWASP headers, auth rate limiting and Identity use-case security invariants.
using System.Data;
using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Cors;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.IdentityModel.Tokens;
using Pumo.Api.Startup;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Web;
using Pumo.Identity;
using Pumo.Identity.Api;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Regression tests for API security hardening controls and Identity use cases.</summary>
public sealed class SecurityHardeningTests
{
    internal static string SignTestJwt(SessionSummary session, SymmetricSecurityKey key) =>
        IdentityAuthentication.Sign(session, key);

    private static string SignRawJwt(IEnumerable<Claim> claims, SymmetricSecurityKey key, DateTimeOffset expiresAt)
    {
        var token = new JwtSecurityToken(
            "Pumo",
            "Pumo",
            claims,
            expires: expiresAt.UtcDateTime,
            signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));

        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    private sealed class SpyPasswordHasher : IPasswordHasherPort
    {
        public int VerifyCalls { get; private set; }
        public string? LastVerifiedHash { get; private set; }

        /// <summary>Counts hashes to compare real and decoy registration work.</summary>
        public int HashCalls { get; private set; }

        /// <inheritdoc />
        public string Hash(string secret)
        {
            HashCalls++;
            return $"hashed:{secret}";
        }

        public bool Verify(string hashedSecret, string candidate)
        {
            VerifyCalls++;
            LastVerifiedHash = hashedSecret;
            return hashedSecret == $"hashed:{candidate}";
        }
    }

    internal sealed class InMemoryIdentityStore : IIdentityStore
    {
        public List<Account> Accounts { get; } = [];
        public List<Session> Sessions { get; } = [];
        public List<Otp> Challenges { get; } = [];
        public List<KnownDevice> KnownDevices { get; } = [];
        public List<ModAction> ModActions { get; } = [];
        public List<UserActivity> UserActivities { get; } = [];
        public List<ModAlert> ModAlerts { get; } = [];
        public Dictionary<Guid, AccountAvatar> Avatars { get; } = [];
        public int IsSessionActiveCalls { get; private set; }

        public Task<Account?> FindByGoogleSubjectAsync(string subject, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.GoogleSubject == subject));
        public Task<Account?> FindByZaloSubjectAsync(string subject, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.ZaloSubject == subject));
        public Task<Account?> FindByTelegramSubjectAsync(string subject, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.TelegramSubject == subject));

        public Task<Account?> FindAccountByIdAsync(Guid id, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.Id == id));

        public Task<Account?> FindAccountByEmailAsync(string email, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.Email == email));

        public Task<string?> FindEmailByIdAsync(Guid id, bool userRoleOnly, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.Id == id && (!userRoleOnly || x.Role == AccountRole.User))?.Email);

        public Task AddAccountAsync(Account account, CancellationToken ct)
        {
            Accounts.Add(account);
            return Task.CompletedTask;
        }

        /// <inheritdoc />
        public Task<int> CountChallengesSinceAsync(string email, string purpose, DateTimeOffset since, CancellationToken ct) =>
            Task.FromResult(Challenges.Count(x => x.Email == email && x.Purpose == purpose && x.CreatedAt > since));

        /// <inheritdoc />
        public Task<bool> HasRecentRegistrationAsync(string email, string? clientKeyHash, DateTimeOffset since, CancellationToken ct) =>
            Task.FromResult(Challenges.Any(x => x.Email == email && x.Purpose == "register"
                && x.ClientKeyHash == clientKeyHash && x.CreatedAt > since));

        /// <inheritdoc />
        public Task InvalidateActiveChallengesAsync(string email, string purpose, string? deviceHash, bool allDevices, CancellationToken ct)
        {
            foreach (var c in Challenges.Where(x => x.Email == email && x.Purpose == purpose && !x.Consumed
                && (allDevices || x.DeviceHash == deviceHash)))
            {
                c.Consume();
            }

            return Task.CompletedTask;
        }

        /// <inheritdoc />
        public Task<Otp?> FindLatestActiveChallengeAsync(string email, string purpose, string? deviceHash, CancellationToken ct) =>
            Task.FromResult(Challenges.Where(x => x.Email == email && x.Purpose == purpose && x.DeviceHash == deviceHash && !x.Consumed && !x.DeliveryPending).OrderByDescending(x => x.CreatedAt).FirstOrDefault());

        public Task CompleteChallengeDeliveryAsync(Guid challengeId, CancellationToken ct)
        {
            var current = Challenges.SingleOrDefault(x =>
                x.Id == challengeId && !x.Consumed && x.DeliveryPending);

            if (current is null)
                return Task.CompletedTask;

            foreach (var c in Challenges.Where(x =>
                x.Email == current.Email
                && x.Purpose == current.Purpose
                && x.DeviceHash == current.DeviceHash
                && x.Id != current.Id
                && !x.Consumed
                && (!x.DeliveryPending || x.CreatedAt <= current.CreatedAt)))
            {
                c.Consume();
            }

            current.DeliveryPending = false;
            return Task.CompletedTask;
        }

        public Task AddChallengeAsync(Otp challenge, CancellationToken ct)
        {
            Challenges.Add(challenge);
            return Task.CompletedTask;
        }

        public Task RemoveChallengeAsync(Guid challengeId, CancellationToken ct)
        {
            Challenges.RemoveAll(x => x.Id == challengeId);
            return Task.CompletedTask;
        }

        public Task<KnownDevice?> FindKnownDeviceAsync(Guid accountId, string deviceHash, CancellationToken ct) =>
            Task.FromResult(KnownDevices.SingleOrDefault(x => x.AccountId == accountId && x.DeviceHash == deviceHash));

        public Task<bool> HasAnyKnownDeviceAsync(Guid accountId, CancellationToken ct) =>
            Task.FromResult(KnownDevices.Any(x => x.AccountId == accountId));

        /// <inheritdoc />
        public Task ClearDeviceLoginFailuresAsync(Guid accountId, CancellationToken ct)
        {
            foreach (var device in KnownDevices.Where(x => x.AccountId == accountId))
            {
                device.ClearLoginFailures();
            }
            return Task.CompletedTask;
        }

        public Task AddKnownDeviceAsync(KnownDevice device, CancellationToken ct)
        {
            KnownDevices.Add(device);
            return Task.CompletedTask;
        }

        public Task AddSessionAsync(Session session, CancellationToken ct)
        {
            Sessions.Add(session);
            return Task.CompletedTask;
        }

        public Task<List<Session>> ListActiveSessionsAsync(Guid accountId, DateTimeOffset now, CancellationToken ct) =>
            Task.FromResult(Sessions
                .Where(x => x.AccountId == accountId && x.RevokedAt == null && x.ExpiresAt > now)
                .OrderByDescending(x => x.ExpiresAt)
                .ToList());

        public Task<bool> IsSessionActiveAsync(Guid accountId, Guid sessionId, AccountRole expectedRole, DateTimeOffset now, CancellationToken ct)
        {
            IsSessionActiveCalls++;
            return Task.FromResult(Sessions.Any(x =>
                x.AccountId == accountId &&
                x.Id == sessionId &&
                x.RevokedAt == null &&
                x.ExpiresAt > now &&
                Accounts.Any(a => a.Id == accountId && !a.Locked && a.Role == expectedRole)));
        }

        public Task<int> RevokeSessionsAsync(Guid accountId, Guid? sessionId, DateTimeOffset revokedAt, CancellationToken ct)
        {
            var matched = Sessions.Where(x => x.AccountId == accountId && x.RevokedAt == null && (sessionId == null || x.Id == sessionId)).ToList();
            foreach (var session in matched)
            {
                session.RevokedAt = revokedAt;
            }

            return Task.FromResult(matched.Count);
        }

        public Task<int> RevokeOtherSessionsAsync(Guid accountId, Guid keepSessionId, DateTimeOffset revokedAt, CancellationToken ct)
        {
            var matched = Sessions.Where(x => x.AccountId == accountId && x.RevokedAt == null && x.Id != keepSessionId).ToList();
            foreach (var session in matched)
            {
                session.RevokedAt = revokedAt;
            }

            return Task.FromResult(matched.Count);
        }

        public Task<List<AccountSummary>> SearchUsersAsync(string normalizedQuery, CancellationToken ct) =>
            Task.FromResult(Accounts
                .Where(x => x.Role == AccountRole.User && (string.IsNullOrEmpty(normalizedQuery) || x.Email.Contains(normalizedQuery)))
                .Select(x => new AccountSummary(x.Id, x.Email, x.Name, x.Role.ToString(), x.Locked, !string.IsNullOrEmpty(x.GoogleSubject)))
                .ToList());

        public Task AddModActionAsync(ModAction action, CancellationToken ct)
        {
            ModActions.Add(action);
            return Task.CompletedTask;
        }

        public Task AddUserActivityAsync(UserActivity activity, CancellationToken ct)
        {
            UserActivities.Add(activity);
            return Task.CompletedTask;
        }

        public Task<List<UserActivityEntry>> ListUserActivitiesAsync(Guid? userId, string? eventKind, int limit, CancellationToken ct) =>
            Task.FromResult(UserActivities
                .Where(x => (userId == null || x.AccountId == userId) && (eventKind == null || x.Event == eventKind))
                .OrderByDescending(x => x.OccurredAt)
                .Take(limit)
                .Select(x => new UserActivityEntry(x.Id, x.AccountId, x.Event, x.Category, x.OccurredAt, x.DeviceLabel, x.IpAddress))
                .ToList());

        public Task<int> CountUserActivitiesSinceAsync(Guid accountId, string eventKind, DateTimeOffset since, CancellationToken ct) =>
            Task.FromResult(UserActivities.Count(x => x.AccountId == accountId && x.Event == eventKind && x.OccurredAt >= since));

        public Task<ModAlert?> FindPendingAlertAsync(Guid accountId, string kind, CancellationToken ct) =>
            Task.FromResult(ModAlerts.SingleOrDefault(x => x.AccountId == accountId && x.Kind == kind && x.Status == ModAlertCodes.Pending));

        public Task<DateTimeOffset?> FindLastAlertResolvedAtAsync(Guid accountId, string kind, CancellationToken ct) =>
            Task.FromResult(ModAlerts
                .Where(x => x.AccountId == accountId && x.Kind == kind && x.ResolvedAt != null)
                .Max(x => x.ResolvedAt));

        public Task<ModAlert?> FindAlertByIdAsync(Guid id, CancellationToken ct) =>
            Task.FromResult(ModAlerts.SingleOrDefault(x => x.Id == id));

        public Task<(Guid AccountId, string Kind)?> FindAlertLockKeyAsync(Guid id, CancellationToken ct)
        {
            var alert = ModAlerts.SingleOrDefault(x => x.Id == id);
            return Task.FromResult<(Guid AccountId, string Kind)?>(alert is null ? null : (alert.AccountId, alert.Kind));
        }

        public Task AddAlertAsync(ModAlert alert, CancellationToken ct)
        {
            ModAlerts.Add(alert);
            return Task.CompletedTask;
        }

        public Task<List<ModAlertSummary>> ListAlertsAsync(string? status, CancellationToken ct) =>
            Task.FromResult(ModAlerts
                .Where(x => status == null || x.Status == status)
                .OrderByDescending(x => x.LastSeenAt)
                .Take(200)
                .Select(x => new ModAlertSummary(x.Id, x.AccountId, x.Kind, x.Count, x.FirstSeenAt, x.LastSeenAt, x.Status, x.ResolvedByModId, x.ResolutionReason, x.ResolvedAt))
                .ToList());

        public Task<List<ModerationEntry>> ListModHistoryAsync(CancellationToken ct) =>
            Task.FromResult(ModActions
                .OrderByDescending(x => x.CreatedAt)
                .Select(x => new ModerationEntry(x.ModId, x.UserId, x.Locked, x.Reason, x.CreatedAt))
                .ToList());

        public Task<AccountAvatar?> FindAvatarAsync(Guid accountId, CancellationToken ct) =>
            Task.FromResult(Avatars.TryGetValue(accountId, out var avatar) ? avatar : null);

        public Task<DateTimeOffset?> FindAvatarStampAsync(Guid accountId, CancellationToken ct) =>
            Task.FromResult(Avatars.TryGetValue(accountId, out var avatar) ? (DateTimeOffset?)avatar.UpdatedAt : null);

        public Task UpsertAvatarAsync(AccountAvatar avatar, CancellationToken ct)
        {
            Avatars[avatar.AccountId] = avatar;
            return Task.CompletedTask;
        }

        public Task<bool> DeleteAvatarAsync(Guid accountId, CancellationToken ct) =>
            Task.FromResult(Avatars.Remove(accountId));

        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    /// <summary>Verifies Production rejects missing or ClientSecret-identical SePay:TokenEncryptionKey.</summary>
    [Fact]
    public async Task ProductionRequiresSeparateSePayTokenEncryptionKey()
    {
        static WebApplicationFactory<Program> BuildFactory(string? tokenKey) =>
            new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Production");
                builder.UseSetting("HOST", "127.0.0.1");
                builder.UseSetting("PORT", "3001");
                builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
                builder.UseSetting("Database:MigrateOnStartup", "false");
                builder.UseSetting("Identity:SigningKey", new string('k', 32));
                builder.UseSetting("SePay:ClientId", "cid");
                builder.UseSetting("SePay:ClientSecret", "secret-value-123456");
                if (tokenKey is not null)
                {
                    builder.UseSetting("SePay:TokenEncryptionKey", tokenKey);
                }
            });

        await using (var missingKeyFactory = BuildFactory(null))
        {
            Assert.Throws<InvalidOperationException>(() => missingKeyFactory.CreateClient());
        }

        await using (var sameKeyFactory = BuildFactory("secret-value-123456"))
        {
            Assert.Throws<InvalidOperationException>(() => sameKeyFactory.CreateClient());
        }

        await using var validFactory = BuildFactory("dedicated-token-encryption-key-32bytes");
        using var client = validFactory.CreateClient();
        var health = await client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
    }

    /// <summary>Verifies Production enforces clean https:// SePay base URLs without credentials, query string or fragment.</summary>
    [Fact]
    public async Task ProductionEnforcesHttpsSePayBaseUrls()
    {
        static WebApplicationFactory<Program> BuildSePayFactory(Action<IWebHostBuilder> customize) =>
            new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Production");
                builder.UseSetting("HOST", "127.0.0.1");
                builder.UseSetting("PORT", "3001");
                builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
                builder.UseSetting("Database:MigrateOnStartup", "false");
                builder.UseSetting("Identity:SigningKey", new string('k', 32));
                builder.UseSetting("SePay:ClientId", "cid");
                builder.UseSetting("SePay:ClientSecret", "secret-value-123456");
                builder.UseSetting("SePay:TokenEncryptionKey", "dedicated-token-encryption-key-32bytes");
                customize(builder);
            });

        foreach (var settingName in new[] { "SePay:ApiBaseUrl", "SePay:OAuthBaseUrl" })
        {
            await using var httpUrlFactory = BuildSePayFactory(b => b.UseSetting(settingName, "http://insecure.example.com"));
            var httpEx = Assert.Throws<InvalidOperationException>(() => httpUrlFactory.CreateClient());
            Assert.Contains(settingName, httpEx.Message, StringComparison.Ordinal);
        }

        await using (var queryUrlFactory = BuildSePayFactory(b =>
                         b.UseSetting("SePay:OAuthBaseUrl", "https://my.sepay.vn?bad=1")))
        {
            var queryEx = Assert.Throws<InvalidOperationException>(() => queryUrlFactory.CreateClient());
            Assert.Contains("SePay:OAuthBaseUrl", queryEx.Message, StringComparison.Ordinal);
        }

        await using var validFactory = BuildSePayFactory(_ => { });
        using var validClient = validFactory.CreateClient();
        var health = await validClient.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
    }

    /// <summary>Verifies PumoExceptionHandler reads cleared endpoint metadata from IExceptionHandlerFeature and honors DisableCors.</summary>
    [Fact]
    public async Task ExceptionHandlerHonorsDisableCorsAndReadsClearedEndpointMetadata()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Cors:AllowedOrigins"] = "https://pumo.pages.dev"
        });
        builder.Services.AddPumoExceptionHandling();
        builder.Services.AddPumoCors(builder.Configuration, isDevelopment: false);

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseCors(CorsExtensions.PolicyName);
        app.MapGet("/boom-cors", static IResult () => throw new InvalidOperationException("Unhandled CORS error"));
        app.MapGet("/boom-no-cors", static IResult () => throw new InvalidOperationException("Unhandled non-CORS error"))
            .WithMetadata(new DisableCorsAttribute());
        await app.StartAsync();

        using var client = app.GetTestClient();

        using var corsReq = new HttpRequestMessage(HttpMethod.Get, "/boom-cors");
        corsReq.Headers.Add("Origin", "https://pumo.pages.dev");
        using var corsResp = await client.SendAsync(corsReq);
        Assert.Equal(HttpStatusCode.InternalServerError, corsResp.StatusCode);
        Assert.Equal("https://pumo.pages.dev", Assert.Single(corsResp.Headers.GetValues("Access-Control-Allow-Origin")));

        using var noCorsReq = new HttpRequestMessage(HttpMethod.Get, "/boom-no-cors");
        noCorsReq.Headers.Add("Origin", "https://pumo.pages.dev");
        using var noCorsResp = await client.SendAsync(noCorsReq);
        Assert.Equal(HttpStatusCode.InternalServerError, noCorsResp.StatusCode);
        Assert.False(noCorsResp.Headers.Contains("Access-Control-Allow-Origin"));
    }

    /// <summary>Verifies OWASP security response headers including HSTS behind HTTPS reverse proxies.</summary>
    [Fact]
    public async Task SecurityHeadersAndHstsAreEmittedOnResponses()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
        });
        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/health");
        request.Headers.Add("X-Forwarded-Proto", "https");

        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("nosniff", Assert.Single(response.Headers.GetValues("X-Content-Type-Options")));
        Assert.Equal("DENY", Assert.Single(response.Headers.GetValues("X-Frame-Options")));
        Assert.Equal("strict-origin-when-cross-origin", Assert.Single(response.Headers.GetValues("Referrer-Policy")));
        Assert.Equal("camera=(), microphone=(), geolocation=()", Assert.Single(response.Headers.GetValues("Permissions-Policy")));
        Assert.Contains("max-age=31536000", Assert.Single(response.Headers.GetValues("Strict-Transport-Security")));
    }

    /// <summary>Verifies auth endpoints enforce per-IP rate limits on 1-hop ACA origins by default and support opt-in 2-hop Cloudflare mode.</summary>
    [Fact]
    public async Task AuthEndpointsEnforcePerClientIpRateLimit()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
            builder.UseSetting("Security:AuthRateLimitPerMinute", "2");
        });
        using var client = factory.CreateClient();

        static async Task<HttpResponseMessage> PostGoogleOnClientAsync(HttpClient target, string forwardedIp)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/identity/google")
            {
                Content = JsonContent.Create(new { credential = "invalid" })
            };
            req.Headers.Add("X-Forwarded-For", forwardedIp);
            return await target.SendAsync(req);
        }

        using var firstResp = await PostGoogleOnClientAsync(client, "203.0.113.10");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, firstResp.StatusCode);
        Assert.Contains("no-store", firstResp.Headers.CacheControl?.ToString() ?? "", StringComparison.OrdinalIgnoreCase);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleOnClientAsync(client, "203.0.113.10")).StatusCode);

        using var blocked = await PostGoogleOnClientAsync(client, "203.0.113.10");
        Assert.Equal(HttpStatusCode.TooManyRequests, blocked.StatusCode);
        Assert.Equal("60", Assert.Single(blocked.Headers.GetValues("Retry-After")));
        var body = await blocked.Content.ReadAsStringAsync();
        Assert.Contains("Quá nhiều yêu cầu", body, StringComparison.Ordinal);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleOnClientAsync(client, "203.0.113.11")).StatusCode);

        // Default 1-hop ACA mode (ForwardLimit=1, TrustCloudflareProxies=false) stops at 172.68.10.2 and blocks Cloudflare-egress XFF spoofing.
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleOnClientAsync(client, "1.1.1.1, 172.68.10.2")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleOnClientAsync(client, "8.8.8.8, 172.68.10.2")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await PostGoogleOnClientAsync(client, "9.9.9.9, 172.68.10.2")).StatusCode);

        // Untrusted intermediate public IP (203.0.113.250) stops peeling and cannot spoof 1.2.3.4.
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleOnClientAsync(client, "1.2.3.4, 203.0.113.250")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleOnClientAsync(client, "9.9.9.9, 203.0.113.250")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await PostGoogleOnClientAsync(client, "4.4.4.4, 203.0.113.250")).StatusCode);

        // Opt-in 2-hop Cloudflare mode resolves true client IP (198.51.100.25) behind Cloudflare edge (172.68.10.2) and ignores spoofed left-hand hops.
        await using var cloudflareFactory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
            builder.UseSetting("Security:AuthRateLimitPerMinute", "2");
            builder.UseSetting("Security:TrustCloudflareProxies", "true");
            builder.UseSetting("Security:ForwardLimit", "2");
        });
        using var cfClient = cloudflareFactory.CreateClient();
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleOnClientAsync(cfClient, "198.51.100.25, 172.68.10.2")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleOnClientAsync(cfClient, "1.1.1.1, 198.51.100.25, 172.68.10.2")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await PostGoogleOnClientAsync(cfClient, "8.8.8.8, 198.51.100.25, 172.68.10.2")).StatusCode);
    }

    /// <summary>Verifies Azure Container Apps Envoy CGNAT (100.64.0.0/10) proxies are trusted for X-Forwarded-For/Proto and endpoint Referrer-Policy is preserved.</summary>
    [Fact]
    public async Task AzureContainerAppsEnvoyCgnatProxyIsTrustedAndPreservesEndpointReferrerPolicy()
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Security:AuthRateLimitPerMinute"] = "1"
        });
        builder.Services.AddPumoForwardedHeaders(builder.Configuration);
        builder.Services.AddPumoRateLimiting(builder.Configuration, isDevelopment: false);

        await using var app = builder.Build();
        app.Use((context, next) =>
        {
            context.Connection.RemoteIpAddress = IPAddress.Parse("100.100.24.15");
            return next();
        });
        app.UsePumoSecurityHeaders();
        app.UseRateLimiter();
        app.MapGet("/api/v1/probe", (HttpContext ctx) => Results.Ok(new
        {
            ip = ctx.Connection.RemoteIpAddress?.ToString(),
            https = ctx.Request.IsHttps
        })).RequireRateLimiting("auth");
        await app.StartAsync();

        using var client = app.GetTestClient();
        using var reqA1 = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe");
        reqA1.Headers.Add("X-Forwarded-For", "203.0.113.50");
        reqA1.Headers.Add("X-Forwarded-Proto", "https");
        using var respA1 = await client.SendAsync(reqA1);
        Assert.Equal(HttpStatusCode.OK, respA1.StatusCode);
        Assert.Contains("max-age=31536000", Assert.Single(respA1.Headers.GetValues("Strict-Transport-Security")), StringComparison.Ordinal);
        Assert.Equal("default-src 'none'; frame-ancestors 'none'", Assert.Single(respA1.Headers.GetValues("Content-Security-Policy")));
        var payloadA1 = await respA1.Content.ReadAsStringAsync();
        Assert.Contains("203.0.113.50", payloadA1, StringComparison.Ordinal);
        Assert.Contains("\"https\":true", payloadA1, StringComparison.Ordinal);

        using var reqA2 = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe");
        reqA2.Headers.Add("X-Forwarded-For", "203.0.113.50");
        Assert.Equal(HttpStatusCode.TooManyRequests, (await client.SendAsync(reqA2)).StatusCode);

        // Distinct client IP behind the same 100.100.24.15 ACA Envoy pod has its own bucket.
        using var reqB1 = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe");
        reqB1.Headers.Add("X-Forwarded-For", "203.0.113.51");
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(reqB1)).StatusCode);
    }

    /// <summary>Verifies MigrateOnStartup fails fast when ConnectionStrings:Pumo targets a transaction pooler without ConnectionStrings:PumoDirect.</summary>
    [Fact]
    public async Task StartupMigrationsFailFastOnTransactionPoolerWithoutDirectConnection()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "postgresql://postgres.abcd:secret@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require");
            builder.UseSetting("Database:MigrateOnStartup", "true");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
        });

        var ex = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());
        Assert.Contains("ConnectionStrings:PumoDirect", ex.Message, StringComparison.Ordinal);
    }

    /// <summary>Verifies DB session checks run after UseRateLimiter, malformed static JWT claims fail at UseAuthentication without DB calls, and revocation returns 401.</summary>
    [Fact]
    public async Task SessionValidationRunsAfterRateLimiterSkippingDatabaseOn429AndEnforcingRevocation()
    {
        var store = new InMemoryIdentityStore();
        var hasher = new SpyPasswordHasher();
        var clock = new FakeTimeProvider(DateTimeOffset.UtcNow);
        var user = new Account
        {
            Id = Guid.NewGuid(),
            Email = "ratelimit@pumo.vn",
            Name = "Rate Limit User",
            PasswordHash = hasher.Hash("Pass!2026")
        };
        store.Accounts.Add(user);

        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Security:PumiRateLimitPerMinute"] = "1"
        });
        builder.Services.AddSingleton<TimeProvider>(clock);
        builder.Services.AddSingleton<IIdentityStore>(store);
        builder.Services.AddSingleton<IPasswordHasherPort>(hasher);
        builder.Services.AddSingleton<INotificationPublisher>(new RecordingNotificationPublisher());
        builder.Services.AddSingleton<IUnitOfWork>(_ => new InMemoryUnitOfWork());
        builder.Services.AddScoped<SessionService>();
        builder.Services.AddPumoAuthentication(new string('s', 32));
        builder.Services.AddPumoForwardedHeaders(builder.Configuration);
        builder.Services.AddPumoRateLimiting(builder.Configuration, isDevelopment: false);

        await using var app = builder.Build();
        app.UsePumoSecurityHeaders();
        app.UseAuthentication();
        app.UseRateLimiter();
        app.UsePumoSessionValidation();
        app.UseAuthorization();
        app.MapGet("/api/v1/pumi/protected", () => Results.Ok(new { ok = true }))
            .RequireAuthorization()
            .RequireRateLimiting("pumi-ai");
        app.MapGet("/api/v1/identity/session-check", () => Results.Ok(new { ok = true }))
            .RequireAuthorization();
        await app.StartAsync();

        SessionSummary issuedSession;
        await using (var scope = app.Services.CreateAsyncScope())
        {
            issuedSession = (await scope.ServiceProvider.GetRequiredService<SessionService>()
                .LoginAsync("ratelimit@pumo.vn", "Pass!2026", moderator: false))!;
        }

        var signingKey = app.Services.GetRequiredService<SymmetricSecurityKey>();
        var jwt = IdentityAuthentication.Sign(issuedSession, signingKey);

        using var client = app.GetTestClient();

        // Malformed static claims (non-Guid sub, non-Guid sid, blank role) fail CPU-only OnTokenValidated with 401 and zero DB queries.
        var malformedTokens = new[]
        {
            SignRawJwt([new Claim("sub", "not-a-guid"), new Claim("sid", issuedSession.Id.ToString()), new Claim("role", "User")], signingKey, issuedSession.ExpiresAt),
            SignRawJwt([new Claim("sub", issuedSession.AccountId.ToString()), new Claim("sid", "not-a-guid"), new Claim("role", "User")], signingKey, issuedSession.ExpiresAt),
            SignRawJwt([new Claim("sub", issuedSession.AccountId.ToString()), new Claim("sid", issuedSession.Id.ToString()), new Claim("role", " ")], signingKey, issuedSession.ExpiresAt)
        };
        foreach (var malformedJwt in malformedTokens)
        {
            using var malformedReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/identity/session-check");
            malformedReq.Headers.Authorization = new("Bearer", malformedJwt);
            using var malformedResp = await client.SendAsync(malformedReq);
            Assert.Equal(HttpStatusCode.Unauthorized, malformedResp.StatusCode);
            Assert.Equal(0, store.IsSessionActiveCalls);
        }

        // Malformed sub cannot mint fresh per-user rate-limit buckets; it falls back to the caller IP bucket before touching DB.
        using (var malformedRl1 = new HttpRequestMessage(HttpMethod.Get, "/api/v1/pumi/protected"))
        {
            malformedRl1.Headers.Authorization = new("Bearer", SignRawJwt(
                [new Claim("sub", "spoof-bucket-1"), new Claim("sid", issuedSession.Id.ToString()), new Claim("role", "User")],
                signingKey,
                issuedSession.ExpiresAt));
            malformedRl1.Headers.Add("X-Forwarded-For", "198.51.100.88");
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.SendAsync(malformedRl1)).StatusCode);
            Assert.Equal(0, store.IsSessionActiveCalls);
        }

        using (var malformedRl2 = new HttpRequestMessage(HttpMethod.Get, "/api/v1/pumi/protected"))
        {
            malformedRl2.Headers.Authorization = new("Bearer", SignRawJwt(
                [new Claim("sub", "spoof-bucket-2"), new Claim("sid", issuedSession.Id.ToString()), new Claim("role", "User")],
                signingKey,
                issuedSession.ExpiresAt));
            malformedRl2.Headers.Add("X-Forwarded-For", "198.51.100.88");
            Assert.Equal(HttpStatusCode.TooManyRequests, (await client.SendAsync(malformedRl2)).StatusCode);
            Assert.Equal(0, store.IsSessionActiveCalls);
        }

        using (var authed1 = new HttpRequestMessage(HttpMethod.Get, "/api/v1/pumi/protected"))
        {
            authed1.Headers.Authorization = new("Bearer", jwt);
            Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(authed1)).StatusCode);
            Assert.Equal(1, store.IsSessionActiveCalls);
        }

        // Second request in the same minute is rejected with 429 BEFORE UsePumoSessionValidation queries the store.
        using (var authed2 = new HttpRequestMessage(HttpMethod.Get, "/api/v1/pumi/protected"))
        {
            authed2.Headers.Authorization = new("Bearer", jwt);
            Assert.Equal(HttpStatusCode.TooManyRequests, (await client.SendAsync(authed2)).StatusCode);
            Assert.Equal(1, store.IsSessionActiveCalls);
        }

        // Unauthenticated requests reach pumi-ai's IP fallback: first gets 401, second gets 429 with zero DB calls.
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/pumi/protected")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await client.GetAsync("/api/v1/pumi/protected")).StatusCode);
        Assert.Equal(1, store.IsSessionActiveCalls);

        // Revoking the session causes UsePumoSessionValidation to challenge with 401 + Bearer header.
        await store.RevokeSessionsAsync(user.Id, issuedSession.Id, clock.GetUtcNow(), CancellationToken.None);
        using var revokedReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/identity/session-check");
        revokedReq.Headers.Authorization = new("Bearer", jwt);
        using var revokedResp = await client.SendAsync(revokedReq);
        Assert.Equal(HttpStatusCode.Unauthorized, revokedResp.StatusCode);
        Assert.Contains("Bearer", revokedResp.Headers.WwwAuthenticate.ToString(), StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Verifies /api/v1/identity routes emit Cache-Control: no-store while GET /profile/avatar keeps private conditional caching.</summary>
    [Fact]
    public async Task IdentityEndpointsEmitNoStoreCacheControlWhilePreservingAvatarPrivateConditionalCache()
    {
        var store = new InMemoryIdentityStore();
        var hasher = new SpyPasswordHasher();
        var clock = new FakeTimeProvider(DateTimeOffset.UtcNow);
        var user = new Account
        {
            Id = Guid.NewGuid(),
            Email = "cache@pumo.vn",
            Name = "Cache User",
            PasswordHash = hasher.Hash("Pass!2026")
        };
        store.Accounts.Add(user);
        store.Avatars[user.Id] = new AccountAvatar
        {
            AccountId = user.Id,
            ContentType = "image/webp",
            Image = AvatarImageSamples.WebpLossy(64, 64, 256),
            UpdatedAt = clock.GetUtcNow()
        };

        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton<TimeProvider>(clock);
        builder.Services.AddSingleton<IIdentityStore>(store);
        builder.Services.AddSingleton<IPasswordHasherPort>(hasher);
        builder.Services.AddSingleton<INotificationPublisher>(new RecordingNotificationPublisher());
        builder.Services.AddSingleton<IUnitOfWork>(_ => new InMemoryUnitOfWork());
        builder.Services.AddSingleton<IOtpEmailSender>(new StubUnconfiguredOtpEmailSender());
        builder.Services.AddSingleton<IGoogleTokenVerifier, GoogleApisTokenVerifier>();
        builder.Services.AddScoped<SessionService>();
        builder.Services.AddScoped<VerificationService>();
        builder.Services.AddScoped<AccountService>();
        builder.Services.AddPumoAuthentication(new string('c', 32));
        builder.Services.AddPumoForwardedHeaders(builder.Configuration);
        builder.Services.AddPumoRateLimiting(builder.Configuration, isDevelopment: false);

        await using var app = builder.Build();
        app.UsePumoSecurityHeaders();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseRateLimiter();
        app.UsePumoSessionValidation();
        app.UseAuthorization();
        app.MapLocalIdentityEndpoints();
        await app.StartAsync();

        SessionSummary session;
        await using (var scope = app.Services.CreateAsyncScope())
        {
            session = (await scope.ServiceProvider.GetRequiredService<SessionService>()
                .LoginAsync("cache@pumo.vn", "Pass!2026", moderator: false))!;
        }

        var jwt = IdentityAuthentication.Sign(session, app.Services.GetRequiredService<SymmetricSecurityKey>());
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", jwt);

        using (var profileResp = await client.GetAsync("/api/v1/identity/profile"))
        {
            Assert.Equal(HttpStatusCode.OK, profileResp.StatusCode);
            Assert.True(profileResp.Headers.CacheControl?.NoStore);
        }

        using (var avatarResp = await client.GetAsync("/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.OK, avatarResp.StatusCode);
            Assert.NotNull(avatarResp.Headers.ETag);
            var cc = avatarResp.Headers.CacheControl;
            Assert.NotNull(cc);
            Assert.False(cc!.NoStore);
            Assert.True(cc.Private);
            Assert.Equal(TimeSpan.Zero, cc.MaxAge);
            Assert.True(cc.MustRevalidate);
        }
    }

    private sealed class StubUnconfiguredOtpEmailSender : IOtpEmailSender
    {
        public bool IsConfigured => false;

        /// <inheritdoc />
        public Task SendRegistrationWarningAsync(string email, CancellationToken ct = default) =>
            throw new OtpDeliveryException("OTP email transport is not configured.");

        public Task SendOtpAsync(VerificationCode issued, bool isPasswordReset, CancellationToken ct = default) =>
            throw new OtpDeliveryException("OTP email transport is not configured.");
    }

    /// <summary>Verifies device labels are cut on whole characters and control or lone surrogate characters are removed.</summary>
    [Fact]
    public void DeviceLabelNeverSplitsSurrogatePairsOrKeepsControlCharacters()
    {
        var result = DeviceLabelRules.Normalize(new string('a', 119) + "📱" + "tail");
        Assert.Equal(new string('a', 119), result);
        Assert.Equal("Windows", DeviceLabelRules.Normalize("Win\tdows"));
        Assert.Equal("Trình duyệt Web", DeviceLabelRules.Normalize("\t\0 "));
        Assert.Equal("Trình duyệt Web", DeviceLabelRules.Normalize("\uD83D"));
        Assert.Equal("Chrome", DeviceLabelRules.Normalize("  Chrome  "));
    }

    /// <summary>Verifies LoginAsync still executes password hash verification for unknown emails and isolates dummy hashes per hasher type.</summary>
    [Fact]
    public async Task LoginAsyncRunsPasswordVerificationEvenWhenAccountDoesNotExist()
    {
        var pbkdf2Service = new SessionService(
            new InMemoryUnitOfWork(),
            new InMemoryIdentityStore(),
            TimeProvider.System,
            new RecordingNotificationPublisher(),
            new Pbkdf2PasswordHasher());
        Assert.Null(await pbkdf2Service.LoginAsync("missing-pbkdf2@pumo.vn", "WrongPass!123", moderator: false));

        var hasher = new SpyPasswordHasher();
        using var uow = new InMemoryUnitOfWork();
        var service = new SessionService(
            uow,
            new InMemoryIdentityStore(),
            TimeProvider.System,
            new RecordingNotificationPublisher(),
            hasher);

        var session = await service.LoginAsync("missing@pumo.vn", "WrongPass!123", moderator: false);
        Assert.Null(session);
        Assert.Equal(1, hasher.VerifyCalls);
        Assert.Equal("hashed:Pumo!TimingGuard2026", hasher.LastVerifiedHash);
    }

    /// <summary>Verifies 5 consecutive failed logins trigger a 15-minute lockout that clears automatically after expiry.</summary>
    [Fact]
    public async Task FiveFailedLoginsTriggerFifteenMinuteTemporaryLockoutAndRecoverAfterExpiry()
    {
        var hasher = new SpyPasswordHasher();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var account = new Account
        {
            Id = Guid.NewGuid(),
            Email = "user@pumo.vn",
            Name = "User",
            PasswordHash = hasher.Hash("CorrectPass!2026")
        };
        store.Accounts.Add(account);
        using var uow = new InMemoryUnitOfWork();
        var service = new SessionService(uow, store, clock, new RecordingNotificationPublisher(), hasher);

        for (var i = 0; i < Account.MaxFailedLoginAttempts; i++)
        {
            Assert.Null(await service.LoginAsync("user@pumo.vn", "WrongPass!2026", moderator: false));
        }

        var originalLockoutUntil = account.LockoutUntil;
        Assert.Equal(5, account.FailedLoginAttempts);
        Assert.True(account.IsLockedOutAt(clock.GetUtcNow()));
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            service.LoginAsync("user@pumo.vn", "CorrectPass!2026", moderator: false));

        // Wrong-password probes during active lockout return null (no 422 existence oracle) and never extend LockoutUntil.
        clock.Advance(TimeSpan.FromMinutes(10));
        Assert.Null(await service.LoginAsync("user@pumo.vn", "WrongPass!2026", moderator: false));
        Assert.Equal(originalLockoutUntil, account.LockoutUntil);

        clock.Advance(TimeSpan.FromMinutes(5));
        var session = await service.LoginAsync("user@pumo.vn", "CorrectPass!2026", moderator: false);
        Assert.NotNull(session);
        Assert.Equal(0, account.FailedLoginAttempts);
        Assert.Null(account.LockoutUntil);
    }

    /// <summary>Unknown browsers share a lock even when one is recognized for another account.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task UnknownBrowserLockoutDoesNotBlockOrGetClearedByKnownBrowser(bool legacy)
    {
        using var uow = new InMemoryUnitOfWork();
        var hasher = new SpyPasswordHasher();
        var store = new InMemoryIdentityStore();
        var owner = new Account { Id = Guid.NewGuid(), Email = "owner@pumo.vn", PasswordHash = hasher.Hash("Owner!2026") };
        var other = new Account { Id = Guid.NewGuid(), Email = "other@pumo.vn", PasswordHash = hasher.Hash("Other!2026") };
        store.Accounts.AddRange([owner, other]);
        var sessions = new SessionService(uow, store, TimeProvider.System, new RecordingNotificationPublisher(), hasher);
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "home"));
        var home = Assert.Single(store.KnownDevices);
        var scopedHash = home.DeviceHash;
        if (legacy) home.DeviceHash = Convert.ToHexString(SHA256.HashData("home"u8));
        Assert.NotNull(await sessions.LoginAsync(other.Email, "Other!2026", false, deviceId: "other"));
        Assert.Null(await sessions.LoginAsync(owner.Email, "Wrong!2026", false, deviceId: "home"));
        Assert.Equal(1, home.FailedLoginAttempts);
        Assert.Equal(legacy, home.DeviceHash != scopedHash);
        for (var i = 0; i < 5; i++)
        {
            Assert.Null(await sessions.LoginAsync(owner.Email, "Wrong!2026", false, deviceId: "stranger"));
        }

        var until = owner.LockoutUntil;
        Assert.NotNull(until);
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "home"));
        Assert.Equal(scopedHash, home.DeviceHash);
        Assert.Equal(0, home.FailedLoginAttempts);
        Assert.Equal(5, owner.FailedLoginAttempts);
        Assert.Equal(until, owner.LockoutUntil);
        foreach (var id in new[] { "stranger", "other", null })
        {
            await Assert.ThrowsAsync<IdentityRuleException>(() =>
                sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: id));
        }

        owner.SetLock(true);
        Assert.Null(await sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "home"));
    }

    /// <summary>A device lock affects only that browser and wrong guesses cannot extend it.</summary>
    [Fact]
    public async Task KnownBrowserLocksOnlyItselfForFifteenMinutes()
    {
        using var uow = new InMemoryUnitOfWork();
        var clock = new FakeTimeProvider(DateTimeOffset.UtcNow);
        var hasher = new SpyPasswordHasher();
        var store = new InMemoryIdentityStore();
        var owner = new Account { Id = Guid.NewGuid(), Email = "owner@pumo.vn", PasswordHash = hasher.Hash("Owner!2026") };
        store.Accounts.Add(owner);
        var sessions = new SessionService(uow, store, clock, new RecordingNotificationPublisher(), hasher);
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "home"));
        var device = Assert.Single(store.KnownDevices);
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "work"));
        for (var i = 0; i < 5; i++)
        {
            Assert.Null(device.LockoutUntil);
            Assert.Null(await sessions.LoginAsync(owner.Email, "Wrong!2026", false, deviceId: "home"));
        }

        var until = clock.GetUtcNow().AddMinutes(15);
        Assert.Equal(5, device.FailedLoginAttempts);
        Assert.Equal(until, device.LockoutUntil);
        Assert.Equal(0, owner.FailedLoginAttempts);
        Assert.Null(owner.LockoutUntil);
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "work"));
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Owner!2026", false));

        clock.Advance(TimeSpan.FromMinutes(14));
        Assert.Null(await sessions.LoginAsync(owner.Email, "Wrong!2026", false, deviceId: "home"));
        Assert.Equal(until, device.LockoutUntil);
        var error = await Assert.ThrowsAsync<IdentityRuleException>(() =>
            sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "home"));
        Assert.Equal("Tài khoản tạm thời bị khóa 15 phút do nhập sai mật khẩu quá nhiều lần.", error.Message);
        clock.Advance(TimeSpan.FromMinutes(1));
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "home"));
        Assert.Equal(0, device.FailedLoginAttempts);
        Assert.Null(device.LockoutUntil);
    }

    /// <summary>OTP recovery clears all of the owner's counters while preserving another account's failures.</summary>
    [Fact]
    public async Task PasswordResetClearsAccountAndKnownDevicesOnlyForRecoveringUser()
    {
        using var uow = new InMemoryUnitOfWork();
        var hasher = new SpyPasswordHasher();
        var store = new InMemoryIdentityStore();
        var notifications = new RecordingNotificationPublisher();
        var sessions = new SessionService(uow, store, TimeProvider.System, notifications, hasher);
        var verification = new VerificationService(uow, store, TimeProvider.System, notifications, hasher, sessions);
        var owner = new Account { Id = Guid.NewGuid(), Email = "owner@pumo.vn", PasswordHash = hasher.Hash("Owner!2026") };
        var other = new Account { Id = Guid.NewGuid(), Email = "other@pumo.vn", PasswordHash = hasher.Hash("Other!2026") };
        store.Accounts.AddRange([owner, other]);
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "home"));
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Owner!2026", false, deviceId: "work"));
        Assert.NotNull(await sessions.LoginAsync(other.Email, "Other!2026", false, deviceId: "home"));
        Assert.Null(await sessions.LoginAsync(other.Email, "Wrong!2026", false, deviceId: "home"));
        Assert.Null(await sessions.LoginAsync(owner.Email, "Wrong!2026", false, deviceId: "work"));
        for (var i = 0; i < 5; i++)
        {
            Assert.Null(await sessions.LoginAsync(owner.Email, "Wrong!2026", false, deviceId: "home"));
            Assert.Null(await sessions.LoginAsync(owner.Email, "Wrong!2026", false));
        }

        Assert.NotNull(owner.LockoutUntil);
        Assert.Contains(store.KnownDevices, x => x.AccountId == owner.Id && x.LockoutUntil != null);
        var challenge = await verification.RequestCodeAsync(owner.Email, null, null, reset: true);
        await verification.ConfirmCodeAsync(owner.Email, challenge!.Code, "Recovered!2026", reset: true);
        Assert.Equal(0, owner.FailedLoginAttempts);
        Assert.Null(owner.LockoutUntil);
        Assert.All(store.KnownDevices.Where(x => x.AccountId == owner.Id), device =>
        {
            Assert.Equal(0, device.FailedLoginAttempts);
            Assert.Null(device.LockoutUntil);
        });
        Assert.Equal(1, store.KnownDevices.Single(x => x.AccountId == other.Id).FailedLoginAttempts);
        Assert.NotNull(await sessions.LoginAsync(owner.Email, "Recovered!2026", false, deviceId: "home"));
    }

    /// <summary>Verifies SessionService lists active caller sessions with IsCurrent flags and supports single or all-device revocation.</summary>
    [Fact]
    public async Task SessionServiceListsActiveSessionsAndRevokesSingleOrAllDevices()
    {
        var hasher = new SpyPasswordHasher();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var account = new Account
        {
            Id = Guid.NewGuid(),
            Email = "sessions@pumo.vn",
            Name = "Sessions User",
            PasswordHash = hasher.Hash("CorrectPass!2026")
        };
        store.Accounts.Add(account);
        using var uow = new InMemoryUnitOfWork();
        var service = new SessionService(uow, store, clock, new RecordingNotificationPublisher(), hasher);

        var first = (await service.LoginAsync("sessions@pumo.vn", "CorrectPass!2026", moderator: false, deviceLabel: "Safari trên iPhone"))!;
        clock.Advance(TimeSpan.FromMinutes(1));
        var second = (await service.LoginAsync("sessions@pumo.vn", "CorrectPass!2026", moderator: false, deviceLabel: "Brave trên Windows"))!;

        var active = await service.ListActiveAsync(account.Id, second.Id);
        Assert.Equal(2, active.Count);
        Assert.True(active[0].IsCurrent);
        Assert.Equal("Brave trên Windows", active[0].DeviceLabel);
        Assert.False(active[1].IsCurrent);
        Assert.Equal("Safari trên iPhone", active[1].DeviceLabel);

        Assert.Equal(1, await service.RevokeOthersAsync(account.Id, second.Id));
        var remaining = await service.ListActiveAsync(account.Id, second.Id);
        Assert.Equal(second.Id, Assert.Single(remaining).Id);

        Assert.Equal(1, await service.RevokeAsync(account.Id, null));
        Assert.Empty(await service.ListActiveAsync(account.Id, second.Id));
    }

    private sealed class RegistrationMail(InMemoryIdentityStore store, InMemoryUnitOfWork uow) : IEmailSender
    {
        /// <inheritdoc />
        public bool IsConfigured => true;

        /// <summary>Simulates a transport failure before accepting an email.</summary>
        public bool Fail { get; set; }

        /// <summary>Records messages accepted by the transport.</summary>
        public List<(string Recipient, string Subject, string Body)> Sent { get; } = [];

        /// <inheritdoc />
        public Task SendAsync(Guid deliveryId, string recipient, string subject, string message, CancellationToken ct)
        {
            Assert.Equal(0, uow.ActiveTransactions);
            Assert.Equal(0, uow.ActiveLocks);
            Assert.True(store.Challenges.Last(x => x.Email == recipient).DeliveryPending);
            if (Fail) throw new HttpRequestException("Unavailable");
            Sent.Add((recipient, subject, message));
            return Task.CompletedTask;
        }
    }

    /// <summary>Real and decoy registration have identical HTTP responses and delivery lifecycles.</summary>
    [Fact]
    public async Task RegistrationDoesNotDiscloseExistingEmail()
    {
        const string existing = "existing@example.com";
        const string fresh = "fresh@example.com";
        var store = new InMemoryIdentityStore();
        store.Accounts.Add(Account.CreateModerator(Guid.NewGuid(), existing, "Mod", "original"));
        using var uow = new InMemoryUnitOfWork();
        var mail = new RegistrationMail(store, uow);
        var hasher = new SpyPasswordHasher();
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IHostedService>();
                services.Replace(ServiceDescriptor.Singleton<IUnitOfWork>(uow));
                services.Replace(ServiceDescriptor.Singleton<IIdentityStore>(store));
                services.Replace(ServiceDescriptor.Singleton<IPasswordHasherPort>(hasher));
                services.Replace(ServiceDescriptor.Singleton<IEmailSender>(mail));
            });
        });
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Pumo-Device", "browser-a");

        async Task<string> CompareAsync(string step, HttpStatusCode expected, string? code = null)
        {
            async Task<string> PostAsync(string email)
            {
                using var response = await client.PostAsJsonAsync($"/api/v1/identity/registration/{step}",
                    new { email, name = "Owner", password = "PumoTest!2026", code });
                Assert.Equal(expected, response.StatusCode);
                return await response.Content.ReadAsStringAsync();
            }

            static string WithoutTraceId(string body)
            {
                if (body.Length == 0 || JsonNode.Parse(body) is not JsonObject obj)
                    return body;

                obj.Remove("traceId");
                return obj.ToJsonString();
            }

            var body = await PostAsync(fresh);
            Assert.Equal(WithoutTraceId(body), WithoutTraceId(await PostAsync(existing)));
            return body;
        }

        mail.Fail = true;
        await CompareAsync("request", HttpStatusCode.ServiceUnavailable);
        Assert.Empty(store.Challenges);
        mail.Fail = false;
        var before = hasher.HashCalls;
        Assert.Empty(await CompareAsync("request", HttpStatusCode.NoContent));
        Assert.Equal(4, hasher.HashCalls - before);
        var real = Assert.Single(store.Challenges, x => x.Email == fresh);
        var decoy = Assert.Single(store.Challenges, x => x.Email == existing);
        Assert.All(store.Challenges, x =>
        {
            Assert.False(x.DeliveryPending);
            Assert.Equal(64, x.ClientKeyHash?.Length);
            Assert.Equal(64, x.DeviceHash?.Length);
        });
        Assert.NotEqual(real.ClientKeyHash, decoy.ClientKeyHash);
        Assert.NotEqual(real.DeviceHash, decoy.DeviceHash);
        Assert.Null(decoy.PendingName);
        Assert.Null(decoy.PendingPasswordHash);
        var warning = Assert.Single(mail.Sent, x => x.Recipient == existing);
        Assert.Equal("Pumo – Có người đăng ký bằng email của bạn", warning.Subject);
        Assert.Equal("""
            Email này đã có tài khoản Pumo, nên không có tài khoản mới nào được tạo.

            Nếu là bạn, hãy đăng nhập bằng mật khẩu hoặc Google. Nếu quên mật khẩu, chọn "Quên mật khẩu" ở trang đăng nhập.

            Nếu không phải bạn, bạn có thể bỏ qua thư này. Tài khoản của bạn không bị thay đổi.
            """, warning.Body, ignoreLineEndingDifferences: true);
        var code = real.CodeHash["hashed:".Length..];
        Assert.Contains(code, Assert.Single(mail.Sent, x => x.Recipient == fresh).Body);
        var limited = await CompareAsync("request", HttpStatusCode.UnprocessableEntity);
        Assert.Equal("Bạn vừa yêu cầu gửi email cho địa chỉ này. Hãy kiểm tra hộp thư hoặc thử lại sau 15 phút.",
            JsonDocument.Parse(limited).RootElement.GetProperty("detail").GetString());
        Assert.Equal(2, mail.Sent.Count);
        var invalid = await CompareAsync("confirm", HttpStatusCode.UnprocessableEntity, code == "000000" ? "111111" : "000000");
        Assert.Equal("Mã xác thực sai hoặc hết hạn.", JsonDocument.Parse(invalid).RootElement.GetProperty("detail").GetString());
        Assert.All(store.Challenges, x => Assert.Equal(1, x.Attempts));
        Assert.Equal("original", Assert.Single(store.Accounts).PasswordHash);
    }

    /// <summary>Locked accounts get only a warning and even an exact decoy code fails generically.</summary>
    [Fact]
    public async Task LockedAccountRegistrationNeverIssuesAnOtp()
    {
        var account = new Account { Id = Guid.NewGuid(), Email = "locked@example.com", Name = "Locked" };
        account.SetLock(true);
        var store = new InMemoryIdentityStore();
        store.Accounts.Add(account);
        using var uow = new InMemoryUnitOfWork();
        var hasher = new SpyPasswordHasher();
        var notifications = new RecordingNotificationPublisher();
        var verification = new VerificationService(uow, store, TimeProvider.System, notifications, hasher,
            new SessionService(uow, store, TimeProvider.System, notifications, hasher));
        string? warned = null;
        Assert.Null(await verification.RequestCodeAsync(account.Email, "Owner", "OtherPass!2026", false,
            deliver: (_, _) => throw new InvalidOperationException("Unexpected OTP"),
            deliverWarning: (email, _) =>
            {
                warned = email;
                return Task.CompletedTask;
            }));
        Assert.Equal(account.Email, warned);
        var decoy = Assert.Single(store.Challenges);
        var error = await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync(account.Email, decoy.CodeHash["hashed:".Length..], null, false));
        Assert.Equal("Mã xác thực sai hoặc hết hạn.", error.Message);
        Assert.True(account.Locked);
    }

    /// <summary>Per-client cooldowns and the rolling daily cap apply to stored real and decoy registrations only.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task RegistrationQuotasAreIndependentOfRecovery(bool existing)
    {
        const string email = "quota@example.com";
        var clock = new FakeTimeProvider(DateTimeOffset.UtcNow);
        var store = new InMemoryIdentityStore();
        using var uow = new InMemoryUnitOfWork();
        var hasher = new SpyPasswordHasher();
        var notifications = new RecordingNotificationPublisher();
        var verification = new VerificationService(uow, store, clock, notifications, hasher,
            new SessionService(uow, store, clock, notifications, hasher));
        if (existing)
        {
            store.Accounts.Add(new Account { Id = Guid.NewGuid(), Email = email, Name = "Owner" });
        }

        Task<VerificationCode?> RequestAsync(string? key) =>
            verification.RequestCodeAsync(email, "Owner", "PumoTest!2026", false, clientKey: key);

        Assert.Equal(existing, await RequestAsync(null) is null);
        var cooldown = await Assert.ThrowsAsync<IdentityRuleException>(() => RequestAsync(null));
        if (existing)
        {
            for (var i = 0; i < 3; i++)
            {
                Assert.NotNull(await verification.RequestCodeAsync(email, null, null, true, deviceId: "ignored"));
            }
            Assert.Null(await verification.RequestCodeAsync(email, null, null, true));
            Assert.All(store.Challenges.Where(x => x.Purpose == "reset"), x => Assert.Null(x.DeviceHash));
        }

        clock.Advance(TimeSpan.FromMinutes(1));
        for (var i = 1; i < 10; i++)
        {
            Assert.Equal(existing, await RequestAsync($"client-{i}") is null);
        }
        clock.Advance(TimeSpan.FromHours(24) - TimeSpan.FromMinutes(1) - TimeSpan.FromSeconds(1));
        var daily = await Assert.ThrowsAsync<IdentityRuleException>(() => RequestAsync("new-client"));
        Assert.Equal(cooldown.Message, daily.Message);
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(existing, await RequestAsync("new-client") is null);
        Assert.Equal(11, store.Challenges.Count(x => x.Purpose == "register"));
    }

    /// <summary>Only the requesting browser can use a registration code, including clients without a device header.</summary>
    [Theory]
    [InlineData("owner", "stranger")]
    [InlineData(null, "stranger")]
    [InlineData("owner", null)]
    public async Task RegistrationKeepsEachBrowsersCredentialsSeparate(string? owner, string? stranger)
    {
        const string email = "owner@example.com";
        var store = new InMemoryIdentityStore();
        using var uow = new InMemoryUnitOfWork();
        var hasher = new SpyPasswordHasher();
        var notifications = new RecordingNotificationPublisher();
        var verification = new VerificationService(uow, store, TimeProvider.System, notifications, hasher,
            new SessionService(uow, store, TimeProvider.System, notifications, hasher));
        var first = await verification.RequestCodeAsync(email, "Owner", "OwnerPass!2026", false,
            deliver: (_, _) => Task.CompletedTask, clientKey: "one", deviceId: owner);
        Assert.NotNull(first);
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync(email, first.Code, null, false, deviceId: stranger));
        Assert.Equal(0, Assert.Single(store.Challenges).Attempts);
        var second = await verification.RequestCodeAsync(email, "Other", "OtherPass!2026", false,
            deliver: (_, _) => Task.CompletedTask, clientKey: "two", deviceId: stranger);
        Assert.NotNull(second);
        Assert.All(store.Challenges, x => Assert.False(x.Consumed));
        // Make the negative assertion deterministic even if the random six-digit strings coincide.
        var foreignCode = second.Code == first.Code ? (first.Code == "000000" ? "111111" : "000000") : second.Code;
        store.Challenges[1].CodeHash = hasher.Hash(foreignCode);
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync(email, foreignCode, null, false, deviceId: owner));
        Assert.Equal(0, store.Challenges[1].Attempts);
        var account = await verification.ConfirmCodeAsync(email, first.Code, null, false, deviceId: owner);
        Assert.Equal("Owner", account.Name);
        Assert.True(hasher.Verify(Assert.Single(store.Accounts).PasswordHash, "OwnerPass!2026"));
        Assert.All(store.Challenges, x =>
        {
            Assert.True(x.Consumed);
            Assert.Null(x.PendingName);
            Assert.Null(x.PendingPasswordHash);
        });
    }

    /// <summary>Verifies OTP email delivery executes outside DB transactions and cleans up unsent challenges on failure.</summary>
    [Fact]
    public async Task VerificationRequestCodeDeliversOutsideTransactionAndCleansUpOnDeliveryFailure()
    {
        var hasher = new SpyPasswordHasher();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        using var uow = new InMemoryUnitOfWork();
        var sessions = new SessionService(uow, store, clock, new RecordingNotificationPublisher(), hasher);
        var verification = new VerificationService(uow, store, clock, new RecordingNotificationPublisher(), hasher, sessions);

        var activeTxDuringDeliver = -1;
        await Assert.ThrowsAsync<HttpRequestException>(() =>
            verification.RequestCodeAsync(
                "newuser@pumo.vn",
                "New User",
                "StrongPass!2026",
                reset: false,
                deliver: (_, _) =>
                {
                    activeTxDuringDeliver = uow.ActiveTransactions;
                    throw new HttpRequestException("Brevo timeout");
                }));

        Assert.Equal(0, activeTxDuringDeliver);
        Assert.Empty(store.Challenges);

        var issued = await verification.RequestCodeAsync(
            "newuser@pumo.vn",
            "New User",
            "StrongPass!2026",
            reset: false,
            deliver: (_, _) =>
            {
                activeTxDuringDeliver = uow.ActiveTransactions;
                return Task.CompletedTask;
            });

        Assert.NotNull(issued);
        Assert.Equal(0, activeTxDuringDeliver);
        Assert.Single(store.Challenges);
    }

    /// <summary>Verifies moderator accounts resist unauthenticated password-guess lockout DoS and password reset rate limits do not leak account existence.</summary>
    [Fact]
    public async Task ModeratorResistsLockoutDosAndPasswordResetRateLimitDoesNotLeakExistence()
    {
        var hasher = new SpyPasswordHasher();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        using var uow = new InMemoryUnitOfWork();
        var notifications = new RecordingNotificationPublisher();
        var mod = Account.CreateModerator(Guid.NewGuid(), "mod@pumo.vn", "Admin", hasher.Hash("ModPass!2026"));
        var user = new Account
        {
            Id = Guid.NewGuid(),
            Email = "existing@pumo.vn",
            Name = "Existing",
            PasswordHash = hasher.Hash("UserPass!2026")
        };
        var lockedUser = new Account
        {
            Id = Guid.NewGuid(),
            Email = "locked@pumo.vn",
            Name = "Locked",
            PasswordHash = hasher.Hash("LockedPass!2026")
        };
        lockedUser.SetLock(true);
        store.Accounts.Add(mod);
        store.Accounts.Add(user);
        store.Accounts.Add(lockedUser);

        var sessions = new SessionService(uow, store, clock, notifications, hasher);
        var verification = new VerificationService(uow, store, clock, notifications, hasher, sessions);

        for (var i = 0; i < 10; i++)
        {
            Assert.Null(await sessions.LoginAsync("mod@pumo.vn", "WrongModPass!2026", moderator: true));
        }

        Assert.False(mod.IsLockedOutAt(clock.GetUtcNow()));
        Assert.NotNull(await sessions.LoginAsync("mod@pumo.vn", "ModPass!2026", moderator: true));
        Assert.NotNull(await sessions.LoginAsync(mod.Email, "ModPass!2026", true, deviceId: "admin"));
        for (var i = 0; i < 5; i++)
        {
            Assert.Null(await sessions.LoginAsync(mod.Email, "WrongModPass!2026", true, deviceId: "admin"));
        }
        Assert.Equal(0, Assert.Single(store.KnownDevices).FailedLoginAttempts);
        Assert.NotNull(await sessions.LoginAsync(mod.Email, "ModPass!2026", true, deviceId: "admin"));

        // Public password-reset OTP flow silently ignores Moderator and moderator-locked accounts.
        Assert.Null(await verification.RequestCodeAsync("mod@pumo.vn", null, null, reset: true));
        Assert.Null(await verification.RequestCodeAsync("locked@pumo.vn", null, null, reset: true));

        // 4th password reset request returns null silently (same as unknown email) instead of throwing 422.
        for (var i = 0; i < 3; i++)
        {
            Assert.NotNull(await verification.RequestCodeAsync("existing@pumo.vn", null, null, reset: true));
        }

        Assert.Null(await verification.RequestCodeAsync("existing@pumo.vn", null, null, reset: true));
        Assert.Null(await verification.RequestCodeAsync("unknown@pumo.vn", null, null, reset: true));

        // Confirming a previously issued reset OTP fails if the user account was locked before confirmation.
        var activeReset = store.Challenges.Where(x => x.Email == "existing@pumo.vn" && !x.Consumed).OrderByDescending(x => x.CreatedAt).First();
        var rawCode = activeReset.CodeHash.Replace("hashed:", "", StringComparison.Ordinal);
        user.SetLock(true);
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync("existing@pumo.vn", rawCode, "NewPass!2026", reset: true));
    }

    /// <summary>Verifies device hashes are scoped per account and repeat sign-ins on the same device do not trigger spurious new-browser alerts.</summary>
    [Fact]
    public async Task DeviceRecognitionScopesHashPerAccountAndAlertsOnlyOnNewDevices()
    {
        var hasher = new SpyPasswordHasher();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var notifications = new RecordingNotificationPublisher();
        var userA = new Account { Id = Guid.NewGuid(), Email = "a@pumo.vn", Name = "A", PasswordHash = hasher.Hash("PassA!2026") };
        var userB = new Account { Id = Guid.NewGuid(), Email = "b@pumo.vn", Name = "B", PasswordHash = hasher.Hash("PassB!2026") };
        store.Accounts.AddRange([userA, userB]);

        using var uow = new InMemoryUnitOfWork();
        var sessions = new SessionService(uow, store, clock, notifications, hasher);
        const string sharedDeviceId = "11111111222233334444555566667777";

        await sessions.LoginAsync("a@pumo.vn", "PassA!2026", moderator: false, deviceId: sharedDeviceId);
        await sessions.LoginAsync("a@pumo.vn", "PassA!2026", moderator: false, deviceId: sharedDeviceId);
        await sessions.LoginAsync("b@pumo.vn", "PassB!2026", moderator: false, deviceId: sharedDeviceId);
        Assert.Empty(notifications.Published);
        Assert.NotEqual(
            store.KnownDevices.Single(x => x.AccountId == userA.Id).DeviceHash,
            store.KnownDevices.Single(x => x.AccountId == userB.Id).DeviceHash);

        await sessions.LoginAsync("a@pumo.vn", "PassA!2026", moderator: false, deviceId: "99999999888877776666555544443333");
        Assert.Single(notifications.Published);
    }

    /// <summary>Verifies registration confirmation, profile update, password change, Google login and Moderation lock/history workflows.</summary>
    [Fact]
    public async Task RegistrationAccountProfileGoogleAndModerationWorkflowsEnforceInvariants()
    {
        var hasher = new Pbkdf2PasswordHasher();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        using var uow = new InMemoryUnitOfWork();
        var notifications = new RecordingNotificationPublisher();
        var sessions = new SessionService(uow, store, clock, notifications, hasher);
        var verification = new VerificationService(uow, store, clock, notifications, hasher, sessions);
        var accounts = new AccountService(uow, store, notifications, hasher, sessions);
        var moderation = new ModerationService(uow, store, clock, sessions, hasher);

        var reg = await verification.RequestCodeAsync("member@pumo.vn", "Nguyễn Đắc Nhất", "PumoStrong!2026", reset: false);
        Assert.NotNull(reg);
        var created = await verification.ConfirmCodeAsync("member@pumo.vn", reg.Code, null, reset: false);
        Assert.Equal("member@pumo.vn", created.Email);
        Assert.Equal("User", created.Role);

        var updated = await accounts.ProfileAsync(created.Id, "Nhất Nguyễn");
        Assert.Equal("Nhất Nguyễn", updated.Name);

        var loginSession = await sessions.LoginAsync("member@pumo.vn", "PumoStrong!2026", moderator: false);
        Assert.NotNull(loginSession);
        Assert.True(await sessions.IsActiveAsync(created.Id, loginSession.Id, "User"));

        await accounts.ChangePasswordAsync(created.Id, "PumoStrong!2026", "PumoNewPass!2026");
        Assert.False(await sessions.IsActiveAsync(created.Id, loginSession.Id, "User"));
        Assert.Contains(notifications.Published, n => n.Kind == NotificationKinds.PasswordChanged);

        var googleSession = await sessions.LoginGoogleAsync("google-sub-1", "member@pumo.vn", "Nhất Google", authoritativeEmail: true, deviceId: "dev-1", ct: default);
        Assert.NotNull(googleSession);
        Assert.Equal(created.Id, googleSession.AccountId);

        var mod = await moderation.EnsureBootstrapModeratorAsync("admin@pumo.vn", "AdminStrong!2026", "Mod Pumo");
        Assert.NotNull(mod);
        Assert.Equal("Mod", mod.Role);
        Assert.Null(await moderation.EnsureBootstrapModeratorAsync("member@pumo.vn", "AdminStrong!2026", "No Promote"));

        var locked = await moderation.SetLockAsync(mod.Id, created.Id, locked: true, reason: "Kiểm tra khóa tài khoản");
        Assert.True(locked.Locked);
        Assert.False(await sessions.IsActiveAsync(created.Id, googleSession.Id, "User"));
        var history = Assert.Single(await moderation.ModHistoryAsync());
        Assert.True(history.Locked);
        Assert.Equal("Kiểm tra khóa tài khoản", history.Reason);
        Assert.Equal(mod.Id, history.ModId);
        Assert.Equal(created.Id, history.UserId);

    }

    /// <summary>Verifies Production CORS blocks dev localhost ports and spoofed 10.x domain names while allowing configured origins.</summary>
    /// <returns>A task that completes after checking allowed and rejected origins.</returns>
    [Fact]
    public async Task ProductionCorsBlocksDevPortsAndDomainPrefixSpoofing()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
            builder.UseSetting("Cors:AllowedOrigins", "https://pumo.pages.dev");
        });
        using var client = factory.CreateClient();

        async Task<bool> AllowsOriginAsync(string origin)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, "/health");
            req.Headers.Add("Origin", origin);
            var resp = await client.SendAsync(req);
            return resp.Headers.Contains("Access-Control-Allow-Origin");
        }

        Assert.True(await AllowsOriginAsync("https://pumo.pages.dev"));
        Assert.False(await AllowsOriginAsync("capacitor://localhost"));
        Assert.False(await AllowsOriginAsync("https://localhost"));
        Assert.False(await AllowsOriginAsync("http://localhost"));
        Assert.False(await AllowsOriginAsync("ionic://localhost"));
        Assert.False(await AllowsOriginAsync("http://localhost:5173"));
        Assert.False(await AllowsOriginAsync("https://10.attacker.example"));
    }

    /// <summary>Verifies shared text validators reject NUL control characters before database persistence.</summary>
    [Fact]
    public void SharedTextValidatorsRejectNullCharacters()
    {
        Assert.False(Pumo.Shared.Validation.InputRules.Name.Validate("Ví\0tiền mặt").IsValid);
        Assert.False(Pumo.Shared.Validation.InputRules.Reason.Validate("Lý do\0khóa").IsValid);
    }

    /// <summary>Verifies Production fails fast when required database or JWT signing configuration is missing.</summary>
    [Fact]
    public async Task ProductionFailsFastWhenRequiredConfigurationIsMissing()
    {
        await using (var missingDbFactory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
        }))
        {
            Assert.Throws<InvalidOperationException>(() => missingDbFactory.CreateClient());
        }

        await using var missingKeyFactory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
        });
        Assert.Throws<InvalidOperationException>(() => missingKeyFactory.CreateClient());
    }

    /// <summary>Verifies liveness endpoints return 200 while readiness returns 503 when PostgreSQL is unavailable.</summary>
    /// <returns>A task that completes after verifying live and ready health responses.</returns>
    [Fact]
    public async Task HealthLiveReturns200AndHealthReadyReturns503WhenDatabaseUnavailable()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
        });
        using var client = factory.CreateClient();

        using var live = await client.GetAsync("/health/live");
        Assert.Equal(HttpStatusCode.OK, live.StatusCode);

        using var ready = await client.GetAsync("/health/ready");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, ready.StatusCode);
        var body = await ready.Content.ReadAsStringAsync();
        Assert.Contains("\"status\":\"unhealthy\"", body);
    }

    /// <summary>Verifies THUC-BUG-08: authenticated business route groups enforce per-sub rate limits and Epic 4 DTOs reject omitted required booleans.</summary>
    [Fact]
    public async Task ApiRateLimiterAndEpic4RequestBinding_EnforcePerUserRateLimit_AndRejectMissingRequiredBooleans()
    {
        var store = new InMemoryIdentityStore();
        var hasher = new SpyPasswordHasher();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var userA = new Account
        {
            Id = Guid.NewGuid(),
            Email = "usera-rl@pumo.vn",
            Name = "User A",
            PasswordHash = hasher.Hash("PassA!2026")
        };
        var userB = new Account
        {
            Id = Guid.NewGuid(),
            Email = "userb-rl@pumo.vn",
            Name = "User B",
            PasswordHash = hasher.Hash("PassB!2026")
        };
        var mod = Account.CreateModerator(
            Guid.NewGuid(),
            "mod-rl@pumo.vn",
            "Moderator RL",
            hasher.Hash("ModPass!2026"));
        store.Accounts.AddRange([userA, userB, mod]);

        using var uow = new InMemoryUnitOfWork();
        var sessionService = new SessionService(uow, store, clock, new RecordingNotificationPublisher(), hasher);
        var sessionA = (await sessionService.LoginAsync("usera-rl@pumo.vn", "PassA!2026", moderator: false))!;
        var sessionB = (await sessionService.LoginAsync("userb-rl@pumo.vn", "PassB!2026", moderator: false))!;
        var sessionMod = (await sessionService.LoginAsync("mod-rl@pumo.vn", "ModPass!2026", moderator: true))!;

        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
            builder.UseSetting("Security:AuthenticatedApiRateLimitPerMinute", "7");
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IHostedService>();
                services.Replace(ServiceDescriptor.Singleton<TimeProvider>(clock));
                services.Replace(ServiceDescriptor.Singleton<IIdentityStore>(store));
                services.Replace(ServiceDescriptor.Singleton<Pumo.Ledger.ILedgerStore>(new SePayOAuthTests.StubLedgerStore()));
                services.Replace(ServiceDescriptor.Singleton<IUnitOfWork>(uow));
                services.PostConfigure<JwtBearerOptions>(
                    JwtBearerDefaults.AuthenticationScheme,
                    o => o.TokenValidationParameters.LifetimeValidator = (_, expires, _, _) => expires > clock.GetUtcNow().UtcDateTime);
            });
        });

        var signingKey = factory.Services.GetRequiredService<SymmetricSecurityKey>();
        var jwtA = SignTestJwt(sessionA, signingKey);
        var jwtB = SignTestJwt(sessionB, signingKey);
        var jwtMod = SignTestJwt(sessionMod, signingKey);

        using var client = factory.CreateClient();

        async Task<HttpResponseMessage> SendAsAsync(string jwt, HttpMethod method, string path, object? payload = null)
        {
            using var req = new HttpRequestMessage(method, path);
            req.Headers.Authorization = new("Bearer", jwt);
            req.Headers.Add("X-Forwarded-For", "198.51.100.77");
            if (payload is not null)
            {
                req.Content = JsonContent.Create(payload);
            }

            return await client.SendAsync(req);
        }

        // 1..3: Omitting required booleans on Epic 4 endpoints returns 422 ValidationProblemDetails instead of silently defaulting to false
        using (var missingEmailEnabled = await SendAsAsync(jwtA, HttpMethod.Put, "/api/v1/notifications/preferences/due", new { }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, missingEmailEnabled.StatusCode);
            var problem = await missingEmailEnabled.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(problem.GetProperty("errors").TryGetProperty("EmailEnabled", out _));
        }

        using (var missingScheduleIsExpense = await SendAsAsync(jwtA, HttpMethod.Post, "/api/v1/recurring/schedules", new
        {
            name = "Tiền nhà",
            expectedAmountVnd = 5_000_000L,
            frequency = "monthly",
            firstDueOn = "2026-11-25"
        }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, missingScheduleIsExpense.StatusCode);
            var problem = await missingScheduleIsExpense.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(problem.GetProperty("errors").TryGetProperty("IsExpense", out _));
        }

        using (var missingRecordIsExpense = await SendAsAsync(
                   jwtA,
                   HttpMethod.Post,
                   $"/api/v1/recurring/occurrences/{Guid.NewGuid()}/record-and-confirm",
                   new
                   {
                       requestId = Guid.NewGuid(),
                       sourceWalletId = Guid.NewGuid(),
                       amountVnd = 100_000L,
                       occurredAt = clock.GetUtcNow()
                   }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, missingRecordIsExpense.StatusCode);
            var problem = await missingRecordIsExpense.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(problem.GetProperty("errors").TryGetProperty("IsExpense", out _));
        }

        // 4..7: Four more requests across Notifications, Recurring, Ledger, and Planning exhaust userA's 7/min per-sub quota
        using (var r4 = await SendAsAsync(jwtA, HttpMethod.Put, "/api/v1/notifications/preferences/invalid-kind", new { emailEnabled = true }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, r4.StatusCode);
        }

        using (var r5 = await SendAsAsync(jwtA, HttpMethod.Put, $"/api/v1/recurring/schedules/{Guid.NewGuid()}/status", new { status = "bad" }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, r5.StatusCode);
        }

        using (var r6 = await SendAsAsync(jwtA, HttpMethod.Get, "/api/v1/ledger/report?startOn=2026-11-30&endOnExclusive=2026-11-01"))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, r6.StatusCode);
        }

        using (var r7 = await SendAsAsync(jwtA, HttpMethod.Post, "/api/v1/planning/goals", new { name = "", targetVnd = -1L }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, r7.StatusCode);
        }

        var sessionChecksBefore429 = store.IsSessionActiveCalls;
        Assert.Equal(7, sessionChecksBefore429);

        // 8th+ request by userA on ALL protected "authenticated-api" routes (including R2-BE-10 SePay, Pumi draft management, and Identity session/profile/logout) returns 429 BEFORE session DB check
        (HttpMethod Method, string Path, object? Body)[] blockedRoutes =
        [
            (HttpMethod.Get, "/api/v1/recurring/occurrences", null),
            (HttpMethod.Get, "/api/v1/notifications", null),
            (HttpMethod.Get, "/api/v1/ledger/source-wallets", null),
            (HttpMethod.Get, "/api/v1/planning/goals", null),
            (HttpMethod.Get, "/api/v1/sepay/status", null),
            (HttpMethod.Post, "/api/v1/sepay/heal", new { }),
            (HttpMethod.Post, "/api/v1/sepay/webhook-secret/rotate", null),
            (HttpMethod.Post, "/api/v1/sepay/oauth/start", new { redirectUri = "https://pumo.uk/sepay-callback.html" }),
            (HttpMethod.Post, "/api/v1/sepay/oauth/complete", new { code = "c", state = "s", redirectUri = "https://pumo.uk/sepay-callback.html", codeVerifier = "v" }),
            (HttpMethod.Delete, "/api/v1/sepay/connection", null),
            (HttpMethod.Get, "/api/v1/sepay/accounts", null),
            (HttpMethod.Post, "/api/v1/sepay/links", new { accountId = "acc-1" }),
            (HttpMethod.Post, $"/api/v1/sepay/links/{Guid.NewGuid()}/sync", null),
            (HttpMethod.Get, $"/api/v1/pumi/drafts/{Guid.NewGuid()}", null),
            (HttpMethod.Get, "/api/v1/pumi/usage/today", null),
            (HttpMethod.Get, "/api/v1/pumi/insights", null),
            (HttpMethod.Post, $"/api/v1/pumi/drafts/{Guid.NewGuid()}/cancel", null),
            (HttpMethod.Put, $"/api/v1/pumi/drafts/{Guid.NewGuid()}/confirmation", new
            {
                sourceWalletId = Guid.NewGuid(),
                isExpense = true,
                amountVnd = 50_000L,
                occurredAt = clock.GetUtcNow()
            }),
            (HttpMethod.Get, "/api/v1/identity/profile", null),
            (HttpMethod.Put, "/api/v1/identity/profile", new { name = "User A" }),
            (HttpMethod.Get, "/api/v1/identity/sessions", null),
            (HttpMethod.Delete, $"/api/v1/identity/sessions/{Guid.NewGuid()}", null),
            (HttpMethod.Delete, "/api/v1/identity/sessions?keepCurrent=true", null),
            (HttpMethod.Post, "/api/v1/identity/logout", new { allDevices = false })
        ];

        foreach (var (method, blockedPath, body) in blockedRoutes)
        {
            using var blocked = await SendAsAsync(jwtA, method, blockedPath, body);
            Assert.Equal(HttpStatusCode.TooManyRequests, blocked.StatusCode);
            Assert.Equal("60", Assert.Single(blocked.Headers.GetValues("Retry-After")));
            Assert.Contains("application/problem+json", blocked.Content.Headers.ContentType?.ToString() ?? "", StringComparison.OrdinalIgnoreCase);
            var blockedProblem = await blocked.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(429, blockedProblem.GetProperty("status").GetInt32());
            Assert.Equal("Quá nhiều yêu cầu", blockedProblem.GetProperty("title").GetString());
        }

        // Only the 5 throttled OnRejected audit candidates verify active session liveness; the remaining rejections skip DB completely.
        var sessionChecksAfter429 = store.IsSessionActiveCalls;
        Assert.Equal(sessionChecksBefore429 + 5, sessionChecksAfter429);
        // Issue #147 (Item 2): OnRejected throttles 429 DB logging per sub at MaxLoggedRejectionsPerMinute (5) while still crossing threshold 3 to create a ModAlert
        Assert.Equal(5, store.UserActivities.Count(a => a.AccountId == userA.Id && a.Event == UserActivityEvents.RateLimited));
        var userARateAlert = Assert.Single(store.ModAlerts, a => a.AccountId == userA.Id && a.Kind == ModAlertCodes.RateLimitExceeded);
        Assert.Equal(ModAlertCodes.Pending, userARateAlert.Status);
        Assert.True(userARateAlert.Count >= 3);

        // Specialized policies ("avatar-read", "avatar-write", "auth", "pumi-ai", "sepay-webhook") and anonymous mobile callback are NOT overwritten by userA's exhausted "authenticated-api" bucket
        using (var avatarRead = await SendAsAsync(jwtA, HttpMethod.Get, "/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.NotFound, avatarRead.StatusCode);
        }

        using (var avatarDelete = await SendAsAsync(jwtA, HttpMethod.Delete, "/api/v1/identity/profile/avatar"))
        {
            Assert.Equal(HttpStatusCode.NoContent, avatarDelete.StatusCode);
        }

        using (var passwordWrong = await SendAsAsync(jwtA, HttpMethod.Put, "/api/v1/identity/password", new { currentPassword = "Wrong", newPassword = "NewStrongPassword!2026" }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, passwordWrong.StatusCode);
        }

        using (var pumiAiReceipt = await SendAsAsync(jwtA, HttpMethod.Post, "/api/v1/pumi/drafts/receipt", new { requestId = Guid.NewGuid(), mimeType = "image/png", image = Array.Empty<byte>() }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, pumiAiReceipt.StatusCode);
        }

        using (var publicWebhook = await client.PostAsJsonAsync($"/api/v1/sepay/webhook/{userA.Id}", new { id = 1 }))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, publicWebhook.StatusCode);
        }

        var sessionChecksAfterSpecialized = store.IsSessionActiveCalls;
        Assert.Equal(sessionChecksAfter429 + 4, sessionChecksAfterSpecialized);

        // R2-BE-10: Moderator routes (/api/v1/mod/*) also enforce per-sub "authenticated-api" rate limiting
        for (var i = 0; i < 7; i++)
        {
            using var modAllowed = await SendAsAsync(jwtMod, HttpMethod.Get, "/api/v1/mod/history");
            Assert.Equal(HttpStatusCode.OK, modAllowed.StatusCode);
            Assert.Contains("no-store", modAllowed.Headers.CacheControl?.ToString() ?? "", StringComparison.OrdinalIgnoreCase);
        }

        var sessionChecksAfterMod7 = store.IsSessionActiveCalls;
        Assert.Equal(sessionChecksAfterSpecialized + 7, sessionChecksAfterMod7);

        foreach (var (modMethod, modPath, modBody) in new (HttpMethod, string, object?)[]
                 {
                     (HttpMethod.Get, "/api/v1/mod/accounts", null),
                     (HttpMethod.Get, "/api/v1/mod/history", null),
                     (HttpMethod.Get, "/api/v1/mod/activity", null),
                     (HttpMethod.Get, "/api/v1/mod/alerts", null),
                     (HttpMethod.Put, $"/api/v1/mod/alerts/{Guid.NewGuid()}/resolution", new { decision = "dismiss", reason = "Kiểm tra rate limit" }),
                     (HttpMethod.Put, $"/api/v1/mod/accounts/{userB.Id}/lock", new { locked = true, reason = "Kiểm tra rate limit" })
                 })
        {
            using var modBlocked = await SendAsAsync(jwtMod, modMethod, modPath, modBody);
            Assert.Equal(HttpStatusCode.TooManyRequests, modBlocked.StatusCode);
        }

        Assert.Equal(sessionChecksAfterMod7, store.IsSessionActiveCalls);
        Assert.DoesNotContain(store.UserActivities, a => a.AccountId == mod.Id);
        Assert.DoesNotContain(store.ModAlerts, a => a.AccountId == mod.Id);

        // User B behind the exact same NAT IP ("198.51.100.77") has an independent per-sub rate-limit bucket
        using var userBAllowed = await SendAsAsync(jwtB, HttpMethod.Get, "/api/v1/ledger/report?startOn=2026-11-30&endOnExclusive=2026-11-01");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, userBAllowed.StatusCode);
        Assert.Equal(sessionChecksAfterMod7 + 1, store.IsSessionActiveCalls);

        // Revoking sessionB prevents replayed logged-out JWTs from recording rate_limited or poisoning ModAlert
        await store.RevokeSessionsAsync(userB.Id, sessionB.Id, clock.GetUtcNow(), CancellationToken.None);
        for (var i = 0; i < 10; i++)
        {
            using var revokedHit = await SendAsAsync(jwtB, HttpMethod.Get, "/api/v1/notifications");
            Assert.True(revokedHit.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.TooManyRequests);
        }

        Assert.DoesNotContain(store.UserActivities, a => a.AccountId == userB.Id && a.Event == UserActivityEvents.RateLimited);
        Assert.DoesNotContain(store.ModAlerts, a => a.AccountId == userB.Id);
    }

    /// <summary>Verifies IPv6 /48 grouping, anonymous-vs-sub bucket isolation, per-IP webhook userId cap, and transaction-pooler worker guard.</summary>
    [Fact]
    public async Task RateLimiterBucketIsolation_EnforcesIpv6Slash48_AnonIsolation_WebhookPerIpCap_AndPoolerWorkerGuard()
    {
        var store = new InMemoryIdentityStore();
        var hasher = new SpyPasswordHasher();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var user = new Account
        {
            Id = Guid.NewGuid(),
            Email = "iso-user@pumo.vn",
            Name = "Isolation User",
            PasswordHash = hasher.Hash("PassIso!2026")
        };
        store.Accounts.Add(user);

        using var uow = new InMemoryUnitOfWork();
        var session = (await new SessionService(uow, store, clock, new RecordingNotificationPublisher(), hasher)
            .LoginAsync("iso-user@pumo.vn", "PassIso!2026", moderator: false))!;

        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
            builder.UseSetting("Security:AuthRateLimitPerMinute", "1");
            builder.UseSetting("Security:PumiRateLimitPerMinute", "1");
            builder.UseSetting("Security:SePayWebhookRateLimitPerMinute", "1");
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IHostedService>();
                services.Replace(ServiceDescriptor.Singleton<TimeProvider>(clock));
                services.Replace(ServiceDescriptor.Singleton<IIdentityStore>(store));
                services.Replace(ServiceDescriptor.Singleton<Pumo.Ledger.ILedgerStore>(new SePayOAuthTests.StubLedgerStore()));
                services.Replace(ServiceDescriptor.Singleton<IUnitOfWork>(uow));
                services.PostConfigure<JwtBearerOptions>(
                    JwtBearerDefaults.AuthenticationScheme,
                    o => o.TokenValidationParameters.LifetimeValidator = (_, expires, _, _) => expires > clock.GetUtcNow().UtcDateTime);
            });
        });

        var jwt = SignTestJwt(session, factory.Services.GetRequiredService<SymmetricSecurityKey>());
        using var client = factory.CreateClient();

        // 1. IPv6 /48 grouping on "auth" prevents exhausting 10k buckets via /64 rotation inside one /48 block
        static async Task<HttpResponseMessage> PostGoogleFromIpAsync(HttpClient http, string ip)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/identity/google")
            {
                Content = JsonContent.Create(new { credential = "invalid" })
            };
            req.Headers.Add("X-Forwarded-For", ip);
            return await http.SendAsync(req);
        }

        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleFromIpAsync(client, "2001:db8:abcd:0001::1")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await PostGoogleFromIpAsync(client, "2001:db8:abcd:ffff::99")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleFromIpAsync(client, "2001:db8:abce:0001::1")).StatusCode);

        // 2. 2,100 anonymous IP floods on "pumi-ai" cannot push an authenticated User JWT into overflow
        for (var i = 0; i < 2_100; i++)
        {
            using var anonReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/pumi/assistant/query")
            {
                Content = JsonContent.Create(new { text = "test" })
            };
            anonReq.Headers.Add("X-Forwarded-For", $"198.18.{i / 250}.{(i % 250) + 1}");
            using var anonResp = await client.SendAsync(anonReq);
            Assert.True(anonResp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.TooManyRequests);
        }

        using (var authedPumi = new HttpRequestMessage(HttpMethod.Post, "/api/v1/pumi/assistant/query")
        {
            Content = JsonContent.Create(new { query = "" })
        })
        {
            authedPumi.Headers.Authorization = new("Bearer", jwt);
            using var authedResp = await client.SendAsync(authedPumi);
            Assert.NotEqual(HttpStatusCode.TooManyRequests, authedResp.StatusCode);
        }

        // 3. Single-IP random-userId flood on sepay-webhook hits per-IP userId cap (512) without affecting another SePay IP
        for (var i = 0; i < 520; i++)
        {
            using var hookReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/sepay/webhook/{Guid.NewGuid()}")
            {
                Content = JsonContent.Create(new { id = i })
            };
            hookReq.Headers.Add("X-Forwarded-For", "198.51.100.200");
            hookReq.Headers.Authorization = new("Apikey", "fake-webhook-key");
            using var hookResp = await client.SendAsync(hookReq);
            if (i < 513)
            {
                Assert.Equal(HttpStatusCode.Unauthorized, hookResp.StatusCode);
            }
            else
            {
                Assert.Equal(HttpStatusCode.TooManyRequests, hookResp.StatusCode);
            }
        }

        using (var cleanSePayHook = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/sepay/webhook/{Guid.NewGuid()}")
        {
            Content = JsonContent.Create(new { id = 999 })
        })
        {
            cleanSePayHook.Headers.Add("X-Forwarded-For", "203.0.113.55");
            cleanSePayHook.Headers.Authorization = new("Apikey", "fake-webhook-key");
            using var cleanResp = await client.SendAsync(cleanSePayHook);
            Assert.Equal(HttpStatusCode.Unauthorized, cleanResp.StatusCode);
        }

        // 4. Non-Development host with LeaderPeriodicWorker must fail fast on port 6543 without PumoDirect even when MigrateOnStartup=false
        await using var poolerFactory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "postgresql://postgres.abcd:secret@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
        });

        var poolerEx = Assert.Throws<InvalidOperationException>(() => poolerFactory.CreateClient());
        Assert.Contains("ConnectionStrings:PumoDirect", poolerEx.Message, StringComparison.Ordinal);
    }

    private sealed class StubGoogleTokenVerifier(Dictionary<string, GoogleIdentityPayload> tokens) : IGoogleTokenVerifier
    {
        public Task<GoogleIdentityPayload?> VerifyAsync(string credential, string clientId, CancellationToken ct = default) =>
            Task.FromResult(tokens.TryGetValue(credential, out var payload) ? payload : null);
    }

    /// <summary>Verifies Mod actions never pollute user_activities, while password-reset, Google login and IUserActivityRecorder log sanitized User events with non-empty IP fallback.</summary>
    [Fact]
    public async Task ActivityLogging_ExcludesModerators_AndRecordsPasswordReset_GoogleLogin_AndBusinessRecorder()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var hasher = new SpyPasswordHasher();

        var user = new Account
        {
            Id = Guid.NewGuid(),
            Email = "user-act@gmail.com",
            Name = "User Activity",
            PasswordHash = hasher.Hash("PassUser!2026")
        };
        var lockedGoogleUser = new Account
        {
            Id = Guid.NewGuid(),
            Email = "locked-act@gmail.com",
            Name = "Locked User",
            GoogleSubject = "google-sub-locked",
            PasswordHash = ""
        };
        lockedGoogleUser.SetLock(true);
        var mod = Account.CreateModerator(
            Guid.NewGuid(),
            "mod-act@gmail.com",
            "Mod Activity",
            hasher.Hash("PassMod!2026"));
        var renamed = new Account { Id = Guid.NewGuid(), Email = "a-old@gmail.com", Name = "A", GoogleSubject = "sub-a", PasswordHash = "" };
        var emailHolder = new Account { Id = Guid.NewGuid(), Email = "a-new@gmail.com", Name = "B", PasswordHash = hasher.Hash("PassB!2026") };
        store.Accounts.AddRange([user, lockedGoogleUser, mod, renamed, emailHolder]);

        using var uow = new InMemoryUnitOfWork();
        var verifier = new StubGoogleTokenVerifier(new Dictionary<string, GoogleIdentityPayload>
        {
            ["cred-renamed"] = new("sub-a", "a-new@gmail.com", "A", EmailVerified: true, HostedDomain: null),
            ["cred-user"] = new("google-sub-user", user.Email, user.Name, EmailVerified: true, HostedDomain: null),
            ["cred-locked"] = new("google-sub-locked", lockedGoogleUser.Email, lockedGoogleUser.Name, EmailVerified: true, HostedDomain: null),
            ["cred-mod"] = new("google-sub-mod", mod.Email, mod.Name, EmailVerified: true, HostedDomain: null)
        });

        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
            builder.UseSetting("Identity:GoogleClientId", "test-google-client-id");
            builder.UseSetting("Security:AuthRateLimitPerMinute", "100");
            builder.UseSetting("Security:AuthenticatedApiRateLimitPerMinute", "100");
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IHostedService>();
                services.Replace(ServiceDescriptor.Singleton<TimeProvider>(clock));
                services.Replace(ServiceDescriptor.Singleton<IIdentityStore>(store));
                services.Replace(ServiceDescriptor.Singleton<Pumo.Ledger.ILedgerStore>(new SePayOAuthTests.StubLedgerStore()));
                services.Replace(ServiceDescriptor.Singleton<IUnitOfWork>(uow));
                services.Replace(ServiceDescriptor.Singleton<IPasswordHasherPort>(hasher));
                services.Replace(ServiceDescriptor.Singleton<IGoogleTokenVerifier>(verifier));
                services.Replace(ServiceDescriptor.Singleton<IOtpEmailSender>(new NoOpOtpEmailSender()));
                services.Replace(ServiceDescriptor.Singleton<INotificationPublisher>(new RecordingNotificationPublisher()));
                services.PostConfigure<JwtBearerOptions>(
                    JwtBearerDefaults.AuthenticationScheme,
                    o => o.TokenValidationParameters.LifetimeValidator = (_, expires, _, _) => expires > clock.GetUtcNow().UtcDateTime);
            });
        });

        using var client = factory.CreateClient();

        // 1. Moderator login, profile update, password change, logout and Google sign-in attempt must NEVER write to UserActivities
        using var modLoginRes = await client.PostAsJsonAsync("/api/v1/identity/login",
            new { email = mod.Email, password = "PassMod!2026", moderator = true });
        Assert.Equal(HttpStatusCode.OK, modLoginRes.StatusCode);
        var modJwt = (await modLoginRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString()!;

        using (var modProfileReq = new HttpRequestMessage(HttpMethod.Put, "/api/v1/identity/profile")
               {
                   Content = JsonContent.Create(new { name = "Mod Renamed" })
               })
        {
            modProfileReq.Headers.Authorization = new("Bearer", modJwt);
            using var modProfileRes = await client.SendAsync(modProfileReq);
            Assert.Equal(HttpStatusCode.OK, modProfileRes.StatusCode);
        }

        using (var modPwdReq = new HttpRequestMessage(HttpMethod.Put, "/api/v1/identity/password")
               {
                   Content = JsonContent.Create(new { currentPassword = "PassMod!2026", newPassword = "PassModNew!2026" })
               })
        {
            modPwdReq.Headers.Authorization = new("Bearer", modJwt);
            using var modPwdRes = await client.SendAsync(modPwdReq);
            Assert.Equal(HttpStatusCode.NoContent, modPwdRes.StatusCode);
        }

        using var modReLoginRes = await client.PostAsJsonAsync("/api/v1/identity/login",
            new { email = mod.Email, password = "PassModNew!2026", moderator = true });
        var modJwt2 = (await modReLoginRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString()!;

        using (var modLogoutReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/identity/logout")
               {
                   Content = JsonContent.Create(new { allDevices = false })
               })
        {
            modLogoutReq.Headers.Authorization = new("Bearer", modJwt2);
            using var modLogoutRes = await client.SendAsync(modLogoutReq);
            Assert.Equal(HttpStatusCode.NoContent, modLogoutRes.StatusCode);
        }

        using (var modGoogleRes = await client.PostAsJsonAsync("/api/v1/identity/google", new { credential = "cred-mod" }))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, modGoogleRes.StatusCode);
        }

        Assert.Empty(store.UserActivities);

        // Google login is logged against the matched account, not the (changed) email
        using (var renamedRes = await client.PostAsJsonAsync("/api/v1/identity/google", new { credential = "cred-renamed" }))
        {
            Assert.Equal(HttpStatusCode.OK, renamedRes.StatusCode);
        }

        Assert.Contains(store.UserActivities, a => a.AccountId == renamed.Id && a.Event == UserActivityEvents.LoginSuccess);
        Assert.DoesNotContain(store.UserActivities, a => a.AccountId == emailHolder.Id);
        store.UserActivities.Clear();

        // 2. Google login records login-success for User and login-failure for locked User, with "unknown" IP fallback on TestServer
        using (var userGoogleRes = await client.PostAsJsonAsync("/api/v1/identity/google", new { credential = "cred-user" }))
        {
            Assert.Equal(HttpStatusCode.OK, userGoogleRes.StatusCode);
        }

        using (var lockedGoogleRes = await client.PostAsJsonAsync("/api/v1/identity/google", new { credential = "cred-locked" }))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, lockedGoogleRes.StatusCode);
        }

        Assert.Contains(store.UserActivities, a =>
            a.AccountId == user.Id && a.Event == UserActivityEvents.LoginSuccess && !string.IsNullOrWhiteSpace(a.IpAddress));
        Assert.Contains(store.UserActivities, a =>
            a.AccountId == lockedGoogleUser.Id && a.Event == UserActivityEvents.LoginFailure && !string.IsNullOrWhiteSpace(a.IpAddress));

        // 2b. Setting moderator = true on a User account login must NOT bypass LoginFailure activity logging
        using (var modFlagSpoofRes = await client.PostAsJsonAsync("/api/v1/identity/login",
                   new { email = user.Email, password = "WrongPass!2026", moderator = true }))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, modFlagSpoofRes.StatusCode);
        }

        Assert.Contains(store.UserActivities, a =>
            a.AccountId == user.Id && a.Event == UserActivityEvents.LoginFailure);

        // 3. Password reset confirmation records password-reset event
        VerificationCode? resetIssued = null;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            resetIssued = await verification.RequestCodeAsync(user.Email, null, null, true, default);
        }

        Assert.NotNull(resetIssued);
        using (var resetConfirmRes = await client.PostAsJsonAsync("/api/v1/identity/password/reset/confirm",
                   new { email = user.Email, code = resetIssued!.Code, newPassword = "ResetPass!2026" }))
        {
            Assert.Equal(HttpStatusCode.OK, resetConfirmRes.StatusCode);
        }

        Assert.Contains(store.UserActivities, a =>
            a.AccountId == user.Id && a.Event == UserActivityEvents.PasswordReset && a.Category == "authentication");

        // 4. IUserActivityRecorder is registered in DI, records sanitized business category for User, and ignores Mod
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var recorder = scope.ServiceProvider.GetRequiredService<IUserActivityRecorder>();
            await recorder.RecordBusinessCategoryAsync(user.Id, "wallet", "Chrome trên Windows", "", default);
            await recorder.RecordBusinessCategoryAsync(mod.Id, "wallet", "Chrome trên Windows", "10.0.0.5", default);
        }

        Assert.Contains(store.UserActivities, a =>
            a.AccountId == user.Id && a.Event == UserActivityEvents.Business && a.Category == "wallet" && a.IpAddress == "unknown");
        Assert.DoesNotContain(store.UserActivities, a => a.AccountId == mod.Id);

        // Issue #151: protocol errors (400 malformed JSON, 415 unsupported media type, 405 method not allowed) emit RFC 9457 ProblemDetails
        using (var badJson = await client.PostAsync("/api/v1/identity/login", new StringContent("{", System.Text.Encoding.UTF8, "application/json")))
        {
            Assert.Equal(HttpStatusCode.BadRequest, badJson.StatusCode);
            Assert.Contains("application/problem+json", badJson.Content.Headers.ContentType?.ToString() ?? "", StringComparison.OrdinalIgnoreCase);
        }
        using (var badMedia = await client.PostAsync("/api/v1/identity/login", new StringContent("plain", System.Text.Encoding.UTF8, "text/plain")))
        {
            Assert.Equal(HttpStatusCode.UnsupportedMediaType, badMedia.StatusCode);
            Assert.Contains("application/problem+json", badMedia.Content.Headers.ContentType?.ToString() ?? "", StringComparison.OrdinalIgnoreCase);
        }
        using (var badMethod = await client.DeleteAsync("/api/v1/identity/login"))
        {
            Assert.Equal(HttpStatusCode.MethodNotAllowed, badMethod.StatusCode);
            Assert.Contains("application/problem+json", badMethod.Content.Headers.ContentType?.ToString() ?? "", StringComparison.OrdinalIgnoreCase);
        }
    }

    private sealed class NoOpOtpEmailSender : IOtpEmailSender
    {
        public bool IsConfigured => true;
        /// <inheritdoc />
        public Task SendRegistrationWarningAsync(string email, CancellationToken ct = default) =>
            Task.CompletedTask;

        public Task SendOtpAsync(VerificationCode issued, bool isPasswordReset, CancellationToken ct = default) => Task.CompletedTask;
    }
}
