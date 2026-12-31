// Purpose: Implement Zalo OAuth v4 (+ PKCE) token exchange and Social API profile lookup client.
using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace Pumo.Identity;

/// <summary>Configuration options for Zalo Login OAuth v4 and Social Graph API endpoints.</summary>
public sealed class ZaloOAuthOptions
{
    public string AppId { get; init; } = "";
    public string AppSecret { get; init; } = "";
    public string OAuthBaseUrl { get; init; } = "https://oauth.zaloapp.com";
    public string GraphBaseUrl { get; init; } = "https://graph.zalo.me";
    public string? GraphProxySecret { get; init; }
}

/// <summary>HTTP adapter communicating with Zalo OAuth v4 token and Graph v2.0 profile endpoints.</summary>
public sealed class ZaloHttpAuthClient(
    HttpClient http,
    ZaloOAuthOptions options,
    ILogger<ZaloHttpAuthClient>? logger = null) : IZaloAuthClient
{
    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(options.AppId) &&
        !string.IsNullOrWhiteSpace(options.AppSecret);

    /// <inheritdoc />
    public string BuildAuthorizeUrl(string redirectUri, string codeChallenge, string state)
    {
        var baseUrl = NormalizeBaseUrl(options.OAuthBaseUrl, "https://oauth.zaloapp.com");
        return $"{baseUrl}/v4/permission" +
               $"?app_id={Uri.EscapeDataString(options.AppId.Trim())}" +
               $"&redirect_uri={Uri.EscapeDataString(redirectUri)}" +
               $"&code_challenge={Uri.EscapeDataString(codeChallenge)}" +
               $"&state={Uri.EscapeDataString(state)}";
    }

    /// <inheritdoc />
    public async Task<ZaloIdentityPayload?> ExchangeCodeAsync(
        string code,
        string codeVerifier,
        CancellationToken ct = default)
    {
        if (!IsConfigured || string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(codeVerifier))
        {
            return null;
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            var accessToken = await RequestAccessTokenAsync(code.Trim(), codeVerifier.Trim(), timeout.Token);
            if (string.IsNullOrWhiteSpace(accessToken))
            {
                return null;
            }

            return await FetchProfileAsync(accessToken, timeout.Token);
        }
        catch (HttpRequestException error)
        {
            throw new ExternalAuthUnavailableException(error);
        }
        catch (JsonException error)
        {
            throw new ExternalAuthUnavailableException(error);
        }
        catch (OperationCanceledException error) when (!ct.IsCancellationRequested)
        {
            throw new ExternalAuthUnavailableException(error);
        }
    }

    private async Task<string?> RequestAccessTokenAsync(string code, string codeVerifier, CancellationToken ct)
    {
        var tokenUrl = $"{NormalizeBaseUrl(options.OAuthBaseUrl, "https://oauth.zaloapp.com")}/v4/access_token";
        using var request = new HttpRequestMessage(HttpMethod.Post, tokenUrl)
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["code"] = code,
                ["app_id"] = options.AppId.Trim(),
                ["grant_type"] = "authorization_code",
                ["code_verifier"] = codeVerifier
            })
        };
        request.Headers.Add("secret_key", options.AppSecret.Trim());

        using var response = await http.SendAsync(request, ct);
        if ((int)response.StatusCode >= 500)
        {
            throw new HttpRequestException($"Zalo token endpoint returned HTTP {(int)response.StatusCode}.");
        }

        if (!response.IsSuccessStatusCode)
        {
            logger?.LogWarning("Zalo OAuth token failed: status={StatusCode}, error={ErrorCode}", (int)response.StatusCode, (long?)null);
            return null;
        }

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var document = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
        if (TryGetNonZeroErrorCode(document.RootElement, out var errorCode))
        {
            logger?.LogWarning("Zalo OAuth token failed: status={StatusCode}, error={ErrorCode}", (int)response.StatusCode, errorCode);
            return null;
        }

        return document.RootElement.TryGetProperty("access_token", out var tokenProp) &&
               tokenProp.ValueKind == JsonValueKind.String
            ? tokenProp.GetString()
            : null;
    }

    private async Task<ZaloIdentityPayload?> FetchProfileAsync(string accessToken, CancellationToken ct)
    {
        var profileUrl = $"{NormalizeBaseUrl(options.GraphBaseUrl, "https://graph.zalo.me")}/v2.0/me?fields=id,name,picture";
        using var request = new HttpRequestMessage(HttpMethod.Get, profileUrl);
        request.Headers.Add("access_token", accessToken);
        if (!string.IsNullOrWhiteSpace(options.GraphProxySecret))
        {
            request.Headers.Add("X-Pumo-Relay-Secret", options.GraphProxySecret.Trim());
        }

        using var response = await http.SendAsync(request, ct);
        if ((int)response.StatusCode >= 500)
        {
            throw new HttpRequestException($"Zalo Graph endpoint returned HTTP {(int)response.StatusCode}.");
        }

        if (!response.IsSuccessStatusCode)
        {
            logger?.LogWarning("Zalo OAuth profile failed: status={StatusCode}, error={ErrorCode}", (int)response.StatusCode, (long?)null);
            return null;
        }

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var document = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
        if (TryGetNonZeroErrorCode(document.RootElement, out var errorCode))
        {
            logger?.LogWarning("Zalo OAuth profile failed: status={StatusCode}, error={ErrorCode}", (int)response.StatusCode, errorCode);
            return null;
        }

        var id = document.RootElement.TryGetProperty("id", out var idProp)
            ? idProp.ValueKind switch
            {
                JsonValueKind.String => idProp.GetString()?.Trim(),
                JsonValueKind.Number => idProp.GetRawText(),
                _ => null
            }
            : null;
        if (string.IsNullOrEmpty(id))
        {
            return null;
        }

        var name = document.RootElement.TryGetProperty("name", out var nameProp) && nameProp.ValueKind == JsonValueKind.String
            ? nameProp.GetString()?.Trim()
            : null;
        return new ZaloIdentityPayload(id, string.IsNullOrWhiteSpace(name) ? null : name);
    }

    private static bool TryGetNonZeroErrorCode(JsonElement root, out long? errorCode)
    {
        errorCode = null;
        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("error", out var errorProp))
        {
            return false;
        }

        if (errorProp.ValueKind == JsonValueKind.Number && errorProp.TryGetInt64(out var numericCode))
        {
            if (numericCode == 0) return false;
            errorCode = numericCode;
            return true;
        }

        if (errorProp.ValueKind == JsonValueKind.String)
        {
            var raw = errorProp.GetString();
            if (string.IsNullOrWhiteSpace(raw) || string.Equals(raw, "0", StringComparison.Ordinal)) return false;
            errorCode = long.TryParse(raw, out var parsed) ? parsed : null;
            return true;
        }

        return false;
    }

    private static string NormalizeBaseUrl(string? raw, string fallback) =>
        (string.IsNullOrWhiteSpace(raw) ? fallback : raw.Trim()).TrimEnd('/');
}

internal sealed class UnconfiguredZaloAuthClient : IZaloAuthClient
{
    public bool IsConfigured => false;

    public string BuildAuthorizeUrl(string redirectUri, string codeChallenge, string state) =>
        throw new InvalidOperationException("Zalo OAuth is not configured.");

    public Task<ZaloIdentityPayload?> ExchangeCodeAsync(string code, string codeVerifier, CancellationToken ct = default) =>
        Task.FromResult<ZaloIdentityPayload?>(null);
}
