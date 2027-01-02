// Purpose: Share unambiguous 8-character pairing code generation, normalization and SHA-256 hashing across bot channels.
using System.Security.Cryptography;
using System.Text;

namespace Pumo.Pumi;

/// <summary>Generates, normalizes and hashes unambiguous 8-character Pumi Bot pairing codes.</summary>
public static class BotLinkCodeGenerator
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

    /// <summary>Computes the lowercase SHA-256 hex digest stored for a channel-scoped pairing code.</summary>
    public static string HashCode(string channelPrefix, string rawCode)
    {
        var normalized = NormalizeCode(rawCode);
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes($"{channelPrefix}:{normalized}"));
        return Convert.ToHexStringLower(bytes);
    }
}
