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
    public bool Cancelled { get; private set; }
    public Guid? TransactionId { get; private set; }

    public void Confirm(Guid transactionId)
    {
        if (Cancelled || (TransactionId.HasValue && TransactionId != transactionId))
        {
            throw new DraftRuleException("Bản nháp đã hủy hoặc đã được xác nhận.");
        }

        TransactionId = transactionId;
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

/// <summary>Deterministic Vietnamese transaction amount and direction parser.</summary>
public static partial class TransactionTextParser
{
    public static (long? Amount, bool? IsExpense) Parse(string text)
    {
        var amount = ParseAmountWithUnit(text) ?? ParsePlainVndAmount(text);
        var hasExpense = ExpenseKeywordPattern().IsMatch(text);
        var hasIncome = IncomeKeywordPattern().IsMatch(text);
        bool? isExpense = hasExpense == hasIncome ? null : hasExpense;
        return (amount, isExpense);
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
        if ((unit == "vnd" || unit == "đ") && GroupedVndDigitsPattern().IsMatch(rawAmount))
        {
            rawAmount = rawAmount.Replace(".", "", StringComparison.Ordinal);
        }

        if (!decimal.TryParse(
                rawAmount.Replace(',', '.'),
                NumberStyles.AllowDecimalPoint,
                CultureInfo.InvariantCulture,
                out var number) ||
            number <= 0 ||
            number > long.MaxValue)
        {
            return null;
        }

        var multiplier = unit switch
        {
            "k" or "nghìn" or "ngàn" => 1_000,
            "tr" or "triệu" => 1_000_000,
            _ => 1
        };
        var value = number * multiplier;
        return value <= long.MaxValue && value == decimal.Truncate(value) ? (long)value : null;
    }

    private static long? ParsePlainVndAmount(string text)
    {
        var match = PlainVndAmountPattern().Match(text);
        if (!match.Success)
        {
            return null;
        }

        var digits = match.Groups["amount"].Value.Replace(".", "", StringComparison.Ordinal);
        return long.TryParse(digits, NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) && parsed >= 1_000
            ? parsed
            : null;
    }

    [GeneratedRegex(
        @"(?<![\d.,])(?<amount>[0-9]+(?:[.,][0-9]+)*)\s*(?<unit>nghìn|ngàn|triệu|k|tr|vnd|đ)(?!\p{L})",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AmountPattern();

    [GeneratedRegex(@"^\d{1,3}(?:\.\d{3})+$", RegexOptions.CultureInvariant)]
    private static partial Regex GroupedVndDigitsPattern();

    [GeneratedRegex(
        @"(?<![\d.,/\-])(?<amount>\d{1,3}(?:\.\d{3})+|\d{4,12})(?![\d.,/\-\p{L}])",
        RegexOptions.CultureInvariant)]
    private static partial Regex PlainVndAmountPattern();

    [GeneratedRegex(@"(?<!\p{L})(?:chi|mua|tiêu)(?!\p{L})", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ExpenseKeywordPattern();

    [GeneratedRegex(@"(?<!\p{L})(?:thu|nhận|lương)(?!\p{L})", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex IncomeKeywordPattern();
}
