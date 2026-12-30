// Purpose: Define Identity ports and implement authentication, verification, profile and moderation use cases.
using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Notifications;
using Pumo.Shared.Validation;

namespace Pumo.Identity;

/// <summary>Cryptographic secret hashing port decoupled from ASP.NET Core web packages.</summary>
public interface IPasswordHasherPort
{
    /// <summary>Hashes a plaintext secret using a salted cryptographic key derivation function.</summary>
    string Hash(string secret);

    /// <summary>Verifies a candidate plaintext secret against a stored password hash in constant time.</summary>
    bool Verify(string hashedSecret, string candidate);
}

/// <summary>Verified Google OpenID Connect identity claims resolved by Infrastructure.</summary>
public sealed record GoogleIdentityPayload(
    string Subject,
    string Email,
    string? Name,
    bool EmailVerified,
    string? HostedDomain);

/// <summary>Raised when an upstream OAuth/OIDC key discovery or verification endpoint is unreachable.</summary>
public sealed class ExternalAuthUnavailableException(Exception cause)
    : Exception("External authentication provider is temporarily unavailable.", cause);

/// <summary>Outbound port verifying Google ID tokens outside the HTTP presentation layer.</summary>
public interface IGoogleTokenVerifier
{
    /// <summary>Validates a Google ID token for the configured client audience, returning null when invalid.</summary>
    Task<GoogleIdentityPayload?> VerifyAsync(string credential, string clientId, CancellationToken ct = default);
}

/// <summary>Persistence port for Identity aggregates, sessions, OTP challenges and moderation logs.</summary>
public interface IIdentityStore
{
    Task<Account?> FindByGoogleSubjectAsync(string subject, CancellationToken ct);
    Task<Account?> FindAccountByIdAsync(Guid id, CancellationToken ct);
    Task<Account?> FindAccountByEmailAsync(string email, CancellationToken ct);
    Task<string?> FindEmailByIdAsync(Guid id, bool userRoleOnly, CancellationToken ct);
    Task AddAccountAsync(Account account, CancellationToken ct);

    /// <summary>Counts all stored challenges for a purpose within the rolling window.</summary>
    Task<int> CountChallengesSinceAsync(string email, string purpose, DateTimeOffset since, CancellationToken ct);

    /// <summary>Checks the registration cooldown for one client, including the null client bucket.</summary>
    Task<bool> HasRecentRegistrationAsync(string email, string? clientKeyHash, DateTimeOffset since, CancellationToken ct);
    /// <summary>Consumes pending challenges for a browser or, after registration, for all browsers.</summary>
    Task InvalidateActiveChallengesAsync(string email, string purpose, string? deviceHash, bool allDevices, CancellationToken ct);
    /// <summary>Looks up the most recent delivered challenge for the exact browser binding.</summary>
    Task<Otp?> FindLatestActiveChallengeAsync(string email, string purpose, string? deviceHash, CancellationToken ct);
    Task AddChallengeAsync(Otp challenge, CancellationToken ct);
    Task RemoveChallengeAsync(Guid challengeId, CancellationToken ct);
    Task CompleteChallengeDeliveryAsync(Guid challengeId, CancellationToken ct);

    Task<KnownDevice?> FindKnownDeviceAsync(Guid accountId, string deviceHash, CancellationToken ct);
    Task<bool> HasAnyKnownDeviceAsync(Guid accountId, CancellationToken ct);
    Task AddKnownDeviceAsync(KnownDevice device, CancellationToken ct);
    /// <summary>Clears password failures on all browsers recognized for the recovering account.</summary>
    Task ClearDeviceLoginFailuresAsync(Guid accountId, CancellationToken ct);

    Task AddSessionAsync(Session session, CancellationToken ct);
    Task<List<Session>> ListActiveSessionsAsync(Guid accountId, DateTimeOffset now, CancellationToken ct);
    Task<bool> IsSessionActiveAsync(Guid accountId, Guid sessionId, AccountRole expectedRole, DateTimeOffset now, CancellationToken ct);
    Task<int> RevokeSessionsAsync(Guid accountId, Guid? sessionId, DateTimeOffset revokedAt, CancellationToken ct);
    Task<int> RevokeOtherSessionsAsync(Guid accountId, Guid keepSessionId, DateTimeOffset revokedAt, CancellationToken ct);

    Task<List<AccountSummary>> SearchUsersAsync(string normalizedQuery, CancellationToken ct);
    Task AddModActionAsync(ModAction action, CancellationToken ct);
    Task<List<ModerationEntry>> ListModHistoryAsync(CancellationToken ct);

    Task AddUserActivityAsync(UserActivity activity, CancellationToken ct);
    Task<List<UserActivityEntry>> ListUserActivitiesAsync(Guid? userId, string? eventKind, int limit, CancellationToken ct);
    Task<int> CountUserActivitiesSinceAsync(Guid accountId, string eventKind, DateTimeOffset since, CancellationToken ct);
    Task<ModAlert?> FindPendingAlertAsync(Guid accountId, string kind, CancellationToken ct);
    Task<DateTimeOffset?> FindLastAlertResolvedAtAsync(Guid accountId, string kind, CancellationToken ct);
    Task<ModAlert?> FindAlertByIdAsync(Guid id, CancellationToken ct);
    Task AddAlertAsync(ModAlert alert, CancellationToken ct);
    Task<List<ModAlertSummary>> ListAlertsAsync(string? status, CancellationToken ct);

