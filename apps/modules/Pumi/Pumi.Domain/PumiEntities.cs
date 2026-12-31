// Purpose: Model Pumi AI transaction Drafts, deterministic Vietnamese text parsing and domain invariants.
using System.Globalization;
using System.Text.RegularExpressions;
using Pumo.BuildingBlocks;

namespace Pumo.Pumi;

/// <summary>Domain exception thrown when Pumi quota, idempotency or draft confirmation rules are violated.</summary>
public sealed class DraftRuleException(string message) : DomainRuleException(message);

/// <summary>Aggregate representing a human-in-the-loop transaction draft recognized by Pumi.</summary>
public sealed class Draft
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public Guid RequestId { get; set; }
    public string Text { get; set; } = "";
    public long? AmountVnd { get; set; }
    public bool? IsExpense { get; set; }
    public DateOnly BusinessDate { get; set; }
    public DateOnly? ReceiptDate { get; set; }
    public string? Merchant { get; set; }
    public DateTimeOffset? ExpiresAt { get; set; }
    public string? Note { get; set; }
    public DateOnly? OccurredDate { get; set; }
    public Guid? SourceWalletId { get; set; }
    public Guid? PurposeWalletId { get; set; }
    public Guid? GoalId { get; set; }
    public string? CandidatesJson { get; set; }
    public bool Cancelled { get; private set; }
    public Guid? TransactionId { get; private set; }

    /// <summary>Validates that this draft has not been cancelled or expired before confirming.</summary>
    public void EnsureConfirmable(DateTimeOffset now)
    {
        if (Cancelled)
        {
            throw new DraftRuleException("Bản nháp đã hủy.");
        }

        if (ExpiresAt <= now)
        {
            throw new DraftRuleException("Bản nháp hóa đơn đã hết hạn.");
        }
    }

    public void Confirm(Guid transactionId)
    {
        if (Cancelled || (TransactionId.HasValue && TransactionId != transactionId))
        {
            throw new DraftRuleException("Bản nháp đã hủy hoặc đã được xác nhận.");
        }

        TransactionId = transactionId;
    }

    /// <summary>Marks this draft confirmed and records the final transaction attributes persisted in Ledger.</summary>
    public void ConfirmWithDetails(
        Guid transactionId,
        Guid sourceWalletId,
        Guid? purposeWalletId,
        Guid? goalId,
        bool isExpense,
        long amountVnd,
        DateOnly occurredDate,
        string? note)
    {
        Confirm(transactionId);
        SourceWalletId = sourceWalletId;
        PurposeWalletId = purposeWalletId;
        GoalId = goalId;
        IsExpense = isExpense;
        AmountVnd = amountVnd;
        OccurredDate = occurredDate;
        Note = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
    }

    public void Cancel()
    {
        if (TransactionId.HasValue)
        {
            throw new DraftRuleException("Bản nháp đã được xác nhận.");
        }

        Cancelled = true;
    }
}

/// <summary>Categorizes persisted non-draft Pumi assistant interactions sharing the daily quota.</summary>
public enum PumiInteractionKind
{
    Clarify,
    BalanceQuery,
    CashflowQuery,
    Comparison,
    BudgetSuggestion
}

/// <summary>Canonical PostgreSQL text mapping for <see cref="PumiInteractionKind"/>.</summary>
public static class PumiInteractionKindCodes
{
    public static string Format(PumiInteractionKind kind) => kind switch
    {
        PumiInteractionKind.Clarify => "clarify",
        PumiInteractionKind.BalanceQuery => "balance-query",
        PumiInteractionKind.CashflowQuery => "cashflow-query",
        PumiInteractionKind.Comparison => "comparison",
        PumiInteractionKind.BudgetSuggestion => "budget-suggestion",
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null)
    };

    public static PumiInteractionKind? FromCode(string? code) => code switch
    {
        "clarify" => PumiInteractionKind.Clarify,
        "balance-query" => PumiInteractionKind.BalanceQuery,
        "cashflow-query" => PumiInteractionKind.CashflowQuery,
        "comparison" => PumiInteractionKind.Comparison,
        "budget-suggestion" => PumiInteractionKind.BudgetSuggestion,
        _ => null
    };

    public static PumiInteractionKind Parse(string code) =>
        FromCode(code) ?? throw new ArgumentOutOfRangeException(nameof(code), code, null);
}

