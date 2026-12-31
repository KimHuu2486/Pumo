// Purpose: Manage login sessions, device recognition and session revocation for Identity accounts.
using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Notifications;
using Pumo.Shared.Validation;

namespace Pumo.Identity;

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

    /// <summary>Authenticates a verified Zalo account and creates a revocable session with atomic device metadata.</summary>
    public Task<SessionSummary?> LoginZaloAsync(
        string subject,
        string? displayName,
        string deviceId,
        CancellationToken ct,
        string? deviceLabel = null)
    {
        subject = subject.Trim();
        if (string.IsNullOrEmpty(subject))
        {
            return Task.FromResult<SessionSummary?>(null);
        }

        return unitOfWork.ExecuteInTransactionAsync<SessionSummary?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync($"zalo:{subject}", AdvisoryLockNamespaces.IdentityLookup, token);
            var account = await store.FindByZaloSubjectAsync(subject, token);
            if (account is null)
            {
                var accountId = Guid.NewGuid();
                account = new Account
                {
                    Id = accountId,
                    Email = ZaloSyntheticEmail.ForAccount(accountId),
                    Name = InputRules.Name.Validate(displayName).IsValid ? displayName!.Trim() : "Người dùng Zalo",
                    ZaloSubject = subject
                };
                await store.AddAccountAsync(account, token);
            }

            if (account.Role != AccountRole.User || account.Locked) return null;
            var device = await ResolveDeviceAsync(account.Id, deviceId, token);
            return await IssueSessionAsync(account, device, deviceLabel, token);
        }, ct: ct);
    }

    /// <summary>Authenticates a verified Telegram account and creates a revocable session with atomic device metadata.</summary>
    public Task<SessionSummary?> LoginTelegramAsync(
        string subject,
        string? displayName,
        string deviceId,
        CancellationToken ct,
        string? deviceLabel = null)
    {
        subject = subject.Trim();
        if (string.IsNullOrEmpty(subject))
        {
            return Task.FromResult<SessionSummary?>(null);
        }

        return unitOfWork.ExecuteInTransactionAsync<SessionSummary?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync($"telegram:{subject}", AdvisoryLockNamespaces.IdentityLookup, token);
            var account = await store.FindByTelegramSubjectAsync(subject, token);
            if (account is null)
            {
                var accountId = Guid.NewGuid();
                account = new Account
                {
                    Id = accountId,
                    Email = TelegramSyntheticEmail.ForAccount(accountId),
                    Name = InputRules.Name.Validate(displayName).IsValid ? displayName!.Trim() : "Người dùng Telegram",
                    TelegramSubject = subject
                };
                await store.AddAccountAsync(account, token);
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
