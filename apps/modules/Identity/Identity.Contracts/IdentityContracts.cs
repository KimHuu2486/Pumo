// Purpose: Define public DTOs and read contracts exposed by the Identity bounded context.
namespace Pumo.Identity;

/// <summary>Public projection of an account profile and moderation status.</summary>
public sealed record AccountSummary(
    Guid Id,
    string Email,
    string Name,
    string Role,
    bool Locked,
    bool Google = false,
    bool HasPassword = true,
    DateTimeOffset? AvatarUpdatedAt = null,
    bool Zalo = false,
    bool Telegram = false);

/// <summary>Public projection of an active authenticated session.</summary>
public sealed record SessionSummary(Guid Id, Guid AccountId, string Role, DateTimeOffset ExpiresAt);

/// <summary>Public projection of an active session owned by the caller.</summary>
public sealed record ActiveSessionSummary(
    Guid Id,
    string DeviceLabel,
    DateTimeOffset CreatedAt,
    DateTimeOffset ExpiresAt,
    bool IsCurrent);

/// <summary>Generated verification code returned for OTP delivery.</summary>
public sealed record VerificationCode(string Email, string Code)
{
    /// <summary>Use the email-link message instead of registration instructions.</summary>
    public bool IsEmailLink { get; init; }
}

/// <summary>Immutable audit record of a moderator lock/unlock decision.</summary>
public sealed record ModerationEntry(
    Guid ModId,
    Guid UserId,
    bool Locked,
    string Reason,
    DateTimeOffset CreatedAt,
    string? ModName = null,
    string? ModEmail = null,
    string? UserName = null,
    string? UserEmail = null);

/// <summary>Sanitized, financial-data-free user activity log entry exposed to Moderators (FR-1-12 / U109).</summary>
public sealed record UserActivityEntry(
    Guid Id,
    Guid AccountId,
    string Event,
    string Category,
    DateTimeOffset OccurredAt,
    string Device,
    string IpAddress,
    string? AccountName = null,
    string? AccountEmail = null);

/// <summary>Security anomaly alert aggregated for Moderator triage without financial payloads (FR-1-13 / U110).</summary>
public sealed record ModAlertSummary(
    Guid Id,
    Guid AccountId,
    string Kind,
    int Count,
    DateTimeOffset FirstSeenAt,
    DateTimeOffset LastSeenAt,
    string Status,
    Guid? ResolvedByModId = null,
    string? ResolutionReason = null,
    DateTimeOffset? ResolvedAt = null,
    string? AccountName = null,
    string? AccountEmail = null,
    bool? AccountLocked = null);

/// <summary>Cross-module port allowing business modules to record sanitized category-only activity events (FR-1-12).</summary>
public interface IUserActivityRecorder
{
    /// <summary>Records a non-financial business operation category for the user without amounts, notes or prompts.</summary>
    Task RecordBusinessCategoryAsync(
        Guid userId,
        string category,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct = default);
}

/// <summary>Cross-module directory lookup for resolving account recipient metadata without exposing Identity persistence.</summary>
public interface IIdentityDirectory
{
    /// <summary>Returns the registered email address for an existing account, or null if not found.</summary>
    Task<string?> FindEmailAsync(Guid userId, CancellationToken ct = default);
}
