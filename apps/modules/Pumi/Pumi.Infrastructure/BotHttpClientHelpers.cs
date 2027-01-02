// Purpose: Share pooled HTTP setup, endpoint building and constant-time webhook secret verification across bot clients.
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Pumo.Pumi;

internal static class BotHttpClientHelpers
{
    public static byte[] HashWebhookSecret(string secret) =>
        SHA256.HashData(Encoding.UTF8.GetBytes(secret.Trim()));

    public static bool VerifyWebhookSecret(byte[] expectedHash, string? providedSecret)
    {
        if (string.IsNullOrEmpty(providedSecret)) return false;
        var actualHash = HashWebhookSecret(providedSecret);
        return CryptographicOperations.FixedTimeEquals(expectedHash, actualHash);
    }

    public static string BuildMethodEndpoint(string? apiBaseUrl, string defaultBaseUrl, string token, string method)
    {
        var baseUrl = string.IsNullOrWhiteSpace(apiBaseUrl)
            ? defaultBaseUrl
            : apiBaseUrl.Trim().TrimEnd('/');
        var escapedToken = string.Join(':', token.Trim().Split(':').Select(Uri.EscapeDataString));
        return $"{baseUrl}/bot{escapedToken}/{Uri.EscapeDataString(method.Trim())}";
    }

    public static HttpClient CreatePooledClient() =>
        new(new SocketsHttpHandler
        {
            PooledConnectionLifetime = TimeSpan.FromMinutes(2)
        })
        {
            Timeout = TimeSpan.FromSeconds(15)
        };

    public static async Task EnsureBotApiOkAsync(HttpResponseMessage response, string providerName, CancellationToken ct)
    {
        response.EnsureSuccessStatusCode();
        var body = await response.Content.ReadAsStringAsync(ct);
        if (string.IsNullOrWhiteSpace(body)) return;
        try
        {
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                doc.RootElement.TryGetProperty("ok", out var okProp) &&
                okProp.ValueKind == JsonValueKind.False)
            {
                var status = HttpStatusCode.BadGateway;
                if (doc.RootElement.TryGetProperty("error_code", out var codeProp) &&
                    codeProp.TryGetInt32(out var code) &&
                    code is >= 400 and <= 599)
                {
                    status = (HttpStatusCode)code;
                }
                throw new HttpRequestException($"{providerName} Bot API returned ok=false ({(int)status}).", null, status);
            }
        }
        catch (JsonException)
        {
            // Non-JSON 2xx response is treated as accepted.
        }
    }
}
