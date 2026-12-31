// Purpose: Answer questions outside the fixed tools with a closed set of metrics, groups and filters over daily totals.
using System.Globalization;
using Pumo.Ledger;

namespace Pumo.Pumi;

/// <summary>One validated query. Every field is a fixed code, so the model never supplies an expression.</summary>
internal sealed record PumiNarrowQuery(string Metric, string GroupBy, bool Expense, bool Lowest)
{
    internal static readonly string[] Metrics = ["total", "count", "average_per_day", "largest"];
    internal static readonly string[] Groups = ["none", "day", "week", "month", "weekday", "purpose", "source_wallet"];
    internal static readonly string[] Directions = ["expense", "income"];
    internal static readonly string[] TimeLabels = ["ngày", "tuần", "tháng", "thứ"];
    internal static readonly string[] Orders = ["highest", "lowest"];
    private static readonly string[] Weekdays = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];

    /// <summary>One group. Named groups are wallets or classifications, the others are dates.</summary>
    internal sealed record Row(string Name, long Value);

    internal bool GroupsByTime => GroupBy is "day" or "week" or "month" or "weekday";

    /// <summary>What a value of this query means, used as the label of the cited figure.</summary>
    internal string ValueLabel => (Metric, Expense) switch
    {
        ("total", true) => "tổng chi",
        ("total", false) => "tổng thu",
        ("count", true) => "số lần chi",
        ("count", false) => "số lần thu",
        ("average_per_day", true) => "chi trung bình mỗi ngày",
        ("average_per_day", false) => "thu trung bình mỗi ngày",
        (_, true) => "khoản chi lớn nhất",
        _ => "khoản thu lớn nhất"
    };

    /// <summary>Label shared by the date groups.</summary>
    internal string TimeLabel => GroupBy switch { "week" => "tuần", "month" => "tháng", "weekday" => "thứ", _ => "ngày" };

    /// <summary>Groups and orders the totals. Ties keep the earliest date or the first name.</summary>
    internal IReadOnlyList<Row> Run(
        IEnumerable<DailySpending> days, DateOnly from, DateOnly to, Func<DailySpending, string> purposeOf, Func<DailySpending, string> sourceOf)
    {
        var rows = days.Where(d => d.IsExpense == Expense)
            .GroupBy(d => KeyOf(d, from, to, purposeOf, sourceOf))
            .Select(g => (g.Key.Order, g.Key.Name, Value: Metric switch
            {
                "count" => g.Sum(d => (long)d.EntryCount),
                "largest" => g.Max(d => d.LargestVnd),
                "average_per_day" => g.Sum(d => d.TotalVnd) / Math.Max(1, BucketDays(g.Key.Order, from, to)),
                _ => g.Sum(d => d.TotalVnd)
            }));
        var ordered = Lowest ? rows.OrderBy(r => r.Value) : rows.OrderByDescending(r => r.Value);
        return [.. ordered.ThenBy(r => r.Order).ThenBy(r => r.Name, StringComparer.Ordinal).Select(r => new Row(r.Name, r.Value))];
    }

    private int BucketDays(int order, DateOnly from, DateOnly to)
    {
        var totalDays = to.DayNumber - from.DayNumber + 1;
        switch (GroupBy)
        {
            case "day":
                return 1;
            case "week":
            {
                var monday = DateOnly.FromDayNumber(order);
                var sunday = monday.AddDays(6);
                var start = monday < from ? from : monday;
                var end = sunday > to ? to : sunday;
                return Math.Max(1, end.DayNumber - start.DayNumber + 1);
            }
            case "month":
            {
                var year = (order - 1) / 12;
                var month = ((order - 1) % 12) + 1;
                var start = new DateOnly(year, month, 1);
                var end = new DateOnly(year, month, DateTime.DaysInMonth(year, month));
                if (start < from) start = from;
                if (end > to) end = to;
                return Math.Max(1, end.DayNumber - start.DayNumber + 1);
            }
            case "weekday":
            {
                var fromDow = ((int)from.DayOfWeek + 6) % 7;
                var firstOffset = (order - fromDow + 7) % 7;
                if (firstOffset >= totalDays) return 1;
                return 1 + ((totalDays - 1 - firstOffset) / 7);
            }
            default:
                return totalDays;
        }
    }

    /// <summary>Every date group of the range in calendar order, including those without entries.</summary>
    internal IEnumerable<string> Buckets(DateOnly from, DateOnly to) =>
        Enumerable.Range(0, to.DayNumber - from.DayNumber + 1)
            .Select(offset => KeyOf(new DailySpending(from.AddDays(offset), Guid.Empty, null, null, Expense, 0, 0, 0), from, to, _ => "", _ => ""))
            .Distinct()
            .OrderBy(key => key.Order)
            .Select(key => key.Name);

    private (int Order, string Name) KeyOf(
        DailySpending d, DateOnly from, DateOnly to, Func<DailySpending, string> purposeOf, Func<DailySpending, string> sourceOf) => GroupBy switch
        {
            "none" => (0, ""),
            "day" => (d.Day.DayNumber, Format(d.Day)),
            "week" => Week(d.Day, from, to),
            "month" => ((d.Day.Year * 12) + d.Day.Month, d.Day.ToString("MM/yyyy", CultureInfo.InvariantCulture)),
            "weekday" => (((int)d.Day.DayOfWeek + 6) % 7, Weekdays[(int)d.Day.DayOfWeek]),
            "purpose" => (0, purposeOf(d)),
            _ => (0, sourceOf(d))
        };

    // Weeks start on Monday and are cut at the requested range.
    private static (int, string) Week(DateOnly day, DateOnly from, DateOnly to)
    {
        var monday = day.AddDays(-(((int)day.DayOfWeek + 6) % 7));
        var sunday = monday.AddDays(6);
        return (monday.DayNumber, $"{Format(monday < from ? from : monday)}–{Format(sunday > to ? to : sunday)}");
    }

    private static string Format(DateOnly day) => day.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
}
