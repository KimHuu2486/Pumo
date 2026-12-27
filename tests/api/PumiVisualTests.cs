// Purpose: Verify which visual fits an answer, that its figures match the answer, and that it is opt-in and replayable.
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiVisualTests : IDisposable
{
    private static readonly DateOnly Today = new(2026, 11, 20);
    private static readonly (DateOnly From, DateOnly To) Month = (new(2026, 11, 1), Today);
    private readonly Guid _user = Guid.NewGuid();
    private readonly InMemoryUnitOfWork _unitOfWork = new();
    private readonly PumiUseCasesTests.InMemoryDraftStore _store = new();
    private readonly PumiUseCasesTests.InMemoryLedgerFake _ledger = new();
    private readonly PumiUseCasesTests.InMemoryPlanningFake _planning = new();
    private readonly FakeTimeProvider _clock = new(new(2026, 11, 20, 5, 0, 0, TimeSpan.Zero));

    public void Dispose() => _unitOfWork.Dispose();

    private PumiAssistantService Assistant(bool visuals = true, bool forecast = false)
    {
        var recognizer = new LocalHeuristicTextRecognizer();
        return new PumiAssistantService(
            _unitOfWork, _store, new DraftService(_store, recognizer, _clock), recognizer, _ledger, _planning, _clock,
            features: new PumiFeatureOptions { Visuals = visuals, Forecast = forecast });
    }

    private Guid OpenFood(long spent, params int[] daysAgo)
    {
        var cash = _ledger.AddSourceWallet(_user, "Tiền mặt", 5_000_000, "cash");
        var food = _ledger.AddPurposeWallet(_user, "Ăn uống", true);
        foreach (var days in daysAgo)
        {
            _ledger.SeedEntry(_user, cash, food, null, spent / daysAgo.Length, true, _clock.GetUtcNow().AddDays(-days), null);
        }

        _planning.SetOpenPeriod(_user, new(Guid.NewGuid(), new(2026, 11, 1), new(2026, 12, 1)), 5_000_000, 500_000, 0,
            [new BudgetLine(food, 1_000_000, spent, 1_000_000 - spent)]);
        return food;
    }

    private static string Text(PumiVisual? visual) => visual is null
        ? "none"
        : $"{visual.Kind}: {string.Join("; ", visual.Items.Select(i => $"{i.Label}={i.Value}{(i.Reference is { } r ? $"/{r}" : "")}{(i.Status is { } s ? $" {s}" : "")}"))}";

    [Fact]
    public async Task Visuals_AreOffByDefaultAndMissingFromTheJson()
    {
        Assert.False(new PumiFeatureOptions().Visuals);
        OpenFood(800_000, 0, 1);
        var response = await Assistant(visuals: false).QueryAsync(_user, Guid.NewGuid(), "Ví mục đích Ăn uống còn bao nhiêu?");
        Assert.Null(response.Visual);
        Assert.DoesNotContain("visual", JsonSerializer.Serialize(response, JsonSerializerOptions.Web), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task PurposeBalance_ShowsTheBudgetAndReplaysTheSamePicture()
    {
        var food = OpenFood(800_000, 0, 1);
        var request = Guid.NewGuid();
        var first = await Assistant().QueryAsync(_user, request, "Ví mục đích Ăn uống còn bao nhiêu?");
        Assert.Equal("budget: Ăn uống=800000/1000000", Text(first.Visual));
        Assert.Equal(food, first.Visual!.Items[0].WalletId);

        var replay = await Assistant().QueryAsync(_user, request, "Ví mục đích Ăn uống còn bao nhiêu?");
        Assert.Equal(Text(first.Visual), Text(replay.Visual));
    }

    [Fact]
    public async Task LikelyOverspend_ShowsTheSpendingCurveUpToTheAnsweredAmount()
    {
        OpenFood(800_000, 0, 1, 5, 9);
        var visual = (await Assistant(forecast: true).QueryAsync(_user, Guid.NewGuid(), "Ví mục đích Ăn uống còn bao nhiêu?")).Visual!;
        Assert.Equal(("projection", 20, 0L, 800_000L, (long?)1_000_000),
            (visual.Kind, visual.Items.Count, visual.Items[0].Value, visual.Items[^1].Value, visual.Total));
        Assert.Equal(new PumiVisualProjection(new(2026, 11, 1), Today, new(2026, 11, 30), 1_200_000, new(2026, 11, 26)), visual.Projection);
    }

    [Fact]
    public async Task SpendingThatDoesNotMatchTheBudgetLine_FallsBackToTheBudgetBar()
    {
        // The ledger holds four entries but the budget line reports a different total.
        var food = OpenFood(800_000, 0, 1, 5, 9);
        _planning.SetOpenPeriod(_user, new(Guid.NewGuid(), new(2026, 11, 1), new(2026, 12, 1)), 5_000_000, 500_000, 0,
            [new BudgetLine(food, 1_000_000, 700_000, 300_000)]);
        var visual = (await Assistant(forecast: true).QueryAsync(_user, Guid.NewGuid(), "Ví mục đích Ăn uống còn bao nhiêu?")).Visual;
        Assert.Equal("budget: Ăn uống=700000/1000000 overspend", Text(visual));
    }

    [Fact]
    public async Task SingleWalletBalance_HasNoPicture()
    {
        OpenFood(800_000, 0, 1);
        Assert.Null((await Assistant().QueryAsync(_user, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu?")).Visual);
    }

    [Theory]
    [InlineData(1_000, "flow: E=300; D=200; C=100; B=50; A=20; Chưa chi=330 left", "300,200,100,50,20")]
    [InlineData(1_000, "flow: E=300; D=200; C=100; B=50; Mục khác=30 other; Chưa chi=320 left", "300,200,100,50,20,10")]
    [InlineData(500, "flow: E=300; D=200", "300,200")]
    [InlineData(400, "bars: E=300; D=200", "300,200")]
    [InlineData(0, "none", "300")]
    [InlineData(900, "none", "")]
    public void Cashflow_KeepsTheTotalAndNeverDrawsMoreSpendingThanIncome(long income, string expected, string amounts)
    {
        string[] names = ["E", "D", "C", "B", "A", "0"];
        var spending = amounts.Split(',', StringSplitOptions.RemoveEmptyEntries).Select((a, i) => new PumiVisualItem(names[i], long.Parse(a))).ToArray();
        Assert.Equal(expected, Text(PumiVisuals.Cashflow(income, spending, Month)));
    }

    private static PumiVisual? Query(PumiNarrowQuery query, DateOnly from, DateOnly to)
    {
        Guid cash = Guid.NewGuid(), bank = Guid.NewGuid();
        DailySpending[] days =
        [
            new(new(2026, 11, 2), cash, null, null, true, 100, 1, 100),
            new(new(2026, 11, 4), bank, null, null, true, 260, 2, 200),
            new(new(2026, 11, 4), cash, null, null, false, 999, 1, 999)
        ];
        return PumiVisuals.Query(query, days, (from, to), _ => "Khác", d => d.SourceWalletId == cash ? "Tiền mặt" : "Ngân hàng", _ => null);
    }

    [Fact]
    public void DateQuery_UsesCalendarOrderAndKeepsEmptyDays()
    {
        var visual = Query(new("total", "day", true, true), new(2026, 11, 1), new(2026, 11, 5))!;
        Assert.Equal("columns: 01/11/2026=0; 02/11/2026=100; 03/11/2026=0; 04/11/2026=260; 05/11/2026=0", Text(visual));
        Assert.Equal("Tổng chi theo ngày", visual.Title);
    }

    [Fact]
    public void DailyAverage_IsDrawnAcrossTheDaysItComesFrom()
    {
        var visual = Query(new("average_per_day", "none", true, false), new(2026, 11, 1), new(2026, 11, 4))!;
        Assert.Equal(("columns", 90L, "Trung bình", 360L), (visual.Kind, visual.Total, visual.ReferenceLabel, visual.Items.Sum(i => i.Value)));
    }

    [Fact]
    public void LongRange_IsGroupedUntilColumnsFit()
    {
        var visual = Query(new("total", "day", true, false), new(2026, 8, 1), new(2026, 11, 20))!;
        Assert.Equal("Tổng chi theo tuần", visual.Title);
        Assert.InRange(visual.Items.Count, 2, PumiVisuals.MaxColumns);
        Assert.Equal(360, visual.Items.Sum(i => i.Value));
    }

    [Fact]
    public void WalletQuery_RanksAndCountsUseTheirOwnUnit()
    {
        var visual = Query(new("count", "source_wallet", true, true), new(2026, 11, 1), new(2026, 11, 5))!;
        Assert.Equal(("bars: Ngân hàng=2; Tiền mặt=1", "count"), (Text(visual), visual.Unit));
    }

    [Fact]
    public async Task Comparison_PairsTheTwoRanges()
    {
        var cash = _ledger.AddSourceWallet(_user, "Tiền mặt", 0, "cash");
        var food = _ledger.AddPurposeWallet(_user, "Ăn uống", true);
        var travel = _ledger.AddPurposeWallet(_user, "Đi lại", true);
        void Add(Guid purpose, long amount, int day) =>
            _ledger.SeedEntry(_user, cash, purpose, null, amount, true, new(2026, 11, day, 5, 0, 0, TimeSpan.Zero), null);
        Add(food, 100, 2);
        Add(food, 300, 8);
        Add(travel, 200, 3);
        var visual = (await Assistant().CompareAsync(
            _user, Guid.NewGuid(), new(2026, 11, 1), new(2026, 11, 5), new(2026, 11, 6), new(2026, 11, 10), null, null)).Visual!;
        Assert.Equal("compare: Ăn uống=300/100; Đi lại=0/200", Text(visual));
        Assert.Equal(("06/11/2026–10/11/2026", "01/11/2026–05/11/2026"), (visual.ValueLabel, visual.ReferenceLabel));
    }

    [Fact]
    public async Task Suggestion_ShowsBothSidesOfTheMove()
    {
        OpenFood(800_000, 0, 1);
        var response = await Assistant().QueryAsync(_user, Guid.NewGuid(), "Gợi ý ngân sách Ăn uống");
        Assert.Equal("transfer: Chưa phân bổ=500000/300000; Ăn uống=200000/400000", Text(response.Visual));
        Assert.Equal(response.Suggestion!.SuggestedAmountVnd, response.Visual!.Total);
    }
}
