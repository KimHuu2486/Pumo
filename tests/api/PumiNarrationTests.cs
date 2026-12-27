// Purpose: Verify figure masking, narration checks, template fallback and replay without a model.
using System.Text.Json;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiNarrationTests : IDisposable
{
    private const string Prompt = "Ví mục đích Ăn uống còn bao nhiêu?";
    private const string Template = "Ăn uống (Kỳ 01/11–30/11): thực cấp 1.000.000 ₫, đã chi 800.000 ₫, còn lại 200.000 ₫.";
    private const string Good = "Kỳ [[1]] đến [[2]], Ăn uống có [[3]]. Bạn đã chi [[4]], còn [[5]] nhé.";
    private readonly Guid _user = Guid.NewGuid();
    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 11, 20, 5, 0, 0, TimeSpan.Zero));
    private readonly InMemoryUnitOfWork _unitOfWork = new();
    private readonly PumiUseCasesTests.InMemoryDraftStore _store = new();
    private readonly PumiUseCasesTests.InMemoryLedgerFake _ledger = new();
    private readonly PumiUseCasesTests.InMemoryPlanningFake _planning = new();

    public PumiNarrationTests()
    {
        _ledger.AddSourceWallet(_user, "Tiền mặt", 5_000_000, "cash");
        var food = _ledger.AddPurposeWallet(_user, "Ăn uống", true);
        _planning.SetOpenPeriod(_user, new PeriodSummary(Guid.NewGuid(), new(2026, 11, 1), new(2026, 12, 1)),
            5_000_000, 500_000, 0, [new BudgetLine(food, 1_000_000, 800_000, 200_000)]);
    }

    public void Dispose() => _unitOfWork.Dispose();

    private sealed class Narrator(Func<CancellationToken, Task<string>> reply) : IPumiNarrator
    {
        public List<(string Kind, string Text, string[] Names)> Calls { get; } = [];

        public Task<string> NarrateAsync(string kind, string maskedText, IReadOnlyList<string> names, CancellationToken ct)
        {
            Calls.Add((kind, maskedText, [.. names]));
            return reply(ct);
        }
    }

    private static Narrator Saying(string text) => new(_ => Task.FromResult(text));

    private PumiAssistantService Assistant(IPumiNarrator? narrator)
    {
        var recognizer = new LocalHeuristicTextRecognizer();
        return new PumiAssistantService(
            _unitOfWork, _store, new DraftService(_store, recognizer, _clock), recognizer, _ledger, _planning, _clock,
            narrator: narrator);
    }

    [Theory]
    [InlineData("Còn 1.200.000 ₫, giảm -12.5%.", "Còn [[1]], giảm [[2]].")]
    [InlineData("Kỳ 01/11–30/11, cập nhật lúc 20/11/2026 07:05.", "Kỳ [[1]]–[[2]], cập nhật lúc [[3]] [[4]].")]
    [InlineData("Còn đủ khoảng 9 ngày, chênh +50.000 ₫", "Còn đủ khoảng [[1]] ngày, chênh [[2]]")]
    [InlineData("Quỹ 2027 còn 5 ₫, Quỹ còn 6 ₫", "[[1]] còn [[2]], Quỹ còn [[3]]")]
    [InlineData("Còn ٣ ngày", "Còn [[1]] ngày")]
    public void Masks_EveryFigureAndRestoresTheSameText(string template, string masked)
    {
        var narration = PumiNarration.Create(template, ["Quỹ", "Quỹ 2027", "Không nhắc đến"])!;
        Assert.Equal(masked, narration.Masked);
        Assert.Equal(template, narration.Restore(masked));
        Assert.DoesNotContain("Không nhắc đến", narration.Names);
    }

    [Theory]
    [InlineData("a [[1]] b")]
    [InlineData("a ]] b")]
    [InlineData("")]
    public void RefusesTemplatesThatCannotBeMasked(string template) => Assert.Null(PumiNarration.Create(template, []));

    [Theory]
    [InlineData("")]
    [InlineData("Kỳ [[1]] đến [[2]], Ăn uống có [[3]]. Bạn đã chi [[4]].")]
    [InlineData("Kỳ [[1]] đến [[2]], Ăn uống có [[3]]. Bạn đã chi [[5]], còn [[4]].")]
    [InlineData(Good + " [[5]]")]
    [InlineData(Good + " [[6]]")]
    [InlineData(Good + " Còn 4 ngày.")]
    [InlineData(Good + " Còn ４ ngày.")]
    [InlineData(Good + " Khoảng hai trăm nghìn.")]
    [InlineData(Good + " [[x]]")]
    [InlineData(Good + " Xem https://example.test")]
    [InlineData(Good + " <b>nhé</b>")]
    [InlineData(Good + " \u0007")]
    [InlineData("Kỳ [[1]] đến [[2]], ví này có [[3]]. Bạn đã chi [[4]], còn [[5]].")]
    public async Task InvalidNarration_KeepsTheTemplate(string text)
    {
        var result = await Assistant(Saying(text)).QueryAsync(_user, Guid.NewGuid(), Prompt);
        Assert.Equal(Template, result.Message);
        Assert.Equal(1, result.UsageToday);
    }

    [Fact]
    public void TooLongNarration_IsRejected() =>
        Assert.Null(PumiNarration.Create("a", [])!.Restore(new string('a', PumiNarration.MaxLength + 1)));

    [Fact]
    public async Task Narration_HidesFiguresAndReplaysTheFirstWordingWithoutASecondCall()
    {
        var narrator = Saying(Good);
        var request = Guid.NewGuid();
        var first = await Assistant(narrator).QueryAsync(_user, request, Prompt);
        Assert.Equal("Kỳ 01/11 đến 30/11, Ăn uống có 1.000.000 ₫. Bạn đã chi 800.000 ₫, còn 200.000 ₫ nhé.", first.Message);

        var (kind, text, names) = Assert.Single(narrator.Calls);
        Assert.Equal("answer", kind);
        Assert.Equal("Ăn uống (Kỳ [[1]]–[[2]]): thực cấp [[3]], đã chi [[4]], còn lại [[5]].", text);
        Assert.Equal(["Ăn uống"], names);

        // A replay works even after the feature is turned off.
        var replay = await Assistant(null).QueryAsync(_user, request, Prompt);
        Assert.Equal(first.Message, replay.Message);
        Assert.Equal(1, replay.UsageToday);
        Assert.Single(narrator.Calls);
        Assert.DoesNotContain("narration", JsonSerializer.Serialize(replay, JsonSerializerOptions.Web));
    }

    [Fact]
    public async Task FailureOrTimeout_KeepsTheTemplateButCallerCancellationStops()
    {
        Assert.Equal(Template, (await Assistant(null).QueryAsync(_user, Guid.NewGuid(), Prompt)).Message);
        foreach (var error in new Exception[] { new HttpRequestException("offline"), new TaskCanceledException() })
        {
            var narrator = new Narrator(_ => Task.FromException<string>(error));
            var request = Guid.NewGuid();
            Assert.Equal(Template, (await Assistant(narrator).QueryAsync(_user, request, Prompt)).Message);
            Assert.Equal(Template, (await Assistant(narrator).QueryAsync(_user, request, Prompt)).Message);
            Assert.Single(narrator.Calls);
        }

        using var source = new CancellationTokenSource();
        var cancelled = new Narrator(ct =>
        {
            source.Cancel();
            return Task.FromCanceled<string>(ct);
        });
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            Assistant(cancelled).QueryAsync(_user, Guid.NewGuid(), Prompt, source.Token));
        Assert.Equal(4, (await Assistant(null).QueryAsync(_user, Guid.NewGuid(), Prompt)).UsageToday);
    }

    [Fact]
    public async Task DraftsAndClarifications_AreNotNarrated()
    {
        var narrator = Saying("x");
        Assert.Equal("draft", (await Assistant(narrator).QueryAsync(_user, Guid.NewGuid(), "Chi 50.000 ăn trưa")).Kind);
        Assert.Equal("clarify", (await Assistant(narrator).QueryAsync(_user, Guid.NewGuid(), "Xin chào")).Kind);
        Assert.Empty(narrator.Calls);
    }

    [Fact]
    public async Task Comparison_IsNarratedOnBothEntryPoints()
    {
        var narrator = Saying("sai");
        var assistant = Assistant(narrator);
        var direct = await assistant.CompareAsync(_user, Guid.NewGuid(), new(2026, 11, 1), new(2026, 11, 5),
            new(2026, 11, 6), new(2026, 11, 11), null, null);
        Assert.StartsWith("Phạm vi: Tất cả ví", direct.Message);
        var (kind, text, _) = Assert.Single(narrator.Calls);
        Assert.Equal("compare", kind);
        Assert.DoesNotMatch(@"(?<!\[\[)(?<!\[\[\d)\d", text);
    }
}