/// <summary>Idempotent record of a non-draft Pumi assistant response (clarify, Q&amp;A, comparison, budget suggestion).</summary>
public sealed class PumiInteraction
{
    private PumiInteraction()
    {
    }

    public Guid Id { get; private set; }
    public Guid UserId { get; private set; }
    public Guid RequestId { get; private set; }
    public PumiInteractionKind Kind { get; private set; }
    public string RequestFingerprint { get; private set; } = "";
    public string PromptText { get; private set; } = "";
    public string ResponseJson { get; private set; } = "";
    public DateOnly BusinessDate { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }

    /// <summary>Groups the turns Pumi may remember. Null once forgotten or when memory is off.</summary>
    public Guid? ConversationId { get; private set; }

    /// <summary>Creates a validated persisted interaction record for idempotency and shared daily quota accounting.</summary>
    public static PumiInteraction Create(
        Guid userId,
        Guid requestId,
        PumiInteractionKind kind,
        string requestFingerprint,
        string promptText,
        string responseJson,
        DateOnly businessDate,
        DateTimeOffset createdAt,
        Guid? conversationId = null)
    {
        if (userId == Guid.Empty || requestId == Guid.Empty)
        {
            throw new DraftRuleException("Thiếu mã người dùng hoặc mã yêu cầu.");
        }

        if (string.IsNullOrWhiteSpace(requestFingerprint) || string.IsNullOrWhiteSpace(responseJson))
        {
            throw new DraftRuleException("Kết quả tương tác Pumi không hợp lệ.");
        }

        return new PumiInteraction
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            RequestId = requestId,
            Kind = kind,
            RequestFingerprint = requestFingerprint,
            PromptText = promptText.Trim(),
            ResponseJson = responseJson,
            BusinessDate = businessDate,
            CreatedAt = createdAt,
            ConversationId = conversationId
        };
    }
}

/// <summary>Structured extraction result from deterministic Vietnamese transaction text parsing.</summary>
public sealed record ParsedVietnameseTransaction(
    long? AmountVnd,
    bool? IsExpense,
    DateOnly? OccurredDate,
    string? Note);

/// <summary>Classification of date scope parsed from a Vietnamese Pumi query.</summary>
public enum DateScopeKind
{
    None,
    Valid,
    Invalid
}

/// <summary>Result of parsing an explicit or relative date scope from a Vietnamese Pumi query.</summary>
public sealed record DateScope(DateScopeKind Kind, DateOnly? From, DateOnly? To);

/// <summary>Deterministic Vietnamese transaction amount, direction, date and note parser.</summary>
public static partial class TransactionTextParser
{
    // Must match Pumo.Shared.Validation.InputRules.MaxVnd (Pumi.Domain does not reference Pumo.Shared).
    public const long MaxAmountVnd = 1_000_000_000_000_000L;
    private static readonly DateOnly MinSupportedDate = new(1900, 1, 1);

    private static readonly string[] ExplicitDateFormats = ["d/M/yyyy", "dd/MM/yyyy", "d-M-yyyy", "dd-MM-yyyy"];

    public static (long? Amount, bool? IsExpense) Parse(string text)
    {
        var amount = AmountPattern().IsMatch(text)
            ? ParseAmountWithUnit(text)
            : ParsePlainVndAmount(text);
        var hasExpense = ExpenseKeywordPattern().IsMatch(text);
        var hasIncome = IncomeKeywordPattern().IsMatch(text);
        bool? isExpense = hasExpense == hasIncome ? null : hasExpense;
        return (amount, isExpense);
    }

