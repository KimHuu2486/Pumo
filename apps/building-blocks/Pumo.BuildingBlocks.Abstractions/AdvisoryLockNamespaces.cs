// Purpose: Centralize PostgreSQL advisory lock namespace seeds shared across bounded contexts, workers and startup DDL.
namespace Pumo.BuildingBlocks;

/// <summary>Canonical advisory lock namespace identifiers passed to PostgreSQL <c>hashtextextended</c> locks.</summary>
public static class AdvisoryLockNamespaces
{
    /// <summary>Per-owner financial state lock shared across Ledger, Planning, Recurring, Notifications and Pumi.</summary>
    public const int Owner = 0;

    /// <summary>Per-email lock serializing Identity registration, login, OTP, password and moderation flows.</summary>
    public const int Email = 11;

    /// <summary>Per-external-subject lock serializing OAuth/OIDC identity lookups (such as Google subjects).</summary>
    public const int IdentityLookup = 12;

    /// <summary>Per-provider-account lock serializing external bank account linking across users.</summary>
    public const int ProviderAccount = 13;

    /// <summary>Per-user bank OAuth connection lock serializing token refresh and webhook registration.</summary>
    public const int BankConnection = 14;

    /// <summary>Per-user notification lock serializing deduplicated notification publication and preferences.</summary>
    public const int Notification = 23;

    /// <summary>Per-user-and-kind lock serializing security alert coalescing for the Mod Portal.</summary>
    public const int ModAlert = 24;

    /// <summary>Session-level worker leader lock seed ensuring one replica runs each background sweep.</summary>
    public const int WorkerLeader = 91;

    /// <summary>Session-level startup migration lock seed serializing rolling-deploy EF Core DDL migrations.</summary>
    public const int StartupMigration = 97;
}
