// Purpose: Verify deterministic Vietnamese text parsing for amounts, directions, dates, notes and date ranges.
using System.Reflection;
using System.Text.RegularExpressions;
using Pumo.Pumi;
using Pumo.Shared.Validation;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class TransactionTextParserTests
{
    [Theory]
    [InlineData("chi ăn trưa 45k", 45000L, true)]
    [InlineData("thu 1,5 triệu", 1500000L, false)]
    [InlineData("20 nghìn", 20000L, null)]
    [InlineData("chi chưa rõ số tiền", null, true)]
    [InlineData("Hôm nay chi 50.000 tiền mặt ăn trưa", 50000L, true)]
    [InlineData("chi 50,000đ ăn sáng", 50000L, true)]
    [InlineData("thu 1,250,000 vnd lương phụ", 1250000L, false)]
    [InlineData("chi 50,000 mua sách", 50000L, true)]
    [InlineData("thu 1.500k tiền thưởng", 1500000L, false)]
    [InlineData("chi 50,5đ lỗi lẻ", null, true)]
    [InlineData("chi 35000 ăn sáng", 35000L, true)]
    public void RecognizesAmountAndDirectionIndependently(string text, long? amount, bool? isExpense)
    {
        Assert.Equal((amount, isExpense), TransactionTextParser.Parse(text));
    }

    [Fact]
    public void ExtractsVietnameseDatesAndNotesAccurately()
    {
        var today = new DateOnly(2026, 11, 23);

        var yesterday = TransactionTextParser.ParseDetails("Hôm qua chi 45k ăn bún chả", today);
        Assert.Equal(45000L, yesterday.AmountVnd);
        Assert.True(yesterday.IsExpense);
        Assert.Equal(new DateOnly(2026, 11, 22), yesterday.OccurredDate);
        Assert.Contains("ăn bún chả", yesterday.Note, StringComparison.OrdinalIgnoreCase);

        var explicitDate = TransactionTextParser.ParseDetails("Ngày 15/11/2026 thu 2 triệu thưởng", today);
        Assert.Equal(2000000L, explicitDate.AmountVnd);
        Assert.False(explicitDate.IsExpense);
        Assert.Equal(new DateOnly(2026, 11, 15), explicitDate.OccurredDate);
    }

    [Fact]
    public void ExtractsComparisonAndCashflowDateRanges()
    {
        var today = new DateOnly(2026, 11, 23);
        var compareRanges = TransactionTextParser.ExtractDateRanges("So sánh chi 01–05/11 và 06–11/11", today);
        Assert.Equal(2, compareRanges.Count);
        Assert.Equal((new DateOnly(2026, 11, 1), new DateOnly(2026, 11, 5)), compareRanges[0]);
        Assert.Equal((new DateOnly(2026, 11, 6), new DateOnly(2026, 11, 11)), compareRanges[1]);

        var monthRanges = TransactionTextParser.ExtractDateRanges("Tổng thu chi tháng này", today);
        Assert.Single(monthRanges);
        Assert.Equal((new DateOnly(2026, 11, 1), today), monthRanges[0]);
    }

    [Fact]
    public void TransactionTextParserRegexesHaveTimeout()
    {
        var regexMethods = typeof(TransactionTextParser)
            .GetMethods(BindingFlags.NonPublic | BindingFlags.Static)
            .Where(m => m.ReturnType == typeof(Regex) && m.GetParameters().Length == 0)
            .ToArray();

        Assert.NotEmpty(regexMethods);
        foreach (var method in regexMethods)
        {
            var regex = Assert.IsAssignableFrom<Regex>(method.Invoke(null, null));
            Assert.Equal(TimeSpan.FromMilliseconds(250), regex.MatchTimeout);
        }
    }

    [Theory]
    [InlineData("Chi 9000000000000 triệu tiền mặt")]
    [InlineData("Chi 1000000000000001 đ")]
    public void ParserRejectsAmountsAboveMaxVnd(string text)
    {
        Assert.Null(TransactionTextParser.Parse(text).Amount);
    }

    [Fact]
    public void ParserAcceptsAmountAtMaxVnd()
    {
        Assert.Equal(1_000_000_000_000_000L, TransactionTextParser.Parse("Chi 1000000000000000 đ").Amount);
    }

    [Fact]
    public void ParserMaxAmountMatchesInputRules()
    {
        Assert.Equal(InputRules.MaxVnd, TransactionTextParser.MaxAmountVnd);
    }

    [Theory]
    [InlineData("Tổng thu chi tháng này", "Valid", "2026-11-01", "2026-11-24")]
    [InlineData("Tổng thu chi từ 01/11/2026 đến 20/11/2026", "Valid", "2026-11-01", "2026-11-20")]
    [InlineData("Tổng thu chi ngày 10/11/2026", "Valid", "2026-11-10", "2026-11-10")]
    [InlineData("Tổng thu chi ngày 10/11", "Valid", "2026-11-10", "2026-11-10")]
    [InlineData("Tổng thu chi tháng 10/2026", "Valid", "2026-10-01", "2026-10-31")]
    [InlineData("Tổng thu chi từ 20/11/2026 đến 05/11/2026", "Invalid", null, null)]
    [InlineData("Tổng thu chi ngày 31/12/2099", "Invalid", null, null)]
    [InlineData("Tổng thu chi tháng 12/2099", "Invalid", null, null)]
    [InlineData("Tổng thu chi ngày 31/02/2026", "Invalid", null, null)]
    [InlineData("Tổng thu chi ngày 29/02", "Invalid", null, null)]
    [InlineData("Tổng thu chi từ 01/01/1899 đến 05/01/1899", "Invalid", null, null)]
    public void ParseDateScopeClassifiesDates(string text, string kind, string? from, string? to)
    {
        var today = new DateOnly(2026, 11, 24);
        var scope = TransactionTextParser.ParseDateScope(text, today);
        Assert.Equal(Enum.Parse<DateScopeKind>(kind), scope.Kind);
        Assert.Equal(from is null ? (DateOnly?)null : DateOnly.Parse(from), scope.From);
        Assert.Equal(to is null ? (DateOnly?)null : DateOnly.Parse(to), scope.To);
    }

    [Fact]
    public void ShortDate29FebIsValidInLeapYearAndNeverThrows()
    {
        var leapScope = TransactionTextParser.ParseDateScope("Tổng thu chi ngày 29/02", new DateOnly(2028, 3, 10));
        Assert.Equal(new DateScope(DateScopeKind.Valid, new DateOnly(2028, 2, 29), new DateOnly(2028, 2, 29)), leapScope);

        var nonLeapDetails = TransactionTextParser.ParseDetails("Chi 50k ngày 29/02", new DateOnly(2026, 3, 10));
        Assert.Equal(50_000L, nonLeapDetails.AmountVnd);
        Assert.Null(nonLeapDetails.OccurredDate);
    }
}
