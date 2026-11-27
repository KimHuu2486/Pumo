// Purpose: Sign/verify SePay OAuth 2.0 state parameters and validate allowed callback redirect URIs.
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace Pumo.Ledger;

/// <summary>Application service encapsulating SePay OAuth redirect allowlist validation and HMAC-signed state tokens.</summary>
public sealed class SePayOAuthStateService
{
    private static readonly TimeSpan StateLifetime = TimeSpan.FromMinutes(10);
    private readonly byte[] _signingKeyBytes;
    private readonly HashSet<string> _allowedOrigins;
    private readonly HashSet<string> _explicitUris;
    private readonly string? _publicWebhookOrigin;
    private readonly bool _isDevelopment;

    /// <summary>Initializes OAuth state signing material and normalized redirect URI allowlists.</summary>
    public SePayOAuthStateService(
        string stateSigningKey,
        string? publicWebhookBaseUrl,
        IReadOnlyCollection<string>? allowedRedirectOrigins = null,
        IReadOnlyCollection<string>? allowedRedirectUris = null,
        bool isDevelopment = false)
    {
        _signingKeyBytes = SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.sepay.oauth.state.v1:{stateSigningKey}"));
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

        if (!string.IsNullOrWhiteSpace(publicWebhookBaseUrl) &&
            Uri.TryCreate(publicWebhookBaseUrl.Trim(), UriKind.Absolute, out var webhookBaseUri) &&
            (webhookBaseUri.Scheme == Uri.UriSchemeHttps || webhookBaseUri.Scheme == Uri.UriSchemeHttp))
        {
            _publicWebhookOrigin = webhookBaseUri.GetLeftPart(UriPartial.Authority);
        }

        _isDevelopment = isDevelopment;
    }

    /// <summary>Validates that a SePay OAuth redirect URI matches the configured allowlist or throws a domain error.</summary>
    public string ValidateRedirectUri(string? redirectUri)
    {
        if (string.IsNullOrWhiteSpace(redirectUri) ||
            !Uri.TryCreate(redirectUri.Trim(), UriKind.Absolute, out var uri) ||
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
            uri.AbsolutePath.EndsWith("/sepay-callback.html", StringComparison.OrdinalIgnoreCase) ||
            uri.AbsolutePath.EndsWith("/sepay-callback", StringComparison.OrdinalIgnoreCase);
        if (isWebCallbackPath &&
            (_allowedOrigins.Contains(origin) || (_isDevelopment && IsDevelopmentLocalOrigin(uri))))
        {
            return uri.AbsoluteUri;
        }

        var isMobileCallbackPath = string.Equals(
            uri.AbsolutePath,
            "/api/v1/sepay/oauth/mobile-callback",
            StringComparison.OrdinalIgnoreCase);
        if (isMobileCallbackPath &&
            ((!string.IsNullOrWhiteSpace(_publicWebhookOrigin) &&
              string.Equals(origin, _publicWebhookOrigin, StringComparison.OrdinalIgnoreCase)) ||
             _allowedOrigins.Contains(origin) ||
             (_isDevelopment && IsDevelopmentLocalOrigin(uri))))
        {
            return uri.AbsoluteUri;
        }

        throw new LedgerRuleException("Redirect URI SePay không được phép.");
    }

    /// <summary>Creates an HMAC-SHA256 signed OAuth state token bound to the owner, expiry and redirect URI.</summary>
    public string BuildState(Guid ownerId, string redirectUri, DateTimeOffset now)
    {
        var expiresUnix = now.Add(StateLifetime).ToUnixTimeSeconds();
        var nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(12)).ToLowerInvariant();
        var redirectHash = Base64UrlEncode(SHA256.HashData(Encoding.UTF8.GetBytes(redirectUri)));
        var payload = $"{ownerId:N}|{expiresUnix}|{nonce}|{redirectHash}";
        var encodedPayload = Base64UrlEncode(Encoding.UTF8.GetBytes(payload));
        var signature = Base64UrlEncode(HMACSHA256.HashData(_signingKeyBytes, Encoding.UTF8.GetBytes(encodedPayload)));
        return $"{encodedPayload}.{signature}";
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
        if (string.IsNullOrWhiteSpace(state))
        {
            return false;
        }

        var dot = state.IndexOf('.');
        if (dot <= 0 || dot >= state.Length - 1)
        {
            return false;
        }

        var encodedPayload = state[..dot];
        var suppliedSignature = state[(dot + 1)..];
        var expectedSignature = Base64UrlEncode(HMACSHA256.HashData(_signingKeyBytes, Encoding.UTF8.GetBytes(encodedPayload)));
        var expectedSigBytes = Encoding.ASCII.GetBytes(expectedSignature);
        var suppliedSigBytes = Encoding.ASCII.GetBytes(suppliedSignature);
        if (expectedSigBytes.Length != suppliedSigBytes.Length ||
            !CryptographicOperations.FixedTimeEquals(expectedSigBytes, suppliedSigBytes))
        {
            return false;
        }

        string payload;
        try
        {
            payload = Encoding.UTF8.GetString(Base64UrlDecode(encodedPayload));
        }
        catch (FormatException)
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

        var expectedRedirectHash = Base64UrlEncode(SHA256.HashData(Encoding.UTF8.GetBytes(expectedRedirectUri)));
        return string.Equals(parts[3], expectedRedirectHash, StringComparison.Ordinal);
    }

    private static bool IsDevelopmentLocalOrigin(Uri uri)
    {
        if (uri.Host is "localhost" or "127.0.0.1")
        {
            return true;
        }

        if (IPAddress.TryParse(uri.Host, out var hostIp) && hostIp.AddressFamily == AddressFamily.InterNetwork)
        {
            var bytes = hostIp.GetAddressBytes();
            return bytes[0] == 10 ||
                   (bytes[0] == 192 && bytes[1] == 168) ||
                   (bytes[0] == 172 && bytes[1] is >= 16 and <= 31);
        }

        return false;
    }

    private static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] Base64UrlDecode(string input)
    {
        var padded = input.Replace('-', '+').Replace('_', '/');
        padded = (padded.Length % 4) switch
        {
            2 => padded + "==",
            3 => padded + "=",
            _ => padded
        };
        return Convert.FromBase64String(padded);
    }
}
