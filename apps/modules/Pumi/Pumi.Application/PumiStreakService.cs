// Purpose: Count consecutive days on which the user recorded income or spending.
using Pumo.Ledger;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>One day of the last week.</summary>
public sealed record PumiStreakDay(DateOnly Date, bool Logged);

/// <summary>Current and best run of the last year. Today never breaks a run because it is not over yet.</summary>
public sealed record PumiStreak(bool Enabled, int Days, int BestDays, bool LoggedToday, IReadOnlyList<PumiStreakDay> Week);

/// <summary>Reads the logging streak from ledger days, so there is nothing extra to store.</summary>
public sealed class PumiStreakService(ILedgerQueryFacade ledger, TimeProvider clock, PumiFeatureOptions features)
{
    internal const int WindowDays = 366;

    /// <summary>Returns the owner's streak, or a disabled one when the feature is off.</summary>
    public async Task<PumiStreak> ReadAsync(Guid userId, CancellationToken ct = default) =>
        features.Streak ? await ReadAsync(ledger, userId, BusinessCalendar.Today(clock), ct) : new(false, 0, 0, false, []);

    internal static async Task<PumiStreak> ReadAsync(ILedgerQueryFacade ledger, Guid userId, DateOnly today, CancellationToken ct) =>
        Calculate((await ledger.GetDailySpendingAsync(userId, today.AddDays(1 - WindowDays), today.AddDays(1), ct)).Select(d => d.Day), today);

    internal static PumiStreak Calculate(IEnumerable<DateOnly> loggedDays, DateOnly today)
    {
        var logged = loggedDays.Where(d => d <= today).ToHashSet();
        var best = 0;
        foreach (var start in logged.Where(d => !logged.Contains(d.AddDays(-1))))
        {
            best = Math.Max(best, RunFrom(logged, start, 1));
        }

        var days = RunFrom(logged, logged.Contains(today) ? today : today.AddDays(-1), -1);
        return new PumiStreak(true, days, best, logged.Contains(today),
            [.. Enumerable.Range(-6, 7).Select(i => today.AddDays(i)).Select(d => new PumiStreakDay(d, logged.Contains(d)))]);
    }

    private static int RunFrom(HashSet<DateOnly> logged, DateOnly day, int step)
    {
        var count = 0;
        while (logged.Contains(day.AddDays(count * step)))
        {
            count++;
        }

        return count;
    }
}
