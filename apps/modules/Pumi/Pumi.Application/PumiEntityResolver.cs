// Purpose: Resolve Vietnamese wallet, purpose, goal hints, text fingerprints and date validation for Pumi assistant queries.
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Pumi;

internal static partial class PumiEntityResolver
{
    internal const string InternalTransferClarifyMessage =
        "Câu này là chuyển tiền giữa hai ví. Pumi không tạo nháp cho chuyển nội bộ; hãy dùng chức năng Chuyển tiền nội bộ.";

    internal static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    internal static bool IsInternalTransferPhrase(string normalizedText) =>
        InternalTransferPattern().IsMatch(normalizedText);

    internal static string? ExtractTransactionSourceHint(string lower)
    {
        var match = TransactionSourcePhrasePattern().Match(lower);
        if (!match.Success)
        {
            return null;
        }

        var candidate = match.Groups[1].Value.Trim(' ', ',', '.', '?', ':');
        return string.IsNullOrWhiteSpace(candidate) || GenericWalletNounPattern().IsMatch(candidate)
            ? null
            : candidate;
    }

    internal static string? ExtractTransactionTargetHint(string lower)
    {
        var match = TransactionTargetPhrasePattern().Match(lower);
        if (!match.Success)
        {
            return null;
        }

        var candidate = match.Groups[1].Value.Trim(' ', ',', '.', '?', ':');
        return string.IsNullOrWhiteSpace(candidate) || GenericWalletNounPattern().IsMatch(candidate)
            ? null
            : candidate;
    }

    internal static List<WalletSummary> MatchSourcesExactOrType(IReadOnlyList<WalletSummary> wallets, string? explicitHint)
    {
        if (string.IsNullOrWhiteSpace(explicitHint)) return [];
        var lower = Normalize(explicitHint);
        var exact = wallets.Where(w => Normalize(w.Name) == lower).ToList();
        if (exact.Count > 0) return exact;

        if (lower is "tiền mặt" or "ví tiền mặt")
            return wallets.Where(w => w.SourceType == "cash").ToList();
        if (lower is "ngân hàng" or "ví ngân hàng" or "thẻ ngân hàng")
            return wallets.Where(w => w.SourceType == "bank").ToList();
        if (lower is "ví điện tử" or "tiền điện tử")
            return wallets.Where(w => w.SourceType == "ewallet").ToList();

        return [];
    }

    internal static List<WalletSummary> MatchSourcesWholePhraseInText(IReadOnlyList<WalletSummary> wallets, string lowerText)
    {
        var byName = wallets
            .Where(w => ContainsWholePhrase(lowerText, Normalize(w.Name)))
            .ToList();
        if (byName.Count > 0)
        {
            var maxLen = byName.Max(w => Normalize(w.Name).Length);
            return byName.Where(w => Normalize(w.Name).Length == maxLen).ToList();
        }

        if (ContainsWholePhrase(lowerText, "tiền mặt"))
            return wallets.Where(w => w.SourceType == "cash").ToList();
        if (ContainsWholePhrase(lowerText, "ngân hàng"))
            return wallets.Where(w => w.SourceType == "bank").ToList();
        if (ContainsWholePhrase(lowerText, "ví điện tử"))
            return wallets.Where(w => w.SourceType == "ewallet").ToList();

        return [];
    }

