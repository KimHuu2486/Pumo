// Purpose: Normalize session device labels without splitting UTF-16 surrogate pairs or keeping control characters.
using System.Text;

namespace Pumo.Identity;

/// <summary>Shared device label rules used by the API parser and session issuing.</summary>
public static class DeviceLabelRules
{
    public const int MaxLength = 120;

    /// <summary>Trims, drops control and invalid characters, and cuts at a whole character within 120 UTF-16 units.</summary>
    public static string Normalize(string? raw, string fallback = "Trình duyệt Web")
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return fallback;
        }

        var builder = new StringBuilder();
        foreach (var rune in raw.Trim().EnumerateRunes())
        {
            if (Rune.IsControl(rune) || rune == Rune.ReplacementChar)
            {
                continue;
            }

            if (builder.Length + rune.Utf16SequenceLength > MaxLength)
            {
                break;
            }

            builder.Append(rune.ToString());
        }

        var result = builder.ToString().Trim();
        return result.Length == 0 ? fallback : result;
    }
}
