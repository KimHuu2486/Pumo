// Purpose: Implement EF Core persistence, PBKDF2 password hashing, Google token verification, directory facade and DI registration for Identity.
using System.Buffers.Binary;
using System.Security.Cryptography;
using Google.Apis.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks.Infrastructure;

namespace Pumo.Identity;

/// <summary>EF Core DbContext owning the 'identity' PostgreSQL schema.</summary>
public sealed class IdentityDbContext(
    DbContextOptions<IdentityDbContext> options,
    ScopedDatabaseSession? session = null) : ModuleDbContext(options, session)
{
    public DbSet<Account> Accounts => Set<Account>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Otp> Challenges => Set<Otp>();
    public DbSet<KnownDevice> KnownDevices => Set<KnownDevice>();
    public DbSet<ModAction> ModActions => Set<ModAction>();
    public DbSet<AccountAvatar> AccountAvatars => Set<AccountAvatar>();
    public DbSet<UserActivity> UserActivities => Set<UserActivity>();
    public DbSet<ModAlert> ModAlerts => Set<ModAlert>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.HasDefaultSchema("identity");
        model.Entity<KnownDevice>().ToTable("known_devices").HasIndex(x => new { x.AccountId, x.DeviceHash }).IsUnique();
        model.Entity<KnownDevice>().HasOne<Account>().WithMany().HasForeignKey(x => x.AccountId);
        model.Entity<KnownDevice>().Property(x => x.DeviceHash).HasMaxLength(64);
        model.Entity<Account>().ToTable("accounts").HasIndex(x => x.Email).IsUnique();
        model.Entity<Account>().HasIndex(x => x.GoogleSubject).IsUnique();
        model.Entity<Account>().HasIndex(x => x.ZaloSubject).IsUnique();
        model.Entity<Account>().HasIndex(x => x.TelegramSubject).IsUnique();
        model.Entity<Account>().Property(x => x.Role)
            .HasConversion(role => AccountRoleCodes.Format(role), code => AccountRoleCodes.Parse(code));
        model.Entity<Session>().ToTable("sessions").HasOne<Account>().WithMany().HasForeignKey(x => x.AccountId);
        model.Entity<Session>().Property(x => x.DeviceLabel).HasMaxLength(120);
        model.Entity<Otp>().ToTable("otp_challenges").HasIndex(x => new { x.Email, x.Purpose, x.CreatedAt });
        model.Entity<Otp>().Property(x => x.ClientKeyHash).HasMaxLength(64);
        model.Entity<Otp>().Property(x => x.DeviceHash).HasMaxLength(64);
        model.Entity<ModAction>().ToTable("mod_actions");
        model.Entity<ModAction>().HasIndex(x => x.CreatedAt);
        model.Entity<AccountAvatar>().ToTable("account_avatars").HasKey(x => x.AccountId);
        model.Entity<AccountAvatar>().Property(x => x.ContentType).HasMaxLength(32);
        model.Entity<AccountAvatar>().HasOne<Account>().WithOne().HasForeignKey<AccountAvatar>(x => x.AccountId).OnDelete(DeleteBehavior.Cascade);
        model.Entity<UserActivity>().ToTable("user_activities");
        model.Entity<UserActivity>().HasIndex(x => new { x.AccountId, x.OccurredAt }).IsDescending(false, true);
        // Serves the default Mod activity list (no user filter): ORDER BY OccurredAt DESC LIMIT n.
        model.Entity<UserActivity>().HasIndex(x => x.OccurredAt).IsDescending();
        model.Entity<UserActivity>().HasOne<Account>().WithMany().HasForeignKey(x => x.AccountId).OnDelete(DeleteBehavior.Cascade);
        model.Entity<UserActivity>().Property(x => x.Event).HasMaxLength(32);
        model.Entity<UserActivity>().Property(x => x.Category).HasMaxLength(32);
        model.Entity<UserActivity>().Property(x => x.DeviceLabel).HasMaxLength(120);
        model.Entity<UserActivity>().Property(x => x.IpAddress).HasMaxLength(45);
        model.Entity<ModAlert>().ToTable("mod_alerts");
        model.Entity<ModAlert>().HasOne<Account>().WithMany().HasForeignKey(x => x.AccountId).OnDelete(DeleteBehavior.Cascade);
        model.Entity<ModAlert>().Property(x => x.Kind).HasMaxLength(40);
        model.Entity<ModAlert>().Property(x => x.Status).HasMaxLength(16);
        model.Entity<ModAlert>().Property(x => x.ResolutionReason).HasMaxLength(1000);
        model.Entity<ModAlert>().HasIndex(x => new { x.AccountId, x.Kind }).IsUnique().HasFilter("\"Status\" = 'pending'");
        model.Entity<ModAlert>().HasIndex(x => x.LastSeenAt);
    }
}

