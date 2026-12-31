// Purpose: Model Identity domain entities, roles, OTP challenges, sessions and domain rule exceptions.
using System.Security.Cryptography;
using System.Text;
using Pumo.BuildingBlocks;

namespace Pumo.Identity;

/// <summary>Domain exception thrown when an Identity business rule or credential check fails.</summary>
public sealed class IdentityRuleException(string message) : DomainRuleException(message);

/// <summary>Domain exception thrown when an uploaded avatar exceeds the maximum allowed byte size.</summary>
public sealed class AvatarTooLargeException(string message) : DomainRuleException(message);

/// <summary>Domain exception thrown when uploaded avatar bytes do not match a supported image signature.</summary>
public sealed class AvatarFormatException(string message) : DomainRuleException(message);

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

/// <summary>Temporary password lockout shared by an account and its individual known devices.</summary>
public abstract class LoginLockout
{
    /// <summary>Consecutive failures required to start a lockout.</summary>
    public const int MaxFailedLoginAttempts = 5;
    /// <summary>How long a temporary lockout lasts.</summary>
    public static readonly TimeSpan LockoutDuration = TimeSpan.FromMinutes(15);

    /// <summary>Consecutive wrong passwords for this account or device.</summary>
    public int FailedLoginAttempts { get; private set; }
    /// <summary>End of the last temporary lockout, if any.</summary>
    public DateTimeOffset? LockoutUntil { get; private set; }

    /// <summary>Returns whether temporary brute-force lockout is active at the supplied timestamp.</summary>
    public bool IsLockedOutAt(DateTimeOffset now) => LockoutUntil.HasValue && LockoutUntil.Value > now;

    /// <summary>Records one failed password attempt and activates temporary lockout after reaching the threshold.</summary>
    public virtual bool RecordFailedLogin(DateTimeOffset now)
    {
        if (IsLockedOutAt(now))
        {
            return false;
        }

        if (LockoutUntil.HasValue && LockoutUntil.Value <= now)
        {
            ClearLoginFailures();
        }

        FailedLoginAttempts++;
        if (FailedLoginAttempts >= MaxFailedLoginAttempts)
        {
            LockoutUntil = now.Add(LockoutDuration);
            return true;
        }

        return false;
    }

    /// <summary>Resets consecutive failed login counters and clears any temporary lockout.</summary>
    public void ClearLoginFailures()
    {
        FailedLoginAttempts = 0;
        LockoutUntil = null;
    }
}

/// <summary>Aggregate root representing a registered Pumo user or moderator account.</summary>
public sealed class Account : LoginLockout
{
    public Guid Id { get; set; }
    public string Email { get; set; } = "";
    public string Name { get; set; } = "";
    public string? GoogleSubject { get; set; }
    public string? ZaloSubject { get; set; }
    public string? TelegramSubject { get; set; }
    public string PasswordHash { get; set; } = "";
    public AccountRole Role { get; private set; } = AccountRole.User;
    public bool Locked { get; private set; }

    /// <summary>Moderators rely on IP rate limiting and cannot be locked out by password guesses.</summary>
    public override bool RecordFailedLogin(DateTimeOffset now) =>
        Role != AccountRole.Mod && base.RecordFailedLogin(now);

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
        if (!locked)
        {
            ClearLoginFailures();
        }

        return true;
    }
}

/// <summary>Authenticated session record supporting per-session or all-device revocation.</summary>
public sealed class Session
{
    public Guid Id { get; set; }
    public Guid AccountId { get; set; }
    public string DeviceLabel { get; set; } = "Trình duyệt Web";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
}

/// <summary>One-time verification challenge for account registration or password recovery.</summary>
public sealed class Otp
{
    public Guid Id { get; set; }
    public string Email { get; set; } = "";
    public string Purpose { get; set; } = "";
    /// <summary>Email-scoped hash of the registration request's client IP partition.</summary>
    public string? ClientKeyHash { get; set; }
    /// <summary>Email-scoped browser binding, absent for recovery and legacy clients.</summary>
    public string? DeviceHash { get; set; }
    public string CodeHash { get; set; } = "";
    public string? PendingPasswordHash { get; set; }
    public string? PendingName { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public int Attempts { get; private set; }
    public bool Consumed { get; private set; }

    public bool DeliveryPending { get; set; }

    public bool IsUsableAt(DateTimeOffset now) =>
        !Consumed && !DeliveryPending && ExpiresAt > now;

    public void RecordFailedAttempt()
    {
        if (!Consumed && ++Attempts >= 3)
        {
            Consume();
        }
    }

    public void Consume()
    {
        Consumed = true;
        PendingPasswordHash = null;
        PendingName = null;
    }
}

/// <summary>Hashed browser/device fingerprint used to detect sign-ins from unrecognized browsers.</summary>
public sealed class KnownDevice : LoginLockout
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

/// <summary>Binary avatar image owned by one account with content type and update timestamp.</summary>
public sealed class AccountAvatar
{
    public const int MaxBytes = 131_072;
    public const int MaxDimension = 1024;

    public Guid AccountId { get; set; }
    public string ContentType { get; set; } = "";
    public byte[] Image { get; set; } = [];
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>Generates and identifies non-routable placeholder emails for Zalo-only accounts that have no email claim.</summary>
public static class ZaloSyntheticEmail
{
    public const string DomainSuffix = "@zalo.pumo.invalid";

    /// <summary>Computes a deterministic non-routable email placeholder scoped to a Zalo user subject.</summary>
    public static string ForSubject(string subject)
    {
        var hash = Convert.ToHexStringLower(
            SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.zalo.email.v1:{subject}")));
        return $"zalo-{hash[..16]}{DomainSuffix}";
    }

    /// <summary>Computes a unique non-routable email placeholder scoped to the local account id, stable across unlink and relogin.</summary>
    public static string ForAccount(Guid accountId) => $"zalo-{accountId:N}{DomainSuffix}";

    /// <summary>Returns true when an email address is a synthetic placeholder created for a Zalo-only account.</summary>
    public static bool IsSynthetic(string? email) =>
        !string.IsNullOrWhiteSpace(email) &&
        email.Trim().EndsWith(DomainSuffix, StringComparison.OrdinalIgnoreCase);
}

/// <summary>Generates and identifies non-routable placeholder emails for Telegram-only accounts that have no email claim.</summary>
public static class TelegramSyntheticEmail
{
    public const string DomainSuffix = "@telegram.pumo.invalid";

    /// <summary>Computes a deterministic non-routable email placeholder scoped to a Telegram user ID.</summary>
    public static string ForSubject(string subject)
    {
        var hash = Convert.ToHexStringLower(
            SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.telegram.email.v1:{subject}")));
        return $"tg-{hash[..16]}{DomainSuffix}";
    }

    /// <summary>Computes a unique non-routable email placeholder scoped to the local account id, stable across unlink and relogin.</summary>
    public static string ForAccount(Guid accountId) => $"tg-{accountId:N}{DomainSuffix}";

    /// <summary>Returns true when an email address is a synthetic placeholder created for a Telegram-only account.</summary>
    public static bool IsSynthetic(string? email) =>
        !string.IsNullOrWhiteSpace(email) &&
        email.Trim().EndsWith(DomainSuffix, StringComparison.OrdinalIgnoreCase);
}