    /// <summary>Extracts amount, direction, Vietnamese date expression and cleaned note from a natural-language sentence.</summary>
    public static ParsedVietnameseTransaction ParseDetails(string text, DateOnly today)
    {
        var (amount, isExpense) = Parse(text);
        var occurredDate = ParseRelativeOrExplicitDate(text, today);
        var note = ExtractNote(text);
        return new ParsedVietnameseTransaction(amount, isExpense, occurredDate, note);
    }

    /// <summary>Classifies explicit or relative date scope mentioned in a Vietnamese query against <paramref name="today"/>.</summary>
    public static DateScope ParseDateScope(string text, DateOnly today)
    {
        var compactMatch = CompactSameMonthRangePattern().Match(text);
        if (compactMatch.Success)
        {
            return ValidateDateScope(ParseCompactRange(compactMatch, today.Year), today);
        }

        var pairMatch = ExplicitPairRangePattern().Match(text);
        if (pairMatch.Success)
        {
            return ValidateDateScope(ParsePairRange(pairMatch, today.Year), today);
        }

        var fullMatch = FullDatePattern().Match(text);
        if (fullMatch.Success)
        {
            var parsed = ParseDateToken(fullMatch.Value, today.Year);
            if (parsed.HasValue && parsed.Value <= today && parsed.Value >= MinSupportedDate)
            {
                return new DateScope(DateScopeKind.Valid, parsed.Value, parsed.Value);
            }

            return new DateScope(DateScopeKind.Invalid, null, null);
        }

        var monthMatch = ExplicitMonthPattern().Match(text);
        if (monthMatch.Success)
        {
            if (ParseMonthRange(monthMatch, today.Year) is { } month &&
                month.From >= MinSupportedDate && month.From <= today)
            {
                return new DateScope(DateScopeKind.Valid, month.From, month.To > today ? today : month.To);
            }

            return new DateScope(DateScopeKind.Invalid, null, null);
        }

        var shortMatch = ShortDatePattern().Match(text);
        if (shortMatch.Success)
        {
            var parsed = ParseDateToken(shortMatch.Value, today.Year);
            if (parsed.HasValue && parsed.Value <= today && parsed.Value >= MinSupportedDate)
            {
                return new DateScope(DateScopeKind.Valid, parsed.Value, parsed.Value);
            }

            return new DateScope(DateScopeKind.Invalid, null, null);
        }

        var lower = text.Trim().ToLowerInvariant();
        var thisMonthStart = new DateOnly(today.Year, today.Month, 1);
        if (lower.Contains("tháng này", StringComparison.Ordinal))
        {
            return new DateScope(DateScopeKind.Valid, thisMonthStart, today);
        }

        if (lower.Contains("tháng trước", StringComparison.Ordinal))
        {
            return new DateScope(DateScopeKind.Valid, thisMonthStart.AddMonths(-1), thisMonthStart.AddDays(-1));
        }

        if (lower.Contains("tuần này", StringComparison.Ordinal))
        {
            var diff = ((int)today.DayOfWeek + 6) % 7;
            return new DateScope(DateScopeKind.Valid, today.AddDays(-diff), today);
        }

        if (lower.Contains("hôm nay", StringComparison.Ordinal))
        {
            return new DateScope(DateScopeKind.Valid, today, today);
        }

        if (lower.Contains("hôm qua", StringComparison.Ordinal))
        {
            var yesterday = today.AddDays(-1);
            return new DateScope(DateScopeKind.Valid, yesterday, yesterday);
        }

        return new DateScope(DateScopeKind.None, null, null);
    }