/// <summary>ASP.NET Identity v3-compatible PBKDF2-HMAC-SHA512 password hasher with zero web framework dependency.</summary>
public sealed class Pbkdf2PasswordHasher : IPasswordHasherPort
{
    private const byte FormatMarker = 0x01;
    private const uint PrfHmacSha512 = 2;
    private const int IterationCount = 100_000;
    private const int SaltSize = 16;
    private const int SubkeySize = 32;

    public string Hash(string secret)
    {
        ArgumentNullException.ThrowIfNull(secret);
        Span<byte> salt = stackalloc byte[SaltSize];
        RandomNumberGenerator.Fill(salt);
        Span<byte> subkey = stackalloc byte[SubkeySize];
        Rfc2898DeriveBytes.Pbkdf2(secret, salt, subkey, IterationCount, HashAlgorithmName.SHA512);

        Span<byte> output = stackalloc byte[13 + SaltSize + SubkeySize];
        output[0] = FormatMarker;
        BinaryPrimitives.WriteUInt32BigEndian(output.Slice(1, 4), PrfHmacSha512);
        BinaryPrimitives.WriteInt32BigEndian(output.Slice(5, 4), IterationCount);
        BinaryPrimitives.WriteInt32BigEndian(output.Slice(9, 4), SaltSize);
        salt.CopyTo(output.Slice(13, SaltSize));
        subkey.CopyTo(output.Slice(13 + SaltSize, SubkeySize));
        return Convert.ToBase64String(output);
    }

    public bool Verify(string hashedSecret, string candidate)
    {
        if (string.IsNullOrEmpty(hashedSecret) || candidate is null)
        {
            return false;
        }

        byte[] decoded;
        try
        {
            decoded = Convert.FromBase64String(hashedSecret);
        }
        catch (FormatException)
        {
            return false;
        }

        if (decoded.Length < 13 || decoded[0] != FormatMarker)
        {
            return false;
        }

        var prf = BinaryPrimitives.ReadUInt32BigEndian(decoded.AsSpan(1, 4));
        var iterations = BinaryPrimitives.ReadInt32BigEndian(decoded.AsSpan(5, 4));
        var saltLength = BinaryPrimitives.ReadInt32BigEndian(decoded.AsSpan(9, 4));
        if (iterations <= 0 || saltLength < 16 || decoded.Length <= 13 + saltLength)
        {
            return false;
        }

        var algorithm = prf switch
        {
            1 => HashAlgorithmName.SHA256,
            2 => HashAlgorithmName.SHA512,
            _ => default
        };
        if (algorithm.Name is null)
        {
            return false;
        }

        var subkeyLength = decoded.Length - 13 - saltLength;
        var salt = decoded.AsSpan(13, saltLength);
        var expectedSubkey = decoded.AsSpan(13 + saltLength, subkeyLength);
        var actualSubkey = Rfc2898DeriveBytes.Pbkdf2(candidate, salt, iterations, algorithm, subkeyLength);
        return CryptographicOperations.FixedTimeEquals(actualSubkey, expectedSubkey);
    }
}

/// <summary>EF Core implementation of IIdentityStore.</summary>
internal sealed class EfIdentityStore(IdentityDbContext db) : IIdentityStore
{
    public Task<Account?> FindAccountByIdAsync(Guid id, CancellationToken ct) =>
        db.Accounts.SingleOrDefaultAsync(x => x.Id == id, ct);

    public Task<Account?> FindByGoogleSubjectAsync(string subject, CancellationToken ct) =>
        db.Accounts.SingleOrDefaultAsync(x => x.GoogleSubject == subject, ct);

    public Task<Account?> FindByZaloSubjectAsync(string subject, CancellationToken ct) =>
        db.Accounts.SingleOrDefaultAsync(x => x.ZaloSubject == subject, ct);

    public Task<Account?> FindByTelegramSubjectAsync(string subject, CancellationToken ct) =>
        db.Accounts.SingleOrDefaultAsync(x => x.TelegramSubject == subject, ct);

    public Task<Account?> FindAccountByEmailAsync(string email, CancellationToken ct) =>
        db.Accounts.SingleOrDefaultAsync(x => x.Email == email, ct);

