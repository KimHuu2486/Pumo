// Purpose: Verify purpose wallet forecasts against fixed dates and hand-calculated spending amounts.
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Checks forecast eligibility, spending thresholds, runway and arithmetic bounds.</summary>
public sealed class PumiForecastCalculatorTests
{
    private static readonly Guid PurposeId = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    private static readonly DateOnly Start = new(2026, 11, 1);

    private static PumiPurposeForecast? Forecast(
        int day,
        long allocated = 1_000_000,
        long spent = 100_000,
        long recent = 100_000,
        int entries = 3) =>
        PumiForecastCalculator.Calculate(
            PurposeId, "Food", Start, Start.AddMonths(1), Start.AddDays(day - 1),
            allocated, spent, recent, entries);

    [Theory]
    [InlineData(1, 3)]
    [InlineData(2, 3)]
    [InlineData(3, 2)]
    public void RequiresThreeElapsedDaysAndThreeEntries(int day, int entries)
    {
        Assert.Null(Forecast(day, entries: entries));
    }

    [Fact]
    public void DayThreeWithThreeEntriesProjectsExactlyTheAllocation()
    {
        Assert.Equal(new PumiPurposeForecast(
            PurposeId, "Food", "on-track", 1_000_000, 100_000, 27,
            1_000_000, null, null, 126, 33_333), Forecast(3, entries: 3));
    }

    [Theory]
    [InlineData(0, 100, 110)]
    [InlineData(31, 100, 110)]
    [InlineData(10, 0, 100)]
    [InlineData(10, -1, 100)]
    [InlineData(10, 100, 0)]
    [InlineData(10, 100, -1)]
    public void RejectsDatesOutsideThePeriodAndNonpositiveAmounts(int day, long allocated, long spent)
    {
        Assert.Null(Forecast(day, allocated, spent));
    }

    [Theory]
    [InlineData(1_200_000L, "exceeded", 200_000L)]
    [InlineData(1_000_000L, "exhausted", null)]
    public void ReportsDepletedBudgetsOnDayOne(long spent, string status, long? excess)
    {
        Assert.Equal(new PumiPurposeForecast(
            PurposeId, "Food", status, 1_000_000, spent, 29,
            null, excess, null, 0, null), Forecast(1, spent: spent, recent: spent, entries: 1));
    }

    [Fact]
    public void OverspendTakesPriorityOverLowRunwayAndStartsAfterEquality()
    {
        // At 50,000 per day the wallet reaches 1,000,000 on November 20.
        Assert.Equal(new PumiPurposeForecast(
            PurposeId, "Food", "overspend", 1_000_000, 500_000, 20,
            1_500_000, 500_000, new DateOnly(2026, 11, 21), 14, 25_000),
            Forecast(10, spent: 500_000, recent: 500_000));
    }

    [Fact]
    public void RoundsHalfAVndAwayFromZeroAndDetectsLastDayOverspend()
    {
        // 15 * 30 / 4 = 112.5 VND.
        Assert.Equal(new PumiPurposeForecast(
            PurposeId, "Food", "overspend", 112, 15, 26,
            113, 1, new DateOnly(2026, 11, 30), 90, 3), Forecast(4, 112, 15, 15));
    }

    [Fact]
    public void IgnoresAnExcessThatRoundsToZero()
    {
        // 8 * 30 / 7 rounds down to 34 VND.
        Assert.Equal(new PumiPurposeForecast(
            PurposeId, "Food", "on-track", 34, 8, 23,
            34, null, null, 45, 1), Forecast(7, 34, 8, 8));
    }

    [Fact]
    public void RecentSpendingCanShortenRunwayDespiteAnAffordableProjection()
    {
        Assert.Equal(new PumiPurposeForecast(
            PurposeId, "Food", "runway-low", 1_000_000, 600_000, 10,
            900_000, null, null, 9, 40_000), Forecast(20, spent: 600_000, recent: 600_000));
    }

    [Fact]
    public void RunwayCoveringExactlyTheRemainingDaysIsOnTrack()
    {
        Assert.Equal(new PumiPurposeForecast(
            PurposeId, "Food", "on-track", 1_000_000, 500_000, 14,
            937_500, null, null, 14, 35_714), Forecast(16, spent: 500_000, recent: 500_000));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    public void NonpositiveRecentSpendingLeavesOnlyRunwayUnknown(long recent)
    {
        Assert.Equal(new PumiPurposeForecast(
            PurposeId, "Food", "on-track", 1_000_000, 100_000, 10,
            150_000, null, null, null, 90_000), Forecast(20, recent: recent));
    }

    [Fact]
    public void LastDayHasNoSafeDailySpend()
    {
        Assert.Equal(new PumiPurposeForecast(
            PurposeId, "Food", "on-track", 1_000_000, 999_999, 0,
            999_999, null, null, 0, null), Forecast(30, spent: 999_999, recent: 500_000));
    }

    [Fact]
    public void LargeAmountsPreservePrecisionAndCapRunway()
    {
        const long allocated = long.MaxValue / 1_000;
        var forecast = Assert.IsType<PumiPurposeForecast>(Forecast(20, allocated, allocated / 2, 1));

        Assert.Equal("on-track", forecast.Status);
        Assert.Equal(6_917_529_027_641_081L, forecast.ProjectedSpendVnd);
        Assert.Equal(int.MaxValue, forecast.RunwayDays);
        Assert.Equal(461_168_601_842_738L, forecast.SafeDailySpendVnd);
    }

    [Fact]
    public void SaturatesProjectedSpendIndependentlyOfTheExcess()
    {
        const long spent = 1_000_000_000_000_000_000;
        var forecast = Assert.IsType<PumiPurposeForecast>(Forecast(3, 8 * spent, spent, spent));

        Assert.Equal(long.MaxValue, forecast.ProjectedSpendVnd);
        Assert.Equal(2 * spent, forecast.ProjectedOverspendVnd);
        Assert.Equal(new DateOnly(2026, 11, 25), forecast.ExceedOn);
        Assert.Equal(98, forecast.RunwayDays);
    }

    [Fact]
    public void DetectsOverspendEvenWhenBothProjectedAmountsSaturate()
    {
        var forecast = Assert.IsType<PumiPurposeForecast>(Forecast(3, long.MaxValue, long.MaxValue - 1));

        Assert.Equal("overspend", forecast.Status);
        Assert.Equal(long.MaxValue, forecast.ProjectedSpendVnd);
        Assert.Equal(long.MaxValue, forecast.ProjectedOverspendVnd);
        Assert.Equal(new DateOnly(2026, 11, 4), forecast.ExceedOn);
    }
}
