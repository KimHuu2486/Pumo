// Purpose: Forecast spending and remaining runway for one purpose wallet in the open budget period.
using System.Runtime.CompilerServices;

[assembly: InternalsVisibleTo("Pumo.Api.Tests")]

namespace Pumo.Pumi;

/// <summary>Projects period spending at the average pace and estimates runway at the recent pace.</summary>
internal static class PumiForecastCalculator
{
    internal const int RecentWindowDays = 14;
    internal const int MinElapsedDays = 3;
    internal const int MinEntryCount = 3;

    /// <summary>
    /// Counts spending through today, with the period end excluded. Recent spending covers
    /// the last <see cref="RecentWindowDays"/> days including today.
    /// </summary>
    /// <returns>A forecast, or null outside the period or without enough budget or spending data.</returns>
    internal static PumiPurposeForecast? Calculate(
        Guid purposeId,
        string name,
        DateOnly periodStart,
        DateOnly periodEndExclusive,
        DateOnly today,
        long allocatedVnd,
        long spentVnd,
        long recentSpentVnd,
        int entryCount)
    {
        if (today < periodStart || today >= periodEndExclusive || allocatedVnd <= 0 || spentVnd <= 0)
        {
            return null;
        }

        var elapsed = today.DayNumber - periodStart.DayNumber + 1;
        var total = periodEndExclusive.DayNumber - periodStart.DayNumber;
        var daysRemaining = total - elapsed;
        if (spentVnd >= allocatedVnd)
        {
            var exceeded = spentVnd > allocatedVnd;
            return new PumiPurposeForecast(
                purposeId, name, exceeded ? "exceeded" : "exhausted", allocatedVnd, spentVnd, daysRemaining,
                ProjectedSpendVnd: null, ProjectedOverspendVnd: exceeded ? spentVnd - allocatedVnd : null,
                ExceedOn: null, RunwayDays: 0, SafeDailySpendVnd: null);
        }

        if (elapsed < MinElapsedDays || entryCount < MinEntryCount)
        {
            return null;
        }

        // All operands are positive. Adding half the divisor rounds midpoint ties up.
        var projected = ((Int128)spentVnd * total + elapsed / 2) / elapsed;
        var overspend = projected > allocatedVnd;
        // The first day strictly over budget has this zero-based offset, even for an exact division.
        DateOnly? exceedOn = overspend
            ? periodStart.AddDays((int)((Int128)allocatedVnd * elapsed / spentVnd))
            : null;

        var remainingVnd = allocatedVnd - spentVnd;
        int? runwayDays = recentSpentVnd > 0
            ? int.CreateSaturating((Int128)remainingVnd * RecentWindowDays / recentSpentVnd)
            : null;
        long? safeDailySpendVnd = daysRemaining > 0 ? remainingVnd / daysRemaining : null;
        var status = overspend ? "overspend" : runwayDays < daysRemaining ? "runway-low" : "on-track";

        return new PumiPurposeForecast(
            purposeId, name, status, allocatedVnd, spentVnd, daysRemaining,
            long.CreateSaturating(projected), overspend ? long.CreateSaturating(projected - allocatedVnd) : null,
            exceedOn, runwayDays, safeDailySpendVnd);
    }
}
