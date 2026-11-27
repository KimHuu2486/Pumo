// Purpose: Verify Production SePay key separation, OWASP headers, auth rate limiting and Identity use-case security invariants.
using System.Data;
using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Pumo.BuildingBlocks;
using Pumo.Identity;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Regression tests for API security hardening controls and Identity use cases.</summary>
public sealed class SecurityHardeningTests
{
    private sealed class InMemoryUnitOfWork : IUnitOfWork
    {
        public int ActiveTransactions { get; private set; }
        public int ActiveLocks { get; private set; }

        public async Task ExecuteInTransactionAsync(Func<CancellationToken, Task> action, IsolationLevel isolation = IsolationLevel.ReadCommitted, CancellationToken ct = default)
        {
            ActiveTransactions++;
            try
            {
                await action(ct);
            }
            finally
            {
                ActiveTransactions--;
            }
        }

        public async Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> action, IsolationLevel isolation = IsolationLevel.ReadCommitted, CancellationToken ct = default)
        {
            ActiveTransactions++;
            try
            {
                return await action(ct);
            }
            finally
            {
                ActiveTransactions--;
            }
        }

        public Task AcquireOwnerLockAsync(Guid ownerId, int lockNamespace, CancellationToken ct = default)
        {
            ActiveLocks++;
            return Task.CompletedTask;
        }

