// Purpose: Verify Telegram Login Widget HMAC-SHA256 verification, freshness checks, account link/unlink rules and HTTP endpoints.
using System.Data;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Web;
using Pumo.Identity;
using Pumo.Identity.Api;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class TelegramAuthTests
{
    private const string SigningKey = "test-telegram-signing-key-at-least-32-bytes";
    private const string BotToken = "9057935908:TEST_BOT_SECRET_TOKEN_FOR_HMAC_UNIT_TESTS";

    private static string SignPayload(long id, string? firstName, string? lastName, string? username, long authDate, string token = BotToken)
    {
        var fields = new List<string> { $"auth_date={authDate}", $"id={id}" };
        if (!string.IsNullOrEmpty(firstName)) fields.Add($"first_name={firstName}");
        if (!string.IsNullOrEmpty(lastName)) fields.Add($"last_name={lastName}");
        if (!string.IsNullOrEmpty(username)) fields.Add($"username={username}");
        fields.Sort(StringComparer.Ordinal);
        var secretKey = SHA256.HashData(Encoding.UTF8.GetBytes(token));
        var hash = HMACSHA256.HashData(secretKey, Encoding.UTF8.GetBytes(string.Join('\n', fields)));
        return Convert.ToHexStringLower(hash);
    }

    [Fact]
    public void Verifier_ValidatesHmacAndRejectsTamperingOrExpiry()
    {
        var verifier = new TelegramAuthVerifier(new TelegramAuthOptions
        {
            BotToken = BotToken,
            BotUsername = "@PumiPumoStagingBot"
        });
        Assert.Equal("9057935908", verifier.BotId);
        Assert.Equal("PumiPumoStagingBot", verifier.BotUsername);

        var now = new DateTimeOffset(2026, 12, 30, 12, 0, 0, TimeSpan.Zero);
        var authDate = now.AddSeconds(-30).ToUnixTimeSeconds();
        var validHash = SignPayload(8827197955, "Thuc", "Phan Ngoc", "pnthuc", authDate);

        var verified = verifier.Verify(
            new TelegramAuthPayload(8827197955, "Thuc", "Phan Ngoc", "pnthuc", null, authDate, validHash),
            now);
        Assert.NotNull(verified);
        Assert.Equal("8827197955", verified.Subject);
        Assert.Equal("Thuc Phan Ngoc", verified.Name);

        // Tampered first name fails.
        Assert.Null(verifier.Verify(
            new TelegramAuthPayload(8827197955, "Evil", "Phan Ngoc", "pnthuc", null, authDate, validHash),
            now));

        // Expired payload (>5 min) fails.
        var oldDate = now.AddMinutes(-6).ToUnixTimeSeconds();
        var oldHash = SignPayload(8827197955, "Thuc", null, null, oldDate);
        Assert.Null(verifier.Verify(
            new TelegramAuthPayload(8827197955, "Thuc", null, null, null, oldDate, oldHash),
            now));

        // Future payload (>1 min skew) fails.
        var futureDate = now.AddMinutes(2).ToUnixTimeSeconds();
        var futureHash = SignPayload(8827197955, "Thuc", null, null, futureDate);
        Assert.Null(verifier.Verify(
            new TelegramAuthPayload(8827197955, "Thuc", null, null, null, futureDate, futureHash),
            now));

        // Invalid hex fails cleanly.
        Assert.Null(verifier.Verify(
            new TelegramAuthPayload(8827197955, "Thuc", null, null, null, authDate, "not-hex!"),
            now));
    }

    [Fact]
    public async Task TelegramServices_CreateLinkUnlinkAndGuardSyntheticEmails()
    {
        var store = new FakeIdentityStore();
        var uow = new NoOpUow();
        var notifications = new NoOpNotifications();
        var hasher = new Pbkdf2PasswordHasher();
        var sessions = new SessionService(uow, store, TimeProvider.System, notifications, hasher);
        var accounts = new AccountService(uow, store, notifications, hasher, sessions);
        var verification = new VerificationService(uow, store, TimeProvider.System, notifications, hasher, sessions);

        var s1 = await sessions.LoginTelegramAsync("8827197955", "Thức TG", "dev-1", CancellationToken.None, "Chrome");
        Assert.NotNull(s1);
        var created = Assert.Single(store.Accounts);
        Assert.True(TelegramSyntheticEmail.IsSynthetic(created.Email));
        Assert.Equal("8827197955", created.TelegramSubject);

        // Returning login reuses same account.
        var s2 = await sessions.LoginTelegramAsync("8827197955", "Thức TG 2", "dev-1", CancellationToken.None);
        Assert.Equal(created.Id, s2!.AccountId);
        Assert.Single(store.Accounts);

        // Unlinking sole login method is blocked.
        await Assert.ThrowsAsync<IdentityRuleException>(() => accounts.UnlinkTelegramAsync(created.Id));

        // Synthetic email cannot be used for registration or password reset OTP.
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.RequestCodeAsync(created.Email, "Test", "StrongPass!1", reset: false));
        Assert.Null(await verification.RequestCodeAsync(created.Email, null, null, reset: true));

        // Existing email user can link and unlink Telegram.
        var emailUser = new Account
        {
            Id = Guid.NewGuid(),
            Email = "tg-user@example.com",
            Name = "Email User",
            PasswordHash = hasher.Hash("StrongPass!1")
        };
        store.Accounts.Add(emailUser);
        await Assert.ThrowsAsync<IdentityRuleException>(() => accounts.LinkTelegramAsync(emailUser.Id, "8827197955"));

        var linked = await accounts.LinkTelegramAsync(emailUser.Id, "9999999");
        Assert.True(linked.Telegram);
        var unlinked = await accounts.UnlinkTelegramAsync(emailUser.Id);
        Assert.False(unlinked.Telegram);
    }

    [Fact]
    public async Task HttpEndpoints_HandleConfigAndComplete()
    {
        var store = new FakeIdentityStore();
        var verifier = new TelegramAuthVerifier(new TelegramAuthOptions
        {
            BotToken = BotToken,
            BotUsername = "PumiPumoStagingBot"
        });
        var now = DateTimeOffset.UtcNow;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddPumoExceptionHandling();
        builder.Services.AddPumoAuthentication(SigningKey);
        builder.Services.AddSingleton<TimeProvider>(TimeProvider.System);
        builder.Services.AddSingleton<IUnitOfWork>(new NoOpUow());
        builder.Services.AddSingleton<IIdentityStore>(store);
        builder.Services.AddSingleton<INotificationPublisher>(new NoOpNotifications());
        builder.Services.AddSingleton<IPasswordHasherPort, Pbkdf2PasswordHasher>();
        builder.Services.AddSingleton<ITelegramAuthVerifier>(verifier);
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
        app.MapLocalIdentityEndpoints(isDevelopment: false);
        await app.StartAsync();

        var http = app.GetTestClient();
        var cfg = await http.GetFromJsonAsync<JsonElement>("/api/v1/identity/telegram/config");
        Assert.True(cfg.GetProperty("enabled").GetBoolean());
        Assert.Equal("9057935908", cfg.GetProperty("botId").GetString());
        Assert.Equal("PumiPumoStagingBot", cfg.GetProperty("botUsername").GetString());

        var authDate = now.ToUnixTimeSeconds();
        var hash = SignPayload(8827197955, "Thuc", "Phan", "pnthuc", authDate);
        var okRes = await http.PostAsJsonAsync("/api/v1/identity/telegram/complete", new
        {
            id = 8827197955L,
            firstName = "Thuc",
            lastName = "Phan",
            username = "pnthuc",
            authDate,
            hash
        });
        Assert.Equal(HttpStatusCode.OK, okRes.StatusCode);
        var tokenJson = await okRes.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(string.IsNullOrWhiteSpace(tokenJson.GetProperty("accessToken").GetString()));

        // Tampered hash returns 401.
        var badRes = await http.PostAsJsonAsync("/api/v1/identity/telegram/complete", new
        {
            id = 8827197955L,
            firstName = "Evil",
            authDate,
            hash
        });
        Assert.Equal(HttpStatusCode.Unauthorized, badRes.StatusCode);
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
