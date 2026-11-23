// Purpose: Model Identity domain entities, roles, OTP challenges, sessions and domain rule exceptions.
using Pumo.BuildingBlocks;

namespace Pumo.Identity;

/// <summary>Domain exception thrown when an Identity business rule or credential check fails.</summary>
public sealed class IdentityRuleException(string message) : DomainRuleException(message);

/// <summary>Supported authorization roles in Pumo.</summary>
public enum AccountRole
{
    User,
    Mod
}

/// <summary>Canonical role string conversions shared between domain, persistence and JWT claims.</summary>
public static class AccountRoleCodes
{
    public const string UserCode = "User";
    public const string ModCode = "Mod";

    public static string Format(AccountRole role) => role switch
    {
        AccountRole.User => UserCode,
        AccountRole.Mod => ModCode,
        _ => throw new ArgumentOutOfRangeException(nameof(role), role, null)
    };

    public static AccountRole? FromCode(string? code) => code switch
    {
        UserCode => AccountRole.User,
        ModCode => AccountRole.Mod,
        _ => null
    };

    public static AccountRole Parse(string code) =>
        FromCode(code) ?? throw new ArgumentOutOfRangeException(nameof(code), code, "Unknown account role.");
}

/// <summary>Aggregate root representing a registered Pumo user or moderator account.</summary>
public sealed class Account
{
    public Guid Id { get; set; }
    public string Email { get; set; } = "";
    public string Name { get; set; } = "";
    public string? GoogleSubject { get; set; }
    public string PasswordHash { get; set; } = "";
    public AccountRole Role { get; private set; } = AccountRole.User;
    public bool Locked { get; private set; }

    /// <summary>Creates an active Moderator account aggregate.</summary>
    public static Account CreateModerator(Guid id, string email, string name, string passwordHash) =>
        new()
        {
            Id = id,
            Email = email,
            Name = name,
            PasswordHash = passwordHash,
            Role = AccountRole.Mod
        };

    /// <summary>Applies a moderator lock/unlock decision to a User account.</summary>
    public bool SetLock(bool locked)
    {
        if (Role != AccountRole.User)
        {
            throw new IdentityRuleException("Chỉ áp dụng với tài khoản người dùng.");
        }

        if (Locked == locked)
        {
            return false;
        }

        Locked = locked;
        return true;
    }
}

/// <summary>Authenticated session record supporting per-session or all-device revocation.</summary>
public sealed class Session
{
    public Guid Id { get; set; }
    public Guid AccountId { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
}

/// <summary>One-time verification challenge for account registration or password recovery.</summary>
public sealed class Otp
{
    public Guid Id { get; set; }
    public string Email { get; set; } = "";
    public string Purpose { get; set; } = "";
    public string CodeHash { get; set; } = "";
    public string? PendingPasswordHash { get; set; }
    public string? PendingName { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public int Attempts { get; private set; }
    public bool Consumed { get; private set; }

    public bool IsUsableAt(DateTimeOffset now) => !Consumed && ExpiresAt > now;

    public void RecordFailedAttempt()
    {
        if (!Consumed)
        {
            Consumed = ++Attempts >= 3;
        }
    }

    public void Consume()
    {
        Consumed = true;
        PendingPasswordHash = null;
    }
}

/// <summary>Hashed browser/device fingerprint used to detect sign-ins from unrecognized browsers.</summary>
public sealed class KnownDevice
{
    public Guid Id { get; set; }
    public Guid AccountId { get; set; }
    public string DeviceHash { get; set; } = "";
    public DateTimeOffset FirstSeenAt { get; set; }
    public DateTimeOffset LastSeenAt { get; set; }
}

/// <summary>Immutable moderation log entry recording account lock/unlock actions.</summary>
public sealed class ModAction
{
    public Guid Id { get; set; }
    public Guid ModId { get; set; }
    public Guid UserId { get; set; }
    public bool Locked { get; set; }
    public string Reason { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
}
