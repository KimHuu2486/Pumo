// Purpose: Implement the Zalo Bot Platform HTTP client and webhook secret verification.
using System.Net.Http.Json;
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
        _expectedSecretHash = BotHttpClientHelpers.HashWebhookSecret(options.WebhookSecret);
        BotUsername = string.IsNullOrWhiteSpace(options.BotUsername) ? null : options.BotUsername.Trim();
        _http = BotHttpClientHelpers.CreatePooledClient();
    }

    /// <summary>Builds the Zalo Bot <c>sendMessage</c> endpoint URL, preserving literal <c>:</c> token separators.</summary>
    public static string BuildSendMessageEndpoint(string apiBaseUrl, string token) =>
        BotHttpClientHelpers.BuildMethodEndpoint(apiBaseUrl, "https://bot-api.zapps.me", token, "sendMessage");

    /// <inheritdoc />
    public bool IsConfigured => true;

    /// <inheritdoc />
    public string? BotUsername { get; }

    /// <inheritdoc />
    public bool VerifyWebhookSecret(string? providedSecret) =>
        BotHttpClientHelpers.VerifyWebhookSecret(_expectedSecretHash, providedSecret);

    /// <inheritdoc />
    public async Task SendMessageAsync(string chatId, string text, CancellationToken ct = default)
    {
        using var response = await _http.PostAsJsonAsync(
            _endpoint,
            new { chat_id = chatId, text },
            ct);
        await BotHttpClientHelpers.EnsureBotApiOkAsync(response, "Zalo", ct);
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
