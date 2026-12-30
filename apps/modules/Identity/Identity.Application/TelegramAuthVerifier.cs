// Purpose: Verify Telegram Login Widget HMAC-SHA256 payloads locally with zero outbound network calls.
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Pumo.Identity;

/// <summary>Configuration options for Telegram Login Widget verification.</summary>
public sealed class TelegramAuthOptions
{
    public string BotToken { get; init; } = "";
    public string? BotUsername { get; init; }
}

/// <summary>Cryptographic verifier implementing the official Telegram Login Widget HMAC-SHA256 check.</summary>
public sealed class TelegramAuthVerifier : ITelegramAuthVerifier
{
    private static readonly TimeSpan MaxAge = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan MaxClockSkew = TimeSpan.FromMinutes(1);
    private readonly byte[] _secretKey;

    /// <summary>Initializes the verifier and derives the SHA-256 HMAC key from the configured bot token.</summary>
    public TelegramAuthVerifier(TelegramAuthOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);
        var token = options.BotToken?.Trim() ?? "";
        var separatorIndex = token.IndexOf(':');
        if (separatorIndex <= 0 || separatorIndex == token.Length - 1)
        {
            throw new ArgumentException("Telegram bot token must use '<bot_id>:<secret>' format.", nameof(options));
        }

        var botId = token[..separatorIndex];
        if (!botId.All(char.IsAsciiDigit))
        {
            throw new ArgumentException("Telegram bot ID prefix must contain only ASCII digits.", nameof(options));
        }

        BotId = botId;
        BotUsername = string.IsNullOrWhiteSpace(options.BotUsername) ? null : options.BotUsername.Trim().TrimStart('@');
        _secretKey = SHA256.HashData(Encoding.UTF8.GetBytes(token));
    }

    /// <inheritdoc />
    public bool IsConfigured => true;

    /// <inheritdoc />
    public string? BotId { get; }

    /// <inheritdoc />
    public string? BotUsername { get; }

    /// <inheritdoc />
    public TelegramIdentityPayload? Verify(TelegramAuthPayload payload, DateTimeOffset now)
    {
        if (payload.Id <= 0 || payload.AuthDate <= 0 || string.IsNullOrWhiteSpace(payload.Hash))
        {
            return null;
        }

        DateTimeOffset authTime;
        try
        {
            authTime = DateTimeOffset.FromUnixTimeSeconds(payload.AuthDate);
        }
        catch (ArgumentOutOfRangeException)
        {
            return null;
        }

        if (now - authTime > MaxAge || authTime - now > MaxClockSkew)
        {
            return null;
        }

        byte[] suppliedHash;
        try
        {
            suppliedHash = Convert.FromHexString(payload.Hash.Trim());
        }
        catch (FormatException)
        {
            return null;
        }

        var fields = new List<string>(6)
        {
            $"auth_date={payload.AuthDate.ToString(CultureInfo.InvariantCulture)}",
            $"id={payload.Id.ToString(CultureInfo.InvariantCulture)}"
        };
        if (!string.IsNullOrEmpty(payload.FirstName)) fields.Add($"first_name={payload.FirstName}");
        if (!string.IsNullOrEmpty(payload.LastName)) fields.Add($"last_name={payload.LastName}");
        if (!string.IsNullOrEmpty(payload.PhotoUrl)) fields.Add($"photo_url={payload.PhotoUrl}");
        if (!string.IsNullOrEmpty(payload.Username)) fields.Add($"username={payload.Username}");
        fields.Sort(StringComparer.Ordinal);

        var dataCheckString = string.Join('\n', fields);
        var expectedHash = HMACSHA256.HashData(_secretKey, Encoding.UTF8.GetBytes(dataCheckString));
        if (suppliedHash.Length != expectedHash.Length || !CryptographicOperations.FixedTimeEquals(expectedHash, suppliedHash))
        {
            return null;
        }

        var fullName = string.Join(' ', new[] { payload.FirstName?.Trim(), payload.LastName?.Trim() }
            .Where(part => !string.IsNullOrEmpty(part)));
        var displayName = !string.IsNullOrEmpty(fullName)
            ? fullName
            : string.IsNullOrWhiteSpace(payload.Username) ? null : payload.Username.Trim();

        return new TelegramIdentityPayload(payload.Id.ToString(CultureInfo.InvariantCulture), displayName);
    }
}

public sealed class UnconfiguredTelegramAuthVerifier : ITelegramAuthVerifier
{
    public bool IsConfigured => false;
    public string? BotId => null;
    public string? BotUsername => null;
    public TelegramIdentityPayload? Verify(TelegramAuthPayload payload, DateTimeOffset now) => null;
}
