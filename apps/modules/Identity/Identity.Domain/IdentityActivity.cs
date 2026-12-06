// Purpose: Persisted user activity log and security alert entities for the Mod Portal (FR-1-12, FR-1-13).
namespace Pumo.Identity;

/// <summary>Allowed activity event kinds. Business events carry only a module category, never financial payloads.</summary>
public static class UserActivityEvents
{
    public const string LoginSuccess = "login-success";
    public const string LoginFailure = "login-failure";
    public const string Logout = "logout";
    public const string PasswordChange = "password-change";
    public const string PasswordReset = "password-reset";
    public const string ProfileUpdate = "profile-update";
    public const string Business = "business";
    public const string RateLimited = "rate-limited";

    public static readonly string[] All =
        [LoginSuccess, LoginFailure, Logout, PasswordChange, PasswordReset, ProfileUpdate, Business, RateLimited];
}

/// <summary>Allowed security alert kinds and statuses.</summary>
public static class ModAlertCodes
{
    public const string RepeatedLoginFailure = "repeated-login-failure";
    public const string RateLimitExceeded = "rate-limit-exceeded";
    public const string Pending = "pending";
    public const string Locked = "locked";
    public const string Dismissed = "dismissed";
}

/// <summary>Append-only, financial-data-free activity record of one user account.</summary>
public sealed class UserActivity
{
    public Guid Id { get; set; }
    public Guid AccountId { get; set; }
    public string Event { get; set; } = "";
    public string Category { get; set; } = "";
    public DateTimeOffset OccurredAt { get; set; }
    public string DeviceLabel { get; set; } = "";
    public string IpAddress { get; set; } = "";
}

/// <summary>Security anomaly alert coalesced per account and kind while pending.</summary>
public sealed class ModAlert
{
    public Guid Id { get; set; }
    public Guid AccountId { get; set; }
    public string Kind { get; set; } = "";
    public int Count { get; set; }
    public DateTimeOffset FirstSeenAt { get; set; }
    public DateTimeOffset LastSeenAt { get; set; }
    public string Status { get; set; } = ModAlertCodes.Pending;
    public Guid? ResolvedByModId { get; set; }
    public string? ResolutionReason { get; set; }
    public DateTimeOffset? ResolvedAt { get; set; }
}

/// <summary>Allowed activity categories. Business events carry only a module category.</summary>
public static class UserActivityCategories
{
    public static readonly string[] Business =
        ["wallet", "transaction", "planning", "schedule", "notification", "pumi"];
    public static readonly string[] NonBusiness = ["authentication", "profile", "security"];
}
