// Purpose: Define Identity persistence, hashing and external OAuth ports shared across Identity services.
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

/// <summary>Verified Zalo Social API identity claims resolved by Infrastructure.</summary>
public sealed record ZaloIdentityPayload(string Subject, string? Name);

/// <summary>Outbound port handling Zalo OAuth v4 (+ PKCE) authorization URLs and code exchanges.</summary>
public interface IZaloAuthClient
{
    /// <summary>Indicates whether Zalo OAuth App ID and Secret are configured.</summary>
    bool IsConfigured { get; }

    /// <summary>Builds the Zalo OAuth v4 permission URL with PKCE challenge and signed state.</summary>
    string BuildAuthorizeUrl(string redirectUri, string codeChallenge, string state);

    /// <summary>Exchanges an authorization code and PKCE verifier for the Zalo user profile, returning null when rejected.</summary>
    Task<ZaloIdentityPayload?> ExchangeCodeAsync(string code, string codeVerifier, CancellationToken ct = default);
}

/// <summary>Signed payload emitted by Telegram Login Widget / OAuth popup for server-side HMAC verification.</summary>
public sealed record TelegramAuthPayload(
    long Id,
    string? FirstName,
    string? LastName,
    string? Username,
    string? PhotoUrl,
    long AuthDate,
    string Hash);

/// <summary>Verified Telegram user identity claims after HMAC-SHA256 signature and freshness checks.</summary>
public sealed record TelegramIdentityPayload(string Subject, string? Name);

/// <summary>Port verifying Telegram Login Widget signatures using the bot token SHA-256 derived HMAC key.</summary>
public interface ITelegramAuthVerifier
{
    /// <summary>True when a valid Telegram bot token is configured for signature verification.</summary>
    bool IsConfigured { get; }

    /// <summary>Public numeric bot ID prefix parsed from the bot token (safe to expose to clients).</summary>
    string? BotId { get; }

    /// <summary>Optional public bot username (without leading @).</summary>
    string? BotUsername { get; }

    /// <summary>Validates Telegram HMAC-SHA256 signature and auth_date freshness, returning null on rejection.</summary>
    TelegramIdentityPayload? Verify(TelegramAuthPayload payload, DateTimeOffset now);
}

/// <summary>Persistence port for Identity aggregates, sessions, OTP challenges and moderation logs.</summary>
public interface IIdentityStore
{
    Task<Account?> FindByGoogleSubjectAsync(string subject, CancellationToken ct);
    Task<Account?> FindByZaloSubjectAsync(string subject, CancellationToken ct);
    Task<Account?> FindByTelegramSubjectAsync(string subject, CancellationToken ct);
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

    /// <summary>Reads only the advisory-lock key parts of an alert without tracking the entity.</summary>
    Task<(Guid AccountId, string Kind)?> FindAlertLockKeyAsync(Guid id, CancellationToken ct);
    Task AddAlertAsync(ModAlert alert, CancellationToken ct);
    Task<List<ModAlertSummary>> ListAlertsAsync(string? status, CancellationToken ct);

    Task<AccountAvatar?> FindAvatarAsync(Guid accountId, CancellationToken ct);
    Task<DateTimeOffset?> FindAvatarStampAsync(Guid accountId, CancellationToken ct);
    Task UpsertAvatarAsync(AccountAvatar avatar, CancellationToken ct);
    Task<bool> DeleteAvatarAsync(Guid accountId, CancellationToken ct);

    Task SaveChangesAsync(CancellationToken ct);
}
