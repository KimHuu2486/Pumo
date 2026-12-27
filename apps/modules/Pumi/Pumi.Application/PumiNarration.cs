// Purpose: Hide figures from the narration model and accept its text only when every figure survives.
using System.Text.RegularExpressions;

namespace Pumo.Pumi;

/// <summary>Masks a template answer and verifies the rephrased text before restoring the figures.</summary>
internal sealed partial class PumiNarration
{
    internal const int MaxLength = 1200;
    private const int MaxMaskedLength = 2000;
    private readonly string _template;
    private readonly List<string> _figures = [];

    private PumiNarration(string template, IEnumerable<string> names)
    {
        _template = template;
        var mentioned = names
            .Where(name => !string.IsNullOrWhiteSpace(name) && template.Contains(name, StringComparison.Ordinal))
            .Distinct(StringComparer.Ordinal)
            .OrderByDescending(name => name.Length)
            .ToArray();
        // A name with digits becomes one placeholder, so it cannot leak a figure or be altered.
        var numbered = mentioned.Where(name => name.Any(char.IsDigit)).Select(Regex.Escape);
        var pattern = string.Join('|', numbered.Append(FigurePattern));
        Masked = Regex.Replace(template, pattern, match =>
        {
            _figures.Add(match.Value);
            return $"[[{_figures.Count}]]";
        }, RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(250));
        Names = mentioned.Where(name => !name.Any(char.IsDigit) && Masked.Contains(name, StringComparison.Ordinal)).ToArray();
    }

    // Amounts, percentages, dates, times and any other run of digits, with their sign and unit.
    internal const string FigurePattern = @"[+\-−]?\d+(?:[.,:/]\d+)*(?:\s?[₫%])?";

    internal string Masked { get; }
    internal IReadOnlyList<string> Names { get; }

    /// <summary>Returns null when the template cannot be masked safely.</summary>
    internal static PumiNarration? Create(string template, IEnumerable<string> names)
    {
        if (template.Contains("[[", StringComparison.Ordinal) || template.Contains("]]", StringComparison.Ordinal))
        {
            return null;
        }

        var narration = new PumiNarration(template, names);
        return narration.Masked.Length is > 0 and <= MaxMaskedLength &&
            narration._figures.Count <= 999 && !HasFigures(narration.Masked)
            ? narration
            : null;
    }

    /// <summary>Restores the figures, or returns null when the text changed, lost or added anything checkable.</summary>
    internal string? Restore(string? text)
    {
        var narrated = text?.Trim();
        if (string.IsNullOrEmpty(narrated) || narrated.Length > MaxLength || HasFigures(narrated) ||
            UnsafePattern().IsMatch(narrated) ||
            Names.Any(name => !narrated.Contains(name, StringComparison.Ordinal)))
        {
            return null;
        }

        var expected = Enumerable.Range(1, _figures.Count).Select(i => $"[[{i}]]");
        if (!Placeholder().Matches(narrated).Select(m => m.Value).SequenceEqual(expected))
        {
            return null;
        }

        // Number words cannot be checked against the figures, so new ones are refused.
        var known = NumberWord().Matches(_template).Select(m => m.Value.ToLowerInvariant()).ToHashSet();
        if (NumberWord().Matches(narrated).Any(m => !known.Contains(m.Value.ToLowerInvariant())))
        {
            return null;
        }

        var restored = Placeholder().Replace(narrated, m => _figures[int.Parse(m.Value.AsSpan(2, m.Length - 4)) - 1]);
        return restored.Length <= 2 * MaxLength ? restored : null;
    }

    /// <summary>Replaces every figure except digits that belong to the owner's wallet names.</summary>
    internal static string ReplaceFigures(string text, IEnumerable<string> ownNames, Func<string, string> replace)
    {
        var names = ownNames.Where(name => name.Any(char.IsDigit)).Distinct(StringComparer.Ordinal)
            .OrderByDescending(name => name.Length).ToArray();
        var pattern = string.Join('|', names.Select(Regex.Escape).Append(FigurePattern));
        return Regex.Replace(
            text, pattern, match => names.Contains(match.Value, StringComparer.Ordinal) ? match.Value : replace(match.Value),
            RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(250));
    }

    internal static bool IsUnsafe(string text) => UnsafePattern().IsMatch(text);
    internal static bool HasNumberWord(string text) => NumberWord().IsMatch(text);

    private static bool HasFigures(string masked)
    {
        var visible = Placeholder().Replace(masked, "");
        return visible.Any(char.IsDigit) || visible.Contains("[[", StringComparison.Ordinal) ||
            visible.Contains("]]", StringComparison.Ordinal);
    }

    [GeneratedRegex(@"\[\[[1-9][0-9]{0,2}\]\]", RegexOptions.CultureInvariant, 250)]
    private static partial Regex Placeholder();

    [GeneratedRegex(@"https?:|www\.|[<>`*#]|\]\(|[\p{Cc}-[\n]]", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex UnsafePattern();

    [GeneratedRegex(@"\b(?:trăm|nghìn|ngàn|triệu|tỷ|tỉ|chục|mươi|gấp đôi|một nửa)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex NumberWord();
}