    internal static (PurposeSummary? Purpose, GoalSummary? Goal, bool AmbiguousOrUnmatched) ResolveTransactionTarget(
        string lowerText,
        string? explicitTargetHint,
        PurposeSummary[] activePurposes,
        GoalSummary[] activeGoals)
    {
        var prefersGoal = ContainsWholePhrase(lowerText, "mục tiêu");

        if (!string.IsNullOrWhiteSpace(explicitTargetHint))
        {
            var hint = Normalize(explicitTargetHint);
            var exactGoals = activeGoals.Where(g => Normalize(g.Name) == hint).ToList();
            var exactPurposes = activePurposes.Where(p => Normalize(p.Name) == hint).ToList();

            if (exactGoals.Count == 0 && exactPurposes.Count == 0 && !prefersGoal &&
                !ContainsWholePhrase(hint, "ăn uống") && MealAliasPattern().IsMatch(hint))
            {
                exactPurposes = activePurposes.Where(p => Normalize(p.Name) == "ăn uống").ToList();
            }

            if (prefersGoal && exactGoals.Count > 0)
            {
                exactPurposes.Clear();
            }

            if (exactGoals.Count == 1 && exactPurposes.Count == 0)
            {
                return (null, exactGoals[0], false);
            }

            if (exactPurposes.Count == 1 && exactGoals.Count == 0)
            {
                return (exactPurposes[0], null, false);
            }

            return (null, null, true);
        }

        var matchedGoals = activeGoals
            .Where(g => ContainsWholePhrase(lowerText, Normalize(g.Name)))
            .ToList();
        var matchedPurposes = activePurposes
            .Where(p => ContainsWholePhrase(lowerText, Normalize(p.Name)))
            .ToList();

        if (prefersGoal && matchedGoals.Count > 0)
        {
            matchedPurposes.Clear();
        }

        if (matchedGoals.Count == 0 && matchedPurposes.Count == 0 && MealAliasPattern().IsMatch(lowerText))
        {
            matchedPurposes = activePurposes.Where(p => Normalize(p.Name) == "ăn uống").ToList();
        }

        if (matchedGoals.Count == 0 && matchedPurposes.Count == 0)
        {
            return (null, null, false);
        }

        var maxLen = Math.Max(
            matchedGoals.Count > 0 ? matchedGoals.Max(g => Normalize(g.Name).Length) : 0,
            matchedPurposes.Count > 0 ? matchedPurposes.Max(p => Normalize(p.Name).Length) : 0);

        var bestGoals = matchedGoals.Where(g => Normalize(g.Name).Length == maxLen).ToList();
        var bestPurposes = matchedPurposes.Where(p => Normalize(p.Name).Length == maxLen).ToList();

        if (bestGoals.Count == 1 && bestPurposes.Count == 0)
        {
            return (null, bestGoals[0], false);
        }

        if (bestPurposes.Count == 1 && bestGoals.Count == 0)
        {
            return (bestPurposes[0], null, false);
        }

        return (null, null, true);
    }

