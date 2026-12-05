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
    DateTimeOffset? AvatarUpdatedAt = null);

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
public sealed record VerificationCode(string Email, string Code);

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

/// <summary>Cross-module directory lookup for resolving account recipient metadata without exposing Identity persistence.</summary>
public interface IIdentityDirectory
{
    /// <summary>Returns the registered email address for an existing account, or null if not found.</summary>
    Task<string?> FindEmailAsync(Guid userId, CancellationToken ct = default);
}
