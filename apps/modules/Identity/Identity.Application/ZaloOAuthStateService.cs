// Purpose: Sign/verify Zalo OAuth v4 state parameters, generate PKCE pairs and validate allowed callback redirect URIs.
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Pumo.Shared;

namespace Pumo.Identity;

/// <summary>PKCE code verifier and SHA-256 code challenge generated for one Zalo OAuth v4 handshake.</summary>
public sealed record ZaloPkcePair(string CodeVerifier, string CodeChallenge);

/// <summary>Application service encapsulating Zalo OAuth redirect allowlist validation, PKCE generation and HMAC-signed state tokens.</summary>
public sealed class ZaloOAuthStateService
{
    private const string PkceAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    private const int PkceVerifierLength = 43;
    private static readonly TimeSpan StateLifetime = TimeSpan.FromMinutes(10);
    private static readonly string[] WebCallbackPaths =
        ["/zalo-callback.html", "/zalo-callback", "/Pumo/zalo-callback.html", "/Pumo/zalo-callback"];

    private readonly OAuthStateSigner _signer;
    private readonly HashSet<string> _allowedOrigins;
    private readonly HashSet<string> _explicitUris;
    private readonly bool _isDevelopment;

    /// <summary>Initializes OAuth state signing material and normalized redirect URI allowlists.</summary>
    public ZaloOAuthStateService(
        string stateSigningKey,
        IReadOnlyCollection<string>? allowedRedirectOrigins = null,
        IReadOnlyCollection<string>? allowedRedirectUris = null,
        bool isDevelopment = false)
    {
        _signer = new OAuthStateSigner("pumo.zalo.oauth.state.v1", stateSigningKey);
        _allowedOrigins = OAuthStateSigner.NormalizeOrigins(allowedRedirectOrigins);
        _explicitUris = OAuthStateSigner.NormalizeExplicitUris(allowedRedirectUris);
        _isDevelopment = isDevelopment;
    }

    /// <summary>Validates that a Zalo OAuth redirect URI matches the configured allowlist or throws a domain error.</summary>
    public string ValidateRedirectUri(string? redirectUri)
    {
        if (string.IsNullOrWhiteSpace(redirectUri) ||
            !Uri.TryCreate(redirectUri.Trim(), UriKind.Absolute, out var uri) ||
            !string.IsNullOrEmpty(uri.UserInfo) ||
            !string.IsNullOrEmpty(uri.Query) ||
            !string.IsNullOrEmpty(uri.Fragment))
        {
            throw new IdentityRuleException("Redirect URI Zalo không hợp lệ.");
        }

        var schemeAllowed = _isDevelopment
            ? uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps
            : uri.Scheme == Uri.UriSchemeHttps;
        if (!schemeAllowed)
        {
            throw new IdentityRuleException("Redirect URI Zalo không hợp lệ.");
        }

        if (_explicitUris.Contains(uri.AbsoluteUri))
        {
            return uri.AbsoluteUri;
        }

        var origin = uri.GetLeftPart(UriPartial.Authority);
        if (WebCallbackPaths.Contains(uri.AbsolutePath, StringComparer.OrdinalIgnoreCase) &&
            (_allowedOrigins.Contains(origin) || (_isDevelopment && NetworkOriginRules.IsLoopbackOrPrivateLan(uri))))
        {
            return uri.AbsoluteUri;
        }

        throw new IdentityRuleException("Redirect URI Zalo không được phép.");
    }

    /// <summary>Generates a 43-character alphanumeric PKCE verifier and matching unpadded Base64 SHA-256 challenge.</summary>
    public static ZaloPkcePair GeneratePkcePair()
    {
        for (var attempt = 0; attempt < 64; attempt++)
        {
            var verifier = RandomNumberGenerator.GetString(PkceAlphabet, PkceVerifierLength);
            var challenge = Convert.ToBase64String(SHA256.HashData(Encoding.ASCII.GetBytes(verifier))).TrimEnd('=');
            // Avoiding '+' and '/' keeps the challenge identical under both Zalo's Standard Base64 and RFC 7636 Base64Url.
            if (!challenge.Contains('+') && !challenge.Contains('/'))
            {
                return new ZaloPkcePair(verifier, challenge);
            }
        }

        var fallbackVerifier = RandomNumberGenerator.GetString(PkceAlphabet, PkceVerifierLength);
        var fallbackChallenge = Convert.ToBase64String(SHA256.HashData(Encoding.ASCII.GetBytes(fallbackVerifier))).TrimEnd('=');
        return new ZaloPkcePair(fallbackVerifier, fallbackChallenge);
    }

    /// <summary>Creates an HMAC-SHA256 signed OAuth state token bound to mode, owner, expiry, redirect URI and PKCE verifier.</summary>
    public string BuildState(string mode, Guid ownerId, string redirectUri, string codeVerifier, DateTimeOffset now)
    {
        var expiresUnix = now.Add(StateLifetime).ToUnixTimeSeconds();
        var nonce = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(12));
        var redirectHash = OAuthStateSigner.HashRedirectUri(redirectUri);
        var verifierHash = OAuthStateSigner.Base64UrlEncode(SHA256.HashData(Encoding.ASCII.GetBytes(codeVerifier)));
        return _signer.SignPayload($"{mode}|{ownerId:N}|{expiresUnix}|{nonce}|{redirectHash}|{verifierHash}");
    }

    /// <summary>Verifies an OAuth state token in constant time against expected mode, owner, redirect URI, verifier and clock.</summary>
    public void VerifyState(
        string? state,
        string expectedMode,
        Guid expectedOwnerId,
        string redirectUri,
        string codeVerifier,
        DateTimeOffset now)
    {
        const string invalidMessage = "Phiên xác thực Zalo đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.";
        if (string.IsNullOrWhiteSpace(codeVerifier) || !_signer.TryVerifyPayload(state, out var payload))
        {
            throw new IdentityRuleException(invalidMessage);
        }

        var segments = payload.Split('|');
        if (segments.Length != 6 ||
            !string.Equals(segments[0], expectedMode, StringComparison.Ordinal) ||
            !Guid.TryParseExact(segments[1], "N", out var ownerId) ||
            ownerId != expectedOwnerId ||
            !long.TryParse(segments[2], NumberStyles.Integer, CultureInfo.InvariantCulture, out var expiresUnix) ||
            DateTimeOffset.FromUnixTimeSeconds(expiresUnix) < now)
        {
            throw new IdentityRuleException(invalidMessage);
        }

        var expectedRedirectHash = SHA256.HashData(Encoding.UTF8.GetBytes(redirectUri));
        var expectedVerifierHash = SHA256.HashData(Encoding.ASCII.GetBytes(codeVerifier));
        byte[] suppliedRedirectHash;
        byte[] suppliedVerifierHash;
        try
        {
            suppliedRedirectHash = OAuthStateSigner.Base64UrlDecode(segments[4]);
            suppliedVerifierHash = OAuthStateSigner.Base64UrlDecode(segments[5]);
        }
        catch (FormatException)
        {
            throw new IdentityRuleException(invalidMessage);
        }

        if (!CryptographicOperations.FixedTimeEquals(expectedRedirectHash, suppliedRedirectHash) ||
            !CryptographicOperations.FixedTimeEquals(expectedVerifierHash, suppliedVerifierHash))
        {
            throw new IdentityRuleException(invalidMessage);
        }
    }
}