        public Task AcquireKeyLockAsync(string key, int lockNamespace, CancellationToken ct = default)
        {
            ActiveLocks++;
            return Task.CompletedTask;
        }
    }

    private sealed class AdjustableClock(DateTimeOffset initial) : TimeProvider
    {
        private DateTimeOffset now = initial;
        public override DateTimeOffset GetUtcNow() => now;
        public void Advance(TimeSpan delta) => now = now.Add(delta);
    }

    private sealed class SpyPasswordHasher : IPasswordHasherPort
    {
        public int VerifyCalls { get; private set; }
        public string? LastVerifiedHash { get; private set; }

        public string Hash(string scope, string secret) => $"hashed:{scope}:{secret}";

        public bool Verify(string scope, string hashedSecret, string candidate)
        {
            VerifyCalls++;
            LastVerifiedHash = hashedSecret;
            return hashedSecret == $"hashed:{scope}:{candidate}";
        }
    }

    private sealed class NoopNotificationPublisher : INotificationPublisher
    {
        public List<NotificationRequest> Published { get; } = [];
        public Task PublishAsync(NotificationRequest request, CancellationToken ct = default)
        {
            Published.Add(request);
            return Task.CompletedTask;
        }

        public Task ResolveAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class InMemoryIdentityStore : IIdentityStore
    {
        public List<Account> Accounts { get; } = [];
        public List<Session> Sessions { get; } = [];
        public List<Otp> Challenges { get; } = [];
        public List<KnownDevice> KnownDevices { get; } = [];
        public List<ModAction> ModActions { get; } = [];

        public Task<Account?> FindByGoogleSubjectAsync(string subject, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.GoogleSubject == subject));

        public Task<Account?> FindAccountByIdAsync(Guid id, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.Id == id));

        public Task<Account?> FindAccountByEmailAsync(string email, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.Email == email));

        public Task<string?> FindEmailByIdAsync(Guid id, bool userRoleOnly, CancellationToken ct) =>
            Task.FromResult(Accounts.SingleOrDefault(x => x.Id == id && (!userRoleOnly || x.Role == AccountRole.User))?.Email);

        public Task<bool> EmailExistsAsync(string email, CancellationToken ct) =>
            Task.FromResult(Accounts.Any(x => x.Email == email));

        public Task AddAccountAsync(Account account, CancellationToken ct)
        {
            Accounts.Add(account);
            return Task.CompletedTask;
        }

        public Task<int> CountChallengesSinceAsync(string email, DateTimeOffset since, CancellationToken ct) =>
            Task.FromResult(Challenges.Count(x => x.Email == email && x.CreatedAt > since));

        public Task InvalidateActiveChallengesAsync(string email, string purpose, CancellationToken ct)
        {
            foreach (var c in Challenges.Where(x => x.Email == email && x.Purpose == purpose && !x.Consumed))
            {
                c.Consume();
            }

            return Task.CompletedTask;
        }

        public Task<Otp?> FindLatestActiveChallengeAsync(string email, string purpose, CancellationToken ct) =>
            Task.FromResult(Challenges.Where(x => x.Email == email && x.Purpose == purpose && !x.Consumed).OrderByDescending(x => x.CreatedAt).FirstOrDefault());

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

        public Task<bool> IsSessionActiveAsync(Guid accountId, Guid sessionId, AccountRole expectedRole, DateTimeOffset now, CancellationToken ct) =>
            Task.FromResult(Sessions.Any(x =>
                x.AccountId == accountId &&
                x.Id == sessionId &&
                x.RevokedAt == null &&
                x.ExpiresAt > now &&
                Accounts.Any(a => a.Id == accountId && !a.Locked && a.Role == expectedRole)));

        public Task<int> RevokeSessionsAsync(Guid accountId, Guid? sessionId, DateTimeOffset revokedAt, CancellationToken ct)
        {
            var matched = Sessions.Where(x => x.AccountId == accountId && x.RevokedAt == null && (sessionId == null || x.Id == sessionId)).ToList();
            foreach (var session in matched)
            {
                session.RevokedAt = revokedAt;
            }

            return Task.FromResult(matched.Count);
        }

        public Task UpdateSessionMetadataAsync(Guid accountId, Guid sessionId, string deviceLabel, DateTimeOffset createdAt, CancellationToken ct)
        {
            var session = Sessions.SingleOrDefault(x => x.AccountId == accountId && x.Id == sessionId);
            if (session is not null)
            {
                session.DeviceLabel = deviceLabel;
                session.CreatedAt = createdAt;
            }

            return Task.CompletedTask;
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

        public Task<List<ModerationEntry>> ListModHistoryAsync(CancellationToken ct) =>
            Task.FromResult(ModActions
                .OrderByDescending(x => x.CreatedAt)
                .Select(x => new ModerationEntry(x.ModId, x.UserId, x.Locked, x.Reason, x.CreatedAt))
                .ToList());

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

    /// <summary>Verifies auth endpoints enforce per-IP rate limits using X-Forwarded-For.</summary>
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

        async Task<HttpResponseMessage> PostGoogleAsync(string forwardedIp)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/identity/google")
            {
                Content = JsonContent.Create(new { credential = "invalid" })
            };
            req.Headers.Add("X-Forwarded-For", forwardedIp);
            return await client.SendAsync(req);
        }

        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("203.0.113.10")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("203.0.113.10")).StatusCode);

        var blocked = await PostGoogleAsync("203.0.113.10");
        Assert.Equal(HttpStatusCode.TooManyRequests, blocked.StatusCode);
        var body = await blocked.Content.ReadAsStringAsync();
        Assert.Contains("Quá nhiều yêu cầu", body);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("203.0.113.11")).StatusCode);

        // Two-hop Cloudflare edge (172.68.10.2) -> cloud ingress resolves true client IP (198.51.100.25) and ignores spoofed left-hand hops.
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("198.51.100.25, 172.68.10.2")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("1.1.1.1, 198.51.100.25, 172.68.10.2")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await PostGoogleAsync("8.8.8.8, 198.51.100.25, 172.68.10.2")).StatusCode);

        // Untrusted intermediate public IP (203.0.113.250) stops peeling and cannot spoof 1.2.3.4.
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("1.2.3.4, 203.0.113.250")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("9.9.9.9, 203.0.113.250")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await PostGoogleAsync("4.4.4.4, 203.0.113.250")).StatusCode);
    }

    /// <summary>Verifies LoginAsync still executes password hash verification for unknown emails to resist timing enumeration.</summary>
    [Fact]
    public async Task LoginAsyncRunsPasswordVerificationEvenWhenAccountDoesNotExist()
    {
        var hasher = new SpyPasswordHasher();
        var service = new SessionService(
            new InMemoryUnitOfWork(),
            new InMemoryIdentityStore(),
            TimeProvider.System,
            new NoopNotificationPublisher(),
            hasher);

        var session = await service.LoginAsync("missing@pumo.vn", "WrongPass!123", moderator: false);
        Assert.Null(session);
        Assert.Equal(1, hasher.VerifyCalls);
        Assert.False(string.IsNullOrWhiteSpace(hasher.LastVerifiedHash));
    }

    /// <summary>Verifies 5 consecutive failed logins trigger a 15-minute lockout that clears automatically after expiry.</summary>
    [Fact]
    public async Task FiveFailedLoginsTriggerFifteenMinuteTemporaryLockoutAndRecoverAfterExpiry()
    {
        var hasher = new SpyPasswordHasher();
        var clock = new AdjustableClock(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var account = new Account
        {
            Id = Guid.NewGuid(),
            Email = "user@pumo.vn",
            Name = "User",
            PasswordHash = hasher.Hash("user@pumo.vn", "CorrectPass!2026")
        };
        store.Accounts.Add(account);
        var service = new SessionService(new InMemoryUnitOfWork(), store, clock, new NoopNotificationPublisher(), hasher);

        for (var i = 0; i < Account.MaxFailedLoginAttempts; i++)
        {
            Assert.Null(await service.LoginAsync("user@pumo.vn", "WrongPass!2026", moderator: false));
        }

        Assert.Equal(5, account.FailedLoginAttempts);
        Assert.True(account.IsLockedOutAt(clock.GetUtcNow()));
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            service.LoginAsync("user@pumo.vn", "CorrectPass!2026", moderator: false));

        clock.Advance(Account.LockoutDuration);
        var session = await service.LoginAsync("user@pumo.vn", "CorrectPass!2026", moderator: false);
        Assert.NotNull(session);
        Assert.Equal(0, account.FailedLoginAttempts);
        Assert.Null(account.LockoutUntil);
    }

    /// <summary>Verifies SessionService lists active caller sessions with IsCurrent flags and supports single or all-device revocation.</summary>
    [Fact]
    public async Task SessionServiceListsActiveSessionsAndRevokesSingleOrAllDevices()
    {
        var hasher = new SpyPasswordHasher();
        var clock = new AdjustableClock(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var account = new Account
        {
            Id = Guid.NewGuid(),
            Email = "sessions@pumo.vn",
            Name = "Sessions User",
            PasswordHash = hasher.Hash("sessions@pumo.vn", "CorrectPass!2026")
        };
        store.Accounts.Add(account);
        var service = new SessionService(new InMemoryUnitOfWork(), store, clock, new NoopNotificationPublisher(), hasher);

        var first = (await service.LoginAsync("sessions@pumo.vn", "CorrectPass!2026", moderator: false))!;
        await service.RecordSessionDeviceAsync(account.Id, first.Id, "Safari trên iPhone");
        clock.Advance(TimeSpan.FromMinutes(1));
        var second = (await service.LoginAsync("sessions@pumo.vn", "CorrectPass!2026", moderator: false))!;
        await service.RecordSessionDeviceAsync(account.Id, second.Id, "Brave trên Windows");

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

    /// <summary>Verifies OTP email delivery executes outside DB transactions and cleans up unsent challenges on failure.</summary>
    [Fact]
    public async Task VerificationRequestCodeDeliversOutsideTransactionAndCleansUpOnDeliveryFailure()
    {
        var hasher = new SpyPasswordHasher();
        var clock = new AdjustableClock(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var uow = new InMemoryUnitOfWork();
        var sessions = new SessionService(uow, store, clock, new NoopNotificationPublisher(), hasher);
        var verification = new VerificationService(uow, store, clock, new NoopNotificationPublisher(), hasher, sessions);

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
        var clock = new AdjustableClock(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var uow = new InMemoryUnitOfWork();
        var notifications = new NoopNotificationPublisher();
        var mod = Account.CreateModerator(Guid.NewGuid(), "mod@pumo.vn", "Admin", hasher.Hash("mod@pumo.vn", "ModPass!2026"));
        var user = new Account
        {
            Id = Guid.NewGuid(),
            Email = "existing@pumo.vn",
            Name = "Existing",
            PasswordHash = hasher.Hash("existing@pumo.vn", "UserPass!2026")
        };
        store.Accounts.Add(mod);
        store.Accounts.Add(user);

        var sessions = new SessionService(uow, store, clock, notifications, hasher);
        var verification = new VerificationService(uow, store, clock, notifications, hasher, sessions);

        for (var i = 0; i < 10; i++)
        {
            Assert.Null(await sessions.LoginAsync("mod@pumo.vn", "WrongModPass!2026", moderator: true));
        }

        Assert.False(mod.IsLockedOutAt(clock.GetUtcNow()));
        Assert.NotNull(await sessions.LoginAsync("mod@pumo.vn", "ModPass!2026", moderator: true));

        // 4th password reset request returns null silently (same as unknown email) instead of throwing 422.
        for (var i = 0; i < 3; i++)
        {
            Assert.NotNull(await verification.RequestCodeAsync("existing@pumo.vn", null, null, reset: true));
        }

        Assert.Null(await verification.RequestCodeAsync("existing@pumo.vn", null, null, reset: true));
        Assert.Null(await verification.RequestCodeAsync("unknown@pumo.vn", null, null, reset: true));
    }

    /// <summary>Verifies device hashes are scoped per account and repeat sign-ins on the same device do not trigger spurious new-browser alerts.</summary>
    [Fact]
    public async Task DeviceRecognitionScopesHashPerAccountAndAlertsOnlyOnNewDevices()
    {
        var hasher = new SpyPasswordHasher();
        var clock = new AdjustableClock(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var notifications = new NoopNotificationPublisher();
        var userA = new Account { Id = Guid.NewGuid(), Email = "a@pumo.vn", Name = "A", PasswordHash = hasher.Hash("a@pumo.vn", "PassA!2026") };
        var userB = new Account { Id = Guid.NewGuid(), Email = "b@pumo.vn", Name = "B", PasswordHash = hasher.Hash("b@pumo.vn", "PassB!2026") };
        store.Accounts.AddRange([userA, userB]);

        var sessions = new SessionService(new InMemoryUnitOfWork(), store, clock, notifications, hasher);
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
        var clock = new AdjustableClock(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        var store = new InMemoryIdentityStore();
        var uow = new InMemoryUnitOfWork();
        var notifications = new NoopNotificationPublisher();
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
        Assert.True(await AllowsOriginAsync("capacitor://localhost"));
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
}
