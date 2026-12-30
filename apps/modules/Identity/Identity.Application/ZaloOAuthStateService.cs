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

    private readonly byte[] _signingKeyBytes;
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
        _signingKeyBytes = SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.zalo.oauth.state.v1:{stateSigningKey}"));
        _allowedOrigins = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (allowedRedirectOrigins is not null)
        {
            foreach (var rawOrigin in allowedRedirectOrigins)
            {
                if (Uri.TryCreate(rawOrigin?.Trim(), UriKind.Absolute, out var parsedOrigin) &&
                    (parsedOrigin.Scheme == Uri.UriSchemeHttps || parsedOrigin.Scheme == Uri.UriSchemeHttp))
                {
                    _allowedOrigins.Add(parsedOrigin.GetLeftPart(UriPartial.Authority));
                }
            }
        }

        _explicitUris = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (allowedRedirectUris is not null)
        {
            foreach (var rawUri in allowedRedirectUris)
            {
                if (Uri.TryCreate(rawUri?.Trim(), UriKind.Absolute, out var parsedUri) &&
                    (parsedUri.Scheme == Uri.UriSchemeHttps || parsedUri.Scheme == Uri.UriSchemeHttp) &&
                    string.IsNullOrEmpty(parsedUri.Query) &&
                    string.IsNullOrEmpty(parsedUri.Fragment))
                {
                    _explicitUris.Add(parsedUri.AbsoluteUri);
                }
            }
        }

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
        var redirectHash = Base64UrlEncode(SHA256.HashData(Encoding.UTF8.GetBytes(redirectUri)));
        var verifierHash = Base64UrlEncode(SHA256.HashData(Encoding.ASCII.GetBytes(codeVerifier)));
        var payload = $"{mode}|{ownerId:N}|{expiresUnix}|{nonce}|{redirectHash}|{verifierHash}";
        var encodedPayload = Base64UrlEncode(Encoding.UTF8.GetBytes(payload));
        var signature = Base64UrlEncode(HMACSHA256.HashData(_signingKeyBytes, Encoding.UTF8.GetBytes(encodedPayload)));
        return $"{encodedPayload}.{signature}";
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
        if (string.IsNullOrWhiteSpace(state) || string.IsNullOrWhiteSpace(codeVerifier))
        {
            throw new IdentityRuleException(invalidMessage);
        }

        var parts = state.Trim().Split('.');
        if (parts.Length != 2)
        {
            throw new IdentityRuleException(invalidMessage);
        }

        byte[] expectedSignature;
        byte[] suppliedSignature;
        try
        {
            expectedSignature = HMACSHA256.HashData(_signingKeyBytes, Encoding.UTF8.GetBytes(parts[0]));
            suppliedSignature = Base64UrlDecode(parts[1]);
        }
        catch (FormatException)
        {
            throw new IdentityRuleException(invalidMessage);
        }

        if (!CryptographicOperations.FixedTimeEquals(expectedSignature, suppliedSignature))
        {
            throw new IdentityRuleException(invalidMessage);
        }

        string payload;
        try
        {
            payload = Encoding.UTF8.GetString(Base64UrlDecode(parts[0]));
        }
        catch (FormatException)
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
            suppliedRedirectHash = Base64UrlDecode(segments[4]);
            suppliedVerifierHash = Base64UrlDecode(segments[5]);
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

    private static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] Base64UrlDecode(string value)
    {
        var padded = value.Replace('-', '+').Replace('_', '/');
        var remainder = padded.Length % 4;
        if (remainder == 2) padded += "==";
        else if (remainder == 3) padded += "=";
        else if (remainder == 1) throw new FormatException("Invalid Base64url length.");
        return Convert.FromBase64String(padded);
    }
}
