// Purpose: Score Pumi on fixed Vietnamese questions with sample data and, on request, a running Agent.
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Recurring;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>
/// The live run calls a real model, so it is a test only when built on request and never a skipped one:
/// <c>dotnet test tests/api/Pumo.Api.Tests.csproj -p:PumiLiveEval=true --filter LiveAgent</c>.
/// It needs PUMI_EVAL_AGENT and PUMI_EVAL_TOKEN of a local Agent. PUMI_EVAL_RPM paces it to the model's
/// limit, PUMI_EVAL_FILTER selects questions by text ("a|b" takes both) and PUMI_EVAL_REPORT names the Markdown report.
/// </summary>
public sealed class PumiEvaluationTests
{
    /// <summary>One question. Tools lists acceptable sources and "a|b" in Contains accepts either text.</summary>
    private sealed record Question(
        string Text, string[] Tools, string[] Contains, string? Kind = null, string? After = null, string[]? Absent = null);

    private sealed class Audit : IPumiToolAudit
    {
        public ConcurrentQueue<PumiToolAudit> Records { get; } = new();
        public void Record(PumiToolAudit audit) => Records.Enqueue(audit);
    }

    /// <summary>Spaces model calls evenly so a free key is not refused.</summary>
    private sealed class PacedStep(IPumiAgentStep inner, TimeSpan gap) : IPumiAgentStep
    {
        public int Calls { get; private set; }

        public Task<PumiAgentStepResult> StepAsync(PumiAgentStepRequest request, TimeSpan limit, CancellationToken ct)
        {
            Calls++;
            return inner.StepAsync(request, limit, ct);
        }

        /// <summary>Waits outside the measured turn for the calls it used.</summary>
        public Task PauseAsync(int calls) => Task.Delay(gap * calls);
    }

    private static Question[] Load() => JsonSerializer.Deserialize<Question[]>(
        File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "PumiEval", "questions.json")), JsonSerializerOptions.Web)!;

    [Fact]
    public void Questions_UseKnownToolsAndCoverEveryTool()
    {
        var questions = Load();
        Assert.InRange(questions.Length, 50, 100);
        Assert.Equal(questions.Length, questions.Select(q => (q.Text, q.After)).Distinct().Count());
        var known = PumiToolbox.Definitions.Select(d => d.Name).Append("snapshot").ToArray();
        Assert.All(questions, q => Assert.Subset(known.ToHashSet(), q.Tools.ToHashSet()));
        Assert.Empty(known.Except(questions.SelectMany(q => q.Tools)));
    }

#if PUMI_LIVE_EVAL
    [Fact]
    public Task LiveAgent_MeetsTheMinimumScore() => ScoreLiveAgentAsync();
