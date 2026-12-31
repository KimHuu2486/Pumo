// Purpose: Verify opt-in balance and budget forecasts through the assistant and its stored responses.
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiForecastAnswerTests : IDisposable
{
    private const string Balance = "Ví mục đích Ăn uống còn bao nhiêu?";
    private const string Budget = "Gợi ý ngân sách Ăn uống";
    private const string BalanceText = "Ăn uống (Kỳ 01/11–30/11): thực cấp 1.000.000 ₫, đã chi 800.000 ₫, còn lại 200.000 ₫.";
    private const string Warning = "Theo nhịp chi hiện tại, Ăn uống có khả năng vượt ngân sách từ khoảng ngày 26/11/2026, đến cuối kỳ vượt khoảng 200.000 ₫. Để đủ đến cuối kỳ, nên chi tối đa khoảng 20.000 ₫ mỗi ngày.";
    private readonly Guid _user = Guid.NewGuid();
    private readonly Guid _cash;
    private readonly Guid _food;
    private readonly PeriodSummary _period = new(Guid.NewGuid(), new(2026, 11, 1), new(2026, 12, 1));
    // 00:30 on November 20 in Vietnam, still November 19 in UTC.
    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 11, 19, 17, 30, 0, TimeSpan.Zero));
    private readonly InMemoryUnitOfWork _unitOfWork = new();
    private readonly PumiUseCasesTests.InMemoryDraftStore _store = new();
    private readonly PumiUseCasesTests.InMemoryLedgerFake _ledger = new();
    private readonly PumiUseCasesTests.InMemoryPlanningFake _planning = new();

    public PumiForecastAnswerTests()
    {
        _cash = _ledger.AddSourceWallet(_user, "Tiền mặt", 5_000_000, "cash");
        _food = _ledger.AddPurposeWallet(_user, "Ăn uống", true);
    }

    public void Dispose() => _unitOfWork.Dispose();

    private PumiAssistantService Assistant(bool enabled = true)
    {
        var recognizer = new LocalHeuristicTextRecognizer();
        return new PumiAssistantService(
            _unitOfWork, _store, new DraftService(_store, recognizer, _clock), recognizer, _ledger, _planning, _clock,
            features: enabled ? new PumiFeatureOptions { Forecast = true } : null);
    }

    private void Open(params BudgetLine[] lines) =>
        _planning.SetOpenPeriod(_user, _period, 5_000_000, 500_000, 0, lines);

    private BudgetLine Spending(Guid purpose, long spent, int entries = 3)
    {
        for (var i = 0; i < entries; i++)
        {
            var amount = spent / entries + (i == 0 ? spent % entries : 0);
            _ledger.SeedEntry(_user, _cash, purpose, null, amount, true, _clock.GetUtcNow().AddDays(-i), null);
        }
        return new BudgetLine(purpose, 1_000_000, spent, 1_000_000 - spent);
    }

    private void AssertReportWindows() =>
        Assert.Collection(_ledger.ReportWindows,
            window => Assert.Equal((_period.StartOn, new DateOnly(2026, 11, 21)), window),
            window => Assert.Equal((new DateOnly(2026, 11, 7), new DateOnly(2026, 11, 21)), window));

    [Fact]
    public async Task DefaultOff_PreservesMessagesAndOmitsForecastsFromJsonWithoutReadingReports()
    {
        Assert.False(new PumiFeatureOptions().Forecast);
        Open(Spending(_food, 800_000));
        var assistant = Assistant(enabled: false);
        var balance = await assistant.QueryAsync(_user, Guid.NewGuid(), Balance);
        var suggestion = await assistant.QueryAsync(_user, Guid.NewGuid(), Budget);

        Assert.Null(balance.Answer!.Forecasts);
        Assert.Equal(BalanceText, balance.Message);
        Assert.Null(suggestion.Suggestion!.Forecasts);
        Assert.Equal("Gợi ý điều chỉnh 200.000 ₫ từ tiền chưa phân bổ sang Ăn uống.\n\nCăn cứ: Tiền chưa phân bổ khả dụng là 500.000 ₫. Ăn uống đang được cấp 1.000.000 ₫, đã chi 800.000 ₫, còn 200.000 ₫.\n\nMở Phân bổ để kiểm tra và xác nhận.", suggestion.Message);
        Assert.DoesNotContain("\"forecasts\"", JsonSerializer.Serialize(new[] { balance, suggestion }, JsonSerializerOptions.Web));
        Assert.Empty(_ledger.ReportWindows);
    }

    [Theory]
    [InlineData(Balance)]
    [InlineData(Budget)]
    public async Task Overspend_UsesVietnamDateAndReplaysTheTargetForecastWithoutNewReads(string prompt)
    {
        var other = _ledger.AddPurposeWallet(_user, "Đi lại", true);
        Open(Spending(_food, 800_000), Spending(other, 1_100_000));
        var assistant = Assistant();
        var request = Guid.NewGuid();
        var response = await assistant.QueryAsync(_user, request, prompt);
        var forecasts = prompt == Balance ? response.Answer!.Forecasts : response.Suggestion!.Forecasts;
        var forecast = Assert.Single(forecasts!);
        Assert.Equal(_food, forecast.PurposeId);
        Assert.Equal("overspend", forecast.Status);
        Assert.Equal(new DateOnly(2026, 11, 26), forecast.ExceedOn);
        Assert.Equal(200_000, forecast.ProjectedOverspendVnd);
        Assert.EndsWith(Warning, response.Message);
        if (prompt == Balance)
        {
            Assert.Equal($"{BalanceText}\n\n{Warning}", response.Message);
        }

        _clock.Advance(TimeSpan.FromDays(1));
        var replay = await assistant.QueryAsync(_user, request, prompt);
        Assert.Equal(response.Message, replay.Message);
        Assert.Equal(forecast, Assert.Single((replay.Answer?.Forecasts ?? replay.Suggestion?.Forecasts)!));
        AssertReportWindows();
    }

    [Fact]
    public async Task RunwayLow_ExcludesGoalsTransfersIncomeAndOtherPurposes()
    {
        Open(Spending(_food, 600_000));
        var now = _clock.GetUtcNow();
        _ledger.SeedEntry(_user, _cash, _food, Guid.NewGuid(), 900_000, true, now, null);
        _ledger.SeedEntry(_user, _cash, _food, null, 900_000, true, now, Guid.NewGuid());
        _ledger.SeedEntry(_user, _cash, _food, null, 900_000, false, now, null);
        _ledger.SeedEntry(_user, _cash, Guid.NewGuid(), null, 900_000, true, now, null);

        var result = await Assistant().QueryAsync(_user, Guid.NewGuid(), Balance);
        var forecast = Assert.Single(result.Answer!.Forecasts!);
        Assert.Equal("runway-low", forecast.Status);
        Assert.Equal(9, forecast.RunwayDays);
        Assert.EndsWith("Theo mức chi 14 ngày gần đây, Ăn uống còn đủ khoảng 9 ngày, trong khi kỳ này còn 10 ngày. Để đủ đến cuối kỳ, nên chi tối đa khoảng 40.000 ₫ mỗi ngày.", result.Message);
        AssertReportWindows();
    }

    [Fact]
    public async Task OnTrack_CountsOlderEntriesButUsesOnlyRecentSpendingForRunway()
    {
        var now = _clock.GetUtcNow();
        _ledger.SeedEntry(_user, _cash, _food, null, 400_000, true, now.AddDays(-14), null);
        _ledger.SeedEntry(_user, _cash, _food, null, 100_000, true, now.AddDays(-13), null);
        _ledger.SeedEntry(_user, _cash, _food, null, 100_000, true, now, null);
        Open(new BudgetLine(_food, 1_000_000, 600_000, 400_000));

        var result = await Assistant().QueryAsync(_user, Guid.NewGuid(), Balance);
        var forecast = Assert.Single(result.Answer!.Forecasts!);
        Assert.Equal("on-track", forecast.Status);
        Assert.Equal(28, forecast.RunwayDays);
        Assert.Equal("Ăn uống (Kỳ 01/11–30/11): thực cấp 1.000.000 ₫, đã chi 600.000 ₫, còn lại 400.000 ₫.", result.Message);
        AssertReportWindows();
    }

    [Fact]
    public async Task AllPurposes_ReadsTwoReportsAndLimitsWarningsBySeverityThenName()
    {
        BudgetLine Add(string name, long spent) => Spending(_ledger.AddPurposeWallet(_user, name, true), spent);
        Open(Spending(_food, 800_000), Add("Đi lại", 600_000), Add("Cafe", 1_000_000),
            Add("Du lịch", 1_200_000), Add("Bếp", 1_100_000), Add("Sách", 100_000));

        var result = await Assistant().QueryAsync(_user, Guid.NewGuid(), "Các ví mục đích còn lại bao nhiêu?");
        Assert.Equal(6, result.Answer!.Forecasts!.Count);
        Assert.Contains(result.Answer.Forecasts, f => f.Name == "Sách" && f.Status == "on-track");
        Assert.EndsWith("Bếp đã vượt ngân sách 100.000 ₫.\n\nDu lịch đã vượt ngân sách 200.000 ₫.\n\nCafe đã dùng hết ngân sách kỳ này.", result.Message);
        Assert.DoesNotContain("Theo ", result.Message);
        AssertReportWindows();
    }

    [Theory]
    [InlineData("Mỗi ngày tôi còn lại bao nhiêu tiền Ăn uống để sống sót đến tháng sau")]
    [InlineData("Một ngày Ăn uống còn bao nhiêu?")]
    public async Task DailyQuestion_AnswersFirstOnceAndReplays(string prompt)
    {
        Open(Spending(_food, 800_000));
        var assistant = Assistant();
        var request = Guid.NewGuid();
        var result = await assistant.QueryAsync(_user, request, prompt);
        Assert.Equal(
            $"Từ mai đến hết kỳ (30/11) còn 10 ngày, Ăn uống còn 200.000 ₫, tức khoảng 20.000 ₫ mỗi ngày.\n\n{BalanceText}\n\n" +
            "Theo nhịp chi hiện tại, Ăn uống có khả năng vượt ngân sách từ khoảng ngày 26/11/2026, đến cuối kỳ vượt khoảng 200.000 ₫.",
            result.Message);

        _clock.Advance(TimeSpan.FromDays(1));
        Assert.Equal(result.Message, (await assistant.QueryAsync(_user, request, prompt)).Message);
        var off = await Assistant(enabled: false).QueryAsync(_user, Guid.NewGuid(), prompt);
        Assert.Equal(BalanceText, off.Message);
        Assert.DoesNotContain("dailyDaysRemaining", JsonSerializer.Serialize(off, JsonSerializerOptions.Web));
    }

    [Theory]
    [InlineData(600_000, 1, 0, "Từ mai đến hết kỳ (30/11) còn 10 ngày, Ăn uống còn 400.000 ₫, tức khoảng 40.000 ₫ mỗi ngày.\n\n")]
    [InlineData(800_000, 3, 10, "Hôm nay là ngày cuối kỳ, Ăn uống còn 200.000 ₫.\n\n")]
    [InlineData(1_000_000, 3, 0, "Ăn uống đã dùng hết ngân sách kỳ này.\n\n")]
    [InlineData(1_100_000, 3, 0, "Ăn uống đã vượt ngân sách 100.000 ₫, không còn tiền")]
    public async Task DailyQuestion_CoversSparseDataLastDayAndNoMoneyLeft(long spent, int entries, int daysLater, string start)
    {
        Open(Spending(_food, spent, entries));
        _clock.Advance(TimeSpan.FromDays(daysLater));
        var result = await Assistant().QueryAsync(_user, Guid.NewGuid(), "Mỗi ngày Ăn uống còn bao nhiêu?");
        Assert.StartsWith(start, result.Message);
        Assert.DoesNotContain("tức khoảng -", result.Message);
    }

    [Fact]
    public async Task DailyExpense_StaysATransactionDraft() =>
        Assert.Equal("draft", (await Assistant().QueryAsync(_user, Guid.NewGuid(), "Mỗi ngày chi 50.000 ăn sáng")).Kind);

    [Fact]
    public async Task TooFewPurposeExpenses_DoNotCountGoalsTransfersOrIncome()
    {
        Open(Spending(_food, 800_000, entries: 2));
        var now = _clock.GetUtcNow();
        _ledger.SeedEntry(_user, _cash, _food, Guid.NewGuid(), 100_000, true, now, null);
        _ledger.SeedEntry(_user, _cash, _food, null, 100_000, true, now, Guid.NewGuid());
        _ledger.SeedEntry(_user, _cash, _food, null, 100_000, false, now, null);
        var result = await Assistant().QueryAsync(_user, Guid.NewGuid(), Balance);
        Assert.Empty(result.Answer!.Forecasts!);
        Assert.Equal(BalanceText, result.Message);
        AssertReportWindows();
    }

    [Fact]
    public async Task SourceOnlyClosedMissingAndUnresolvedScopes_SkipReports()
    {
        var assistant = Assistant();
        var missing = await assistant.QueryAsync(_user, Guid.NewGuid(), Budget);
        Assert.Null(missing.Suggestion!.Forecasts);
        Assert.Equal(missing.Suggestion.Basis, missing.Message);
        Assert.Null((await assistant.QueryAsync(_user, Guid.NewGuid(), Balance)).Answer!.Forecasts);

        _planning.AddClosedPeriod(_user, new PeriodSummary(Guid.NewGuid(), new(2026, 10, 1), _period.StartOn));
        Open(Spending(_food, 800_000));
        var source = await assistant.QueryAsync(_user, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu?");
        Assert.Null(source.Answer!.Forecasts);
        var closed = await assistant.QueryAsync(_user, Guid.NewGuid(), "Gợi ý ngân sách kỳ trước cho Ăn uống");
        Assert.Null(closed.Suggestion!.Forecasts);
        Assert.Contains("đã đóng", closed.Message);
        var clarify = await assistant.QueryAsync(_user, Guid.NewGuid(), "Gợi ý ngân sách Du lịch");
        Assert.Equal("clarify", clarify.Kind);
        Assert.Empty(_ledger.ReportWindows);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ModuleRegistration_EnablesForecastsWithEitherAssistantFactory(bool textAgent)
    {
        Open(Spending(_food, 800_000));
        var services = new ServiceCollection();
        services.AddPumiModule(
            agent: new PythonAgentOptions { Text = textAgent, BaseUrl = "https://agent.test", ServiceToken = "test-only" },
            features: new PumiFeatureOptions { Forecast = true });
        services.AddSingleton<IUnitOfWork>(_unitOfWork);
        services.AddSingleton<IDraftStore>(_store);
        services.AddSingleton<ILedgerQueryFacade>(_ledger);
        services.AddSingleton<IPlanningQueryFacade>(_planning);
        services.AddSingleton<TimeProvider>(_clock);
        using var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        var assistant = scope.ServiceProvider.GetRequiredService<PumiAssistantService>();
        var result = await assistant.QueryAsync(_user, Guid.NewGuid(), Balance);
        Assert.EndsWith(Warning, result.Message);
        AssertReportWindows();
    }
}