    /// <summary>Extracts up to two calendar date ranges from Vietnamese query text (e.g. "01-05/11 và 06-11/11" or "từ 01/11 đến 11/11").</summary>
    public static IReadOnlyList<(DateOnly From, DateOnly To)> ExtractDateRanges(string text, DateOnly today)
    {
        var ranges = new List<(DateOnly From, DateOnly To)>();

        foreach (Match match in CompactSameMonthRangePattern().Matches(text))
        {
            if (ParseCompactRange(match, today.Year) is { } compact) ranges.Add(compact);
        }

        if (ranges.Count > 0) return ranges;

        foreach (Match match in ExplicitPairRangePattern().Matches(text))
        {
            if (ParsePairRange(match, today.Year) is { } pair) ranges.Add(pair);
        }

        if (ranges.Count > 0) return ranges;

        var lower = text.Trim().ToLowerInvariant();
        var thisMonthStart = new DateOnly(today.Year, today.Month, 1);
        var prevMonthStart = thisMonthStart.AddMonths(-1);
        var prevMonthEnd = thisMonthStart.AddDays(-1);
        if (lower.Contains("tháng trước", StringComparison.Ordinal) && lower.Contains("tháng này", StringComparison.Ordinal))
        {
            return [(prevMonthStart, prevMonthEnd), (thisMonthStart, today)];
        }

        if (lower.Contains("tháng này", StringComparison.Ordinal))
        {
            return [(thisMonthStart, today)];
        }

        if (lower.Contains("tháng trước", StringComparison.Ordinal))
        {
            return [(prevMonthStart, prevMonthEnd)];
        }

        if (lower.Contains("tuần này", StringComparison.Ordinal))
        {
            var diff = ((int)today.DayOfWeek + 6) % 7;
            return [(today.AddDays(-diff), today)];
        }

        if (lower.Contains("hôm nay", StringComparison.Ordinal))
        {
            return [(today, today)];
        }

        if (lower.Contains("hôm qua", StringComparison.Ordinal))
        {
            var yesterday = today.AddDays(-1);
            return [(yesterday, yesterday)];
        }

        return ranges;
    }

    /// <summary>Returns an explicit budget month and its final day, including the Vietnamese "năm" year separator.</summary>
    public static (DateOnly From, DateOnly To)? ParseExplicitBudgetMonth(string text, DateOnly today) =>
        ParseMonthRange(BudgetMonthPattern().Match(text), today.Year, MinSupportedDate.Year);

    /// <summary>Removes an explicit month phrase when extracting the subject of a budget question.</summary>
    public static string StripExplicitBudgetMonth(string text) => BudgetMonthPattern().Replace(text, " ");

    private static DateScope ValidateDateScope((DateOnly From, DateOnly To)? range, DateOnly today) =>
        range is { } dates && dates.From >= MinSupportedDate && dates.To <= today
            ? new DateScope(DateScopeKind.Valid, dates.From, dates.To)
            : new DateScope(DateScopeKind.Invalid, null, null);

