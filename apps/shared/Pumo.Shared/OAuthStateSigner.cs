// Purpose: Share HMAC-SHA256 OAuth state signing, Base64url helpers and redirect allowlist normalization across modules.
using System.Security.Cryptography;
using System.Text;

namespace Pumo.Shared;

/// <summary>Stateless HMAC-SHA256 signer and allowlist normalizer for OAuth state tokens.</summary>
public sealed class OAuthStateSigner
{
    private readonly byte[] _signingKeyBytes;

    /// <summary>Derives a domain-separated SHA-256 signing key for one OAuth provider.</summary>
    public OAuthStateSigner(string domainPrefix, string stateSigningKey)
    {
        _signingKeyBytes = SHA256.HashData(Encoding.UTF8.GetBytes($"{domainPrefix}:{stateSigningKey}"));
    }

    /// <summary>Normalizes allowed redirect origins to absolute HTTP(S) authorities.</summary>
    public static HashSet<string> NormalizeOrigins(IReadOnlyCollection<string>? allowedRedirectOrigins)
    {
        var result = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (allowedRedirectOrigins is null) return result;
        foreach (var rawOrigin in allowedRedirectOrigins)
        {
            if (Uri.TryCreate(rawOrigin?.Trim(), UriKind.Absolute, out var parsedOrigin) &&
                (parsedOrigin.Scheme == Uri.UriSchemeHttps || parsedOrigin.Scheme == Uri.UriSchemeHttp))
            {
                result.Add(parsedOrigin.GetLeftPart(UriPartial.Authority));
            }
        }
        return result;
    }

    /// <summary>Normalizes explicit redirect URIs without query strings or fragments.</summary>
    public static HashSet<string> NormalizeExplicitUris(IReadOnlyCollection<string>? allowedRedirectUris)
    {
        var result = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (allowedRedirectUris is null) return result;
        foreach (var rawUri in allowedRedirectUris)
        {
            if (Uri.TryCreate(rawUri?.Trim(), UriKind.Absolute, out var parsedUri) &&
                (parsedUri.Scheme == Uri.UriSchemeHttps || parsedUri.Scheme == Uri.UriSchemeHttp) &&
                string.IsNullOrEmpty(parsedUri.Query) &&
                string.IsNullOrEmpty(parsedUri.Fragment))
            {
                result.Add(parsedUri.AbsoluteUri);
            }
        }
        return result;
    }

    /// <summary>Computes the Base64url-encoded SHA-256 digest of a redirect URI.</summary>
    public static string HashRedirectUri(string redirectUri) =>
        Base64UrlEncode(SHA256.HashData(Encoding.UTF8.GetBytes(redirectUri)));

    /// <summary>Encodes bytes as unpadded Base64url text.</summary>
    public static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    /// <summary>Decodes unpadded Base64url text back into raw bytes.</summary>
    public static byte[] Base64UrlDecode(string value)
    {
        var padded = value.Replace('-', '+').Replace('_', '/');
        var remainder = padded.Length % 4;
        if (remainder == 2) padded += "==";
        else if (remainder == 3) padded += "=";
        else if (remainder == 1) throw new FormatException("Invalid Base64url length.");
        return Convert.FromBase64String(padded);
    }

    /// <summary>Signs a UTF-8 payload string as <c>{base64urlPayload}.{base64urlHmac}</c>.</summary>
    public string SignPayload(string payload)
    {
        var encodedPayload = Base64UrlEncode(Encoding.UTF8.GetBytes(payload));
        var signature = Base64UrlEncode(HMACSHA256.HashData(_signingKeyBytes, Encoding.UTF8.GetBytes(encodedPayload)));
        return $"{encodedPayload}.{signature}";
    }

    /// <summary>Verifies an HMAC-signed state token in constant time and extracts its UTF-8 payload.</summary>
    public bool TryVerifyPayload(string? state, out string payload)
    {
        payload = "";
        if (string.IsNullOrWhiteSpace(state)) return false;

        var trimmed = state.Trim();
        var dot = trimmed.IndexOf('.');
        if (dot <= 0 || dot >= trimmed.Length - 1 || trimmed.IndexOf('.', dot + 1) >= 0)
        {
            return false;
        }

        var encodedPayload = trimmed[..dot];
        byte[] suppliedSignature;
        try
        {
            suppliedSignature = Base64UrlDecode(trimmed[(dot + 1)..]);
        }
        catch (FormatException)
        {
            return false;
        }

        var expectedSignature = HMACSHA256.HashData(_signingKeyBytes, Encoding.UTF8.GetBytes(encodedPayload));
        if (!CryptographicOperations.FixedTimeEquals(expectedSignature, suppliedSignature))
        {
            return false;
        }

        try
        {
            payload = Encoding.UTF8.GetString(Base64UrlDecode(encodedPayload));
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
