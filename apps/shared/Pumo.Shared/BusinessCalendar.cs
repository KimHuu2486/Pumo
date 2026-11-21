// Purpose: Apply Pumo's Vietnamese business date consistently across modules.
namespace Pumo.Shared;

public static class BusinessCalendar
{
    public static TimeSpan Offset { get; } = TimeSpan.FromHours(7);

    /// <summary>Converts an instant from the supplied clock to the current Pumo business date.</summary>
    public static DateOnly Today(TimeProvider clock) =>
        DateOnly.FromDateTime(clock.GetUtcNow().ToOffset(Offset).Date);
}