    private static (DateOnly From, DateOnly To)? ParseCompactRange(Match match, int defaultYear)
    {
        if (!int.TryParse(match.Groups["d1"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var firstDay) ||
            !int.TryParse(match.Groups["d2"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var lastDay) ||
            !int.TryParse(match.Groups["m"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var month))
        {
            return null;
        }

        var year = MatchedYear(match, defaultYear);
        return TryMakeDate(year, month, firstDay, out var from) &&
               TryMakeDate(year, month, lastDay, out var to) && from <= to
            ? (from, to)
            : null;
    }

    private static (DateOnly From, DateOnly To)? ParsePairRange(Match match, int defaultYear)
    {
        var from = ParseDateToken(match.Groups["from"].Value, defaultYear);
        var to = ParseDateToken(match.Groups["to"].Value, defaultYear);
        return from.HasValue && to.HasValue && from.Value <= to.Value ? (from.Value, to.Value) : null;
    }

    private static (DateOnly From, DateOnly To)? ParseMonthRange(Match match, int defaultYear, int? fallbackBelowYear = null)
    {
        if (!int.TryParse(match.Groups["m"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var month))
        {
            return null;
        }

        var year = MatchedYear(match, defaultYear);
        if (year < fallbackBelowYear) year = defaultYear;
        return TryMakeDate(year, month, 1, out var start)
            ? (start, new DateOnly(year, month, DateTime.DaysInMonth(year, month)))
            : null;
    }

    private static int MatchedYear(Match match, int defaultYear) =>
        int.TryParse(match.Groups["y"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var year)
            ? year
            : defaultYear;

    private static DateOnly? ParseRelativeOrExplicitDate(string text, DateOnly today)
    {
        var fullMatch = FullDatePattern().Match(text);
        if (fullMatch.Success &&
            ParseDateToken(fullMatch.Value, today.Year) is { } fullDate)
        {
            return fullDate;
        }

        var shortMatch = ShortDatePattern().Match(text);
        if (shortMatch.Success &&
            ParseDateToken(shortMatch.Value, today.Year) is { } shortDate)
        {
            return shortDate;
        }

        var lower = text.ToLowerInvariant();
        if (lower.Contains("hôm kia", StringComparison.Ordinal))
        {
            return today.AddDays(-2);
        }

        if (lower.Contains("hôm qua", StringComparison.Ordinal))
        {
            return today.AddDays(-1);
        }

        if (lower.Contains("hôm nay", StringComparison.Ordinal))
        {
            return today;
        }

        return null;
    }

    private static string? ExtractNote(string text)
    {
        var trimmed = text.Trim();
        if (string.IsNullOrEmpty(trimmed))
        {
            return null;
        }

        var cleaned = FillerNotePrefixPattern().Replace(trimmed, " ");
        cleaned = AmountPattern().Replace(cleaned, " ");
        cleaned = PlainVndAmountPattern().Replace(cleaned, " ");
        cleaned = FullDatePattern().Replace(cleaned, " ");
        cleaned = ShortDatePattern().Replace(cleaned, " ");
        cleaned = WhitespacePattern().Replace(cleaned, " ").Trim(' ', ',', '.', '-', ':');

        var result = string.IsNullOrWhiteSpace(cleaned) ? trimmed : cleaned;
        return result.Length <= 200 ? result : result[..200];
    }

    private static DateOnly? ParseDateToken(string token, int defaultYear)
    {
        var trimmed = token.Trim();
        if (DateOnly.TryParseExact(trimmed, ExplicitDateFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var full))
        {
            return full;
        }

        var normalized = trimmed.Replace('-', '/');
        if (DateOnly.TryParseExact($"{normalized}/{defaultYear}", ExplicitDateFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var shortWithYear))
        {
            return shortWithYear;
        }

        return null;
    }

    private static bool TryMakeDate(int year, int month, int day, out DateOnly date)
    {
        date = default;
        if (year is < 1900 or > 9998 || month is < 1 or > 12 || day < 1 || day > DateTime.DaysInMonth(year, month))
        {
            return false;
        }

        date = new DateOnly(year, month, day);
        return true;
    }

    private static long? ParseAmountWithUnit(string text)
    {
        var match = AmountPattern().Match(text);
        if (!match.Success)
        {
            return null;
        }

        var rawAmount = match.Groups["amount"].Value;
        var unit = match.Groups["unit"].Value.ToLowerInvariant();
        if (GroupedVndDigitsPattern().IsMatch(rawAmount))
        {
            rawAmount = rawAmount
                .Replace(".", "", StringComparison.Ordinal)
                .Replace(",", "", StringComparison.Ordinal);
        }
        else if ((unit == "vnd" || unit == "đ") &&
                 (rawAmount.Contains('.', StringComparison.Ordinal) || rawAmount.Contains(',', StringComparison.Ordinal)))
        {
            return null;
        }

        if (!decimal.TryParse(
                rawAmount.Replace(',', '.'),
                NumberStyles.AllowDecimalPoint,
                CultureInfo.InvariantCulture,
                out var number) ||
            number <= 0 ||
            number > MaxAmountVnd)
        {
            return null;
        }

        var multiplier = unit switch
        {
            "k" or "nghìn" or "ngàn" => 1_000m,
            "tr" or "triệu" => 1_000_000m,
            _ => 1m
        };
        var value = number * multiplier;
        return value <= MaxAmountVnd && value == decimal.Truncate(value) ? (long)value : null;
    }

    private static long? ParsePlainVndAmount(string text)
    {
        var match = PlainVndAmountPattern().Match(text);
        if (!match.Success)
        {
            return null;
        }

        var digits = match.Groups["amount"].Value
            .Replace(".", "", StringComparison.Ordinal)
            .Replace(",", "", StringComparison.Ordinal);
        return long.TryParse(digits, NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) &&
               parsed is >= 1_000 and <= MaxAmountVnd
            ? parsed
            : null;
    }

    private const int RegexTimeoutMs = 250;

    [GeneratedRegex(
        @"(?<![\d.,\-])(?<amount>[0-9]+(?:[.,][0-9]+)*)\s*(?<unit>nghìn|ngàn|triệu|k|tr|vnd|đ)(?!\p{L})",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,
        RegexTimeoutMs)]
    private static partial Regex AmountPattern();

    [GeneratedRegex(@"^(?:\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+)$", RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex GroupedVndDigitsPattern();

    [GeneratedRegex(
        @"(?<![\d.,/\-])(?<amount>\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d{4,16})(?![\d.,/\-\p{L}])",
        RegexOptions.CultureInvariant,
        RegexTimeoutMs)]
    private static partial Regex PlainVndAmountPattern();

    [GeneratedRegex(@"(?<!\p{L})(?:chi|mua|tiêu|trả|thanh\s+toán|chuyển(?:\s+khoản)?)(?!\p{L})", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex ExpenseKeywordPattern();

    [GeneratedRegex(@"(?<!\p{L})(?:thu|nhận|lương|thưởng|hoàn\s+tiền)(?!\p{L})", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex IncomeKeywordPattern();

    [GeneratedRegex(@"\b\d{1,2}[/\-]\d{1,2}[/\-]\d{4}\b", RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex FullDatePattern();

    [GeneratedRegex(@"(?<!\d)\d{1,2}[/\-]\d{1,2}(?![/\-\d])", RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex ShortDatePattern();

    [GeneratedRegex(@"(?<!\p{L})tháng\s+(?<m>\d{1,2})(?:\s*(?:[/\-]|năm\s+)\s*(?<y>\d{4}))?(?!\d)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex ExplicitMonthPattern();

    [GeneratedRegex(@"tháng\s+(?<m>\d{1,2})(?:\s*(?:/|-|năm\s*)\s*(?<y>\d{4}))?", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex BudgetMonthPattern();

    [GeneratedRegex(@"(?<![\d/\-])(?<d1>\d{1,2})\s*[–\-]\s*(?<d2>\d{1,2})/(?<m>\d{1,2})(?:/(?<y>\d{4}))?(?!\d)", RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex CompactSameMonthRangePattern();

    [GeneratedRegex(@"(?<from>\d{1,2}[/\-]\d{1,2}(?:[/\-]\d{4})?)\s*(?:đến(?:\s+ngày)?|tới(?:\s+ngày)?|\-|–)\s*(?<to>\d{1,2}[/\-]\d{1,2}(?:[/\-]\d{4})?)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex ExplicitPairRangePattern();

    [GeneratedRegex(@"(?<!\p{L})(?:hôm\s+nay|hôm\s+qua|hôm\s+kia|ngày|chi|mua|tiêu|thu|nhận)(?!\p{L})", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex FillerNotePrefixPattern();

    [GeneratedRegex(@"\s+", RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex WhitespacePattern();
}

/// <summary>Wording choices of one user, stored as fixed codes.</summary>
public sealed class PumiPreference
{
    public Guid UserId { get; init; }
    public string Address { get; init; } = "";
    public string Length { get; init; } = "";
    public bool Emoji { get; init; }
    public string Nudge { get; init; } = "";
}
