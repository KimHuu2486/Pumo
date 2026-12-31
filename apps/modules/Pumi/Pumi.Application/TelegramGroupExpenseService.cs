// Purpose: Parse Vietnamese group expense splits and track shared debts with inline settlement buttons in Telegram groups.
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Pumo.BuildingBlocks;

namespace Pumo.Pumi;

/// <summary>Persistence port for Telegram group expense bills and member debt shares.</summary>
public interface ITelegramGroupExpenseStore
{
    Task<TelegramGroupExpense?> FindByDedupKeyAsync(string chatId, string dedupKey, CancellationToken ct);
    Task AddExpenseAsync(TelegramGroupExpense expense, CancellationToken ct);
    Task<List<TelegramGroupExpense>> ListOpenExpensesAsync(string chatId, int limit, CancellationToken ct);
    Task<(TelegramGroupExpenseShare Share, TelegramGroupExpense Expense)?> FindShareWithExpenseAsync(string chatId, Guid shareId, CancellationToken ct);
    Task<TelegramGroupExpense?> FindExpenseAsync(string chatId, Guid expenseId, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}

/// <summary>One parsed debtor slot produced by <see cref="TelegramGroupExpenseParser"/>.</summary>
public sealed record ParsedGroupDebtor(string DebtorKey, string DisplayName, bool IsNamed);

/// <summary>Parsed representation of a shared expense command in a Telegram group chat.</summary>
public sealed record ParsedGroupSplit(
    string Description,
    long TotalAmountVnd,
    int ParticipantCount,
    long PerPersonVnd,
    long PayerRemainderVnd,
    IReadOnlyList<ParsedGroupDebtor> Debtors);

/// <summary>Deterministic Vietnamese parser for Telegram group expense splitting commands.</summary>
public static partial class TelegramGroupExpenseParser
{
    public const long MinAmountVnd = 1_000;
    public const long MaxAmountVnd = 1_000_000_000;
    public const int MinParticipants = 2;
    public const int MaxParticipants = 30;
    private const int MaxDescriptionLength = 120;

