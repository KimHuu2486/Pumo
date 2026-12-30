// Purpose: Implement the Telegram Bot API HTTP client with inline keyboard support and webhook secret verification.
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using Microsoft.Extensions.DependencyInjection;

namespace Pumo.Pumi;

/// <summary>Configuration options for the Telegram Bot API integration.</summary>
public sealed class TelegramBotOptions
{
    public string Token { get; init; } = "";
    public string WebhookSecret { get; init; } = "";
    public string? BotUsername { get; init; }
    public string ApiBaseUrl { get; init; } = "https://api.telegram.org";
}

/// <summary>Fallback client registered when Telegram Bot credentials are not configured.</summary>
internal sealed class UnconfiguredTelegramBotClient : ITelegramBotClient
{
    public bool IsConfigured => false;
    public string? BotUsername => null;
    public bool VerifyWebhookSecret(string? providedSecret) => false;

    public Task SendMessageAsync(
        string chatId,
        string text,
        IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? inlineKeyboard = null,
        CancellationToken ct = default) =>
        throw new TelegramBotUnavailableException();

    public Task AnswerCallbackQueryAsync(string callbackQueryId, string? text = null, CancellationToken ct = default) =>
        throw new TelegramBotUnavailableException();
}

/// <summary>HTTP adapter calling Telegram Bot API <c>sendMessage</c> and <c>answerCallbackQuery</c> endpoints.</summary>
public sealed class TelegramBotHttpClient : ITelegramBotClient, IDisposable
{
    private readonly HttpClient _http;
    private readonly string _sendMessageEndpoint;
    private readonly string _answerCallbackEndpoint;
    private readonly byte[] _expectedSecretHash;

    /// <summary>Initializes the client with configured bot token, webhook secret and API base URL.</summary>
    public TelegramBotHttpClient(TelegramBotOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);
        if (string.IsNullOrWhiteSpace(options.Token) || string.IsNullOrWhiteSpace(options.WebhookSecret))
        {
            throw new ArgumentException("Cần cấu hình Token và WebhookSecret cho Telegram Bot.", nameof(options));
        }

        _sendMessageEndpoint = BuildEndpoint(options.ApiBaseUrl, options.Token, "sendMessage");
        _answerCallbackEndpoint = BuildEndpoint(options.ApiBaseUrl, options.Token, "answerCallbackQuery");
        _expectedSecretHash = SHA256.HashData(Encoding.UTF8.GetBytes(options.WebhookSecret.Trim()));
        BotUsername = string.IsNullOrWhiteSpace(options.BotUsername) ? null : options.BotUsername.Trim().TrimStart('@');
        _http = new HttpClient(new SocketsHttpHandler
        {
            PooledConnectionLifetime = TimeSpan.FromMinutes(2)
        })
        {
            Timeout = TimeSpan.FromSeconds(15)
        };
    }

    /// <summary>Builds a Telegram Bot API method URL, preserving literal <c>:</c> token separators.</summary>
    public static string BuildEndpoint(string apiBaseUrl, string token, string method)
    {
        var baseUrl = string.IsNullOrWhiteSpace(apiBaseUrl)
            ? "https://api.telegram.org"
            : apiBaseUrl.Trim().TrimEnd('/');
        var escapedToken = string.Join(':', token.Trim().Split(':').Select(Uri.EscapeDataString));
        return $"{baseUrl}/bot{escapedToken}/{Uri.EscapeDataString(method.Trim())}";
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
    public async Task SendMessageAsync(
        string chatId,
        string text,
        IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? inlineKeyboard = null,
        CancellationToken ct = default)
    {
        TelegramInlineKeyboardMarkup? markup = null;
        if (inlineKeyboard is { Count: > 0 })
        {
            markup = new TelegramInlineKeyboardMarkup(
                inlineKeyboard
                    .Select(row => row.Select(btn => new TelegramInlineKeyboardButton(btn.Text, btn.CallbackData)).ToArray())
                    .ToArray());
        }

        var payload = new TelegramSendMessagePayload(chatId, text, markup);
        using var response = await _http.PostAsJsonAsync(_sendMessageEndpoint, payload, ct);
        response.EnsureSuccessStatusCode();
    }

    /// <inheritdoc />
    public async Task AnswerCallbackQueryAsync(string callbackQueryId, string? text = null, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(callbackQueryId))
        {
            return;
        }

        var payload = new TelegramAnswerCallbackPayload(callbackQueryId, string.IsNullOrWhiteSpace(text) ? null : text.Trim());
        using var response = await _http.PostAsJsonAsync(_answerCallbackEndpoint, payload, ct);
        // Expired callback queries return HTTP 400 after the user taps an old button; do not abort the follow-up message.
        if ((int)response.StatusCode >= 500)
        {
            response.EnsureSuccessStatusCode();
        }
    }

    /// <summary>Disposes the underlying HTTP client.</summary>
    public void Dispose() => _http.Dispose();

    private sealed record TelegramInlineKeyboardButton(
        [property: JsonPropertyName("text")] string Text,
        [property: JsonPropertyName("callback_data")] string CallbackData);

    private sealed record TelegramInlineKeyboardMarkup(
        [property: JsonPropertyName("inline_keyboard")] TelegramInlineKeyboardButton[][] InlineKeyboard);

    private sealed record TelegramSendMessagePayload(
        [property: JsonPropertyName("chat_id")] string ChatId,
        [property: JsonPropertyName("text")] string Text,
        [property: JsonPropertyName("reply_markup"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        TelegramInlineKeyboardMarkup? ReplyMarkup);

    private sealed record TelegramAnswerCallbackPayload(
        [property: JsonPropertyName("callback_query_id")] string CallbackQueryId,
        [property: JsonPropertyName("text"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        string? Text);
}

/// <summary>DI extension registering the configured Telegram Bot API client.</summary>
public static class TelegramBotModuleExtensions
{
    /// <summary>Registers <see cref="TelegramBotHttpClient"/> when token and webhook secret are provided.</summary>
    public static IServiceCollection AddPumiTelegramBot(this IServiceCollection services, TelegramBotOptions? options)
    {
        if (options is not null &&
            !string.IsNullOrWhiteSpace(options.Token) &&
            !string.IsNullOrWhiteSpace(options.WebhookSecret))
        {
            services.AddSingleton<ITelegramBotClient>(_ => new TelegramBotHttpClient(options));
        }

        return services;
    }
}
