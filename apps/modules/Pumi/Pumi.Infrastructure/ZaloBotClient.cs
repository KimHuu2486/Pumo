// Purpose: Implement the Zalo Bot Platform HTTP client and webhook secret verification.
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.DependencyInjection;

namespace Pumo.Pumi;

/// <summary>Configuration options for the Zalo Bot Platform integration.</summary>
public sealed class ZaloBotOptions
{
    public string Token { get; init; } = "";
    public string WebhookSecret { get; init; } = "";
    public string? BotUsername { get; init; }
    public string ApiBaseUrl { get; init; } = "https://bot-api.zapps.me";
}

/// <summary>Fallback client registered when Zalo Bot credentials are not configured.</summary>
internal sealed class UnconfiguredZaloBotClient : IZaloBotClient
{
    public bool IsConfigured => false;
    public string? BotUsername => null;
    public bool VerifyWebhookSecret(string? providedSecret) => false;

    public Task SendMessageAsync(string chatId, string text, CancellationToken ct = default) =>
        throw new ZaloBotUnavailableException();
}

/// <summary>HTTP adapter calling the Zalo Bot Platform <c>sendMessage</c> endpoint.</summary>
public sealed class ZaloBotHttpClient : IZaloBotClient, IDisposable
{
    private readonly HttpClient _http;
    private readonly string _endpoint;
    private readonly byte[] _expectedSecretHash;

    /// <summary>Initializes the client with configured bot token, webhook secret and API base URL.</summary>
    public ZaloBotHttpClient(ZaloBotOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);
        if (string.IsNullOrWhiteSpace(options.Token) || string.IsNullOrWhiteSpace(options.WebhookSecret))
        {
            throw new ArgumentException("Cần cấu hình Token và WebhookSecret cho Zalo Bot.", nameof(options));
        }

        _endpoint = BuildSendMessageEndpoint(options.ApiBaseUrl, options.Token);
        _expectedSecretHash = SHA256.HashData(Encoding.UTF8.GetBytes(options.WebhookSecret.Trim()));
        BotUsername = string.IsNullOrWhiteSpace(options.BotUsername) ? null : options.BotUsername.Trim();
        _http = new HttpClient(new SocketsHttpHandler
        {
            PooledConnectionLifetime = TimeSpan.FromMinutes(2)
        })
        {
            Timeout = TimeSpan.FromSeconds(15)
        };
    }

    /// <summary>Builds the Zalo Bot <c>sendMessage</c> endpoint URL, preserving literal <c>:</c> token separators.</summary>
    public static string BuildSendMessageEndpoint(string apiBaseUrl, string token)
    {
        var baseUrl = string.IsNullOrWhiteSpace(apiBaseUrl)
            ? "https://bot-api.zapps.me"
            : apiBaseUrl.Trim().TrimEnd('/');
        var escapedToken = string.Join(':', token.Trim().Split(':').Select(Uri.EscapeDataString));
        return $"{baseUrl}/bot{escapedToken}/sendMessage";
    }

    /// <inheritdoc />
    public bool IsConfigured => true;

    /// <inheritdoc />
    public string? BotUsername { get; }

    /// <inheritdoc />
    public bool VerifyWebhookSecret(string? providedSecret)
    {
        if (string.IsNullOrEmpty(providedSecret))
        {
            return false;
        }

        var actualHash = SHA256.HashData(Encoding.UTF8.GetBytes(providedSecret.Trim()));
        return CryptographicOperations.FixedTimeEquals(_expectedSecretHash, actualHash);
    }

    /// <inheritdoc />
    public async Task SendMessageAsync(string chatId, string text, CancellationToken ct = default)
    {
        using var response = await _http.PostAsJsonAsync(
            _endpoint,
            new { chat_id = chatId, text },
            ct);
        response.EnsureSuccessStatusCode();

        var body = await response.Content.ReadAsStringAsync(ct);
        if (string.IsNullOrWhiteSpace(body)) return;
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(body);
            if (doc.RootElement.ValueKind == System.Text.Json.JsonValueKind.Object &&
                doc.RootElement.TryGetProperty("ok", out var okProp) &&
                okProp.ValueKind == System.Text.Json.JsonValueKind.False)
            {
                var status = System.Net.HttpStatusCode.BadGateway;
                if (doc.RootElement.TryGetProperty("error_code", out var codeProp) &&
                    codeProp.TryGetInt32(out var code) &&
                    code is >= 400 and <= 599)
                {
                    status = (System.Net.HttpStatusCode)code;
                }
                throw new HttpRequestException($"Zalo Bot API returned ok=false ({(int)status}).", null, status);
            }
        }
        catch (System.Text.Json.JsonException)
        {
            // Non-JSON 2xx response is treated as accepted.
        }
    }

    /// <summary>Disposes the underlying HTTP client.</summary>
    public void Dispose() => _http.Dispose();
}

/// <summary>DI extension registering the configured Zalo Bot Platform client.</summary>
public static class ZaloBotModuleExtensions
{
    /// <summary>Registers <see cref="ZaloBotHttpClient"/> when token and webhook secret are provided.</summary>
    public static IServiceCollection AddPumiZaloBot(this IServiceCollection services, ZaloBotOptions? options)
    {
        if (options is not null &&
            !string.IsNullOrWhiteSpace(options.Token) &&
            !string.IsNullOrWhiteSpace(options.WebhookSecret))
        {
            services.AddSingleton<IZaloBotClient>(_ => new ZaloBotHttpClient(options));
        }

        return services;
    }
}