    Task<AccountAvatar?> FindAvatarAsync(Guid accountId, CancellationToken ct);
    Task<DateTimeOffset?> FindAvatarStampAsync(Guid accountId, CancellationToken ct);
    Task UpsertAvatarAsync(AccountAvatar avatar, CancellationToken ct);
    Task<bool> DeleteAvatarAsync(Guid accountId, CancellationToken ct);

    Task SaveChangesAsync(CancellationToken ct);
}

/// <summary>Application service managing login sessions, device recognition and session revocation.</summary>
public sealed class SessionService(
    IUnitOfWork unitOfWork,
    IIdentityStore store,
    TimeProvider clock,
    INotificationPublisher notifications,
    IPasswordHasherPort hasher)
{
    private static readonly ConcurrentDictionary<Type, Lazy<string>> DummyPasswordHashes = new();

    /// <summary>Validates credentials and creates a revocable session with atomic device metadata.</summary>
    public async Task<SessionSummary?> LoginAsync(
        string email,
        string password,
        bool moderator,
        CancellationToken ct = default,
        string? deviceId = null,
        string? deviceLabel = null) =>
        (await AuthenticateAsync(email, password, moderator, ct, deviceId, deviceLabel)).Session;

    /// <summary>Validates credentials and reports whether input format reached credential evaluation.</summary>
    public async Task<(SessionSummary? Session, bool Evaluated)> AuthenticateAsync(
        string email,
        string password,
        bool moderator,
        CancellationToken ct = default,
        string? deviceId = null,
        string? deviceLabel = null)
    {
        if (string.IsNullOrWhiteSpace(email) || !InputRules.CurrentPassword.Validate(password).IsValid)
        {
            return (null, false);
        }

        email = email.Trim().ToLowerInvariant();
        var session = await unitOfWork.ExecuteInTransactionAsync<SessionSummary?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var now = clock.GetUtcNow();
            var account = await store.FindAccountByEmailAsync(email, token);
            var expectedRole = moderator ? AccountRole.Mod : AccountRole.User;
            var candidateHash = account is { PasswordHash.Length: > 0 }
                ? account.PasswordHash
                : DummyPasswordHashes.GetOrAdd(
                    hasher.GetType(),
                    _ => new Lazy<string>(() => hasher.Hash("Pumo!TimingGuard2026"), LazyThreadSafetyMode.ExecutionAndPublication)).Value;
            var passwordValid = hasher.Verify(candidateHash, password);
            if (account is null || account.Locked || account.Role != expectedRole)
            {
                return null;
            }

            var device = await ResolveDeviceAsync(account.Id, deviceId, token);
            LoginLockout failures = account.Role == AccountRole.User && device.Known is not null
                ? device.Known
                : account;
            if (!passwordValid)
            {
                if (!failures.IsLockedOutAt(now))
                {
                    failures.RecordFailedLogin(now);
                    await store.SaveChangesAsync(token);
                }

                return null;
            }

            if (failures.IsLockedOutAt(now))
            {
                throw new IdentityRuleException("Tài khoản tạm thời bị khóa 15 phút do nhập sai mật khẩu quá nhiều lần.");
            }

            failures.ClearLoginFailures();
            return await IssueSessionAsync(account, device, deviceLabel, token);
        }, ct: ct);
        return (session, true);
    }

    /// <summary>Lists active non-revoked sessions owned by the caller.</summary>
    public async Task<IReadOnlyList<ActiveSessionSummary>> ListActiveAsync(
        Guid accountId,
        Guid currentSessionId,
        CancellationToken ct = default)
    {
        var sessions = await store.ListActiveSessionsAsync(accountId, clock.GetUtcNow(), ct);
        return sessions
            .OrderByDescending(s => s.Id == currentSessionId)
            .ThenByDescending(s => s.CreatedAt)
            .ThenByDescending(s => s.ExpiresAt)
            .Select(s => new ActiveSessionSummary(
                s.Id,
                string.IsNullOrWhiteSpace(s.DeviceLabel) ? "Trình duyệt Web" : s.DeviceLabel,
                s.CreatedAt,
                s.ExpiresAt,
                s.Id == currentSessionId))
            .ToList();
    }

    /// <summary>Authenticates a verified Google account and creates a revocable session with atomic device metadata.</summary>
    public Task<SessionSummary?> LoginGoogleAsync(
        string subject,
        string email,
        string? displayName,
        bool authoritativeEmail,
        string deviceId,
        CancellationToken ct,
        string? deviceLabel = null)
    {
        email = email.Trim().ToLowerInvariant();
        return unitOfWork.ExecuteInTransactionAsync<SessionSummary?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(subject, AdvisoryLockNamespaces.IdentityLookup, token);
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var account = await store.FindByGoogleSubjectAsync(subject, token);
            if (account is null)
            {
                if (!authoritativeEmail)
                {
                    throw new IdentityRuleException("Đăng nhập bằng Google chỉ hỗ trợ tài khoản Gmail hoặc Google Workspace.");
                }

                account = await store.FindAccountByEmailAsync(email, token);
                if (account is null)
                {
                    account = new Account { Id = Guid.NewGuid(), Email = email,
                        Name = InputRules.Name.Validate(displayName).IsValid ? displayName!.Trim() : email.Split('@')[0] };
                    await store.AddAccountAsync(account, token);
                }
                if (account.Role != AccountRole.User || account.Locked || account.GoogleSubject is not null) return null;
                account.GoogleSubject = subject;
            }
            if (account.Role != AccountRole.User || account.Locked) return null;
            var device = await ResolveDeviceAsync(account.Id, deviceId, token);
            return await IssueSessionAsync(account, device, deviceLabel, token);
        }, ct: ct);
    }

    private async Task<(string? ScopedHash, KnownDevice? Known)> ResolveDeviceAsync(
        Guid accountId, string? deviceId, CancellationToken token)
    {
        if (string.IsNullOrEmpty(deviceId)) return default;

        var scopedHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.device.v1:{accountId:N}:{deviceId}")));
        var known = await store.FindKnownDeviceAsync(accountId, scopedHash, token);
        if (known is null)
        {
            var legacyHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(deviceId)));
            known = await store.FindKnownDeviceAsync(accountId, legacyHash, token);
        }

        return (scopedHash, known);
    }

    private async Task<SessionSummary> IssueSessionAsync(
        Account account,
        (string? ScopedHash, KnownDevice? Known) resolved,
        string? deviceLabel,
        CancellationToken token)
    {
        var now = clock.GetUtcNow();
        var normalizedLabel = DeviceLabelRules.Normalize(deviceLabel);
        var session = new Session
        {
            Id = Guid.NewGuid(),
            AccountId = account.Id,
            DeviceLabel = normalizedLabel,
            CreatedAt = now,
            ExpiresAt = now.AddDays(account.Role == AccountRole.Mod ? 1 : 30)
        };

        var (scopedHash, known) = resolved;
        if (scopedHash is not null)
        {
            if (known is null)
            {
                var hasPreviousDevice = await store.HasAnyKnownDeviceAsync(account.Id, token);
                var device = new KnownDevice
                {
                    Id = Guid.NewGuid(),
                    AccountId = account.Id,
                    DeviceHash = scopedHash,
                    FirstSeenAt = now,
                    LastSeenAt = now
                };
                await store.AddKnownDeviceAsync(device, token);
                if (hasPreviousDevice)
                {
                    await notifications.PublishAsync(new NotificationRequest(
                        account.Id,
                        NotificationKinds.NewDevice,
                        $"device:{device.Id}",
                        "Đăng nhập từ trình duyệt mới",
                        "Tài khoản Pumo vừa đăng nhập từ một trình duyệt chưa được ghi nhận. Nếu bạn không thực hiện, hãy đổi mật khẩu.",
                        "account",
                        account.Id), token);
                }
            }
            else
            {
                known.DeviceHash = scopedHash;
                known.LastSeenAt = now;
            }
        }

        await store.AddSessionAsync(session, token);
        await store.SaveChangesAsync(token);
        return new SessionSummary(session.Id, account.Id, AccountRoleCodes.Format(account.Role), session.ExpiresAt);
    }

    /// <summary>Checks whether a signed JWT refers to an active, unlocked session matching the role.</summary>
    public async Task<bool> IsActiveAsync(Guid accountId, Guid sessionId, string role, CancellationToken ct = default)
    {
        if (AccountRoleCodes.FromCode(role) is not { } expectedRole)
        {
            return false;
        }

        return await store.IsSessionActiveAsync(accountId, sessionId, expectedRole, clock.GetUtcNow(), ct);
    }

    /// <summary>Revokes a single session or all active sessions owned by the account.</summary>
    public Task<int> RevokeAsync(Guid accountId, Guid? sessionId, CancellationToken ct = default) =>
        store.RevokeSessionsAsync(accountId, sessionId, clock.GetUtcNow(), ct);

    /// <summary>Revokes all active sessions owned by the account except the specified current session.</summary>
    public Task<int> RevokeOthersAsync(Guid accountId, Guid keepSessionId, CancellationToken ct = default) =>
        store.RevokeOtherSessionsAsync(accountId, keepSessionId, clock.GetUtcNow(), ct);
}

