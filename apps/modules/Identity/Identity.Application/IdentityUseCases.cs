// Purpose: Define Identity ports and implement authentication, verification, profile and moderation use cases.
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
    string Hash(string scope, string secret);
    bool Verify(string scope, string hashedSecret, string candidate);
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
    Task<bool> EmailExistsAsync(string email, CancellationToken ct);
    Task AddAccountAsync(Account account, CancellationToken ct);

    Task<int> CountChallengesSinceAsync(string email, DateTimeOffset since, CancellationToken ct);
    Task InvalidateActiveChallengesAsync(string email, string purpose, CancellationToken ct);
    Task<Otp?> FindLatestActiveChallengeAsync(string email, string purpose, CancellationToken ct);
    Task AddChallengeAsync(Otp challenge, CancellationToken ct);
    Task RemoveChallengeAsync(Guid challengeId, CancellationToken ct);

    Task<KnownDevice?> FindKnownDeviceAsync(Guid accountId, string deviceHash, CancellationToken ct);
    Task<bool> HasAnyKnownDeviceAsync(Guid accountId, CancellationToken ct);
    Task AddKnownDeviceAsync(KnownDevice device, CancellationToken ct);

    Task AddSessionAsync(Session session, CancellationToken ct);
    Task<List<Session>> ListActiveSessionsAsync(Guid accountId, DateTimeOffset now, CancellationToken ct);
    Task<bool> IsSessionActiveAsync(Guid accountId, Guid sessionId, AccountRole expectedRole, DateTimeOffset now, CancellationToken ct);
    Task<int> RevokeSessionsAsync(Guid accountId, Guid? sessionId, DateTimeOffset revokedAt, CancellationToken ct);
    Task UpdateSessionMetadataAsync(Guid accountId, Guid sessionId, string deviceLabel, DateTimeOffset createdAt, CancellationToken ct);
    Task<int> RevokeOtherSessionsAsync(Guid accountId, Guid keepSessionId, DateTimeOffset revokedAt, CancellationToken ct);

    Task<List<AccountSummary>> SearchUsersAsync(string normalizedQuery, CancellationToken ct);
    Task AddModActionAsync(ModAction action, CancellationToken ct);
    Task<List<ModerationEntry>> ListModHistoryAsync(CancellationToken ct);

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
    private const int EmailLockNamespace = 11;

    /// <summary>Validates credentials and creates a revocable session.</summary>
    public Task<SessionSummary?> LoginAsync(
        string email,
        string password,
        bool moderator,
        CancellationToken ct = default,
        string? deviceId = null)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.SessionService.LoginAsync");

    /// <summary>Authenticates or provisions a User account via a verified Google ID token.</summary>
    public Task<SessionSummary?> LoginGoogleAsync(
        string subject,
        string email,
        string? displayName,
        bool authoritativeEmail,
        string deviceId,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.SessionService.LoginGoogleAsync");

    /// <summary>Checks whether a signed JWT refers to an active, unlocked session matching the role.</summary>
    public async Task<bool> IsActiveAsync(Guid accountId, Guid sessionId, string role, CancellationToken ct = default)
    {
        if (AccountRoleCodes.FromCode(role) is not { } expectedRole)
        {
            return false;
        }

        return await store.IsSessionActiveAsync(accountId, sessionId, expectedRole, clock.GetUtcNow(), ct);
    }

    /// <summary>Lists active non-revoked sessions owned by the caller.</summary>
    public Task<IReadOnlyList<ActiveSessionSummary>> ListActiveAsync(
        Guid accountId,
        Guid currentSessionId,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.SessionService.ListActiveAsync");

    /// <summary>Revokes a single session or all active sessions owned by the account.</summary>
    public Task<int> RevokeAsync(Guid accountId, Guid? sessionId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Identity.SessionService.RevokeAsync");

    /// <summary>Records human-readable device metadata and creation timestamp for a newly issued session.</summary>
    public Task RecordSessionDeviceAsync(Guid accountId, Guid sessionId, string deviceLabel, CancellationToken ct = default) =>
        store.UpdateSessionMetadataAsync(accountId, sessionId, deviceLabel, clock.GetUtcNow(), ct);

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
    private const int EmailLockNamespace = 11;

    /// <summary>Issues a 6-digit OTP verification challenge subject to rate limits.</summary>
    public Task<VerificationCode?> RequestCodeAsync(
        string email,
        string? name,
        string? password,
        bool reset,
        CancellationToken ct = default,
        Func<VerificationCode, CancellationToken, Task>? deliver = null)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.VerificationService.RequestCodeAsync");

    /// <summary>Validates an OTP code and completes registration or password reset atomically.</summary>
    public Task<AccountSummary> ConfirmCodeAsync(
        string email,
        string code,
        string? newPassword,
        bool reset,
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.VerificationService.ConfirmCodeAsync");

    private static string NormalizeEmail(string email)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.VerificationService.NormalizeEmail");

    internal static AccountSummary ToSummary(Account account) =>
        throw new NotImplementedException("TODO: Pumo.Identity.VerificationService.ToSummary");
}

/// <summary>Application service managing user profile updates and authenticated password changes.</summary>
public sealed class AccountService(
    IUnitOfWork unitOfWork,
    IIdentityStore store,
    INotificationPublisher notifications,
    IPasswordHasherPort hasher,
    SessionService sessions)
{
    private const int EmailLockNamespace = 11;

    /// <summary>Returns the caller's profile and optionally updates the display name.</summary>
    public Task<AccountSummary> ProfileAsync(Guid id, string? name, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.AccountService.ProfileAsync");

    /// <summary>Verifies the current password, updates it and revokes all sessions atomically.</summary>
    public Task ChangePasswordAsync(Guid id, string previous, string replacement, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.AccountService.ChangePasswordAsync");
}

/// <summary>Application service managing Mod Portal user search, account lock/unlock and audit logs.</summary>
public sealed class ModerationService(
    IUnitOfWork unitOfWork,
    IIdentityStore store,
    TimeProvider clock,
    SessionService sessions,
    IPasswordHasherPort hasher)
{
    private const int EmailLockNamespace = 11;

    /// <summary>Idempotently provisions a bootstrap Moderator account when none exists for the configured email.</summary>
    public Task<AccountSummary?> EnsureBootstrapModeratorAsync(
        string email,
        string password,
        string name = "Quản trị viên Pumo",
        CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.ModerationService.EnsureBootstrapModeratorAsync");

    public Task<List<AccountSummary>> SearchAsync(string? query, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Identity.ModerationService.SearchAsync");

    public Task<AccountSummary> SetLockAsync(Guid modId, Guid userId, bool locked, string reason, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Identity.ModerationService.SetLockAsync");

    public Task<List<ModerationEntry>> ModHistoryAsync(CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Identity.ModerationService.ModHistoryAsync");
}
