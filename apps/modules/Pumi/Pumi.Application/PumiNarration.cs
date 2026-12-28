// Purpose: Hide figures from the narration model and accept its text only when every label keeps its figure.
using System.Text;
using System.Text.RegularExpressions;

namespace Pumo.Pumi;

/// <summary>Masks a template answer and verifies the rephrased text before restoring the figures.</summary>
internal sealed partial class PumiNarration
{
    internal const int MaxLength = 1200;
    private const int MaxMaskedLength = 2000;
    private readonly List<string> _figures = [];

    private PumiNarration(string template, IEnumerable<string> names)
    {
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

    // Ordinary punctuation is not a word. Any other symbol is, so an added one is refused.
    private const string WordPattern = @"\[\[[1-9][0-9]{0,2}\]\]|(?i:của bạn)(?![\p{L}\p{M}])|[\p{L}\p{M}]+|–|[^\s\p{L}\p{M},.:;()!""']";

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

    /// <summary>
    /// Restores the figures only when every backend word keeps its place, so a label can never move to another figure.
    /// The model may add a greeting, a closing particle and a few neutral words. Anything else returns null and the caller keeps the template.
    /// </summary>
    internal string? Restore(string? text)
    {
        var narrated = text?.Trim();
        if (string.IsNullOrEmpty(narrated) || narrated.Length > MaxLength || UnsafePattern().IsMatch(narrated) ||
            !KeepsEveryWord(narrated) || !KeepsClauses(narrated))
        {
            return null;
        }

        var restored = Placeholder().Replace(narrated, m => _figures[int.Parse(m.Value.AsSpan(2, m.Length - 4)) - 1]);
        return restored.Length <= 2 * MaxLength ? restored : null;
    }

    private bool KeepsEveryWord(string narrated)
    {
        var expected = Words(Masked);
        var actual = Words(Closing().Replace(Greeting().Replace(narrated, ""), ""));
        var kept = 0;
        for (var i = 0; i < actual.Length; i++)
        {
            if (kept < expected.Length && actual[i] == expected[kept])
            {
                kept++;
            }
            else if (!IsNeutral(actual, i))
            {
                return false;
            }
        }

        return kept == expected.Length;
    }

    // These additions change no figure where they are allowed: "A và B", "tổng thu là [[1]]", "Ăn uống của bạn".
    private bool IsNeutral(string[] words, int index) => words[index] switch
    {
        "và" => true,
        "là" => index + 1 < words.Length && Placeholder().IsMatch(words[index + 1]),
        "của bạn" => index > 0 && Names.Contains(words[index - 1], StringComparer.Ordinal),
        _ => false
    };

    // Names are compared whole and with their case, so "Mẹ" and "Cho Mẹ" stay different wallets.
    private string[] Words(string text)
    {
        var pattern = string.Join('|', Names.Select(name => $@"(?<![\p{{L}}\p{{M}}]){Regex.Escape(name)}(?![\p{{L}}\p{{M}}])").Append(WordPattern));
        return [.. Regex.Matches(text, pattern, RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(250)).Select(m =>
            Names.Contains(m.Value, StringComparer.Ordinal) ? m.Value
            : m.Value == "–" ? "đến"
            : m.Value.Normalize(NormalizationForm.FormC).ToLowerInvariant())];
    }

    // Moved punctuation could attach a figure to the next label: "Ăn uống. 5 ₫ Giải trí".
    private bool KeepsClauses(string narrated)
    {
        var before = Placeholder().Matches(Masked);
        var after = Placeholder().Matches(narrated);
        return before.Zip(after).All(pair =>
            ClosesClause(Masked, pair.First) == ClosesClause(narrated, pair.Second) &&
            (OpensClause(Masked, pair.First) || !OpensClause(narrated, pair.Second)));
    }

    private static bool ClosesClause(string text, Match figure) =>
        ClauseEnd().IsMatch(text[(figure.Index + figure.Length)..]);

    private static bool OpensClause(string text, Match figure) =>
        text[..figure.Index].TrimEnd(' ') is { Length: > 0 } before && ".,;!\n".Contains(before[^1]);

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

    [GeneratedRegex(@"^(?:dạ,? )?chào bạn[,.!]? ", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex Greeting();

    [GeneratedRegex(@" (?:nhé|nha|ạ)(?=[.!]?$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex Closing();

    [GeneratedRegex(@"^ *(?:(?:nhé|nha|ạ) *)?(?:$|[.,;:!)–\n]|(?:và|đến)(?![\p{L}\p{M}]))", RegexOptions.CultureInvariant, 250)]
    private static partial Regex ClauseEnd();

    [GeneratedRegex(@"https?:|www\.|[<>`*#]|\]\(|[\p{Cc}-[\n]]", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex UnsafePattern();

    [GeneratedRegex(@"\b(?:trăm|nghìn|ngàn|triệu|t[ỷỉ](?!\s+(?:lệ|trọng|giá))|chục|mươi|gấp đôi|một nửa)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex NumberWord();
}