    internal static string ComputeFingerprint(string raw) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)));

    internal static string Normalize(string value) =>
        WhitespaceRegex().Replace(value.Trim(), " ").ToLowerInvariant();

    internal static void ValidateRange(DateOnly from, DateOnly to, DateOnly today)
    {
        if (from > to || to > today || from < new DateOnly(1900, 1, 1))
        {
            throw new DraftRuleException("Khoảng ngày so sánh không hợp lệ hoặc vượt quá ngày hiện tại.");
        }
    }

    internal static string[] FilterMentionedNames(string text, IEnumerable<string> candidates)
    {
        var lower = Normalize(text);
        return candidates
            .Where(name => !string.IsNullOrWhiteSpace(name) && lower.Contains(Normalize(name), StringComparison.Ordinal))
            .Distinct(StringComparer.Ordinal)
            .ToArray();
    }

    internal static string? MatchWalletHintToken(string lower, WalletSummary[] sources)
    {
        var exact = sources.Where(s => lower.Contains(Normalize(s.Name), StringComparison.Ordinal)).ToArray();
        if (exact.Length > 0)
        {
            return exact.Length == 1 ? exact[0].Name : lower;
        }

        if (lower.Contains("tiền mặt", StringComparison.Ordinal)) return "tiền mặt";
        if (lower.Contains("ngân hàng", StringComparison.Ordinal)) return "ngân hàng";
        if (lower.Contains("ví điện tử", StringComparison.Ordinal)) return "ví điện tử";
        return null;
    }

    internal static string? MatchTargetHintToken(string lower, PurposeSummary[] purposes, GoalSummary[] goals)
    {
        var purpose = purposes.FirstOrDefault(p => lower.Contains(Normalize(p.Name), StringComparison.Ordinal));
        if (purpose is not null) return purpose.Name;
        var goal = goals.FirstOrDefault(g => lower.Contains(Normalize(g.Name), StringComparison.Ordinal));
        if (goal is not null) return goal.Name;
        if (MealAliasPattern().IsMatch(lower)) return "ăn uống";
        return null;
    }

    internal static List<WalletSummary> MatchSources(IReadOnlyList<WalletSummary> wallets, string? hint)
    {
        if (string.IsNullOrWhiteSpace(hint)) return [];
        var lower = Normalize(hint);
        var byName = wallets.Where(w =>
            lower.Contains(Normalize(w.Name), StringComparison.Ordinal) ||
            Normalize(w.Name).Contains(lower, StringComparison.Ordinal)).ToList();
        if (byName.Count > 0) return byName;

        if (lower.Contains("tiền mặt", StringComparison.Ordinal))
            return wallets.Where(w => w.SourceType == "cash").ToList();
        if (lower.Contains("ngân hàng", StringComparison.Ordinal))
            return wallets.Where(w => w.SourceType == "bank").ToList();
        if (lower.Contains("ví điện tử", StringComparison.Ordinal))
            return wallets.Where(w => w.SourceType == "ewallet").ToList();

        return [];
    }

    internal static List<WalletSummary> MatchSourcesByHint(IReadOnlyList<WalletSummary> wallets, string? explicitHint)
    {
        if (string.IsNullOrWhiteSpace(explicitHint)) return [];
        var lower = Normalize(explicitHint);
        var exact = wallets.Where(w => Normalize(w.Name) == lower).ToList();
        if (exact.Count > 0) return exact;

        if (lower is "tiền mặt" or "ví tiền mặt")
            return wallets.Where(w => w.SourceType == "cash").ToList();
        if (lower is "ngân hàng" or "ví ngân hàng" or "thẻ ngân hàng")
            return wallets.Where(w => w.SourceType == "bank").ToList();
        if (lower is "ví điện tử" or "tiền điện tử")
            return wallets.Where(w => w.SourceType == "ewallet").ToList();

        return wallets.Where(w => ContainsWholePhrase(Normalize(w.Name), lower)).ToList();
    }

    internal static List<PurposeSummary> MatchPurposes(IReadOnlyList<PurposeSummary> purposes, string? hint)
    {
        if (string.IsNullOrWhiteSpace(hint)) return [];
        var lower = Normalize(hint);
        var matched = purposes.Where(p =>
            lower.Contains(Normalize(p.Name), StringComparison.Ordinal) ||
            Normalize(p.Name).Contains(lower, StringComparison.Ordinal)).ToList();
        if (matched.Count > 0) return matched;

        if (MealAliasPattern().IsMatch(lower))
        {
            return purposes.Where(p => Normalize(p.Name) == "ăn uống").ToList();
        }

        return [];
    }

    internal static List<PurposeSummary> MatchPurposesByHint(IReadOnlyList<PurposeSummary> purposes, string? explicitHint)
    {
        if (string.IsNullOrWhiteSpace(explicitHint)) return [];
        var lower = Normalize(explicitHint);
        var exact = purposes.Where(p => Normalize(p.Name) == lower).ToList();
        if (exact.Count > 0) return exact;

        if (lower is "ăn uống" or "ăn trưa" or "ăn sáng" or "ăn tối")
            return purposes.Where(p => Normalize(p.Name) == "ăn uống").ToList();

        return purposes.Where(p => ContainsWholePhrase(Normalize(p.Name), lower)).ToList();
    }

    internal static List<GoalSummary> MatchGoals(IReadOnlyList<GoalSummary> goals, string? hint)
    {
        if (string.IsNullOrWhiteSpace(hint)) return [];
        var lower = Normalize(hint);
        return goals.Where(g =>
            lower.Contains(Normalize(g.Name), StringComparison.Ordinal) ||
            Normalize(g.Name).Contains(lower, StringComparison.Ordinal)).ToList();
    }

    internal static (string Key, string Name) ResolveGroupLabel(
        SpendingGroup group,
        Dictionary<Guid, string> purposeNames,
        Dictionary<Guid, string> goalNames)
    {
        if (group.GoalId is Guid goalId)
        {
            var label = goalNames.TryGetValue(goalId, out var gName) ? $"Mục tiêu · {gName}" : "Mục tiêu tiết kiệm";
            return ($"goal:{goalId}", label);
        }

        if (group.PurposeWalletId is Guid purposeId)
        {
            var label = purposeNames.TryGetValue(purposeId, out var pName) ? pName : "Ví mục đích";
            return ($"purpose:{purposeId}", label);
        }

        return ("unclassified", "Chi chưa phân loại");
    }

    internal static string? ResolveExplicitHint(string? extractedFromText, string? geminiHint) =>
        !string.IsNullOrWhiteSpace(extractedFromText) ? extractedFromText : geminiHint;

    internal static (string? SourceHint, string? PurposeHint) ExtractLocalScopedHints(
        string lower,
        WalletSummary[] sources,
        PurposeSummary[] purposes)
    {
        var allSourcesRequested = AllWalletsPhrasePattern().IsMatch(lower);
        var allPurposesRequested = AllPurposesPhrasePattern().IsMatch(lower);

        var extractedWallet = allSourcesRequested ? null : ExtractRequestedWalletName(lower);
        var extractedPurpose = allPurposesRequested ? null : ExtractRequestedPurposeName(lower);

        var sourceHint = extractedWallet
            ?? (allSourcesRequested
                ? null
                : sources.FirstOrDefault(s => lower.Contains(Normalize(s.Name), StringComparison.Ordinal))?.Name);
        var purposeHint = extractedPurpose
            ?? (allPurposesRequested
                ? null
                : purposes.FirstOrDefault(p => lower.Contains(Normalize(p.Name), StringComparison.Ordinal))?.Name);

        if (extractedWallet is not null &&
            sourceHint == extractedWallet &&
            extractedPurpose is null &&
            !ExplicitSourceKeywordPattern().IsMatch(lower) &&
            !sources.Any(s => Normalize(s.Name) == Normalize(extractedWallet)) &&
            purposes.Any(p => MatchesHintText(p.Name, extractedWallet)))
        {
            sourceHint = null;
        }

        return (sourceHint, purposeHint);
    }

    internal static DraftCandidatesSnapshot? DeserializeCandidates(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            return JsonSerializer.Deserialize<DraftCandidatesSnapshot>(json, JsonOptions);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    internal static string? ExtractRequestedWalletName(string lower)
    {
        if (AllWalletsPhrasePattern().IsMatch(lower))
        {
            return null;
        }

        var match = SpecificWalletQueryPattern().Match(lower);
        if (!match.Success)
        {
            return null;
        }

        var candidate = match.Groups[1].Value.Trim(' ', ',', '.', '?', ':');
        return string.IsNullOrWhiteSpace(candidate) || GenericWalletNounPattern().IsMatch(candidate)
            ? null
            : candidate;
    }

    internal static string? ExtractRequestedPurposeName(string lower)
    {
        if (AllPurposesPhrasePattern().IsMatch(lower))
        {
            return null;
        }

        var match = SpecificPurposeQueryPattern().Match(lower);
        if (!match.Success)
        {
            return null;
        }

        var candidate = match.Groups[1].Value.Trim(' ', ',', '.', '?', ':');
        return string.IsNullOrWhiteSpace(candidate) || GenericWalletNounPattern().IsMatch(candidate)
            ? null
            : candidate;
    }

    internal static string? ExtractRequestedBudgetTarget(string lower)
    {
        var cleaned = BudgetPrefixStripPattern().Replace(lower, " ");
        cleaned = ExplicitMonthPattern().Replace(cleaned, " ");
        cleaned = BudgetPeriodWordsStripPattern().Replace(cleaned, " ");
        cleaned = WhitespaceRegex().Replace(cleaned, " ").Trim(' ', ',', '.', '?', ':');
        if (string.IsNullOrWhiteSpace(cleaned) || GenericBudgetTargetPattern().IsMatch(cleaned))
        {
            return null;
        }

        return cleaned;
    }

    internal static bool IsAllWalletsPhrase(string lower) => AllWalletsPhrasePattern().IsMatch(lower);
    internal static bool IsAllPurposesPhrase(string lower) => AllPurposesPhrasePattern().IsMatch(lower);
    internal static bool HasExplicitSourceKeyword(string lower) => ExplicitSourceKeywordPattern().IsMatch(lower);
    internal static Match MatchExplicitMonth(string lower) => ExplicitMonthPattern().Match(lower);

    private const int RegexTimeoutMs = 250;
    private static readonly TimeSpan RegexTimeout = TimeSpan.FromMilliseconds(RegexTimeoutMs);

    private static bool ContainsWholePhrase(string fullNormalizedName, string normalizedHint)
    {
        if (string.IsNullOrWhiteSpace(normalizedHint) || normalizedHint.Length > fullNormalizedName.Length)
        {
            return false;
        }

        return Regex.IsMatch(
            fullNormalizedName,
            $@"(?<!\p{{L}}){Regex.Escape(normalizedHint)}(?!\p{{L}})",
            RegexOptions.CultureInvariant,
            RegexTimeout);
    }

    private static bool MatchesHintText(string entityName, string hint)
    {
        var normEntity = Normalize(entityName);
        var normHint = Normalize(hint);
        return normHint.Contains(normEntity, StringComparison.Ordinal) ||
               normEntity.Contains(normHint, StringComparison.Ordinal);
    }

    [GeneratedRegex(@"\b(?:ăn|phở|cơm|bún|cà\s*phê|trà\s*sữa|ăn\s*sáng|ăn\s*trưa|ăn\s*tối)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex MealAliasPattern();

    [GeneratedRegex(@"(?:tất\s*cả|các|toàn\s*bộ|mọi|từng)\s+(?:ví\s+)?(?:mục\s*đích|hạng\s*mục)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex AllPurposesPhrasePattern();

    [GeneratedRegex(@"(?:từ\s+)?ví\s+nguồn", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex ExplicitSourceKeywordPattern();

    [GeneratedRegex(@"(?:tất\s*cả|các|toàn\s*bộ|mọi|từng)\s+ví|ví\s+nào|toàn\s+bộ", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex AllWalletsPhrasePattern();

    [GeneratedRegex(@"(?:từ\s+ví\s+nguồn|ví\s+nguồn|từ\s+ví|theo\s+ví|ví)\s+(?!mục\s+đích|mục\s+tiêu|còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|như\s*thế\s*nào|là\s*bao\s*nhiêu|bao\s*nhiêu)(.+?)\s*(?=cho\s+(?:ví\s+)?mục\s+đích|ví\s+mục\s+đích|mục\s+đích|hạng\s+mục|còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|như\s*thế\s*nào|hiện\s*tại|hôm\s*nay|năm\s*này|là\s*bao\s*nhiêu|bao\s*nhiêu|trong\s+(?:kỳ|tháng|tuần|năm|khoảng|\d)|giữa\s|ngày\s|từ\s+ngày|vào\s+ngày|trong\s+ngày|từ\s+\d|kỳ\s|tháng\s|tuần\s|hôm\s|\d{1,2}\s*[–\-/]|$|\?)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex SpecificWalletQueryPattern();

    [GeneratedRegex(@"(?:cho\s+(?:ví\s+)?mục\s+đích|ví\s+mục\s+đích|mục\s+đích|hạng\s+mục)\s+(?!còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|như\s*thế\s*nào|là\s*bao\s*nhiêu|bao\s*nhiêu)(.+?)\s*(?=từ\s+ví|ví\s+nguồn|theo\s+ví|còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|hiện\s*tại|hôm\s*nay|năm\s*này|là\s*bao\s*nhiêu|bao\s*nhiêu|trong\s+(?:kỳ|tháng|tuần|năm|khoảng|\d)|giữa\s|ngày\s|từ\s+ngày|vào\s+ngày|trong\s+ngày|từ\s+\d|kỳ\s|tháng\s|tuần\s|hôm\s|\d{1,2}\s*[–\-/]|$|\?)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex SpecificPurposeQueryPattern();

    [GeneratedRegex(@"^(?:nào|của\s*(?:tôi|mình|em)|hiện\s*tại|nguồn|mục\s*đích|này|đó)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex GenericWalletNounPattern();

    [GeneratedRegex(@"tháng\s+(\d{1,2})(?:\s*(?:/|-|năm\s*)\s*(\d{4}))?", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex ExplicitMonthPattern();

    [GeneratedRegex(@"(?:gợi\s*ý|đề\s*xuất|điều\s*chỉnh|cân\s*đối|ngân\s*sách|phân\s*bổ|cho|vào|ví\s+mục\s+đích|mục\s+đích)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex BudgetPrefixStripPattern();

    [GeneratedRegex(@"(?:kỳ\s*trước|kì\s*trước|kỳ\s*này|kì\s*này|tháng\s*trước|tháng\s*này|(?:từ|đến|tới)\s*\d{1,2}\s*[–\-/]\s*\d{1,2}(?:[/\-]\d{2,4})?|\d{1,2}\s*[–\-/]\s*\d{1,2}(?:[/\-]\d{2,4})?|(?:từ|đến|tới)(?=\s|$))", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex BudgetPeriodWordsStripPattern();

    [GeneratedRegex(@"^(?:nào|tổng\s*quan|chung|tất\s*cả|các\s*ví|toàn\s*bộ)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex GenericBudgetTargetPattern();

    [GeneratedRegex(@"\s+", RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex WhitespaceRegex();

    [GeneratedRegex(@"(?<!\p{L})chuyển(?:\s+(?:khoản|trả))?(?!\p{L}).*(?<!\p{L})từ\s+\S.+?\s+(?:sang|qua|vào)\s+\S", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex InternalTransferPattern();

    [GeneratedRegex(@"(?<!\p{L})(?:từ\s+ví\s+nguồn|bằng\s+ví\s+nguồn|từ\s+ví|bằng\s+ví|ví\s+nguồn|ví|từ)\s+(?!mục\s+đích|mục\s+tiêu|nào|này|đó)(.+?)(?=\s+(?:vào|cho|mục\s+tiêu|mục\s+đích|hạng\s+mục|ngày|hôm|tháng|tuần|\d{1,2}[/\-])|[,.?]|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex TransactionSourcePhrasePattern();

    [GeneratedRegex(@"(?<!\p{L})(?:vào\s+(?:ví\s+)?(?:mục\s+đích|mục\s+tiêu|hạng\s+mục)|cho\s+(?:ví\s+)?(?:mục\s+đích|mục\s+tiêu|hạng\s+mục)|vào|cho)\s+(?!ví\s+nguồn)(.+?)(?=\s+(?:từ|bằng|ngày|hôm|tháng|tuần|\d{1,2}[/\-])|[,.?]|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex TransactionTargetPhrasePattern();
}