/// <summary>Application service managing OTP verification challenges for registration and password recovery.</summary>
public sealed class VerificationService(
    IUnitOfWork unitOfWork,
    IIdentityStore store,
    TimeProvider clock,
    INotificationPublisher notifications,
    IPasswordHasherPort hasher,
    SessionService sessions)
{
    private static readonly TimeSpan RequestWindow = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan RegistrationWindow = TimeSpan.FromHours(24);
    private const int MaxDailyRegistrations = 10;
    private const int MaxResetRequests = 3;
    private const string RegistrationLimitMessage =
        "Bạn vừa yêu cầu gửi email cho địa chỉ này. Hãy kiểm tra hộp thư hoặc thử lại sau 15 phút.";

    private static string? RegistrationHash(string domain, string email, string? value) =>
        string.IsNullOrWhiteSpace(value) ? null :
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.register.{domain}.v1:{email}:{value}")));

    /// <summary>Issues a rate-limited OTP or privately warns the owner of an existing account.</summary>
    public async Task<VerificationCode?> RequestCodeAsync(
        string email,
        string? name,
        string? password,
        bool reset,
        CancellationToken ct = default,
        Func<VerificationCode, CancellationToken, Task>? deliver = null,
        Func<string, CancellationToken, Task>? deliverWarning = null,
        string? clientKey = null,
        string? deviceId = null)
    {
        email = NormalizeEmail(email);
        if (!reset)
        {
            InputRules.Password.ValidateAndThrow(password);
            InputRules.Name.ValidateAndThrow(name);
        }

        var purpose = reset ? "reset" : "register";
        var clientKeyHash = reset ? null : RegistrationHash("client", email, clientKey);
        var deviceHash = reset ? null : RegistrationHash("device", email, deviceId);
        var created = await unitOfWork.ExecuteInTransactionAsync<(Guid ChallengeId, VerificationCode? Issued, bool Deliver)?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var existingAccount = await store.FindAccountByEmailAsync(email, token);
            var now = clock.GetUtcNow();
            if (reset)
            {
                if (existingAccount is not { Role: AccountRole.User, Locked: false } ||
                    await store.CountChallengesSinceAsync(email, purpose, now - RequestWindow, token) >= MaxResetRequests)
                {
                    return null;
                }
            }
            else if (await store.HasRecentRegistrationAsync(email, clientKeyHash, now - RequestWindow, token) ||
                     await store.CountChallengesSinceAsync(email, purpose, now - RegistrationWindow, token) >= MaxDailyRegistrations)
            {
                throw new IdentityRuleException(RegistrationLimitMessage);
            }

            var decoy = !reset && existingAccount is not null;
            var deliveryPending = decoy ? deliverWarning is not null : deliver is not null;
            if (!deliveryPending)
            {
                await store.InvalidateActiveChallengesAsync(email, purpose, deviceHash, allDevices: false, token);
            }

            // Do the same password and code hashing work for real and decoy registrations.
            var passwordHash = reset ? null : hasher.Hash(password!);
            var code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", CultureInfo.InvariantCulture);
            var challengeId = Guid.NewGuid();
            await store.AddChallengeAsync(new Otp
            {
                Id = challengeId,
                Email = email,
                Purpose = purpose,
                CodeHash = hasher.Hash(code),
                ClientKeyHash = clientKeyHash,
                DeviceHash = deviceHash,
                PendingPasswordHash = decoy ? null : passwordHash,
                PendingName = reset || decoy ? null : name!.Trim(),
                CreatedAt = now,
                ExpiresAt = now.AddMinutes(5),
                DeliveryPending = deliveryPending
            }, token);

            await store.SaveChangesAsync(token);
            return (challengeId, decoy ? null : new VerificationCode(email, code), deliveryPending);
        }, ct: ct);

        if (created is null)
        {
            return null;
        }

        if (created.Value.Deliver)
        {
            try
            {
                // Deliver OTP email strictly outside DB transactions and advisory locks.
                if (created.Value.Issued is { } issued)
                {
                    await deliver!(issued, ct);
                }
                else
                {
                    await deliverWarning!(email, ct);
                }
            }
            catch
            {
                await unitOfWork.ExecuteInTransactionAsync(async cleanupCt =>
                {
                    await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, cleanupCt);
                    await store.RemoveChallengeAsync(created.Value.ChallengeId, cleanupCt);
                    await store.SaveChangesAsync(cleanupCt);
                }, ct: CancellationToken.None);
                throw;
            }

            await unitOfWork.ExecuteInTransactionAsync(async token =>
            {
                await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
                await store.CompleteChallengeDeliveryAsync(created.Value.ChallengeId, token);
                await store.SaveChangesAsync(token);
            }, ct: CancellationToken.None);
        }

        return created.Value.Issued;
    }

    /// <summary>Validates an OTP code and completes registration or password reset atomically.</summary>
    public async Task<AccountSummary> ConfirmCodeAsync(
        string email,
        string code,
        string? newPassword,
        bool reset,
        CancellationToken ct = default,
        string? deviceId = null)
    {
        email = NormalizeEmail(email);
        code = code?.Trim() ?? string.Empty;
        if (code.Length != 6 || !code.All(char.IsAsciiDigit))
        {
            throw new ValidationException(
                [new FluentValidation.Results.ValidationFailure(
                    "Code", "Mã xác thực gồm đúng 6 chữ số.")]);
        }

        if (reset)
        {
            InputRules.Password.ValidateAndThrow(newPassword);
        }

        var (summary, failedCode) = await unitOfWork.ExecuteInTransactionAsync<(AccountSummary? Summary, bool FailedCode)>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var purpose = reset ? "reset" : "register";
            var now = clock.GetUtcNow();
            var deviceHash = reset ? null : RegistrationHash("device", email, deviceId);
            var challenge = await store.FindLatestActiveChallengeAsync(email, purpose, deviceHash, token);
            if (challenge is null || !challenge.IsUsableAt(now))
            {
                throw new IdentityRuleException("Mã xác thực sai hoặc hết hạn.");
            }

            if (!hasher.Verify(challenge.CodeHash, code) ||
                (!reset && (challenge.PendingPasswordHash is null || challenge.PendingName is null)))
            {
                challenge.RecordFailedAttempt();
                await store.SaveChangesAsync(token);
                return (null, true);
            }

            var account = await store.FindAccountByEmailAsync(email, token);
            if (reset && account is not null && (account.Locked || account.Role != AccountRole.User))
            {
                // Moderator or locked accounts cannot recover by OTP; burn the code and answer like a wrong code.
                challenge.Consume();
                await store.SaveChangesAsync(token);
                return (null, true);
            }

            if (reset && account is { Role: AccountRole.User, Locked: false })
            {
                account.PasswordHash = hasher.Hash(newPassword!);
                account.ClearLoginFailures();
                await store.ClearDeviceLoginFailuresAsync(account.Id, token);
                await sessions.RevokeAsync(account.Id, null, token);
            }
            else if (!reset)
            {
                if (account is not null)
                {
                    throw new IdentityRuleException("Mã xác thực sai hoặc hết hạn.");
                }

                account = new Account
                {
                    Id = Guid.NewGuid(),
                    Email = email,
                    Name = challenge.PendingName!,
                    PasswordHash = challenge.PendingPasswordHash!
                };
                await store.InvalidateActiveChallengesAsync(email, purpose, deviceHash, allDevices: true, token);
                await store.AddAccountAsync(account, token);
            }
            else
            {
                throw new IdentityRuleException("Tài khoản không phù hợp với mã xác thực.");
            }

            challenge.Consume();
            await store.SaveChangesAsync(token);

            if (reset)
            {
                await notifications.PublishAsync(new NotificationRequest(
                    account.Id,
                    NotificationKinds.PasswordChanged,
                    $"password-reset:{challenge.Id}",
                    "Mật khẩu đã được đặt lại",
                    "Mật khẩu Pumo của bạn đã được đặt lại. Tất cả phiên đăng nhập đã được thu hồi.",
                    "account",
                    account.Id), token);
            }

            return (ToSummary(account), false);
        }, ct: ct);

        if (failedCode)
        {
            throw new IdentityRuleException("Mã xác thực sai hoặc hết hạn.");
        }

        return summary!;
    }

    private static string NormalizeEmail(string email)
    {
        var normalized = email?.Trim().ToLowerInvariant();
        InputRules.Email.ValidateAndThrow(normalized);
        return normalized!;
    }

    internal static AccountSummary ToSummary(Account account, DateTimeOffset? avatarUpdatedAt = null) =>
        new(
            account.Id,
            account.Email,
            account.Name,
            AccountRoleCodes.Format(account.Role),
            account.Locked,
            account.GoogleSubject is not null,
            account.PasswordHash.Length > 0,
            avatarUpdatedAt);
}

