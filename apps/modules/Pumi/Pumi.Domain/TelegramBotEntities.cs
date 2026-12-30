// Purpose: Model Telegram Pumi Bot links, pairing codes and webhook deduplication entities.
using System.Security.Cryptography;
using System.Text;

namespace Pumo.Pumi;

/// <summary>Links a Pumo account to a private Telegram Bot chat for quick expense logging and Q&amp;A.</summary>
public sealed class TelegramBotLink
{
    public Guid UserId { get; set; }
    public string TelegramChatId { get; set; } = "";
    public string TelegramUserId { get; set; } = "";
    public string? DisplayName { get; set; }
    public Guid ConversationId { get; set; }
    public Guid? PendingDraftId { get; set; }
    public DateTimeOffset LinkedAt { get; set; }
    public DateTimeOffset? LastInteractionAt { get; set; }
    public bool AlertsEnabled { get; set; } = true;
}

/// <summary>Single-use hashed pairing code generated on Pumo Web and redeemed in Telegram Bot chat.</summary>
public sealed class TelegramBotLinkCode
{
    public Guid UserId { get; set; }
    public string CodeHash { get; set; } = "";
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>Idempotency record preventing duplicate processing of retried Telegram Bot webhook deliveries.</summary>
public sealed class TelegramBotProcessedMessage : IBotReceipt
{
    public string MessageId { get; set; } = "";
    public DateTimeOffset ProcessedAt { get; set; }
    // Null lease denotes completion, including receipts from before the retry migration.
    public Guid? LeaseId { get; set; }
    public DateTimeOffset? LeaseUntil { get; set; }
    public string? PendingReply { get; set; }
}

/// <summary>Generates, normalizes and hashes unambiguous 8-character Telegram Bot pairing codes.</summary>
public static class TelegramBotLinkCodeGenerator
{
    private const string Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    /// <summary>Default lifetime of a generated pairing code.</summary>
    public static TimeSpan DefaultLifetime { get; } = TimeSpan.FromMinutes(10);

    /// <summary>Creates a cryptographically random 8-character pairing code.</summary>
    public static string GenerateCode()
    {
        Span<char> chars = stackalloc char[8];
        for (var i = 0; i < chars.Length; i++)
        {
            chars[i] = Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)];
        }
        return new string(chars);
    }

    /// <summary>Normalizes user-entered pairing code input for lookup.</summary>
    public static string NormalizeCode(string? raw) =>
        string.IsNullOrWhiteSpace(raw) ? "" : raw.Trim().ToUpperInvariant();

    /// <summary>Computes the lowercase SHA-256 hex digest stored for a pairing code.</summary>
    public static string HashCode(string rawCode)
    {
        var normalized = NormalizeCode(rawCode);
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes($"pumo-telegram-bot:{normalized}"));
        return Convert.ToHexStringLower(bytes);
    }
}
