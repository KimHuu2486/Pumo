// Purpose: Give every figure of a turn a descriptive identifier and restore figures only in verified answers.
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Pumo.Pumi;

/// <summary>Why an answer was rejected. The code is safe to log and the message goes back to the model.</summary>
internal sealed record PumiAnswerProblem(string Code, string Message);

/// <summary>Collects the figures returned during one turn. The model cites {{id}} instead of writing digits.</summary>
internal sealed partial class PumiFactSheet
{
    internal const string UnallocatedLabel = "Tiền chưa phân bổ";
    internal const string RankLabel = "Hạng ";
    internal const string DailyLimitLabel = "mỗi ngày nên chi tối đa";
    internal const string FirstDayOverLabel = "ngày có thể bắt đầu vượt";
    internal const string ProjectedExcessLabel = "dự kiến vượt đến cuối kỳ";
    private const int MaxIdLength = 60;
    private readonly Dictionary<string, PumiFact> _facts = new(StringComparer.Ordinal);
    private readonly string[] _names;
    private readonly string[] _numberedNames;

    internal PumiFactSheet(IEnumerable<string> ownNames)
    {
        _names = ownNames.Where(n => !string.IsNullOrWhiteSpace(n)).Distinct(StringComparer.Ordinal)
            .OrderByDescending(n => n.Length).ToArray();
        _numberedNames = _names.Where(n => n.Any(char.IsDigit)).ToArray();
    }

    /// <summary>Registers a figure. The identifier repeats its meaning, so a wrong citation is easier to avoid and detect.</summary>
    internal PumiFact Add(string label, string value)
    {
        if (_facts.Values.FirstOrDefault(f => f.Label == label && f.Value == value) is { } known)
        {
            return known;
        }

        var slug = Slug(label);
        var id = slug;
        for (var i = 2; _facts.ContainsKey(id); i++)
        {
            id = $"{slug}_{i}";
        }

        var fact = new PumiFact(id, label, value);
        _facts.Add(id, fact);
        return fact;
    }

    /// <summary>Replaces the figures of a backend sentence with citations. Wallet names stay readable.</summary>
    internal string Cite(string sentence, List<PumiFact> added) => PumiNarration.ReplaceFigures(sentence, _numberedNames, figure =>
    {
        var fact = _facts.Values.FirstOrDefault(f => f.Value == figure);
        if (fact is null)
        {
            fact = Add("Số trong ghi chú", figure);
            added.Add(fact);
        }

        return $"{{{{{fact.Id}}}}}";
    });

    internal static bool HasCitation(string? text) => text is not null && Citation().IsMatch(text);

    /// <summary>Restores cited figures, or returns null with a reason the model can act on.</summary>
    internal string? Render(string? text, out PumiAnswerProblem? problem)
    {
        var answer = text?.Trim();
        problem = null;
        if (string.IsNullOrEmpty(answer) || answer.Length > PumiNarration.MaxLength || PumiNarration.IsUnsafe(answer) ||
            answer.Contains(PumiConversationContext.StaleFigure, StringComparison.Ordinal))
        {
            problem = new("format", "Câu trả lời trống, quá dài hoặc có liên kết, ký hiệu định dạng.");
            return null;
        }

        var citations = Citation().Matches(answer);
        if (citations.FirstOrDefault(m => !_facts.ContainsKey(m.Groups[1].Value)) is not null)
        {
            problem = new("citation", "Có mã số liệu không tồn tại trong kết quả công cụ.");
            return null;
        }

        var visible = Citation().Replace(answer, "");
        foreach (var name in _numberedNames)
        {
            visible = visible.Replace(name, "", StringComparison.Ordinal);
        }

        if (visible.Any(char.IsDigit) || visible.Contains('{') || visible.Contains('}') || PumiNarration.HasNumberWord(visible))
        {
            problem = new("number", "Có con số tự viết. Mọi con số phải là mã trong hai dấu ngoặc nhọn. Nếu người dùng muốn ghi một khoản thu hoặc chi thì gọi create_transaction_draft.");
            return null;
        }

        if (MixesRanks([.. citations.Select(m => _facts[m.Groups[1].Value].Label)]))
        {
            problem = new("meaning", "Số tiền và thời điểm phải có cùng hạng.");
            return null;
        }

        if (OmitsOwner([.. citations.Select(m => _facts[m.Groups[1].Value].Label)], Citation().Replace(answer, "")) is { } unnamed)
        {
            problem = new("meaning", $"Phải nêu tên {unnamed} cạnh số liệu của mục đó.");
            return null;
        }

        for (var i = 0; i < citations.Count; i++)
        {
            var fact = _facts[citations[i].Groups[1].Value];
            var start = i == 0 ? 0 : citations[i - 1].Index + citations[i - 1].Length;
            var end = i + 1 < citations.Count ? citations[i + 1].Index : answer.Length;
            var before = answer[SentenceStart(answer, citations[i].Index)..citations[i].Index];
            var after = answer[(citations[i].Index + citations[i].Length)..end];
            var previous = i == 0 || citations[i - 1].Index < SentenceStart(answer, citations[i].Index)
                ? null
                : _facts[citations[i - 1].Groups[1].Value];
            if (MisplacesFirstDayOver(fact, previous, answer[start..citations[i].Index]) ||
                ContradictsWording(fact, answer[start..citations[i].Index]) ||
                NamesAnotherWallet(fact, before, after))
            {
                problem = new("meaning", $"Mã {fact.Id} nghĩa là \"{fact.Label}\", không khớp với câu đang dùng nó.");
                return null;
            }
        }

        var restored = Citation().Replace(answer, m => Explained(_facts[m.Groups[1].Value], answer, m));
        return restored.Length <= 2 * PumiNarration.MaxLength ? restored : null;
    }