/// <summary>Application service managing user profile updates, avatar images and authenticated password changes.</summary>
public sealed class AccountService(
    IUnitOfWork unitOfWork,
    IIdentityStore store,
    INotificationPublisher notifications,
    IPasswordHasherPort hasher,
    SessionService sessions,
    TimeProvider? clock = null)
{
    private readonly TimeProvider time = clock ?? TimeProvider.System;

    /// <summary>Detects supported image MIME types solely from file magic bytes.</summary>
    /// <param name="bytes">Raw uploaded file bytes.</param>
    /// <returns>Detected MIME type (<c>image/jpeg</c>, <c>image/png</c>, <c>image/webp</c>) or <c>null</c>.</returns>
    public static string? DetectImageContentType(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF)
        {
            return "image/jpeg";
        }

        if (bytes.Length >= 8 &&
            bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47 &&
            bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A)
        {
            return "image/png";
        }

        if (bytes.Length >= 12 &&
            bytes[0] == (byte)'R' && bytes[1] == (byte)'I' && bytes[2] == (byte)'F' && bytes[3] == (byte)'F' &&
            bytes[8] == (byte)'W' && bytes[9] == (byte)'E' && bytes[10] == (byte)'B' && bytes[11] == (byte)'P')
        {
            return "image/webp";
        }

        return null;
    }

    /// <summary>Returns the caller's profile and optionally updates the display name.</summary>
    public async Task<AccountSummary> ProfileAsync(Guid id, string? name, CancellationToken ct = default)
    {
        var account = await store.FindAccountByIdAsync(id, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");

        if (name is not null)
        {
            InputRules.Name.ValidateAndThrow(name);
            account.Name = name.Trim();
            await store.SaveChangesAsync(ct);
        }

        var avatarUpdatedAt = await store.FindAvatarStampAsync(id, ct);
        return VerificationService.ToSummary(account, avatarUpdatedAt);
    }

    /// <summary>Validates image bytes and stores or replaces the caller's avatar.</summary>
    /// <param name="id">Authenticated account identifier.</param>
    /// <param name="bytes">Raw uploaded image bytes.</param>
    /// <param name="ct">Cancellation token.</param>
    /// <returns>Updated account summary with new <c>AvatarUpdatedAt</c> timestamp.</returns>
    public async Task<AccountSummary> SetAvatarAsync(Guid id, byte[] bytes, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(bytes);
        if (bytes.Length > AccountAvatar.MaxBytes)
        {
            throw new AvatarTooLargeException("Ảnh vượt quá 128 KiB sau khi nén.");
        }

        var contentType = DetectImageContentType(bytes);
        if (contentType is null)
        {
            throw new AvatarFormatException("Chọn ảnh JPG, PNG hoặc WebP.");
        }

        if (!AvatarImageInspector.TryReadDimensions(bytes, contentType, out var width, out var height))
        {
            throw new AvatarFormatException("Không đọc được kích thước ảnh. Hãy chọn ảnh JPG, PNG hoặc WebP khác.");
        }

        if (width > AccountAvatar.MaxDimension || height > AccountAvatar.MaxDimension)
        {
            throw new AvatarTooLargeException("Ảnh vượt quá 1024×1024 điểm ảnh.");
        }

        var account = await store.FindAccountByIdAsync(id, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");

        var now = time.GetUtcNow();
        await store.UpsertAvatarAsync(
            new AccountAvatar
            {
                AccountId = id,
                ContentType = contentType,
                Image = bytes,
                UpdatedAt = now
            },
            ct);
        return VerificationService.ToSummary(account, now);
    }

    /// <summary>Loads the stored binary avatar for the specified account, or null if absent.</summary>
    /// <param name="id">Authenticated account identifier.</param>
    /// <param name="ct">Cancellation token.</param>
    /// <returns>Stored <see cref="AccountAvatar"/> or null.</returns>
    public Task<AccountAvatar?> GetAvatarAsync(Guid id, CancellationToken ct = default) =>
        store.FindAvatarAsync(id, ct);

    /// <summary>Removes the stored avatar for the specified account if present.</summary>
    /// <param name="id">Authenticated account identifier.</param>
    /// <param name="ct">Cancellation token.</param>
    /// <returns>Completion task.</returns>
    public async Task DeleteAvatarAsync(Guid id, CancellationToken ct = default)
    {
        await store.DeleteAvatarAsync(id, ct);
    }

    /// <summary>Verifies the current password, updates it and revokes all sessions atomically.</summary>
    public async Task ChangePasswordAsync(Guid id, string previous, string replacement, CancellationToken ct = default)
    {
        InputRules.Password.ValidateAndThrow(replacement);

        var email = await store.FindEmailByIdAsync(id, userRoleOnly: false, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");

        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var account = await store.FindAccountByIdAsync(id, token)
                ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");

            if (!account.Locked && string.IsNullOrEmpty(account.PasswordHash))
            {
                throw new IdentityRuleException(
                    "Tài khoản chưa có mật khẩu. Vui lòng dùng Quên mật khẩu để tạo mật khẩu lần đầu.");
            }

            InputRules.CurrentPassword.ValidateAndThrow(previous);
            if (account.Locked || !hasher.Verify(account.PasswordHash, previous))
            {
                throw new IdentityRuleException("Mật khẩu hiện tại không hợp lệ.");
            }

            account.PasswordHash = hasher.Hash(replacement);
            account.ClearLoginFailures();
            await sessions.RevokeAsync(id, null, token);
            await store.SaveChangesAsync(token);
            await notifications.PublishAsync(new NotificationRequest(
                id,
                NotificationKinds.PasswordChanged,
                $"password:{Guid.NewGuid()}",
                "Mật khẩu đã được thay đổi",
                "Mật khẩu Pumo của bạn đã được thay đổi. Tất cả phiên đăng nhập đã được thu hồi.",
                "account",
                id), token);
        }, ct: ct);
    }
}

