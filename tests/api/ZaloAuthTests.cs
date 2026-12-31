// Purpose: Verify Zalo Login OAuth v4 PKCE, state signing, HTTP client, link/unlink rules and HTTP endpoints.
using System.Data;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Web;
using Pumo.Identity;
using Pumo.Identity.Api;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class ZaloAuthTests
{
    private const string SigningKey = "test-zalo-signing-key-at-least-32-bytes-long";

    [Fact]
    public void PkceAndState_ValidateRoundtripAndRejectTampering()
    {
        var service = new ZaloOAuthStateService(
            SigningKey,
            allowedRedirectOrigins: ["https://staging.pumo.uk"],
            isDevelopment: false);
        var now = new DateTimeOffset(2026, 12, 30, 5, 0, 0, TimeSpan.Zero);

        var pkce = ZaloOAuthStateService.GeneratePkcePair();
        Assert.Equal(43, pkce.CodeVerifier.Length);
        Assert.Matches("^[A-Za-z0-9]{43}$", pkce.CodeVerifier);
        Assert.DoesNotContain("=", pkce.CodeChallenge);
        Assert.DoesNotContain("+", pkce.CodeChallenge);
        Assert.DoesNotContain("/", pkce.CodeChallenge);
        Assert.Equal(
            Convert.ToBase64String(
                System.Security.Cryptography.SHA256.HashData(Encoding.ASCII.GetBytes(pkce.CodeVerifier))).TrimEnd('='),
            pkce.CodeChallenge);

        var redirect = service.ValidateRedirectUri("https://staging.pumo.uk/zalo-callback.html");
        var state = service.BuildState("login", Guid.Empty, redirect, pkce.CodeVerifier, now);

        service.VerifyState(state, "login", Guid.Empty, redirect, pkce.CodeVerifier, now.AddMinutes(5));
        Assert.Throws<IdentityRuleException>(() =>
            service.VerifyState(state, "login", Guid.Empty, redirect, pkce.CodeVerifier, now.AddMinutes(11)));
        Assert.Throws<IdentityRuleException>(() =>
            service.VerifyState(state, "link", Guid.Empty, redirect, pkce.CodeVerifier, now));
        Assert.Throws<IdentityRuleException>(() =>
            service.VerifyState(state, "login", Guid.NewGuid(), redirect, pkce.CodeVerifier, now));
        Assert.Throws<IdentityRuleException>(() =>
            service.VerifyState(state, "login", Guid.Empty, redirect, "wrong-verifier", now));
        Assert.Throws<IdentityRuleException>(() =>
            service.VerifyState(state + "x", "login", Guid.Empty, redirect, pkce.CodeVerifier, now));
    }

    [Theory]
    [InlineData("https://staging.pumo.uk/zalo-callback.html", true)]
    [InlineData("https://staging.pumo.uk/Pumo/zalo-callback.html", true)]
    [InlineData("http://staging.pumo.uk/zalo-callback.html", false)]
    [InlineData("https://evil.example/zalo-callback.html", false)]
    [InlineData("https://user@staging.pumo.uk/zalo-callback.html", false)]
    [InlineData("https://staging.pumo.uk/zalo-callback.html?next=https://evil.example", false)]
    [InlineData("https://staging.pumo.uk/other-path.html", false)]
    public void ValidateRedirectUri_EnforcesStrictOriginAndPathAllowlist(string uri, bool allowed)
    {
        var service = new ZaloOAuthStateService(
            SigningKey,
            allowedRedirectOrigins: ["https://staging.pumo.uk"],
            isDevelopment: false);

        if (allowed)
        {
            Assert.Equal(uri, service.ValidateRedirectUri(uri));
        }
        else
        {
            Assert.Throws<IdentityRuleException>(() => service.ValidateRedirectUri(uri));
        }
    }

    [Fact]
    public async Task ZaloHttpAuthClient_ExchangesCodeAndHandlesZaloErrorEnvelope()
    {
        string? seenSecretHeader = null;
        string? seenTokenBody = null;
        string? seenAccessTokenHeader = null;
        string? seenTokenRelaySecret = null;
        string? seenGraphRelaySecret = null;
        var handler = new StubHttpHandler(async (req, ct) =>
        {
            if (req.RequestUri!.AbsolutePath == "/v4/access_token")
            {
                seenSecretHeader = req.Headers.GetValues("secret_key").Single();
                seenTokenRelaySecret = req.Headers.TryGetValues("X-Pumo-Relay-Secret", out var tr) ? tr.SingleOrDefault() : null;
                seenTokenBody = await req.Content!.ReadAsStringAsync(ct);
                return JsonResponse("""{"access_token":"zalo-access-1","refresh_token":"zalo-refresh-1","expires_in":"3600"}""");
            }

            if (req.RequestUri!.AbsolutePath == "/v2.0/me")
            {
                seenAccessTokenHeader = req.Headers.GetValues("access_token").Single();
                seenGraphRelaySecret = req.Headers.TryGetValues("X-Pumo-Relay-Secret", out var gr) ? gr.SingleOrDefault() : null;
                return JsonResponse("""{"id":"987654321","name":"Ngọc Thức","error":0}""");
            }

            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        var client = new ZaloHttpAuthClient(new HttpClient(handler), new ZaloOAuthOptions
        {
            AppId = "123456",
            AppSecret = "super-secret",
            GraphProxySecret = "relay-secret-123"
        });

        var authUrl = client.BuildAuthorizeUrl("https://staging.pumo.uk/zalo-callback.html", "challenge-1", "state-1");
        Assert.Contains("https://oauth.zaloapp.com/v4/permission?app_id=123456", authUrl);

        var profile = await client.ExchangeCodeAsync("code-1", "verifier-1");
        Assert.NotNull(profile);
        Assert.Equal("987654321", profile.Subject);
        Assert.Equal("Ngọc Thức", profile.Name);
        Assert.Equal("super-secret", seenSecretHeader);
        Assert.Null(seenTokenRelaySecret);
        Assert.Equal("relay-secret-123", seenGraphRelaySecret);
        Assert.Contains("code_verifier=verifier-1", seenTokenBody);
        Assert.Contains("grant_type=authorization_code", seenTokenBody);
        Assert.Equal("zalo-access-1", seenAccessTokenHeader);

        // Zalo Graph returns HTTP 200 with negative error on invalid token.
        var errorClient = new ZaloHttpAuthClient(
            new HttpClient(new StubHttpHandler((req, _) =>
                Task.FromResult(req.RequestUri!.AbsolutePath == "/v4/access_token"
                    ? JsonResponse("""{"access_token":"bad"}""")
                    : JsonResponse("""{"error":-1001,"message":"Invalid access token"}""")))),
            new ZaloOAuthOptions { AppId = "123", AppSecret = "sec" });
        Assert.Null(await errorClient.ExchangeCodeAsync("code-x", "ver-x"));

        // HTTP 5xx surfaces as ExternalAuthUnavailableException.
        var downClient = new ZaloHttpAuthClient(
            new HttpClient(new StubHttpHandler((_, _) =>
                Task.FromResult(new HttpResponseMessage(HttpStatusCode.BadGateway)))),
            new ZaloOAuthOptions { AppId = "123", AppSecret = "sec" });
        await Assert.ThrowsAsync<ExternalAuthUnavailableException>(() => downClient.ExchangeCodeAsync("code-x", "ver-x"));
    }

    [Fact]
    public async Task ZaloServices_CreateLinkUnlinkAndGuardSyntheticEmails()
    {
        var store = new FakeIdentityStore();
        var uow = new NoOpUow();
        var notifications = new NoOpNotifications();
        var hasher = new Pbkdf2PasswordHasher();
        var sessions = new SessionService(uow, store, TimeProvider.System, notifications, hasher);
        var accounts = new AccountService(uow, store, notifications, hasher, sessions);
        var verification = new VerificationService(uow, store, TimeProvider.System, notifications, hasher, sessions);

        // First login creates account with synthetic email and Zalo flag.
        var s1 = await sessions.LoginZaloAsync("zalo-sub-1", "Minh Anh", "dev-1", CancellationToken.None, "Chrome");
        Assert.NotNull(s1);
        var created = Assert.Single(store.Accounts);
        Assert.True(ZaloSyntheticEmail.IsSynthetic(created.Email));
        Assert.Equal("zalo-sub-1", created.ZaloSubject);
        Assert.Equal("", created.PasswordHash);

        // Returning login reuses same account.
        var s2 = await sessions.LoginZaloAsync("zalo-sub-1", "Minh Anh 2", "dev-1", CancellationToken.None);
        Assert.Equal(created.Id, s2!.AccountId);
        Assert.Single(store.Accounts);

        // Unlinking sole login method is blocked.
        await Assert.ThrowsAsync<IdentityRuleException>(() => accounts.UnlinkZaloAsync(created.Id));

        // Synthetic email cannot be used for registration or password reset OTP.
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.RequestCodeAsync(created.Email, "Test", "StrongPass!1", reset: false));
        Assert.Null(await verification.RequestCodeAsync(created.Email, null, null, reset: true));

        // Existing email user can link Zalo, and Zalo login resolves to that existing user.
        var emailUser = new Account
        {
            Id = Guid.NewGuid(),
            Email = "user@example.com",
            Name = "Email User",
            PasswordHash = hasher.Hash("StrongPass!1")
        };
        store.Accounts.Add(emailUser);
        await Assert.ThrowsAsync<IdentityRuleException>(() => accounts.LinkZaloAsync(emailUser.Id, "zalo-sub-1"));

        var linked = await accounts.LinkZaloAsync(emailUser.Id, "zalo-sub-2");
        Assert.True(linked.Zalo);
        var s3 = await sessions.LoginZaloAsync("zalo-sub-2", "Zalo Name", "dev-2", CancellationToken.None);
        Assert.Equal(emailUser.Id, s3!.AccountId);

        // Unlinking works when password exists.
        var unlinked = await accounts.UnlinkZaloAsync(emailUser.Id);
        Assert.False(unlinked.Zalo);

        // Locked account cannot sign in via Zalo.
        created.SetLock(true);
        Assert.Null(await sessions.LoginZaloAsync("zalo-sub-1", "Minh Anh", "dev-1", CancellationToken.None));
    }

    [Fact]
    public async Task HttpEndpoints_HandleConfigStartCompleteLinkAndUnlink()
    {
        var store = new FakeIdentityStore();
        var zaloClient = new FakeZaloAuthClient { IsConfigured = true };
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddPumoExceptionHandling();
        builder.Services.AddPumoAuthentication(SigningKey);
        builder.Services.AddSingleton<TimeProvider>(TimeProvider.System);
        builder.Services.AddSingleton<IUnitOfWork>(new NoOpUow());
        builder.Services.AddSingleton<IIdentityStore>(store);
        builder.Services.AddSingleton<INotificationPublisher>(new NoOpNotifications());
        builder.Services.AddSingleton<IPasswordHasherPort, Pbkdf2PasswordHasher>();
        builder.Services.AddSingleton<IZaloAuthClient>(zaloClient);
        builder.Services.AddSingleton<IGoogleTokenVerifier, GoogleApisTokenVerifier>();
        builder.Services.AddSingleton<IOtpEmailSender>(new NoOpOtpSender());
        builder.Services.AddScoped<SessionService>();
        builder.Services.AddScoped<VerificationService>();
        builder.Services.AddScoped<AccountService>();
        builder.Services.AddScoped<ModerationService>();
        builder.Services.AddRateLimiter(options =>
        {
            options.AddPolicy("auth", _ => System.Threading.RateLimiting.RateLimitPartition.GetNoLimiter("auth"));
            options.AddPolicy("authenticated-api", _ => System.Threading.RateLimiting.RateLimitPartition.GetNoLimiter("api"));
        });

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseRateLimiter();
        app.UseAuthorization();
        app.MapLocalIdentityEndpoints(
            googleClientId: null,
            zaloStateSigningKey: SigningKey,
            allowedZaloRedirectOrigins: ["https://staging.pumo.uk"],
            isDevelopment: false);
        await app.StartAsync();

        var http = app.GetTestClient();
        const string redirectUri = "https://staging.pumo.uk/zalo-callback.html";

        var cfg = await http.GetFromJsonAsync<JsonElement>("/api/v1/identity/zalo/config");
        Assert.True(cfg.GetProperty("enabled").GetBoolean());

        // Start login flow.
        var startRes = await http.PostAsJsonAsync("/api/v1/identity/zalo/start", new { redirectUri, mode = "login" });
        Assert.Equal(HttpStatusCode.OK, startRes.StatusCode);
        var startJson = await startRes.Content.ReadFromJsonAsync<JsonElement>();
        var state = startJson.GetProperty("state").GetString()!;
        var verifier = startJson.GetProperty("codeVerifier").GetString()!;

        // Complete login creates account and issues JWT.
        var pkceCookie = startRes.Headers.TryGetValues("Set-Cookie", out var setCookies)
            ? setCookies.FirstOrDefault(c => c.StartsWith("pumo-zalo-pkce=", StringComparison.Ordinal))
            : null;
        Assert.NotNull(pkceCookie);

        zaloClient.NextProfile = new ZaloIdentityPayload("zalo-http-1", "Thức Zalo");
        using var completeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/identity/zalo/complete")
        {
            Content = JsonContent.Create(new { code = "good-code", state, redirectUri })
        };
        completeReq.Headers.Add("Cookie", pkceCookie.Split(';')[0]);
        var completeRes = await http.SendAsync(completeReq);
        Assert.Equal(HttpStatusCode.OK, completeRes.StatusCode);
        var tokenJson = await completeRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(string.IsNullOrWhiteSpace(tokenJson.GetProperty("accessToken").GetString()));

        // Link mode requires authentication.
        var unauthLinkStart = await http.PostAsJsonAsync("/api/v1/identity/zalo/start", new { redirectUri, mode = "link" });
        Assert.Equal(HttpStatusCode.Unauthorized, unauthLinkStart.StatusCode);

        // Unconfigured returns 503.
        zaloClient.IsConfigured = false;
        var disabledCfg = await http.GetFromJsonAsync<JsonElement>("/api/v1/identity/zalo/config");
        Assert.False(disabledCfg.GetProperty("enabled").GetBoolean());
        var disabledStart = await http.PostAsJsonAsync("/api/v1/identity/zalo/start", new { redirectUri, mode = "login" });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, disabledStart.StatusCode);
    }

    private static HttpResponseMessage JsonResponse(string json) =>
        new(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private sealed class StubHttpHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> fn)
        : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            fn(request, cancellationToken);
    }

    private sealed class FakeZaloAuthClient : IZaloAuthClient
    {
        public bool IsConfigured { get; set; }
        public ZaloIdentityPayload? NextProfile { get; set; }
        public string BuildAuthorizeUrl(string redirectUri, string codeChallenge, string state) =>
            $"https://oauth.zaloapp.com/v4/permission?redirect_uri={Uri.EscapeDataString(redirectUri)}&code_challenge={codeChallenge}&state={state}";
        public Task<ZaloIdentityPayload?> ExchangeCodeAsync(string code, string codeVerifier, CancellationToken ct = default) =>
            Task.FromResult(code == "good-code" ? NextProfile : null);
    }

    private sealed class NoOpUow : IUnitOfWork
    {
        public Task ExecuteInTransactionAsync(Func<CancellationToken, Task> action, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default) => action(ct);
        public Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> action, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default) => action(ct);
        public Task AcquireOwnerLockAsync(Guid ownerId, int namespaceId = AdvisoryLockNamespaces.Owner, CancellationToken ct = default) => Task.CompletedTask;
        public Task AcquireKeyLockAsync(string key, int namespaceId = AdvisoryLockNamespaces.Email, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class NoOpNotifications : INotificationPublisher
    {
        public Task PublishAsync(NotificationRequest request, CancellationToken ct = default) => Task.CompletedTask;
        public Task ResolveAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct = default) => Task.CompletedTask;
        public Task<List<Guid>> ListActiveTargetOwnersAsync(string targetType, CancellationToken ct = default) => Task.FromResult<List<Guid>>([]);
    }

    private sealed class NoOpOtpSender : IOtpEmailSender
    {
        public bool IsConfigured => false;
        public Task SendOtpAsync(VerificationCode issued, bool isPasswordReset, CancellationToken ct = default) => Task.CompletedTask;
        public Task SendRegistrationWarningAsync(string email, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class FakeIdentityStore : IIdentityStore
    {
        public List<Account> Accounts { get; } = [];
        public List<Session> Sessions { get; } = [];
        public List<KnownDevice> Devices { get; } = [];

        public Task<Account?> FindByGoogleSubjectAsync(string subject, CancellationToken ct) => Task.FromResult(Accounts.SingleOrDefault(x => x.GoogleSubject == subject));
        public Task<Account?> FindByZaloSubjectAsync(string subject, CancellationToken ct) => Task.FromResult(Accounts.SingleOrDefault(x => x.ZaloSubject == subject));
        public Task<Account?> FindByTelegramSubjectAsync(string subject, CancellationToken ct) => Task.FromResult(Accounts.SingleOrDefault(x => x.TelegramSubject == subject));
        public Task<Account?> FindAccountByIdAsync(Guid id, CancellationToken ct) => Task.FromResult(Accounts.SingleOrDefault(x => x.Id == id));
        public Task<Account?> FindAccountByEmailAsync(string email, CancellationToken ct) => Task.FromResult(Accounts.SingleOrDefault(x => x.Email == email));
        public Task<string?> FindEmailByIdAsync(Guid id, bool userRoleOnly, CancellationToken ct) => Task.FromResult(Accounts.SingleOrDefault(x => x.Id == id)?.Email);
        public Task AddAccountAsync(Account account, CancellationToken ct) { Accounts.Add(account); return Task.CompletedTask; }
        public Task<int> CountChallengesSinceAsync(string email, string purpose, DateTimeOffset since, CancellationToken ct) => Task.FromResult(0);
        public Task<bool> HasRecentRegistrationAsync(string email, string? clientKeyHash, DateTimeOffset since, CancellationToken ct) => Task.FromResult(false);
        public Task InvalidateActiveChallengesAsync(string email, string purpose, string? deviceHash, bool allDevices, CancellationToken ct) => Task.CompletedTask;
        public Task<Otp?> FindLatestActiveChallengeAsync(string email, string purpose, string? deviceHash, CancellationToken ct) => Task.FromResult<Otp?>(null);
        public Task AddChallengeAsync(Otp challenge, CancellationToken ct) => Task.CompletedTask;
        public Task RemoveChallengeAsync(Guid challengeId, CancellationToken ct) => Task.CompletedTask;
        public Task CompleteChallengeDeliveryAsync(Guid challengeId, CancellationToken ct) => Task.CompletedTask;
        public Task<KnownDevice?> FindKnownDeviceAsync(Guid accountId, string deviceHash, CancellationToken ct) => Task.FromResult(Devices.SingleOrDefault(x => x.AccountId == accountId && x.DeviceHash == deviceHash));
        public Task<bool> HasAnyKnownDeviceAsync(Guid accountId, CancellationToken ct) => Task.FromResult(Devices.Any(x => x.AccountId == accountId));
        public Task AddKnownDeviceAsync(KnownDevice device, CancellationToken ct) { Devices.Add(device); return Task.CompletedTask; }
        public Task ClearDeviceLoginFailuresAsync(Guid accountId, CancellationToken ct) => Task.CompletedTask;
        public Task AddSessionAsync(Session session, CancellationToken ct) { Sessions.Add(session); return Task.CompletedTask; }
        public Task<List<Session>> ListActiveSessionsAsync(Guid accountId, DateTimeOffset now, CancellationToken ct) => Task.FromResult(Sessions.Where(x => x.AccountId == accountId && x.RevokedAt == null && x.ExpiresAt > now).ToList());
        public Task<bool> IsSessionActiveAsync(Guid accountId, Guid sessionId, AccountRole expectedRole, DateTimeOffset now, CancellationToken ct) => Task.FromResult(true);
        public Task<int> RevokeSessionsAsync(Guid accountId, Guid? sessionId, DateTimeOffset revokedAt, CancellationToken ct) => Task.FromResult(0);
        public Task<int> RevokeOtherSessionsAsync(Guid accountId, Guid keepSessionId, DateTimeOffset revokedAt, CancellationToken ct) => Task.FromResult(0);
        public Task<List<AccountSummary>> SearchUsersAsync(string normalizedQuery, CancellationToken ct) => Task.FromResult<List<AccountSummary>>([]);
        public Task AddModActionAsync(ModAction action, CancellationToken ct) => Task.CompletedTask;
        public Task<List<ModerationEntry>> ListModHistoryAsync(CancellationToken ct) => Task.FromResult<List<ModerationEntry>>([]);
        public Task AddUserActivityAsync(UserActivity activity, CancellationToken ct) => Task.CompletedTask;
        public Task<List<UserActivityEntry>> ListUserActivitiesAsync(Guid? userId, string? eventKind, int limit, CancellationToken ct) => Task.FromResult<List<UserActivityEntry>>([]);
        public Task<int> CountUserActivitiesSinceAsync(Guid accountId, string eventKind, DateTimeOffset since, CancellationToken ct) => Task.FromResult(0);
        public Task<ModAlert?> FindPendingAlertAsync(Guid accountId, string kind, CancellationToken ct) => Task.FromResult<ModAlert?>(null);
        public Task<DateTimeOffset?> FindLastAlertResolvedAtAsync(Guid accountId, string kind, CancellationToken ct) => Task.FromResult<DateTimeOffset?>(null);
        public Task<ModAlert?> FindAlertByIdAsync(Guid id, CancellationToken ct) => Task.FromResult<ModAlert?>(null);
        public Task<(Guid AccountId, string Kind)?> FindAlertLockKeyAsync(Guid id, CancellationToken ct) => Task.FromResult<(Guid AccountId, string Kind)?>(null);
        public Task AddAlertAsync(ModAlert alert, CancellationToken ct) => Task.CompletedTask;
        public Task<List<ModAlertSummary>> ListAlertsAsync(string? status, CancellationToken ct) => Task.FromResult<List<ModAlertSummary>>([]);
        public Task<AccountAvatar?> FindAvatarAsync(Guid accountId, CancellationToken ct) => Task.FromResult<AccountAvatar?>(null);
        public Task<DateTimeOffset?> FindAvatarStampAsync(Guid accountId, CancellationToken ct) => Task.FromResult<DateTimeOffset?>(null);
        public Task UpsertAvatarAsync(AccountAvatar avatar, CancellationToken ct) => Task.CompletedTask;
        public Task<bool> DeleteAvatarAsync(Guid accountId, CancellationToken ct) => Task.FromResult(false);
        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }
}
