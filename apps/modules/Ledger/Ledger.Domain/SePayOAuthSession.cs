// Purpose: Persist one-time OAuth state and its Pumo-side S256 proof without storing the verifier.
namespace Pumo.Ledger;

/// <summary>Durable, expiring OAuth nonce bound to an owner and a SHA-256 verifier challenge.</summary>
public sealed class SePayOAuthSession
{
    /// <summary>Gets or sets the SHA-256 digest of the signed state containing the random nonce.</summary>
    public string StateHash { get; set; } = "";
    /// <summary>Gets or sets the account that started this authorization.</summary>
    public Guid UserId { get; set; }
    /// <summary>Gets or sets the base64url S256 challenge; the verifier stays with the caller.</summary>
    public string CodeChallenge { get; set; } = "";
    /// <summary>Gets or sets the absolute expiry of this authorization attempt.</summary>
    public DateTimeOffset ExpiresAt { get; set; }
}