    /// <summary>Parses a Vietnamese <c>/chia</c>, <c>/split</c>, or <c>@bot</c> group split message into an exact integer VND split.</summary>
    public static bool TryParseSplit(
        string rawText,
        string? botUsername,
        string payerDisplayName,
        out ParsedGroupSplit? parsed,
        out string? error,
        string? payerUsername = null)
    {
        parsed = null;
        error = null;
        if (string.IsNullOrWhiteSpace(rawText))
        {
            error = "Bạn nhập giúp số tiền và số người nhé. Ví dụ: /chia ăn lẩu 680k 4 người";
            return false;
        }

        var working = rawText.Trim();
        var cleanBot = botUsername?.Trim().TrimStart('@');

        // Strip leading /chia or /split (with optional @botUsername).
        working = LeadingCommandPattern().Replace(working, "");

        // Strip @botUsername mentions so the bot is never counted as a debtor.
        if (!string.IsNullOrWhiteSpace(cleanBot))
        {
            working = Regex.Replace(
                working,
                $@"@{Regex.Escape(cleanBot)}\b",
                " ",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,
                TimeSpan.FromMilliseconds(200));
        }

        working = working.Trim();
        if (string.IsNullOrWhiteSpace(working))
        {
            error = "Ví dụ dùng lệnh: /chia ăn lẩu 680k 4 người hoặc /chia trà sữa 120k @An @Bình";
            return false;
        }

        if (!TryExtractAmount(working, out var amountVnd, out var amountStart, out var amountLength))
        {
            error = "Chưa tìm thấy số tiền hợp lệ. Ví dụ: /chia ăn lẩu 680k 4 người hoặc /chia 1,2tr @An @Bình";
            return false;
        }

        if (amountVnd < MinAmountVnd || amountVnd > MaxAmountVnd)
        {
            error = $"Số tiền mỗi khoản cần từ {FormatVnd(MinAmountVnd)} đến {FormatVnd(MaxAmountVnd)}.";
            return false;
        }

        var beforeAmount = working[..amountStart].Trim();
        var afterAmount = working[(amountStart + amountLength)..].Trim();
        var combinedWithoutAmount = $"{beforeAmount} {afterAmount}".Trim();

        List<ParsedGroupDebtor>? debtors = null;
        var descriptionSource = combinedWithoutAmount;

        // 1. Prefer @mentions (excluding payer self-mention, case-insensitive dedup).
        var payerClean = payerDisplayName.Trim().TrimStart('@');
        var payerUserClean = payerUsername?.Trim().TrimStart('@');
        var mentionMatches = MentionPattern().Matches(combinedWithoutAmount);
        if (mentionMatches.Count > 0)
        {
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var named = new List<ParsedGroupDebtor>();
            foreach (Match m in mentionMatches)
            {
                var handle = m.Groups["user"].Value.Trim();
                if (handle.Length == 0) continue;
                if (!string.IsNullOrWhiteSpace(cleanBot) && string.Equals(handle, cleanBot, StringComparison.OrdinalIgnoreCase)) continue;
                if (!string.IsNullOrWhiteSpace(payerClean) && string.Equals(handle, payerClean, StringComparison.OrdinalIgnoreCase)) continue;
                if (!string.IsNullOrWhiteSpace(payerUserClean) && string.Equals(handle, payerUserClean, StringComparison.OrdinalIgnoreCase)) continue;
                if (seen.Add(handle))
                {
                    named.Add(new ParsedGroupDebtor($"@{handle.ToLowerInvariant()}", $"@{handle}", true));
                }
            }

            if (named.Count > 0)
            {
                debtors = named;
                descriptionSource = MentionPattern().Replace(combinedWithoutAmount, " ");
            }
        }

        // 2. Otherwise look for explicit headcount: "4 người", "chia đều 4", "/4", or trailing "4".
        if (debtors is null)
        {
            var countMatch = ExplicitCountPattern().Match(combinedWithoutAmount);
            if (countMatch.Success &&
                int.TryParse(countMatch.Groups["n"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var count))
            {
                if (count < MinParticipants || count > MaxParticipants)
                {
                    error = $"Số người chia cần từ {MinParticipants} đến {MaxParticipants}.";
                    return false;
                }

                debtors = BuildAnonymousDebtors(count);
                descriptionSource = combinedWithoutAmount.Remove(countMatch.Index, countMatch.Length);
            }
            else if (TryExtractTrailingCount(afterAmount, out var trailingCount, out var trimmedAfter))
            {
                if (trailingCount < MinParticipants || trailingCount > MaxParticipants)
                {
                    error = $"Số người chia cần từ {MinParticipants} đến {MaxParticipants}.";
                    return false;
                }

                debtors = BuildAnonymousDebtors(trailingCount);
                descriptionSource = $"{beforeAmount} {trimmedAfter}";
            }
        }

        // 3. Otherwise parse comma-separated participant names after the amount (e.g. "/chia ăn lẩu 680k An, Bình, Cường").
        if (debtors is null && afterAmount.Contains(','))
        {
            var cleanedAfter = TrailingFillerPattern().Replace(afterAmount, "").Trim();
            var parts = cleanedAfter.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(p => p.Length is >= 1 and <= 40 && !FillerPhrasePattern().IsMatch(p))
                .ToList();

            if (parts.Count >= 1)
            {
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var named = new List<ParsedGroupDebtor>();
                foreach (var p in parts)
                {
                    var key = p.ToLowerInvariant();
                    var cleanPart = p.TrimStart('@');
                    if (!string.IsNullOrWhiteSpace(payerClean) && string.Equals(cleanPart, payerClean, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!string.IsNullOrWhiteSpace(payerUserClean) && string.Equals(cleanPart, payerUserClean, StringComparison.OrdinalIgnoreCase)) continue;
                    if (seen.Add(key))
                    {
                        named.Add(new ParsedGroupDebtor($"name:{key}", p, true));
                    }
                }

                if (named.Count >= 1 && named.Count + 1 <= MaxParticipants)
                {
                    debtors = named;
                    descriptionSource = beforeAmount;
                }
            }
        }

        if (debtors is null || debtors.Count == 0)
        {
            error = "Chưa rõ chia cho mấy người. Ví dụ: /chia ăn lẩu 680k 4 người hoặc /chia trà sữa 120k @An @Bình";
            return false;
        }

        var participantCount = debtors.Count + 1;
        if (participantCount < MinParticipants || participantCount > MaxParticipants)
        {
            error = $"Số người chia cần từ {MinParticipants} đến {MaxParticipants}.";
            return false;
        }

        var perPersonVnd = amountVnd / participantCount;
        if (perPersonVnd <= 0)
        {
            error = "Số tiền mỗi người quá nhỏ.";
            return false;
        }

        var remainder = amountVnd % participantCount;
        var description = CleanDescription(descriptionSource);
        parsed = new ParsedGroupSplit(description, amountVnd, participantCount, perPersonVnd, remainder, debtors);
        return true;
    }

    /// <summary>Formats an integer VND amount using Vietnamese thousand separators.</summary>
    public static string FormatVnd(long amount) => PumiMessageFormatter.FormatVnd(amount);

    private static List<ParsedGroupDebtor> BuildAnonymousDebtors(int participantCount) =>
        Enumerable.Range(2, participantCount - 1)
            .Select(i => new ParsedGroupDebtor("", $"Người {i}", false))
            .ToList();

    private static bool TryExtractTrailingCount(string afterAmount, out int count, out string remainingAfter)
    {
        count = 0;
        remainingAfter = afterAmount;
        var m = TrailingCountPattern().Match(afterAmount);
        if (!m.Success) return false;
        if (!int.TryParse(m.Groups["n"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out count))
            return false;
        remainingAfter = afterAmount.Remove(m.Index, m.Length).Trim();
        return true;
    }

    private static bool TryExtractAmount(string text, out long amountVnd, out int start, out int length)
    {
        amountVnd = 0;
        start = 0;
        length = 0;

        // 1. Compound millions: e.g. "1tr2" or "2tr500" (no whitespace before minor digits so "1tr 4 người" keeps count=4).
        var compound = CompoundMillionPattern().Match(text);
        if (compound.Success &&
            long.TryParse(compound.Groups["major"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var major) &&
            major <= MaxAmountVnd / 1_000_000L)
        {
            var minorRaw = compound.Groups["minor"].Value;
            var multiplier = minorRaw.Length switch { 1 => 100_000L, 2 => 10_000L, _ => 1_000L };
            if (long.TryParse(minorRaw, NumberStyles.None, CultureInfo.InvariantCulture, out var minor))
            {
                amountVnd = major * 1_000_000L + minor * multiplier;
                start = compound.Index;
                length = compound.Length;
                return true;
            }
        }

        // 2. Unit amounts: "680k", "1.200k", "1.2tr", "1,5 triệu", "680 nghìn", "680 ngàn"
        var unit = UnitAmountPattern().Match(text);
        if (unit.Success)
        {
            var rawNum = unit.Groups["num"].Value;
            var unitRaw = unit.Groups["unit"].Value.ToLowerInvariant();
            var isThousandUnit = unitRaw is "k" or "nghìn" or "nghin" or "ngàn" or "ngan";
            var numText = isThousandUnit && GroupedThousandsPattern().IsMatch(rawNum)
                ? rawNum.Replace(".", "", StringComparison.Ordinal).Replace(",", "", StringComparison.Ordinal)
                : rawNum.Replace(',', '.');
            if (decimal.TryParse(numText, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var value))
            {
                var factor = unitRaw is "tr" or "triệu" or "trieu" or "m" ? 1_000_000m : 1_000m;
                if (value > MaxAmountVnd / factor)
                {
                    return false;
                }
                amountVnd = (long)decimal.Round(value * factor, 0, MidpointRounding.AwayFromZero);
                start = unit.Index;
                length = unit.Length;
                return true;
            }
        }

        // 3. Plain VND numbers: "680.000đ", "680,000 VND", or standalone >= 1000 integer "680000"
        var plain = PlainAmountPattern().Match(text);
        if (plain.Success)
        {
            var digits = plain.Groups["num"].Value.Replace(".", "").Replace(",", "");
            if (long.TryParse(digits, NumberStyles.None, CultureInfo.InvariantCulture, out var parsedVal) && parsedVal >= 1000)
            {
                amountVnd = parsedVal;
                start = plain.Index;
                length = plain.Length;
                return true;
            }
        }

        return false;
    }

    private static string CleanDescription(string raw)
    {
        var text = FillerPhrasePattern().Replace(raw, " ");
        text = Regex.Replace(text, @"[,;:|/\-]+", " ", RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(200));
        text = Regex.Replace(text, @"\s+", " ", RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(200)).Trim();
        if (string.IsNullOrWhiteSpace(text)) return "Chi tiêu nhóm";
        return text.Length <= MaxDescriptionLength ? text : text[..MaxDescriptionLength].Trim();
    }

    [GeneratedRegex(@"^/(?:chia|split)(?:@[A-Za-z0-9_]+)?\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex LeadingCommandPattern();

    [GeneratedRegex(@"@(?<user>[\p{L}\p{N}_]{2,64})", RegexOptions.CultureInvariant, 250)]
    private static partial Regex MentionPattern();

    [GeneratedRegex(@"(?:(?<!\d)(?<n>\d{1,2})\s*(?:người|nguoi|ng|mem|bạn|ban|slot)\b|(?:chia\s*(?:đều|deu)?)\s*(?<n>\d{1,2})\b|(?<=^|\s)/\s*(?<n>\d{1,2})\b)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex ExplicitCountPattern();

    [GeneratedRegex(@"(?:^|\s)(?<n>\d{1,2})\s*$", RegexOptions.CultureInvariant, 250)]
    private static partial Regex TrailingCountPattern();

    [GeneratedRegex(@"(?<![\d/\-\p{L}])(?<major>\d{1,3})\s*(?:tr|triệu|trieu)(?<minor>\d{1,3})(?!(?:[.,]\d)|[\d/\-\p{L}])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex CompoundMillionPattern();

    [GeneratedRegex(@"^(?:\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+)$", RegexOptions.CultureInvariant, 250)]
    private static partial Regex GroupedThousandsPattern();

    [GeneratedRegex(@"(?<![\d/\-\p{L}])(?<num>\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d{1,2})?)\s*(?<unit>triệu|trieu|nghìn|nghin|ngàn|ngan|tr|k|m)(?!(?:[.,]\d)|[\d/\-\p{L}])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex UnitAmountPattern();

    [GeneratedRegex(@"(?<![\d/\-\p{L}])(?<num>\d{1,3}(?:[.,]\d{3})+|\d{4,10})(?:\s*(?:đ|d|vnd|vnđ))?(?!(?:[.,]\d)|[\d/\-\p{L}])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex PlainAmountPattern();

    [GeneratedRegex(@"\b(?:chia\s*đều|chia\s*deu|tôi\s*trả\s*trước|toi\s*tra\s*truoc|mình\s*trả\s*trước|minh\s*tra\s*truoc|em\s*trả\s*trước|anh\s*trả\s*trước|trả\s*trước|tra\s*truoc|tôi\s*trả|mình\s*trả|split|chia)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex FillerPhrasePattern();

    [GeneratedRegex(@"(?:,?\s*(?:tôi|mình|em|anh)\s*trả(?:\s*trước)?\.?)\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 250)]
    private static partial Regex TrailingFillerPattern();
}

/// <summary>Application service handling Telegram group expense splitting, debt summary and inline settlement callbacks.</summary>
public sealed class TelegramGroupExpenseService(
    IUnitOfWork unitOfWork,
    ITelegramGroupExpenseStore store,
    TimeProvider clock,
    ITelegramBotClient? botClient = null)
{
    public const string CallbackPrefix = "grp:";
    private const int MaxOpenExpensesListed = 30;
    private const int MaxInlineShareButtons = 30;

    internal const string GroupHelpText =
        "👥 Chi tiêu nhóm với Pumi:\n" +
        "• Chia đều theo số người: /chia ăn lẩu 680k 4 người\n" +
        "• Chia theo tag: /chia trà sữa 120k @An @Bình\n" +
        "• Chia theo tên: /chia cafe 150k An, Bình\n" +
        "• Xem công nợ: /congno\n\n" +
        "Bấm nút bên dưới mỗi khoản để đánh dấu Đã trả hoặc Hủy (chỉ người tạo khoản mới hủy được).";

    /// <summary>Returns true only for explicit group commands, <c>grp:</c> button callbacks, or direct mentions of this bot.</summary>
    public bool IsRelevant(TelegramBotIncomingUpdate incoming)
    {
        if (!string.IsNullOrWhiteSpace(incoming.CallbackData))
        {
            return incoming.CallbackData.Trim().StartsWith(CallbackPrefix, StringComparison.OrdinalIgnoreCase);
        }

        if (string.IsNullOrWhiteSpace(incoming.Text))
        {
            return false;
        }

        var text = incoming.Text.Trim();
        var cleanBot = botClient?.BotUsername?.Trim().TrimStart('@');

        if (text.StartsWith('/'))
        {
            var firstToken = text.Split(' ', 2)[0];
            var atIdx = firstToken.IndexOf('@');
            if (atIdx >= 0)
            {
                var targetBot = firstToken[(atIdx + 1)..];
                if (string.IsNullOrWhiteSpace(cleanBot) || !string.Equals(targetBot, cleanBot, StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
            }

            var cmd = (atIdx >= 0 ? firstToken[..atIdx] : firstToken).ToLowerInvariant();
            return cmd is "/chia" or "/split" or "/congno" or "/no" or "/nhom" or "/help";
        }

        if (!string.IsNullOrWhiteSpace(cleanBot) &&
            text.Contains($"@{cleanBot}", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return false;
    }

    internal async Task<BotReply> BuildReplyAsync(TelegramBotIncomingUpdate incoming, CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(incoming.CallbackData))
        {
            return await HandleCallbackAsync(incoming, ct);
        }

        var text = incoming.Text?.Trim() ?? "";
        var cleanBot = botClient?.BotUsername?.Trim().TrimStart('@');
        var lower = text.ToLowerInvariant();
        var cmd = lower.StartsWith('/') ? NormalizeCommand(lower) : "";

        if (cmd == "/help" || IsBareMentionHelp(text, cleanBot))
        {
            return new BotReply(GroupHelpText);
        }

        if (cmd is "/congno" or "/no" or "/nhom" || IsMentionSummary(text, cleanBot))
        {
            return await BuildSummaryReplyAsync(incoming.ChatId, ct);
        }

        return await HandleCreateSplitAsync(incoming, cleanBot, ct);
    }

    private async Task<BotReply> HandleCreateSplitAsync(TelegramBotIncomingUpdate incoming, string? cleanBot, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(incoming.SenderId))
        {
            return new BotReply("Chưa xác định được người tạo khoản chi.");
        }

        var rawPayerName = string.IsNullOrWhiteSpace(incoming.SenderName) ? "Bạn" : incoming.SenderName.Trim();
        var cleanUsername = incoming.SenderUsername?.Trim().TrimStart('@');
        var payerName = ClampName(
            !string.IsNullOrWhiteSpace(cleanUsername) && !rawPayerName.StartsWith('@') && !rawPayerName.Contains($"(@{cleanUsername})", StringComparison.OrdinalIgnoreCase)
                ? $"{rawPayerName} (@{cleanUsername})"
                : rawPayerName);
        if (!TelegramGroupExpenseParser.TryParseSplit(incoming.Text ?? "", cleanBot, rawPayerName, out var parsed, out var error, cleanUsername) ||
            parsed is null)
        {
            return new BotReply(error ?? GroupHelpText);
        }

        var now = clock.GetUtcNow();
        var expenseId = Guid.NewGuid();
        var dedupKey = string.IsNullOrWhiteSpace(incoming.DedupKey) ? null : incoming.DedupKey.Trim();

        TelegramGroupExpense? saved = null;
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync($"tg-group:{incoming.ChatId}", AdvisoryLockNamespaces.IdentityLookup, token);

            if (dedupKey is not null)
            {
                var existing = await store.FindByDedupKeyAsync(incoming.ChatId, dedupKey, token);
                if (existing is not null)
                {
                    saved = existing;
                    return;
                }
            }

            var expense = new TelegramGroupExpense
            {
                Id = expenseId,
                TelegramChatId = incoming.ChatId.Trim(),
                MessageDedupKey = dedupKey,
                PayerTelegramUserId = string.IsNullOrWhiteSpace(incoming.SenderId) ? incoming.ChatId.Trim() : incoming.SenderId.Trim(),
                PayerDisplayName = payerName,
                Description = parsed.Description,
                TotalAmountVnd = parsed.TotalAmountVnd,
                ParticipantCount = parsed.ParticipantCount,
                CreatedAt = now,
                Shares = parsed.Debtors.Select((d, idx) => new TelegramGroupExpenseShare
                {
                    Id = Guid.NewGuid(),
                    ExpenseId = expenseId,
                    TelegramChatId = incoming.ChatId.Trim(),
                    DebtorKey = d.IsNamed ? d.DebtorKey : $"slot:{expenseId:N}:{idx + 2}",
                    DebtorDisplayName = d.DisplayName,
                    IsNamed = d.IsNamed,
                    AmountVnd = parsed.PerPersonVnd
                }).ToList()
            };

            await store.AddExpenseAsync(expense, token);
            await store.SaveChangesAsync(token);
            saved = expense;
        }, ct: ct);

        return FormatExpenseReply(saved!);
    }

    private async Task<BotReply> BuildSummaryReplyAsync(string chatId, CancellationToken ct)
    {
        var open = await store.ListOpenExpensesAsync(chatId.Trim(), MaxOpenExpensesListed, ct);
        if (open.Count == 0)
        {
            return new BotReply("🎉 Nhóm hiện không có công nợ nào chưa thanh toán.");
        }

        var sb = new StringBuilder();
        sb.Append($"📒 Công nợ nhóm ({open.Count} khoản đang mở):\n");

        // Compute net pairwise balances strictly for IsNamed debtors (anonymous slots stay per-bill).
        var pairBalances = new Dictionary<(string Debtor, string Payer), (long Amount, string DebtorName, string PayerName)>();
        var anonLines = new List<string>();
        var unpaidButtons = new List<TelegramGroupExpenseShare>();

        foreach (var expense in open)
        {
            var unpaid = expense.Shares.Where(s => s.PaidAt is null).ToList();
            if (unpaid.Count == 0) continue;

            var payerKey = NormalizePersonKey(expense.PayerDisplayName, expense.PayerTelegramUserId);
            var remainingTotal = unpaid.Sum(s => s.AmountVnd);
            sb.Append($"\n• {expense.Description} · {TelegramGroupExpenseParser.FormatVnd(expense.TotalAmountVnd)}\n   {expense.PayerDisplayName} còn nhận {TelegramGroupExpenseParser.FormatVnd(remainingTotal)}");

            foreach (var share in unpaid)
            {
                if (unpaidButtons.Count < MaxInlineShareButtons)
                {
                    unpaidButtons.Add(share);
                }

                if (share.IsNamed)
                {
                    var key = (share.DebtorKey, payerKey);
                    var existing = pairBalances.GetValueOrDefault(key, (0, share.DebtorDisplayName, expense.PayerDisplayName));
                    pairBalances[key] = (existing.Amount + share.AmountVnd, existing.DebtorName, existing.PayerName);
                }
                else
                {
                    anonLines.Add($"• {share.DebtorDisplayName} → {expense.PayerDisplayName}: {TelegramGroupExpenseParser.FormatVnd(share.AmountVnd)} ({expense.Description})");
                }
            }
        }

        var netLines = ComputeNetNamedLines(pairBalances);
        if (netLines.Count > 0)
        {
            sb.Append("\n\n💸 Tổng hợp theo người:");
            foreach (var line in netLines)
            {
                sb.Append('\n').Append(line);
            }
        }

        if (anonLines.Count > 0)
        {
            sb.Append("\n\n👥 Phần chưa gắn tên:");
            foreach (var line in anonLines.Take(10))
            {
                sb.Append('\n').Append(line);
            }

            if (anonLines.Count > 10)
            {
                sb.Append($"\n• … và {anonLines.Count - 10} phần khác");
            }
        }

        var keyboard = BuildShareKeyboard(unpaidButtons, includeCancelExpenseId: null);
        if (open.Count >= MaxOpenExpensesListed)
        {
            sb.Append($"\n\n(Hiển thị {MaxOpenExpensesListed} khoản mới nhất.)");
        }
        return new BotReply(CapTelegramText(sb.ToString(), 3800), keyboard);
    }

    private async Task<BotReply> HandleCallbackAsync(TelegramBotIncomingUpdate incoming, CancellationToken ct)
    {
        var data = incoming.CallbackData!.Trim();
        var parts = data.Split(':', 3);
        if (parts.Length != 3 || !Guid.TryParseExact(parts[2], "N", out var targetId))
        {
            return new BotReply(null, Toast: "Thao tác không hợp lệ.");
        }

        var action = parts[1].ToLowerInvariant();
        if (action == "pay")
        {
            return await HandleSettleShareAsync(incoming, targetId, ct);
        }

        if (action == "del")
        {
            return await HandleCancelExpenseAsync(incoming, targetId, ct);
        }

        return new BotReply(null, Toast: "Thao tác không hợp lệ.");
    }

    private async Task<BotReply> HandleSettleShareAsync(TelegramBotIncomingUpdate incoming, Guid shareId, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(incoming.SenderId))
        {
            return new BotReply(null, Toast: "Chưa xác định được người thao tác.");
        }

        var now = clock.GetUtcNow();
        var settledByName = ClampName(string.IsNullOrWhiteSpace(incoming.SenderName) ? "Thành viên" : incoming.SenderName.Trim());
        var settledById = incoming.SenderId.Trim();

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync($"tg-group:{incoming.ChatId}", AdvisoryLockNamespaces.IdentityLookup, token);

            var found = await store.FindShareWithExpenseAsync(incoming.ChatId.Trim(), shareId, token);
            if (found is null)
            {
                return new BotReply(null, Toast: "Không tìm thấy khoản nợ trong nhóm này.");
            }

            var (share, expense) = found.Value;
            if (expense.CancelledAt is not null)
            {
                return new BotReply(null, Toast: "Khoản chi này đã bị hủy.");
            }

            if (!string.Equals(expense.PayerTelegramUserId, settledById, StringComparison.Ordinal))
            {
                return new BotReply(null, Toast: "Chỉ người trả trước mới có thể xác nhận đã nhận tiền.");
            }

            if (share.PaidAt is not null)
            {
                return new BotReply(null, Toast: "Phần này đã được đánh dấu trả trước đó.");
            }

            share.PaidAt = now;
            share.SettledByTelegramUserId = settledById;
            share.SettledByName = settledByName;
            await store.SaveChangesAsync(token);

            var remaining = expense.Shares.Where(s => s.PaidAt is null).ToList();
            if (remaining.Count == 0)
            {
                return new BotReply(
                    $"🎉 {share.DebtorDisplayName} đã trả {TelegramGroupExpenseParser.FormatVnd(share.AmountVnd)} cho {expense.PayerDisplayName}.\nKhoản \"{expense.Description}\" đã tất toán đủ!",
                    Toast: "Đã tất toán đủ!");
            }

            var remainingTotal = remaining.Sum(s => s.AmountVnd);
            var text =
                $"✅ {share.DebtorDisplayName} đã trả {TelegramGroupExpenseParser.FormatVnd(share.AmountVnd)} cho {expense.PayerDisplayName}.\n" +
                $"Khoản \"{expense.Description}\" còn lại {remaining.Count} phần ({TelegramGroupExpenseParser.FormatVnd(remainingTotal)}).";
            return new BotReply(text, BuildShareKeyboard(remaining.Take(MaxInlineShareButtons).ToList(), null), Toast: "Đã đánh dấu đã trả.");
        }, ct: ct);
    }

    private async Task<BotReply> HandleCancelExpenseAsync(TelegramBotIncomingUpdate incoming, Guid expenseId, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(incoming.SenderId))
        {
            return new BotReply(null, Toast: "Chưa xác định được người thao tác.");
        }

        var senderId = incoming.SenderId.Trim();
        var now = clock.GetUtcNow();

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync($"tg-group:{incoming.ChatId}", AdvisoryLockNamespaces.IdentityLookup, token);

            var expense = await store.FindExpenseAsync(incoming.ChatId.Trim(), expenseId, token);
            if (expense is null)
            {
                return new BotReply(null, Toast: "Không tìm thấy khoản chi trong nhóm này.");
            }

            if (!string.Equals(expense.PayerTelegramUserId, senderId, StringComparison.Ordinal))
            {
                return new BotReply(null, Toast: "Chỉ người tạo khoản chi mới có thể hủy.");
            }

            if (expense.CancelledAt is not null)
            {
                return new BotReply(null, Toast: "Khoản chi này đã bị hủy trước đó.");
            }

            expense.CancelledAt = now;
            await store.SaveChangesAsync(token);

            return new BotReply(
                $"🗑 Đã hủy khoản chi \"{expense.Description}\" ({TelegramGroupExpenseParser.FormatVnd(expense.TotalAmountVnd)}).",
                Toast: "Đã hủy khoản chi.");
        }, ct: ct);
    }

    private static BotReply FormatExpenseReply(TelegramGroupExpense expense)
    {
        var perPerson = expense.Shares.Count > 0 ? expense.Shares[0].AmountVnd : expense.TotalAmountVnd / Math.Max(1, expense.ParticipantCount);
        var receivable = expense.Shares.Where(s => s.PaidAt is null).Sum(s => s.AmountVnd);
        var payerShare = expense.TotalAmountVnd - expense.Shares.Sum(s => s.AmountVnd);
        var remainderNote = payerShare > perPerson
            ? $" ({expense.PayerDisplayName} chịu thêm {TelegramGroupExpenseParser.FormatVnd(payerShare - perPerson)} lẻ)"
            : "";

        var sb = new StringBuilder();
        sb.Append($"🧾 {expense.Description} · {TelegramGroupExpenseParser.FormatVnd(expense.TotalAmountVnd)}");
        sb.Append($"\n\n• Chia đều {expense.ParticipantCount} người: {TelegramGroupExpenseParser.FormatVnd(perPerson)}/người{remainderNote}");
        sb.Append($"\n• {expense.PayerDisplayName} trả trước, cần nhận lại: {TelegramGroupExpenseParser.FormatVnd(receivable)}");
        sb.Append("\n\nChọn người đã trả bên dưới.");

        var unpaid = expense.Shares.Where(s => s.PaidAt is null).Take(MaxInlineShareButtons).ToList();
        var keyboard = BuildShareKeyboard(unpaid, expense.Id);
        return new BotReply(sb.ToString(), keyboard);
    }

    private static IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? BuildShareKeyboard(
        IReadOnlyList<TelegramGroupExpenseShare> shares,
        Guid? includeCancelExpenseId)
    {
        var rows = new List<IReadOnlyList<TelegramInlineButton>>();
        var currentRow = new List<TelegramInlineButton>(2);

        foreach (var s in shares)
        {
            var label = $"✅ {TrimLabel(s.DebtorDisplayName)} trả";
            currentRow.Add(new TelegramInlineButton(label, $"{CallbackPrefix}pay:{s.Id:N}"));
            if (currentRow.Count == 2)
            {
                rows.Add(currentRow);
                currentRow = new List<TelegramInlineButton>(2);
            }
        }

        if (currentRow.Count > 0)
        {
            rows.Add(currentRow);
        }

        if (includeCancelExpenseId is Guid cancelId)
        {
            rows.Add([new TelegramInlineButton("🗑 Hủy khoản này", $"{CallbackPrefix}del:{cancelId:N}")]);
        }

        return rows.Count > 0 ? rows : null;
    }

    private static List<string> ComputeNetNamedLines(
        Dictionary<(string Debtor, string Payer), (long Amount, string DebtorName, string PayerName)> pairBalances)
    {
        var processed = new HashSet<(string, string)>();
        var lines = new List<string>();

        foreach (var (key, value) in pairBalances)
        {
            if (processed.Contains(key)) continue;
            var reverseKey = (key.Payer, key.Debtor);
            if (pairBalances.TryGetValue(reverseKey, out var reverse))
            {
                processed.Add(reverseKey);
                var net = value.Amount - reverse.Amount;
                if (net > 0)
                    lines.Add($"• {value.DebtorName} → {value.PayerName}: {TelegramGroupExpenseParser.FormatVnd(net)}");
                else if (net < 0)
                    lines.Add($"• {reverse.DebtorName} → {reverse.PayerName}: {TelegramGroupExpenseParser.FormatVnd(-net)}");
            }
            else if (value.Amount > 0)
            {
                lines.Add($"• {value.DebtorName} → {value.PayerName}: {TelegramGroupExpenseParser.FormatVnd(value.Amount)}");
            }
            processed.Add(key);
        }

        return lines;
    }

    // shortcut: pairs named entries by display name/@handle; resolve Telegram user IDs for netting if display-name collisions appear in real groups.
    private static string NormalizePersonKey(string displayName, string fallbackUserId)
    {
        var trimmed = displayName.Trim();
        if (trimmed.StartsWith('@') && trimmed.Length >= 2)
        {
            return trimmed.ToLowerInvariant();
        }
        var handleStart = trimmed.LastIndexOf("(@", StringComparison.Ordinal);
        if (handleStart >= 0 && trimmed.EndsWith(')') && handleStart + 3 < trimmed.Length)
        {
            return trimmed[(handleStart + 1)..^1].ToLowerInvariant();
        }
        return !string.IsNullOrWhiteSpace(trimmed)
            ? $"name:{trimmed.ToLowerInvariant()}"
            : fallbackUserId;
    }

    private static string CapTelegramText(string text, int maxLength)
    {
        if (text.Length <= maxLength) return text;
        var end = maxLength - 1;
        if (char.IsHighSurrogate(text[end - 1])) end--;
        return string.Concat(text.AsSpan(0, end), "…");
    }

    private static string ClampName(string name) =>
        name.Length <= 200 ? name : name[..200];

    private static string TrimLabel(string name)
    {
        var trimmed = name.Trim();
        return trimmed.Length <= 14 ? trimmed : string.Concat(trimmed.AsSpan(0, 13), "…");
    }

    private static string NormalizeCommand(string lower)
    {
        var space = lower.IndexOf(' ');
        var token = space >= 0 ? lower[..space] : lower;
        var at = token.IndexOf('@');
        return at >= 0 ? token[..at] : token;
    }

    private static bool IsBareMentionHelp(string text, string? cleanBot)
    {
        if (string.IsNullOrWhiteSpace(cleanBot)) return false;
        var stripped = Regex.Replace(text, $@"@{Regex.Escape(cleanBot)}\b", "", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(200)).Trim().ToLowerInvariant();
        return stripped is "" or "help" or "huong dan" or "hướng dẫn" or "trợ giúp" or "tro giup";
    }

    private static bool IsMentionSummary(string text, string? cleanBot)
    {
        if (string.IsNullOrWhiteSpace(cleanBot)) return false;
        var stripped = Regex.Replace(text, $@"@{Regex.Escape(cleanBot)}\b", "", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(200)).Trim().ToLowerInvariant();
        return stripped is "congno" or "công nợ" or "cong no" or "no" or "nợ" or "nhom" or "nhóm";
    }
}