    public Task<string?> FindEmailByIdAsync(Guid id, bool userRoleOnly, CancellationToken ct) =>
        db.Accounts
            .Where(x => x.Id == id && (!userRoleOnly || x.Role == AccountRole.User))
            .Select(x => (string?)x.Email)
            .SingleOrDefaultAsync(ct);

    public Task AddAccountAsync(Account account, CancellationToken ct)
    {
        db.Accounts.Add(account);
        return Task.CompletedTask;
    }

    /// <inheritdoc />
    public Task<int> CountChallengesSinceAsync(string email, string purpose, DateTimeOffset since, CancellationToken ct) =>
        db.Challenges.CountAsync(x => x.Email == email && x.Purpose == purpose && x.CreatedAt > since, ct);

    /// <inheritdoc />
    public Task<bool> HasRecentRegistrationAsync(string email, string? clientKeyHash, DateTimeOffset since, CancellationToken ct) =>
        db.Challenges.AnyAsync(x => x.Email == email && x.Purpose == "register"
            && x.ClientKeyHash == clientKeyHash && x.CreatedAt > since, ct);

    /// <inheritdoc />
    public Task InvalidateActiveChallengesAsync(string email, string purpose, string? deviceHash, bool allDevices, CancellationToken ct) =>
        db.Challenges
            .Where(x => x.Email == email && x.Purpose == purpose && !x.Consumed
                && (allDevices || x.DeviceHash == deviceHash))
            .ExecuteUpdateAsync(u => u
                .SetProperty(x => x.Consumed, true)
                .SetProperty(x => x.PendingPasswordHash, (string?)null)
                .SetProperty(x => x.PendingName, (string?)null), ct);

    /// <inheritdoc />
    public Task<Otp?> FindLatestActiveChallengeAsync(string email, string purpose, string? deviceHash, CancellationToken ct) =>
        db.Challenges
            .Where(x => x.Email == email && x.Purpose == purpose && x.DeviceHash == deviceHash && !x.Consumed)
            .Where(x => !x.DeliveryPending)
            .OrderByDescending(x => x.CreatedAt)
            .FirstOrDefaultAsync(ct);

    public async Task CompleteChallengeDeliveryAsync(Guid challengeId, CancellationToken ct)
    {
        var current = await db.Challenges.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == challengeId && !x.Consumed && x.DeliveryPending, ct);

        if (current is null)
            return;

        await db.Challenges
            .Where(x => x.Email == current.Email
                && x.Purpose == current.Purpose
                && x.DeviceHash == current.DeviceHash
                && x.Id != current.Id
                && !x.Consumed
                && (!x.DeliveryPending || x.CreatedAt <= current.CreatedAt))
            .ExecuteUpdateAsync(u => u
                .SetProperty(x => x.Consumed, true)
                .SetProperty(x => x.PendingPasswordHash, (string?)null)
                .SetProperty(x => x.PendingName, (string?)null), ct);