/// <summary>Application service managing Mod Portal user search, account lock/unlock and audit logs.</summary>
public sealed class ModerationService(
    IUnitOfWork unitOfWork,
    IIdentityStore store,
    TimeProvider clock,
    SessionService sessions,
    IPasswordHasherPort hasher)
{
    /// <summary>Idempotently provisions a bootstrap Moderator account when none exists for the configured email.</summary>
    public async Task<AccountSummary?> EnsureBootstrapModeratorAsync(
        string email,
        string password,
        string name = "Quản trị viên Pumo",
        CancellationToken ct = default)
    {
        var normalizedEmail = email?.Trim().ToLowerInvariant();
        InputRules.Email.ValidateAndThrow(normalizedEmail);
        InputRules.Password.ValidateAndThrow(password);
        InputRules.Name.ValidateAndThrow(name);

        return await unitOfWork.ExecuteInTransactionAsync<AccountSummary?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(normalizedEmail!, AdvisoryLockNamespaces.Email, token);
            var existing = await store.FindAccountByEmailAsync(normalizedEmail!, token);
            if (existing is not null)
            {
                return existing.Role == AccountRole.Mod ? VerificationService.ToSummary(existing) : null;
            }

            var moderator = Account.CreateModerator(
                Guid.NewGuid(),
                normalizedEmail!,
                name.Trim(),
                hasher.Hash(password));
            await store.AddAccountAsync(moderator, token);
            await store.SaveChangesAsync(token);
            return VerificationService.ToSummary(moderator);
        }, ct: ct);
    }

    public Task<List<AccountSummary>> SearchAsync(string? query, CancellationToken ct = default) =>
        store.SearchUsersAsync(query?.Trim().ToLowerInvariant() ?? "", ct);

    public async Task<AccountSummary> SetLockAsync(Guid modId, Guid userId, bool locked, string reason, CancellationToken ct = default)
    {
        InputRules.Reason.ValidateAndThrow(reason);

        var email = await store.FindEmailByIdAsync(userId, userRoleOnly: true, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản người dùng.");

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var account = await store.FindAccountByIdAsync(userId, token);
            if (account is null || account.Role != AccountRole.User)
            {
                throw new IdentityRuleException("Không tìm thấy tài khoản người dùng.");
            }

            return await ApplyLockAsync(modId, account, locked, reason, token);
        }, ct: ct);
    }

    private async Task<AccountSummary> ApplyLockAsync(
        Guid modId, Account account, bool locked, string reason, CancellationToken token)
    {
        if (account.SetLock(locked))
        {
            if (locked)
            {
                await sessions.RevokeAsync(account.Id, null, token);
            }

            await store.AddModActionAsync(new ModAction
            {
                Id = Guid.NewGuid(),
                ModId = modId,
                UserId = account.Id,
                Locked = locked,
                Reason = reason.Trim(),
                CreatedAt = clock.GetUtcNow()
            }, token);

            await store.SaveChangesAsync(token);
        }

        return VerificationService.ToSummary(account);
    }

    public Task<List<ModerationEntry>> ModHistoryAsync(CancellationToken ct = default) =>
        store.ListModHistoryAsync(ct);

    private static readonly TimeSpan AnomalyWindow = TimeSpan.FromMinutes(10);

    /// <summary>Lists immutable, financial-data-free user activity logs for Mod Portal inspection (FR-1-12 / U109).</summary>
    public Task<List<UserActivityEntry>> ListUserActivityAsync(
        Guid? userId = null,
        string? eventKind = null,
        int limit = 100,
        CancellationToken ct = default)
    {
        if (eventKind is not null && !UserActivityEvents.All.Contains(eventKind))
        {
            throw new IdentityRuleException("Loại sự kiện không hợp lệ.");
        }

        return store.ListUserActivitiesAsync(userId, eventKind, Math.Clamp(limit, 1, 200), ct);
    }

    /// <summary>Appends a sanitized authentication, profile or business-category activity record for a User account (FR-1-12 / U109).</summary>
    public async Task RecordUserActivityAsync(
        Guid userId,
        string eventKind,
        string category,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct = default)
    {
        if (!UserActivityEvents.All.Contains(eventKind))
        {
            throw new IdentityRuleException("Loại sự kiện không hợp lệ.");
        }

        var validCategory = eventKind == UserActivityEvents.Business
            ? UserActivityCategories.Business.Contains(category)
            : UserActivityCategories.NonBusiness.Contains(category);
        if (!validCategory)
        {
            throw new IdentityRuleException("Nhóm hoạt động không hợp lệ.");
        }

        var account = await store.FindAccountByIdAsync(userId, ct);
        if (account is null || account.Role != AccountRole.User)
        {
            return;
        }

        await AppendVerifiedUserActivityAsync(userId, eventKind, category, deviceLabel, ipAddress, ct);
    }

    private async Task AppendVerifiedUserActivityAsync(
        Guid userId,
        string eventKind,
        string category,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct)
    {
        var ip = string.IsNullOrWhiteSpace(ipAddress) ? "unknown" : ipAddress.Trim();
        await store.AddUserActivityAsync(new UserActivity
        {
            Id = Guid.NewGuid(),
            AccountId = userId,
            Event = eventKind,
            Category = category,
            OccurredAt = clock.GetUtcNow(),
            DeviceLabel = DeviceLabelRules.Normalize(deviceLabel),
            IpAddress = ip.Length <= 45 ? ip : ip[..45]
        }, ct);
        await store.SaveChangesAsync(ct);
    }

    /// <summary>Lists security anomaly alerts for Moderator review, optionally filtered by status (FR-1-13 / U110).</summary>
    public Task<List<ModAlertSummary>> ListAlertsAsync(
        string? status = null,
        CancellationToken ct = default)
    {
        if (status is not null
            && status is not (ModAlertCodes.Pending or ModAlertCodes.Locked or ModAlertCodes.Dismissed))
        {
            throw new IdentityRuleException("Trạng thái cảnh báo không hợp lệ.");
        }

        return store.ListAlertsAsync(status, ct);
    }

    /// <summary>Evaluates rolling 10-minute anomaly thresholds and coalesces open alerts per user and kind (FR-1-13 / U110).</summary>
    public async Task<ModAlertSummary?> RecordSecurityAnomalyAsync(
        Guid userId,
        string alertKind,
        DateTimeOffset occurredAt,
        CancellationToken ct = default)
    {
        var (sourceEvent, threshold) = alertKind switch
        {
            ModAlertCodes.RepeatedLoginFailure => (UserActivityEvents.LoginFailure, 5),
            ModAlertCodes.RateLimitExceeded => (UserActivityEvents.RateLimited, 3),
            _ => throw new IdentityRuleException("Loại cảnh báo không hợp lệ.")
        };

        return await unitOfWork.ExecuteInTransactionAsync<ModAlertSummary?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(
                $"{userId}:{alertKind}", AdvisoryLockNamespaces.ModAlert, token);

            // Count restarts after the latest resolved alert so a dismissed alert is not revived by one new event.
            var windowStart = occurredAt - AnomalyWindow;
            var lastResolvedAt = await store.FindLastAlertResolvedAtAsync(userId, alertKind, token);
            var since = lastResolvedAt is { } resolved && resolved > windowStart ? resolved : windowStart;
            var count = await store.CountUserActivitiesSinceAsync(userId, sourceEvent, since, token);
            if (count < threshold)
            {
                return null;
            }

            var alert = await store.FindPendingAlertAsync(userId, alertKind, token);
            if (alert is null)
            {
                alert = new ModAlert
                {
                    Id = Guid.NewGuid(),
                    AccountId = userId,
                    Kind = alertKind,
                    Count = count,
                    FirstSeenAt = occurredAt,
                    LastSeenAt = occurredAt
                };
                await store.AddAlertAsync(alert, token);
            }
            else
            {
                alert.Count = count;
                alert.LastSeenAt = occurredAt;
            }

            await store.SaveChangesAsync(token);
            return ToAlertSummary(alert);
        }, ct: ct);
    }

    /// <summary>Resolves a pending security alert by locking the user account or dismissing the alert with a mandatory reason (FR-1-13 / U110).</summary>
    public async Task<ModAlertSummary> ResolveAlertAsync(
        Guid modId,
        Guid alertId,
        string decision,
        string reason,
        CancellationToken ct = default)
    {
        InputRules.Reason.ValidateAndThrow(reason);
        if (decision is not ("lock" or "dismiss"))
        {
            throw new IdentityRuleException("Quyết định xử lý không hợp lệ.");
        }

        var preview = await store.FindAlertByIdAsync(alertId, ct)
            ?? throw new IdentityRuleException("Không tìm thấy cảnh báo.");
        var email = await store.FindEmailByIdAsync(preview.AccountId, userRoleOnly: true, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản người dùng.");

        return await unitOfWork.ExecuteInTransactionAsync<ModAlertSummary>(async token =>
        {
            // Fixed lock order: Email first, then ModAlert (RecordSecurityAnomalyAsync only takes ModAlert).
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            await unitOfWork.AcquireKeyLockAsync(
                $"{preview.AccountId}:{preview.Kind}", AdvisoryLockNamespaces.ModAlert, token);
            var alert = await store.FindAlertByIdAsync(alertId, token)
                ?? throw new IdentityRuleException("Không tìm thấy cảnh báo.");
            if (alert.Status != ModAlertCodes.Pending)
            {
                throw new IdentityRuleException("Cảnh báo này đã được xử lý.");
            }

            if (decision == "lock")
            {
                var account = await store.FindAccountByIdAsync(alert.AccountId, token);
                if (account is null || account.Role != AccountRole.User)
                {
                    throw new IdentityRuleException("Không tìm thấy tài khoản người dùng.");
                }

                await ApplyLockAsync(modId, account, true, reason, token);
            }

            alert.Status = decision == "lock" ? ModAlertCodes.Locked : ModAlertCodes.Dismissed;
            alert.ResolvedByModId = modId;
            alert.ResolutionReason = reason.Trim();
            alert.ResolvedAt = clock.GetUtcNow();
            await store.SaveChangesAsync(token);
            return ToAlertSummary(alert);
        }, ct: ct);
    }

    /// <summary>Records a User sign-in outcome by email and raises a repeated-failure alert when thresholds are met (FR-1-12, FR-1-13).</summary>
    public async Task RecordLoginOutcomeAsync(
        string email,
        bool success,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct = default)
    {
        var normalized = email?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(normalized))
        {
            return;
        }

        var account = await store.FindAccountByEmailAsync(normalized, ct);
        if (account is null || account.Role != AccountRole.User)
        {
            return;
        }

        await AppendVerifiedUserActivityAsync(
            account.Id,
            success ? UserActivityEvents.LoginSuccess : UserActivityEvents.LoginFailure,
            "authentication",
            deviceLabel,
            ipAddress,
            ct);
        if (!success)
        {
            await RecordSecurityAnomalyAsync(account.Id, ModAlertCodes.RepeatedLoginFailure, clock.GetUtcNow(), ct);
        }
    }

    /// <summary>Records an HTTP 429 rejection for a User and raises a rate-limit alert when thresholds are met (FR-1-13).</summary>
    public async Task RecordRateLimitRejectionAsync(
        Guid userId,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct = default)
    {
        var account = await store.FindAccountByIdAsync(userId, ct);
        if (account is null || account.Role != AccountRole.User || account.Locked)
        {
            return;
        }

        await AppendVerifiedUserActivityAsync(
            userId, UserActivityEvents.RateLimited, "security", deviceLabel, ipAddress, ct);
        await RecordSecurityAnomalyAsync(userId, ModAlertCodes.RateLimitExceeded, clock.GetUtcNow(), ct);
    }

    private static ModAlertSummary ToAlertSummary(ModAlert a) => new(
        a.Id, a.AccountId, a.Kind, a.Count, a.FirstSeenAt, a.LastSeenAt,
        a.Status, a.ResolvedByModId, a.ResolutionReason, a.ResolvedAt);
}