#endif

    // Always compiled, so the runner cannot fall behind the code it scores.
    internal static async Task ScoreLiveAgentAsync()
    {
        var agent = Environment.GetEnvironmentVariable("PUMI_EVAL_AGENT");
        Assert.False(string.IsNullOrEmpty(agent), "Set PUMI_EVAL_AGENT to the address of a running Agent.");
        var filter = Environment.GetEnvironmentVariable("PUMI_EVAL_FILTER") ?? "";
        var perMinute = int.TryParse(Environment.GetEnvironmentVariable("PUMI_EVAL_RPM"), out var rpm) ? rpm : 14;
        var services = new ServiceCollection();
        services.AddPumiModule(agent: new PythonAgentOptions
        {
            BaseUrl = agent,
            ServiceToken = Environment.GetEnvironmentVariable("PUMI_EVAL_TOKEN"),
            Loop = true
        });
        await using var provider = services.BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();
        var step = new PacedStep(scope.ServiceProvider.GetRequiredService<IPumiAgentStep>(), TimeSpan.FromMinutes(1) / perMinute);

        var report = new StringBuilder("| Đạt | Câu hỏi | Công cụ | ms | Trả lời |\n| --- | --- | --- | --- | --- |\n");
        var (passed, total, tools, latencies) = (0, 0, 0, new List<long>());
        foreach (var question in Load().Where(q => filter.Split('|').Any(part => q.Text.Contains(part, StringComparison.OrdinalIgnoreCase))))
        {
            var audit = new Audit();
            var (user, assistant) = CreateAssistant(step, audit);
            var conversation = Guid.NewGuid();
            var before = step.Calls;
            if (question.After is not null)
            {
                await Record.ExceptionAsync(() => assistant.QueryAsync(user, Guid.NewGuid(), question.After, default, conversation));
                audit.Records.Clear();
            }

            var watch = Stopwatch.StartNew();
            PumiAssistantResponse? response = null;
            var error = await Record.ExceptionAsync(async () =>
                response = await assistant.QueryAsync(user, Guid.NewGuid(), question.Text, default, conversation));
            watch.Stop();
            latencies.Add(watch.ElapsedMilliseconds);

            var used = audit.Records.Where(r => r.Outcome is "ok" or "handover").Select(r => r.Tool).ToArray();
            var rightTool = question.Tools.Length == 0 || question.Tools.Intersect(used).Any();
            var message = response?.Message ?? $"LỖI {error?.Message}";
            var right = response is not null && rightTool && (question.Kind is null || question.Kind == response.Kind) &&
                question.Contains.All(c => c.Split('|').Any(x => message.Contains(x, StringComparison.OrdinalIgnoreCase))) &&
                !(question.Absent ?? []).Any(x => message.Contains(x, StringComparison.OrdinalIgnoreCase));
            total++;
            passed += right ? 1 : 0;
            tools += rightTool ? 1 : 0;
            var rejected = audit.Records.Where(r => r.Outcome.StartsWith("rejected", StringComparison.Ordinal)).Select(r => r.Outcome);
            report.Append(CultureInfo.InvariantCulture,
                $"| {(right ? "✓" : "✗")} | {question.Text} | {string.Join(", ", used.Except(["snapshot"]).Concat(rejected))} | {watch.ElapsedMilliseconds} | {message.ReplaceLineEndings(" ").Replace('|', '/')} |\n");
            await step.PauseAsync(step.Calls - before);
        }

        latencies.Sort();
        var summary = string.Create(CultureInfo.InvariantCulture,
            $"Đạt {passed}/{total}, đúng nguồn dữ liệu {tools}/{total}, p50 {latencies[latencies.Count / 2]} ms, p95 {latencies[(int)Math.Ceiling(latencies.Count * 0.95) - 1]} ms, {step.Calls} lần gọi mô hình.");
        if (Environment.GetEnvironmentVariable("PUMI_EVAL_REPORT") is { Length: > 0 } path)
        {
            await File.WriteAllTextAsync(path, $"{summary}\n\n{report}");
        }

        Assert.True(passed >= total * 0.8, $"{summary}\n{report}");
    }

    /// <summary>Creates a fresh owner on 20/11/2026 so no question shares quota, history or figures.</summary>
    private static (Guid User, PumiAssistantService Assistant) CreateAssistant(IPumiAgentStep step, IPumiToolAudit audit)
    {
        var user = Guid.NewGuid();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 20, 5, 0, 0, TimeSpan.Zero));
        var ledger = new PumiUseCasesTests.InMemoryLedgerFake();
        var planning = new PumiUseCasesTests.InMemoryPlanningFake();
        var store = new PumiUseCasesTests.InMemoryDraftStore();
        var cash = ledger.AddSourceWallet(user, "Tiền mặt", 1_500_000, "cash");
        var bank = ledger.AddSourceWallet(user, "Techcombank", 4_000_000, "cash");
        var food = ledger.AddPurposeWallet(user, "Ăn uống", true);
        var fun = ledger.AddPurposeWallet(user, "Giải trí", true);
        var travel = ledger.AddPurposeWallet(user, "Đi lại", true);
        var shopping = ledger.AddPurposeWallet(user, "Mua sắm", true);
        DateTimeOffset On(int month, int day) => new(2026, month, day, 5, 0, 0, TimeSpan.Zero);
        void Spend(Guid wallet, Guid purpose, long amount, int month, int day) =>
            ledger.SeedEntry(user, wallet, purpose, null, amount, true, On(month, day), null);
        foreach (var day in new[] { 3, 8, 14, 20 })
        {
            Spend(cash, food, 200_000, 11, day);
        }
        Spend(bank, fun, 300_000, 11, 7);
        Spend(bank, fun, 300_000, 11, 15);
        foreach (var day in new[] { 5, 12, 18 })
        {
            Spend(cash, travel, 100_000, 11, day);
        }
        Spend(bank, shopping, 200_000, 11, 11);
        Spend(cash, food, 700_000, 10, 10);
        Spend(bank, travel, 300_000, 10, 20);
        ledger.SeedEntry(user, bank, null, null, 9_000_000, false, On(11, 1), null);
        planning.AddGoal(user, "Mua laptop", 20_000_000, 12_000_000);
        planning.SetOpenPeriod(user, new PeriodSummary(Guid.NewGuid(), new(2026, 11, 1), new(2026, 12, 1)), 5_500_000, 1_000_000, 0,
        [
            new BudgetLine(food, 1_000_000, 800_000, 200_000), new BudgetLine(fun, 500_000, 600_000, 0),
            new BudgetLine(travel, 600_000, 300_000, 300_000), new BudgetLine(shopping, 1_200_000, 200_000, 1_000_000)
        ]);
        var recognizer = new LocalHeuristicTextRecognizer();
        return (user, new PumiAssistantService(
            new InMemoryUnitOfWork(), store, new DraftService(store, recognizer, clock), recognizer, ledger, planning, clock,
            features: new PumiFeatureOptions { Planning = true, Streak = true, Forecast = true },
            agentLoop: new PumiAgentLoop(step, recognizer, audit),
            recurringQueries: new EvalRecurringStub()));
    }

    private sealed class EvalRecurringStub : IRecurringQueryFacade
    {
        public Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct = default) =>
            Task.FromResult(false);

        public Task<IReadOnlyList<ScheduleSummary>> ListActiveSchedulesAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<ScheduleSummary>>(
                [new ScheduleSummary(Guid.NewGuid(), "Tiền Internet", 150_000, true, "monthly", new(2026, 10, 25), new(2026, 11, 25), null, null, "active", 1, null)]);
    }
}