        var tracked = await db.Challenges.SingleAsync(x => x.Id == challengeId, ct);
        tracked.DeliveryPending = false;
    }

    public Task AddChallengeAsync(Otp challenge, CancellationToken ct)
    {
        db.Challenges.Add(challenge);
        return Task.CompletedTask;
    }

    public Task RemoveChallengeAsync(Guid challengeId, CancellationToken ct) =>
        db.Challenges.Where(x => x.Id == challengeId).ExecuteDeleteAsync(ct);

    public Task<KnownDevice?> FindKnownDeviceAsync(Guid accountId, string deviceHash, CancellationToken ct) =>
        db.KnownDevices.SingleOrDefaultAsync(x => x.AccountId == accountId && x.DeviceHash == deviceHash, ct);

    public Task<bool> HasAnyKnownDeviceAsync(Guid accountId, CancellationToken ct) =>
        db.KnownDevices.AnyAsync(x => x.AccountId == accountId, ct);

    /// <inheritdoc />
    public async Task ClearDeviceLoginFailuresAsync(Guid accountId, CancellationToken ct)
    {
        var devices = await db.KnownDevices
            .Where(x => x.AccountId == accountId && x.FailedLoginAttempts > 0)
            .ToListAsync(ct);
        foreach (var device in devices)
        {
            device.ClearLoginFailures();
        }
    }

    public Task AddKnownDeviceAsync(KnownDevice device, CancellationToken ct)
    {
        db.KnownDevices.Add(device);
        return Task.CompletedTask;
    }

    public Task AddSessionAsync(Session session, CancellationToken ct)
    {
        db.Sessions.Add(session);
        return Task.CompletedTask;
    }

    public Task<List<Session>> ListActiveSessionsAsync(Guid accountId, DateTimeOffset now, CancellationToken ct) =>
        db.Sessions.AsNoTracking()
            .Where(x => x.AccountId == accountId && x.RevokedAt == null && x.ExpiresAt > now)
            .OrderByDescending(x => x.CreatedAt)
            .ThenByDescending(x => x.ExpiresAt)
            .ToListAsync(ct);

    public Task<int> RevokeOtherSessionsAsync(Guid accountId, Guid keepSessionId, DateTimeOffset revokedAt, CancellationToken ct) =>
        db.Sessions
            .Where(x => x.AccountId == accountId && x.RevokedAt == null && x.Id != keepSessionId)
            .ExecuteUpdateAsync(u => u.SetProperty(x => x.RevokedAt, revokedAt), ct);

    public Task<bool> IsSessionActiveAsync(
        Guid accountId,
        Guid sessionId,
        AccountRole expectedRole,
        DateTimeOffset now,
        CancellationToken ct) =>
        (from session in db.Sessions
         join account in db.Accounts on session.AccountId equals account.Id
         where session.Id == sessionId &&
               account.Id == accountId &&
               !account.Locked &&
               account.Role == expectedRole &&
               session.RevokedAt == null &&
               session.ExpiresAt > now
         select session.Id).AnyAsync(ct);

    public Task<int> RevokeSessionsAsync(Guid accountId, Guid? sessionId, DateTimeOffset revokedAt, CancellationToken ct) =>
        db.Sessions
            .Where(x => x.AccountId == accountId && x.RevokedAt == null && (sessionId == null || x.Id == sessionId))
            .ExecuteUpdateAsync(u => u.SetProperty(x => x.RevokedAt, revokedAt), ct);

    public Task<List<AccountSummary>> SearchUsersAsync(string normalizedQuery, CancellationToken ct) =>
        db.Accounts.AsNoTracking()
            .Where(x => x.Role == AccountRole.User &&
                        (x.Email.Contains(normalizedQuery) || x.Name.ToLower().Contains(normalizedQuery)))
            .OrderBy(x => x.Email)
            .Take(100)
            .Select(x => new AccountSummary(x.Id, x.Email, x.Name, AccountRoleCodes.Format(x.Role), x.Locked, x.GoogleSubject != null, x.PasswordHash != "", null, x.ZaloSubject != null))
            .ToListAsync(ct);

    public Task AddModActionAsync(ModAction action, CancellationToken ct)
    {
        db.ModActions.Add(action);
        return Task.CompletedTask;
    }

    public Task AddUserActivityAsync(UserActivity activity, CancellationToken ct)
    {
        db.UserActivities.Add(activity);
        return Task.CompletedTask;
    }

    public Task<List<UserActivityEntry>> ListUserActivitiesAsync(
        Guid? userId, string? eventKind, int limit, CancellationToken ct) =>
        (from x in db.UserActivities.AsNoTracking()
         join a in db.Accounts.AsNoTracking() on x.AccountId equals a.Id into accounts
         from a in accounts.DefaultIfEmpty()
         where (userId == null || x.AccountId == userId)
            && (eventKind == null || x.Event == eventKind)
         orderby x.OccurredAt descending
         select new UserActivityEntry(
             x.Id, x.AccountId, x.Event, x.Category, x.OccurredAt, x.DeviceLabel, x.IpAddress,
             a == null ? null : a.Name, a == null ? null : a.Email))
            .Take(limit)
            .ToListAsync(ct);

    public Task<int> CountUserActivitiesSinceAsync(
        Guid accountId, string eventKind, DateTimeOffset since, CancellationToken ct) =>
        db.UserActivities.CountAsync(
            x => x.AccountId == accountId && x.Event == eventKind && x.OccurredAt >= since, ct);

    public Task<ModAlert?> FindPendingAlertAsync(Guid accountId, string kind, CancellationToken ct) =>
        db.ModAlerts.SingleOrDefaultAsync(
            x => x.AccountId == accountId && x.Kind == kind && x.Status == ModAlertCodes.Pending, ct);

    public Task<DateTimeOffset?> FindLastAlertResolvedAtAsync(Guid accountId, string kind, CancellationToken ct) =>
        db.ModAlerts
            .Where(x => x.AccountId == accountId && x.Kind == kind && x.ResolvedAt != null)
            .MaxAsync(x => x.ResolvedAt, ct);

    public Task<ModAlert?> FindAlertByIdAsync(Guid id, CancellationToken ct) =>
        db.ModAlerts.SingleOrDefaultAsync(x => x.Id == id, ct);

    public async Task<(Guid AccountId, string Kind)?> FindAlertLockKeyAsync(Guid id, CancellationToken ct)
    {
        var key = await db.ModAlerts.AsNoTracking()
            .Where(x => x.Id == id)
            .Select(x => new { x.AccountId, x.Kind })
            .SingleOrDefaultAsync(ct);
        return key is null ? null : (key.AccountId, key.Kind);
    }

    public Task AddAlertAsync(ModAlert alert, CancellationToken ct)
    {
        db.ModAlerts.Add(alert);
        return Task.CompletedTask;
    }

    public Task<List<ModAlertSummary>> ListAlertsAsync(string? status, CancellationToken ct) =>
        (from x in db.ModAlerts.AsNoTracking()
         join a in db.Accounts.AsNoTracking() on x.AccountId equals a.Id into accounts
         from a in accounts.DefaultIfEmpty()
         where status == null || x.Status == status
         orderby x.LastSeenAt descending
         select new ModAlertSummary(
             x.Id, x.AccountId, x.Kind, x.Count, x.FirstSeenAt, x.LastSeenAt,
             x.Status, x.ResolvedByModId, x.ResolutionReason, x.ResolvedAt,
             a == null ? null : a.Name, a == null ? null : a.Email, a == null ? null : a.Locked))
            .Take(200)
            .ToListAsync(ct);

    public Task<List<ModerationEntry>> ListModHistoryAsync(CancellationToken ct) =>
        (from x in db.ModActions.AsNoTracking()
         join m in db.Accounts.AsNoTracking() on x.ModId equals m.Id into mods
         from m in mods.DefaultIfEmpty()
         join u in db.Accounts.AsNoTracking() on x.UserId equals u.Id into users
         from u in users.DefaultIfEmpty()
         orderby x.CreatedAt descending
         select new ModerationEntry(
             x.ModId, x.UserId, x.Locked, x.Reason, x.CreatedAt,
             m == null ? null : m.Name, m == null ? null : m.Email,
             u == null ? null : u.Name, u == null ? null : u.Email))
            .Take(100)
            .ToListAsync(ct);

    public Task<AccountAvatar?> FindAvatarAsync(Guid accountId, CancellationToken ct) =>
        db.AccountAvatars.AsNoTracking().SingleOrDefaultAsync(x => x.AccountId == accountId, ct);

    public Task<DateTimeOffset?> FindAvatarStampAsync(Guid accountId, CancellationToken ct) =>
        db.AccountAvatars.AsNoTracking()
            .Where(x => x.AccountId == accountId)
            .Select(x => (DateTimeOffset?)x.UpdatedAt)
            .SingleOrDefaultAsync(ct);

    // One statement, so two first uploads cannot both insert and collide on the primary key.
    public Task UpsertAvatarAsync(AccountAvatar avatar, CancellationToken ct) =>
        db.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT INTO identity.account_avatars ("AccountId", "ContentType", "Image", "UpdatedAt")
            VALUES ({avatar.AccountId}, {avatar.ContentType}, {avatar.Image}, {avatar.UpdatedAt})
            ON CONFLICT ("AccountId") DO UPDATE
            SET "ContentType" = EXCLUDED."ContentType", "Image" = EXCLUDED."Image", "UpdatedAt" = EXCLUDED."UpdatedAt"
            """,
            ct);

    public async Task<bool> DeleteAvatarAsync(Guid accountId, CancellationToken ct) =>
        await db.AccountAvatars.Where(x => x.AccountId == accountId).ExecuteDeleteAsync(ct) > 0;

    public Task SaveChangesAsync(CancellationToken ct) => db.SaveChangesAsync(ct);
}

/// <summary>Google OpenID Connect ID-token verification adapter running in Infrastructure.</summary>
public sealed class GoogleApisTokenVerifier : IGoogleTokenVerifier
{
    /// <summary>Validates a Google ID token for the configured audience with bounded network timeout.</summary>
    public async Task<GoogleIdentityPayload?> VerifyAsync(string credential, string clientId, CancellationToken ct = default)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            var payload = await GoogleJsonWebSignature
                .ValidateAsync(credential, new GoogleJsonWebSignature.ValidationSettings { Audience = [clientId] })
                .WaitAsync(timeout.Token);
            return new GoogleIdentityPayload(
                payload.Subject ?? "",
                payload.Email ?? "",
                payload.Name,
                payload.EmailVerified,
                payload.HostedDomain);
        }
        catch (InvalidJwtException)
        {
            return null;
        }
        catch (Exception error) when (error is HttpRequestException ||
                                      (error is OperationCanceledException && !ct.IsCancellationRequested))
        {
            throw new ExternalAuthUnavailableException(error);
        }
    }
}

/// <summary>Cross-module directory adapter exposing account email lookups via Identity.Contracts.</summary>
public sealed class IdentityDirectoryAdapter(IdentityDbContext db) : IIdentityDirectory
{
    public async Task<string?> FindEmailAsync(Guid userId, CancellationToken ct = default)
    {
        var email = await db.Accounts.AsNoTracking()
            .Where(x => x.Id == userId && !x.Locked)
            .Select(x => (string?)x.Email)
            .SingleOrDefaultAsync(ct);
        return ZaloSyntheticEmail.IsSynthetic(email) || TelegramSyntheticEmail.IsSynthetic(email) ? null : email;
    }
}

/// <summary>Cross-module adapter delegating sanitized category-only business activity logs to <see cref="ModerationService"/>.</summary>
public sealed class UserActivityRecorderAdapter(ModerationService moderation) : IUserActivityRecorder
{
    public Task RecordBusinessCategoryAsync(
        Guid userId,
        string category,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct = default) =>
        moderation.RecordUserActivityAsync(
            userId,
            UserActivityEvents.Business,
            category,
            deviceLabel,
            ipAddress,
            ct);
}

/// <summary>DI registration entry point for the Identity bounded context.</summary>
public static class IdentityModule
{
    public static IServiceCollection AddIdentityModule(this IServiceCollection services)
    {
        services.AddModuleDbContext<IdentityDbContext>("identity");
        services.AddScoped<IIdentityStore, EfIdentityStore>();
        services.AddSingleton<IPasswordHasherPort, Pbkdf2PasswordHasher>();
        services.AddSingleton<IGoogleTokenVerifier, GoogleApisTokenVerifier>();
        services.TryAddSingleton<IZaloAuthClient, UnconfiguredZaloAuthClient>();
        services.TryAddSingleton<ITelegramAuthVerifier, UnconfiguredTelegramAuthVerifier>();
        services.TryAddSingleton<IOtpEmailSender, UnconfiguredOtpEmailSender>();
        services.AddScoped<SessionService>();
        services.AddScoped<VerificationService>();
        services.AddScoped<AccountService>();
        services.AddScoped<ModerationService>();
        services.AddScoped<IIdentityDirectory, IdentityDirectoryAdapter>();
        services.AddScoped<IUserActivityRecorder, UserActivityRecorderAdapter>();
        return services;
    }

    /// <summary>Registers the HTTP-backed Zalo OAuth v4 (+ PKCE) client when App ID and App Secret are configured.</summary>
    public static IServiceCollection AddZaloOAuth(this IServiceCollection services, ZaloOAuthOptions options)
    {
        services.AddSingleton(options);
        services.AddSingleton<IZaloAuthClient>(sp =>
            new ZaloHttpAuthClient(
                new HttpClient(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(2) })
                {
                    Timeout = TimeSpan.FromSeconds(15)
                },
                options,
                sp.GetService<ILogger<ZaloHttpAuthClient>>()));
        return services;
    }

    /// <summary>Registers the Telegram Login Widget HMAC-SHA256 verifier when Bot Token is configured.</summary>
    public static IServiceCollection AddTelegramAuth(this IServiceCollection services, TelegramAuthOptions options)
    {
        services.AddSingleton(options);
        services.AddSingleton<ITelegramAuthVerifier>(new TelegramAuthVerifier(options));
        return services;
    }
}

internal sealed class UnconfiguredOtpEmailSender : IOtpEmailSender
{
    public bool IsConfigured => false;

    /// <inheritdoc />
    public Task SendRegistrationWarningAsync(string email, CancellationToken ct = default) =>
        throw new OtpDeliveryException("OTP email transport is not configured.");

    public Task SendOtpAsync(VerificationCode issued, bool isPasswordReset, CancellationToken ct = default) =>
        throw new OtpDeliveryException("OTP email transport is not configured.");
}
