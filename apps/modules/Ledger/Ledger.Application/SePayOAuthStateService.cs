// Purpose: Sign/verify SePay OAuth 2.0 state parameters and validate allowed callback redirect URIs.
using System.Globalization;
using System.Security.Cryptography;
using Pumo.Shared;

namespace Pumo.Ledger;

/// <summary>Application service encapsulating SePay OAuth redirect allowlist validation and HMAC-signed state tokens.</summary>
public sealed class SePayOAuthStateService
{
    private static readonly TimeSpan StateLifetime = TimeSpan.FromMinutes(10);
    private readonly OAuthStateSigner _signer;
    private readonly HashSet<string> _allowedOrigins;
    private readonly HashSet<string> _explicitUris;
    private readonly bool _isDevelopment;

    /// <summary>Initializes OAuth state signing material and normalized redirect URI allowlists.</summary>
    public SePayOAuthStateService(
        string stateSigningKey,
        string? publicWebhookBaseUrl,
        IReadOnlyCollection<string>? allowedRedirectOrigins = null,
        IReadOnlyCollection<string>? allowedRedirectUris = null,
        bool isDevelopment = false)
    {
        _ = publicWebhookBaseUrl;
        _signer = new OAuthStateSigner("pumo.sepay.oauth.state.v1", stateSigningKey);
        _allowedOrigins = OAuthStateSigner.NormalizeOrigins(allowedRedirectOrigins);
        _explicitUris = OAuthStateSigner.NormalizeExplicitUris(allowedRedirectUris);
        _isDevelopment = isDevelopment;
    }

    /// <summary>Validates that a SePay OAuth redirect URI matches the configured allowlist or throws a domain error.</summary>
    public string ValidateRedirectUri(string? redirectUri)
    {
        if (string.IsNullOrWhiteSpace(redirectUri) ||
            !Uri.TryCreate(redirectUri.Trim(), UriKind.Absolute, out var uri) ||
            !string.IsNullOrEmpty(uri.UserInfo) ||
            !string.IsNullOrEmpty(uri.Query) ||
            !string.IsNullOrEmpty(uri.Fragment))
        {
            throw new LedgerRuleException("Redirect URI SePay không hợp lệ.");
        }

        var schemeAllowed = _isDevelopment
            ? uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps
            : uri.Scheme == Uri.UriSchemeHttps;
        if (!schemeAllowed)
        {
            throw new LedgerRuleException("Redirect URI SePay không hợp lệ.");
        }

        if (_explicitUris.Contains(uri.AbsoluteUri))
        {
            return uri.AbsoluteUri;
        }

        var origin = uri.GetLeftPart(UriPartial.Authority);
        var isWebCallbackPath =
            new[] { "/sepay-callback.html", "/sepay-callback", "/Pumo/sepay-callback.html", "/Pumo/sepay-callback" }
                .Contains(uri.AbsolutePath, StringComparer.OrdinalIgnoreCase);
        if (isWebCallbackPath &&
            (_allowedOrigins.Contains(origin) || (_isDevelopment && NetworkOriginRules.IsLoopbackOrPrivateLan(uri))))
        {
            return uri.AbsoluteUri;
        }

        throw new LedgerRuleException("Redirect URI SePay không được phép.");
    }

    /// <summary>Creates an HMAC-SHA256 signed OAuth state token bound to the owner, expiry and redirect URI.</summary>
    public string BuildState(Guid ownerId, string redirectUri, DateTimeOffset now)
    {
        var expiresUnix = now.Add(StateLifetime).ToUnixTimeSeconds();
        var nonce = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(12));
        var redirectHash = OAuthStateSigner.HashRedirectUri(redirectUri);
        return _signer.SignPayload($"{ownerId:N}|{expiresUnix}|{nonce}|{redirectHash}");
    }

    /// <summary>Verifies an OAuth state token for the expected owner and redirect URI, throwing on tamper or expiry.</summary>
    public void VerifyStateOrThrow(string? state, Guid expectedOwnerId, string expectedRedirectUri, DateTimeOffset now)
    {
        if (!VerifyState(state, expectedOwnerId, expectedRedirectUri, now))
        {
            throw new LedgerRuleException("Phiên xác thực SePay không hợp lệ hoặc đã hết hạn. Vui lòng thử kết nối lại.");
        }
    }

    /// <summary>Returns whether a signed OAuth state token is valid for the expected owner, redirect URI and timestamp.</summary>
    public bool VerifyState(string? state, Guid expectedOwnerId, string expectedRedirectUri, DateTimeOffset now)
    {
        if (!_signer.TryVerifyPayload(state, out var payload))
        {
            return false;
        }

        var parts = payload.Split('|');
        if (parts.Length != 4 ||
            !Guid.TryParseExact(parts[0], "N", out var ownerId) ||
            ownerId != expectedOwnerId ||
            !long.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out var expiresUnix) ||
            now.ToUnixTimeSeconds() > expiresUnix)
        {
            return false;
        }

        return string.Equals(parts[3], OAuthStateSigner.HashRedirectUri(expectedRedirectUri), StringComparison.Ordinal);
    }
}