    // Some figures mislead without a few words, so Pumo adds them when the sentence lacks them.
    private static readonly (string Label, string[] Wording, string Addition)[] RequiredWording =
    [
        (UnallocatedLabel, ["phân bổ"], "chưa phân bổ"),
        (DailyLimitLabel, ["mỗi ngày", "một ngày", "hằng ngày", "hàng ngày"], "mỗi ngày"),
        (ProjectedExcessLabel, ["cuối kỳ", "hết kỳ", "cuối tháng", "hết tháng"], "đến cuối kỳ")
    ];

    private static string Explained(PumiFact fact, string answer, Match citation)
    {
        var rule = RequiredWording.FirstOrDefault(r => fact.Label.EndsWith(r.Label, StringComparison.Ordinal));
        if (rule.Label is null)
        {
            return fact.Value;
        }

        var end = answer.IndexOfAny(['.', '!', '?', '\n'], citation.Index);
        var sentence = answer[SentenceStart(answer, citation.Index)..(end < 0 ? answer.Length : end)];
        return rule.Wording.Any(w => sentence.Contains(w, StringComparison.OrdinalIgnoreCase)) ? fact.Value : $"{fact.Value} {rule.Addition}";
    }

    // Figures of several wallets, or a change against another period, say nothing without the wallet's name.
    private string? OmitsOwner(string[] labels, string visible)
    {
        var owned = labels
            .Select(l => (Label: l, Owner: _names.FirstOrDefault(n => l.StartsWith(n + ",", StringComparison.Ordinal))))
            .Where(x => x.Owner is not null).ToArray();
        var several = owned.Select(x => x.Owner).Distinct().Count() > 1;
        return owned.FirstOrDefault(x =>
            (several || x.Label.EndsWith(", tăng", StringComparison.Ordinal) || x.Label.EndsWith(", giảm", StringComparison.Ordinal)) &&
            !visible.Contains(x.Owner!, StringComparison.OrdinalIgnoreCase)).Owner;
    }

    // A ranked amount next to dates must come with its own date, not with that of another rank.
    private static bool MixesRanks(string[] labels)
    {
        var ranked = labels.Where(l => l.StartsWith(RankLabel, StringComparison.Ordinal)).Select(l => l.Split(", ", 2)).ToArray();
        var dated = ranked.Where(p => PumiNarrowQuery.TimeLabels.Contains(p[1])).Select(p => p[0]).ToHashSet();
        return dated.Count > 0 && ranked.Any(p => !dated.Contains(p[0]));
    }

    // The projected excess belongs to the period end, not to the first day over.
    private static bool MisplacesFirstDayOver(PumiFact fact, PumiFact? previous, string between) =>
        fact.Label.EndsWith(FirstDayOverLabel, StringComparison.Ordinal) &&
        previous?.Label.EndsWith(ProjectedExcessLabel, StringComparison.Ordinal) == true &&
        OnDayWording().IsMatch(between);

    // Catches an amount cited with the wrong meaning, such as "đã vượt" followed by the amount spent.
    private bool ContradictsWording(PumiFact fact, string before)
    {
        if (ReversesDirection(fact.Label, before))
        {
            return true;
        }

        if (!fact.Value.EndsWith('₫') || fact.Label.StartsWith("Số trong ghi chú", StringComparison.Ordinal))
        {
            return false;
        }

        // The wallet's own name says nothing about the figure: "Thuê nhà" is not income.
        var owner = _names.FirstOrDefault(n => fact.Label.StartsWith(n + ",", StringComparison.Ordinal));
        var label = fact.Label[(owner?.Length ?? 0)..].ToLowerInvariant();
        if ((IncomeWording().IsMatch(before) && !IncomeLabel().IsMatch(label)) || NamesAnotherPeriod(label, before))
        {
            return true;
        }

        return ExceededWording().IsMatch(before)
            ? !(LimitWording().IsMatch(before) && label.EndsWith("được cấp", StringComparison.Ordinal)) &&
              !label.Contains("vượt", StringComparison.Ordinal)
            : SpentWording().IsMatch(before)
                ? !label.Contains("chi", StringComparison.Ordinal)
                : LeftWording().IsMatch(before) && !LeftLabel().IsMatch(label);
    }

