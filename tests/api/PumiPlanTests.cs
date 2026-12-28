// Purpose: Verify budget proposals, their limits, the logging streak and that neither writes anything.
using System.Text.Json;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiPlanTests
{
    private static readonly DateOnly Today = new(2026, 11, 20);
    private readonly Guid _user = Guid.NewGuid();
    private readonly Guid _cash;
    private readonly Guid _food;
    private readonly Guid _fun;
    private readonly Guid _trip;
    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 11, 20, 5, 0, 0, TimeSpan.Zero));
    private readonly PumiUseCasesTests.InMemoryLedgerFake _ledger = new();
    private readonly PumiUseCasesTests.InMemoryPlanningFake _planning = new();

    public PumiPlanTests()
    {
        _cash = _ledger.AddSourceWallet(_user, "Tiền mặt", 5_000_000, "cash");
        _food = _ledger.AddPurposeWallet(_user, "Ăn uống", true);
        _fun = _ledger.AddPurposeWallet(_user, "Giải trí", true);
        _trip = _ledger.AddPurposeWallet(_user, "Đi lại", true);
    }

    private static DateTimeOffset At(int month, int day) => new(2026, month, day, 12, 0, 0, TimeSpan.FromHours(7));

    private void Spend(Guid? purpose, long amount, DateTimeOffset at, bool expense = true) =>
        _ledger.SeedEntry(_user, _cash, purpose, null, amount, expense, at, null);

    /// <summary>Two closed months: food 2.000.000 on average, fun 600.000, no trips, income 3.000.000.</summary>
    private void SeedHistory()
    {
        _planning.AddClosedPeriod(_user, new PeriodSummary(Guid.NewGuid(), new(2026, 9, 1), new(2026, 10, 1)));
        _planning.AddClosedPeriod(_user, new PeriodSummary(Guid.NewGuid(), new(2026, 10, 1), new(2026, 11, 1)));
        Spend(_food, 1_900_000, At(9, 5));
        Spend(_food, 2_100_000, At(10, 5));
        Spend(_fun, 1_195_000, At(10, 6));
        Spend(null, 3_000_000, At(9, 1), expense: false);
        Spend(null, 3_000_000, At(10, 1), expense: false);
    }

    private void Open(long available, params BudgetLine[] lines) => _planning.SetOpenPeriod(
        _user, new PeriodSummary(Guid.NewGuid(), new(2026, 11, 1), new(2026, 12, 1)), 5_000_000, available, 0, lines);

    private async Task<PumiToolResult> Run(string arguments, string tool = "plan_spending", bool enabled = true)
    {
        var scope = new PumiToolScope(_user, Today,
            [.. await _ledger.ListSourceWalletsAsync(_user, default)], [.. await _ledger.ListPurposeWalletsAsync(_user, default)],
            [.. await _planning.ListGoalsAsync(_user, default)], enabled, enabled);
        return await new PumiToolbox(scope, _ledger, _planning, _clock, new PumiFactSheet(scope.Purposes.Select(p => p.Name)))
            .RunAsync(tool, JsonSerializer.Deserialize<JsonElement>(arguments), default);
    }

    private async Task<PumiPlan> Plan(string arguments)
    {
        var result = await Run(arguments);
        Assert.Equal("ok", result.Outcome);
        return result.Response!.Plan!;
    }

    private static long Of(PumiPlan plan, Guid id) => plan.Lines.Single(l => l.Id == id).ProposedVnd;

    [Fact]
    public async Task NextPeriod_StartsFromAverageSpendingOfClosedPeriods()
    {
        SeedHistory();
        Open(0, new BudgetLine(_trip, 300_000, 0, 300_000));
        var plan = await Plan("""{"period":"next"}""");
        Assert.Equal((false, new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 31), 31, 2, "month"),
            (plan.Current, plan.From, plan.Until, plan.Days, plan.HistoryPeriods, plan.Cadence));
        // 597.500 is rounded up to a whole ten thousand. A purpose without spending keeps its present budget.
        Assert.Equal((2_000_000L, 600_000L, 300_000L), (Of(plan, _food), Of(plan, _fun), Of(plan, _trip)));
        Assert.Equal(3_000_000, plan.UsualIncomeVnd);
        Assert.False(plan.ReplacesSaved);
    }

    [Fact]
    public async Task StatedAmountsAndTotal_AreKeptExactly()
    {
        SeedHistory();
        Open(0);
        var plan = await Plan("""{"period":"next","total":"3333333","amounts":"Ăn uống=1500000"}""");
        Assert.Equal(1_500_000, Of(plan, _food));
        Assert.Equal(3_333_333, plan.Lines.Sum(l => l.ProposedVnd));

        var daily = await Plan("""{"period":"next","amounts":"ăn uống=50000","amount_unit":"day"}""");
        Assert.Equal(31 * 50_000, Of(daily, _food));
        var result = await Run("""{"period":"next","amounts":"ăn uống=50000","amount_unit":"day"}""");
        Assert.Contains(result.Facts, f => f is { Label: "Ăn uống, mỗi ngày nên chi tối đa", Value: "50.000 ₫" });
    }

    [Fact]
    public async Task SavedPlan_CanBeTheStartAndIsReportedAsReplaced()
    {
        SeedHistory();
        Open(0);
        _planning.SetLatestPlan(_user, new BudgetPlan(new(2026, 12, 1), "week",
            [new(_food, "purpose", 700_000, 0, true), new(Guid.NewGuid(), "goal", 2_900_000, 1, true)]));
        var saved = await Plan("""{"period":"next","based_on":"saved"}""");
        Assert.Equal((700_000L, 0L, true, 2_900_000L, 7), (Of(saved, _food), Of(saved, _fun), saved.ReplacesSaved, saved.GoalsVnd, saved.Days));
        var result = await Run("""{"period":"next"}""");
        Assert.Contains(result.Notes, n => n.Contains("cao hơn thu nhập", StringComparison.Ordinal));
        Assert.Contains(result.Notes, n => n.Contains("thay kế hoạch đó", StringComparison.Ordinal));
    }

    [Fact]
    public async Task OpenPeriod_MovesSpareMoneyWithoutTakingBackSpentMoney()
    {
        SeedHistory();
        // Food usually needs 2.000.000 but has 1.500.000. Fun has 400.000 more than it usually needs.
        Open(50_000, new BudgetLine(_food, 1_500_000, 1_200_000, 300_000), new BudgetLine(_fun, 1_000_000, 100_000, 900_000),
            new BudgetLine(_trip, 100_000, 90_000, 10_000));
        var plan = await Plan("""{"period":"current"}""");
        Assert.True(plan.Current);
        Assert.Equal(10, plan.Days);
        Assert.Equal((1_960_000L, 600_000L, 90_000L), (Of(plan, _food), Of(plan, _fun), Of(plan, _trip)));
        Assert.Equal(0, plan.LeftVnd);

        var low = await Run("""{"period":"current","amounts":"Ăn uống=200000"}""");
        Assert.Equal(1_200_000, Of(low.Response!.Plan!, _food));
        Assert.Contains(low.Notes, n => n.Contains("đã chi hơn mức", StringComparison.Ordinal));

        var daily = await Plan("""{"period":"current","amounts":"Ăn uống=30000","amount_unit":"day"}""");
        Assert.Equal(1_200_000 + 10 * 30_000, Of(daily, _food));

        var high = await Run("""{"period":"current","amounts":"Ăn uống=9000000"}""");
        Assert.True(high.Response!.Plan!.LeftVnd < 0);
        Assert.Contains(high.Facts, f => f.Label == "Còn thiếu để cấp đủ");
    }

    [Theory]
    [InlineData("{}", "invalid_arguments")]
    [InlineData("""{"period":"tomorrow"}""", "invalid_arguments")]
    [InlineData("""{"period":"next","total":"5 triệu"}""", "invalid_arguments")]
    [InlineData("""{"period":"next","total":"-5"}""", "invalid_arguments")]
    [InlineData("""{"period":"next","total":"99999999999999999999"}""", "invalid_arguments")]
    [InlineData("""{"period":"next","amounts":"Ăn uống"}""", "invalid_arguments")]
    [InlineData("""{"period":"next","amounts":"Ăn uống=1; ăn uống=2"}""", "invalid_arguments")]
    [InlineData("""{"period":"next","amounts":"Ví lạ=1"}""", "invalid_arguments")]
    [InlineData("""{"period":"next","total":"100","amounts":"Ăn uống=200"}""", "refused")]
    [InlineData("""{"period":"current"}""", "refused")]
    public async Task UnclearRequests_AreRefused(string arguments, string outcome)
    {
        var result = await Run(arguments);
        Assert.Equal(outcome, result.Outcome);
        Assert.Null(result.Response);
    }

    [Fact]
    public async Task ToolsAreHiddenWhenTheirFeatureIsOff()
    {
        Assert.False(new PumiFeatureOptions().Planning || new PumiFeatureOptions().Streak);
        Assert.Equal("unknown_tool", (await Run("""{"period":"next"}""", enabled: false)).Outcome);
        Assert.Equal("unknown_tool", (await Run("{}", "get_streak", enabled: false)).Outcome);
    }

    [Fact]
    public void Distribute_KeepsTheTotalForAnyWeights()
    {
        var random = new Random(7);
        for (var i = 0; i < 300; i++)
        {
            var rows = Enumerable.Range(0, random.Next(1, 9))
                .Select(_ => (Id: Guid.NewGuid(), Floor: random.NextInt64(0, 100_000), Desired: random.NextInt64(0, 9_000_000))).ToArray();
            var total = rows.Sum(r => r.Floor) + random.NextInt64(0, 50_000_000);
            var result = PumiBudgetPlanner.Distribute(rows, new PumiPlanRequest(false, total, new Dictionary<Guid, long>(), false));
            Assert.Equal(total, result.Values.Sum());
            Assert.All(rows, r => Assert.True(result[r.Id] >= r.Floor));
        }
    }

    [Theory]
    [InlineData("20,19,18", 3, 3, true)]
    [InlineData("19,18", 2, 2, false)]
    [InlineData("18,17,16", 0, 3, false)]
    [InlineData("20,18,17,16,15", 1, 4, true)]
    [InlineData("21,20", 1, 1, true)]
    [InlineData("", 0, 0, false)]
    public void Streak_CountsConsecutiveDaysAndForgivesToday(string days, int current, int best, bool today)
    {
        var streak = PumiStreakService.Calculate(
            days.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(d => new DateOnly(2026, 11, int.Parse(d))), Today);
        Assert.Equal((current, best, today), (streak.Days, streak.BestDays, streak.LoggedToday));
        Assert.Equal((new DateOnly(2026, 11, 14), Today, 7), (streak.Week[0].Date, streak.Week[^1].Date, streak.Week.Count));
    }

    [Fact]
    public async Task StreakTool_AndServiceReadOnlyTheOwner()
    {
        Spend(_food, 1, At(11, 19));
        Spend(null, 1, At(11, 18), expense: false);
        _ledger.SeedEntry(Guid.NewGuid(), Guid.NewGuid(), null, null, 1, true, At(11, 17), null);
        var result = await Run("{}", "get_streak");
        Assert.Contains(result.Facts, f => f is { Label: "Chuỗi ghi chép hiện tại", Value: "2 ngày" });
        Assert.Contains(result.Notes, n => n.Contains("giữ chuỗi", StringComparison.Ordinal));

        var on = await new PumiStreakService(_ledger, _clock, new PumiFeatureOptions { Streak = true }).ReadAsync(_user);
        Assert.Equal((true, 2), (on.Enabled, on.Days));
        var off = await new PumiStreakService(_ledger, _clock, new PumiFeatureOptions()).ReadAsync(_user);
        Assert.Equal((false, 0), (off.Enabled, off.Days));
    }
}
