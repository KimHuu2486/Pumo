// Purpose: Apply Pumo's Vietnamese business date consistently across modules.
namespace Pumo.Shared;

/// <summary>Converts timestamps and dates using Pumo's UTC+7 Vietnam business calendar.</summary>
public static class BusinessCalendar
{
    /// <summary>Vietnam standard UTC+07:00 offset.</summary>
    public static TimeSpan Offset { get; } = TimeSpan.FromHours(7);

    /// <summary>Converts an instant from the supplied clock to the current Pumo business date.</summary>
    public static DateOnly Today(TimeProvider clock)
    {
        ArgumentNullException.ThrowIfNull(clock);
        return ToBusinessDate(clock.GetUtcNow());
    }

    /// <summary>Returns the UTC instant corresponding to 00:00:00 of the given Vietnam business date.</summary>
    public static DateTimeOffset StartOfDayUtc(DateOnly businessDate) =>
        new DateTimeOffset(businessDate.ToDateTime(TimeOnly.MinValue), Offset).ToUniversalTime();

    /// <summary>Projects any timestamp onto its Vietnam UTC+7 business calendar date.</summary>
    public static DateOnly ToBusinessDate(DateTimeOffset timestamp) =>
        DateOnly.FromDateTime(timestamp.ToOffset(Offset).Date);
}