    // "giảm" followed by a rise, or the reverse.
    private static bool ReversesDirection(string label, string before) =>
        (label.EndsWith("tăng", StringComparison.Ordinal) || label.EndsWith("nhiều hơn", StringComparison.Ordinal))
            ? FallWording().IsMatch(before)
            : (label.EndsWith("giảm", StringComparison.Ordinal) || label.EndsWith("ít hơn", StringComparison.Ordinal)) &&
              RiseWording().IsMatch(before);

    // "Tháng trước chi" followed by the amount of the later period. A sentence naming both periods is left alone.
    private static bool NamesAnotherPeriod(string label, string before)
    {
        var (earlier, later) = (EarlierWording().IsMatch(before), LaterWording().IsMatch(before));
        return earlier != later &&
            ((label == "chi khoảng trước" && later) || (label == "chi khoảng sau" && earlier));
    }

    // "Ăn uống còn {{giai_tri_con_lai}}": the nearest wallet named around the citation must be its own.
    private bool NamesAnotherWallet(PumiFact fact, string before, string after)
    {
        if (_names.FirstOrDefault(n => fact.Label.StartsWith(n + ",", StringComparison.Ordinal)) is not { } owner)
        {
            return false;
        }

        var nearest = _names
            .Select(name => (Name: name, Index: before.LastIndexOf(name, StringComparison.OrdinalIgnoreCase)))
            .Where(x => x.Index >= 0)
            .OrderByDescending(x => x.Index + x.Name.Length)
            .ThenByDescending(x => x.Name.Length)
            .FirstOrDefault().Name;
        return nearest is not null && nearest != owner && !after.Contains(owner, StringComparison.OrdinalIgnoreCase);
    }

    private static int SentenceStart(string text, int index) =>
        index == 0 ? 0 : text.LastIndexOfAny(['.', '!', '?', '\n'], index - 1) + 1;

    private static string Slug(string label)
    {
        var slug = new StringBuilder();
        foreach (var c in label.ToLowerInvariant().Replace('đ', 'd').Normalize(NormalizationForm.FormD))
        {
            if (char.IsAsciiLetterOrDigit(c))
            {
                slug.Append(c);
            }
            else if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark && slug.Length > 0 && slug[^1] != '_')
            {
                slug.Append('_');
            }
        }

        var result = slug.ToString(0, Math.Min(slug.Length, MaxIdLength)).Trim('_');
        return result.Length == 0 ? "so" : result;
    }

    [GeneratedRegex(@"\{\{([a-z0-9_]{1,70})\}\}", RegexOptions.CultureInvariant, 250)]
    private static partial Regex Citation();

    [GeneratedRegex(@"\bvượt(?:\s+\p{L}+){0,4}\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex ExceededWording();

    [GeneratedRegex(@"^[^,;]*\bvào(?:\s+ngày)?\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex OnDayWording();

    // "vượt mức được cấp {{...}}" names the limit itself, not the excess.
    [GeneratedRegex(@"\bvượt\s+(?:quá\s+)?(?:hạn\s+)?mức(?:\s+(?:ngân|sách|được|cấp|là)){0,4}\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex LimitWording();

    [GeneratedRegex(@"\b(?:đã|tổng)\s+chi(?:\s+(?:tiêu|hết|khoảng|là)){0,2}\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex SpentWording();

    [GeneratedRegex(@"\bthu(?:\s+(?:nhập|về|vào|được|khoảng|là)){0,3}\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex IncomeWording();

    [GeneratedRegex(@"\bthu\b", RegexOptions.CultureInvariant, 250)]
    private static partial Regex IncomeLabel();

    [GeneratedRegex(@"\b(?:tăng|nhiều hơn|cao hơn)(?:\s+(?:thêm|lên|khoảng|tới|đến|là|mạnh|nhẹ)){0,2}\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex RiseWording();

    [GeneratedRegex(@"\b(?:giảm|ít hơn|thấp hơn)(?:\s+(?:bớt|xuống|đi|được|khoảng|tới|đến|là|mạnh|nhẹ)){0,2}\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex FallWording();

    [GeneratedRegex(@"\b(?:tháng|tuần|kỳ|khoảng|quý|năm|hôm)\s+(?:trước|qua)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex EarlierWording();

    [GeneratedRegex(@"\b(?:tháng|tuần|kỳ|khoảng|quý|năm|hôm)\s+(?:này|nay|sau)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex LaterWording();

    [GeneratedRegex(@"\bcòn(?:\s+(?:lại|khoảng|đúng|là)){0,2}\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex LeftWording();

    [GeneratedRegex(@"còn|chưa|số dư|tổng các ví", RegexOptions.CultureInvariant, 250)]
    private static partial Regex LeftLabel();
}
