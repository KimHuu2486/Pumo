// Purpose: Verify the .NET v1 client against shared fixtures and a closed HTTP transport.
using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Tests routing, payloads, strict responses and cancellation without a running model.</summary>
public sealed class PumiPythonAgentTests
{
    private static readonly JsonElement Cases = JsonSerializer.Deserialize<JsonElement>(
        File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "pumi-agent", "v1", "fixtures.json")));

    private sealed class Transport(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> respond)
        : HttpMessageHandler
    {
        public int Calls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Calls++;
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal("https://agent.test", request.RequestUri!.GetLeftPart(UriPartial.Authority));
            Assert.Equal("Bearer test-only", request.Headers.Authorization?.ToString());
            Assert.False(request.Headers.Contains("x-goog-api-key"));
            Assert.False(request.Headers.Contains("Cookie"));
            Assert.True(Guid.TryParseExact(request.Headers.GetValues("X-Pumi-Operation-Id").Single(), "D", out _));
            Assert.Matches("^00-[a-f0-9]{32}-[a-f0-9]{16}-0[01]$", request.Headers.GetValues("traceparent").Single());
            return respond(request, ct);
        }
    }

    private static ServiceProvider Create(Transport transport, int budget = 4500, int? receiptBudget = null)
    {
        var services = new ServiceCollection();
        services.AddPumiModule(agent: new PythonAgentOptions
        {
            BaseUrl = "https://agent.test",
            ServiceToken = "test-only",
            BudgetMs = budget,
            ReceiptBudgetMs = receiptBudget,
            Interpret = true,
            Text = true,
            Receipt = true,
            Narrate = true,
            Loop = true
        });
        services.AddHttpClient("PythonAgentClient").ConfigurePrimaryHttpMessageHandler(() => transport);
        return services.BuildServiceProvider();
    }

    private static HttpResponseMessage Reply(int status, string json) => new((HttpStatusCode)status)
    {
        Content = new StringContent(json, Encoding.UTF8, "application/json")
    };

    [Fact]
    public async Task SharedExamplesMatchEveryPortAndOnlySendContractFields()
    {
        foreach (var sample in Cases.GetProperty("success").EnumerateArray())
        {
            var input = sample.GetProperty("request");
            var expected = sample.GetProperty("response");
            var path = sample.GetProperty("operation").GetString() switch
            {
                "interpret" => "interpret",
                "narrate" => "narrate",
                "agentStep" => "agent/step",
                "recognizeText" => "recognize/text",
                _ => "recognize/receipt"
            };
            var transport = new Transport(async (request, ct) =>
            {
                Assert.Equal("/internal/v1/" + path, request.RequestUri!.AbsolutePath);
                if (path == "recognize/receipt")
                {
                    Assert.Equal(input.GetProperty("mimeType").GetString(), request.Content!.Headers.ContentType!.MediaType);
                    Assert.Equal(input.GetProperty("bytesBase64").GetBytesFromBase64(), await request.Content.ReadAsByteArrayAsync(ct));
                }
                else
                {
                    Assert.True(JsonElement.DeepEquals(input, await request.Content!.ReadFromJsonAsync<JsonElement>(ct)));
                }
                return Reply(200, expected.GetRawText());
            });
            using var provider = Create(transport);
            using var scope = provider.CreateScope();
            var ports = scope.ServiceProvider;
            object result;
            if (path == "interpret")
                result = await ports.GetRequiredService<IPumiAssistantAi>().InterpretAsync(
                    input.Deserialize<PumiAiInterpretRequest>(JsonSerializerOptions.Web)!, default);
            else if (path == "agent/step")
            {
                var step = await ports.GetRequiredService<IPumiAgentStep>().StepAsync(
                    input.Deserialize<PumiAgentStepRequest>(JsonSerializerOptions.Web)!, TimeSpan.FromSeconds(2), default);
                result = new
                {
                    toolCalls = step.ToolCalls.Select(c => new { c.Id, c.Name, c.Arguments, c.Signature }),
                    text = step.Text
                };
            }
            else if (path == "narrate")
                result = new
                {
                    text = await ports.GetRequiredService<IPumiNarrator>().NarrateAsync(
                        input.GetProperty("kind").GetString()!, input.GetProperty("text").GetString()!,
                        input.GetProperty("names").Deserialize<string[]>()!, default)
                };
            else if (path == "recognize/text")
            {
                var (amountVnd, isExpense) = await ports.GetRequiredService<IPumiTextRecognizer>()
                    .RecognizeAsync(" " + input.GetProperty("text").GetString() + " ");
                result = new { amountVnd, isExpense };
            }
            else
                result = await ports.GetRequiredService<IReceiptRecognizer>().RecognizeReceiptAsync(
                    input.GetProperty("mimeType").GetString()!, input.GetProperty("bytesBase64").GetBytesFromBase64(), default);

            Assert.True(JsonElement.DeepEquals(expected, JsonSerializer.SerializeToElement(result, JsonSerializerOptions.Web)));
            Assert.Equal(1, transport.Calls);
        }
    }

    [Fact]
    public async Task OnlyExactReceiptRefusalsBecomeBusinessErrors()
    {
        foreach (var sample in Cases.GetProperty("errors").EnumerateArray())
        {
            var status = sample.GetProperty("status").GetInt32();
            var json = sample.GetProperty("response");
            var transport = new Transport((_, _) => Task.FromResult(Reply(status, json.GetRawText())));
            using var provider = Create(transport);
            var port = provider.GetRequiredService<IReceiptRecognizer>();
            var error = await Record.ExceptionAsync(() => port.RecognizeReceiptAsync("image/jpeg", [255,216,255], default));
            if (status == 422)
            {
                var refusal = Assert.IsType<DraftRuleException>(error);
                Assert.Contains(json.GetProperty("code").GetString() == "MULTIPLE_RECEIPTS"
                    ? "nhiều hóa đơn" : "Không đọc được", refusal.Message);
            }
            else
                Assert.IsType<HttpRequestException>(error);
            Assert.Equal(1, transport.Calls);
        }
    }

    [Theory]
    [InlineData(422, """{"code":"MULTIPLE_RECEIPTS","extra":1}""")]
    [InlineData(422, """{"code":"UNREADABLE_RECEIPT","code":"MULTIPLE_RECEIPTS"}""")]
    [InlineData(422, """{"detail":"invalid"}""")]
    [InlineData(422, """{"code":"INVALID_IMAGE"}""")]
    [InlineData(502, """{"code":"UNREADABLE_RECEIPT"}""")]
    [InlineData(200, """{"amountVnd":123,"isExpense":true}""")]
    [InlineData(200, """{"amountVnd":123,"isExpense":false,"date":"31/12/2026","merchant":null}""")]
    [InlineData(201, """{"amountVnd":123,"isExpense":false,"date":null,"merchant":null}""")]
    public async Task InvalidReceiptResponseIsNeverBillable(int status, string json)
    {
        var transport = new Transport((_, _) => Task.FromResult(Reply(status, json)));
        using var provider = Create(transport);
        await Assert.ThrowsAsync<HttpRequestException>(() => provider.GetRequiredService<IReceiptRecognizer>()
            .RecognizeReceiptAsync("image/jpeg", [255,216,255], default));
        Assert.Equal(1, transport.Calls);
    }

    [Theory]
    [InlineData(422, """{"code":"MULTIPLE_RECEIPTS"}""")]
    [InlineData(200, """{"amountVnd":"123","isExpense":true}""")]
    [InlineData(200, """{"amountVnd":0,"isExpense":true}""")]
    [InlineData(200, """{"amountVnd":1000000000000001,"isExpense":false}""")]
    [InlineData(200, """{"amountVnd":null}""")]
    [InlineData(200, """{"amountVnd":null,"isExpense":false,"other":"sensitive"}""")]
    [InlineData(200, "not-json")]
    public async Task InvalidTextResponseFailsOnce(int status, string json)
    {
        var transport = new Transport((_, _) => Task.FromResult(Reply(status, json)));
        using var provider = Create(transport);
        var error = await Assert.ThrowsAsync<HttpRequestException>(() =>
            provider.GetRequiredService<IPumiTextRecognizer>().RecognizeAsync("sensitive"));
        Assert.DoesNotContain("sensitive", error.ToString());
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task InvalidInterpretationCannotBecomeAClarificationOrAnAction()
    {
        var sample = Cases.GetProperty("success")[0];
        var valid = sample.GetProperty("response").GetRawText();
        var request = sample.GetProperty("request").Deserialize<PumiAiInterpretRequest>(JsonSerializerOptions.Web)!;
        foreach (var json in new[]
        {
            """{"intent":"clarify"}""",
            valid.Replace("transaction", "transfer"),
            valid.Replace("ăn trưa", new string('a', 201)),
            valid.Replace("50000", "-1")
        })
        {
            var transport = new Transport((_, _) => Task.FromResult(Reply(200, json)));
            using var provider = Create(transport);
            await Assert.ThrowsAsync<HttpRequestException>(() =>
                provider.GetRequiredService<IPumiAssistantAi>().InterpretAsync(request, default));
            Assert.Equal(1, transport.Calls);
        }
    }

    [Fact]
    public void FlagsSelectOneProviderPerPortWithOrWithoutGemini()
    {
        foreach (var key in new[] { null, "fixture-key" })
        for (var flags = 0; flags < 8; flags++)
        {
            var options = new PythonAgentOptions
            {
                BaseUrl = flags == 0 ? null : "http://localhost:8000",
                ServiceToken = flags == 0 ? null : "test-only",
                Interpret = (flags & 1) != 0, Text = (flags & 2) != 0, Receipt = (flags & 4) != 0
            };
            using var services = new ServiceCollection().AddPumiModule(key, "fixture-model", options).BuildServiceProvider();
            using var scope = services.CreateScope();
            var fallback = key == null ? null : "GeminiRecognizer";
            Assert.Equal(options.Interpret ? "PythonAgentClient" : fallback,
                scope.ServiceProvider.GetServices<IPumiAssistantAi>().SingleOrDefault()?.GetType().Name);
            Assert.Equal(options.Text ? "PythonAgentClient" : fallback ?? nameof(LocalHeuristicTextRecognizer),
                scope.ServiceProvider.GetServices<IPumiTextRecognizer>().Single().GetType().Name);
            Assert.Equal(options.Receipt ? "PythonAgentClient" : fallback,
                scope.ServiceProvider.GetServices<IReceiptRecognizer>().SingleOrDefault()?.GetType().Name);
        }
    }

    [Theory]
    [InlineData(null, "test-only")]
    [InlineData("https://agent.test", null)]
    [InlineData("https://agent.test", "space here")]
    [InlineData("http://agent.test", "test-only")]
    [InlineData("https://agent.test?token=x", "test-only")]
    public void FailClosedOnIncompleteEnabledConfiguration(string? url, string? token)
    {
        Assert.Throws<InvalidOperationException>(() => new ServiceCollection().AddPumiModule(agent:
            new PythonAgentOptions { Text = true, BaseUrl = url, ServiceToken = token }));
    }

    [Theory]
    [InlineData(null, 4500)]
    [InlineData(10000, 10000)]
    public async Task ReceiptBudgetIncludesPriorWorkAndLeavesTextUnchanged(int? receiptBudget, int expected)
    {
        var start = DateTime.UtcNow.AddSeconds(-2);
        using var activity = new Activity("test").SetStartTime(start).Start();
        var transport = new Transport((request, _) =>
        {
            var receipt = request.RequestUri!.AbsolutePath.EndsWith("/receipt", StringComparison.Ordinal);
            var deadline = long.Parse(request.Headers.GetValues("X-Pumi-Deadline-Ms").Single());
            Assert.Equal(new DateTimeOffset(start).ToUnixTimeMilliseconds() + (receipt ? expected : 4500), deadline);
            return Task.FromResult(Reply(200, receipt
                ? """{"amountVnd":42000,"isExpense":true,"merchant":"Cafe","date":"2026-10-10"}"""
                : """{"amountVnd":null,"isExpense":null}"""));
        });
        using var provider = Create(transport, receiptBudget: receiptBudget);
        await provider.GetRequiredService<IReceiptRecognizer>().RecognizeReceiptAsync(
            "image/jpeg", [255, 216, 255], CancellationToken.None);
        await provider.GetRequiredService<IPumiTextRecognizer>().RecognizeAsync("test");
        Assert.Equal(2, transport.Calls);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(10001)]
    public void InvalidReceiptBudgetFailsAtStartup(int budget)
    {
        Assert.Throws<InvalidOperationException>(() => new ServiceCollection().AddPumiModule(agent:
            new PythonAgentOptions
            {
                Receipt = true, BaseUrl = "https://agent.test", ServiceToken = "test-only", ReceiptBudgetMs = budget
            }));
    }

    [Fact]
    public async Task DeadlineIncludesPriorWorkAndPreventsExpiredDispatch()
    {
        var start = DateTime.UtcNow.AddSeconds(-2);
        using var activity = new Activity("test").SetStartTime(start).Start();
        var transport = new Transport((request, _) =>
        {
            var deadline = long.Parse(request.Headers.GetValues("X-Pumi-Deadline-Ms").Single());
            Assert.Equal(new DateTimeOffset(start).ToUnixTimeMilliseconds() + 4500, deadline);
            return Task.FromResult(Reply(200, """{"amountVnd":null,"isExpense":null}"""));
        });
        using var provider = Create(transport);
        await provider.GetRequiredService<IPumiTextRecognizer>().RecognizeAsync("test");
        using var expired = Create(transport, 100);
        await Assert.ThrowsAsync<HttpRequestException>(() => expired.GetRequiredService<IPumiTextRecognizer>().RecognizeAsync("test"));
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task RateLimitInTheSecondRound_KeepsTheComputedFiguresWithoutARetry()
    {
        // The Agent reports a Gemini 429 as MODEL_UNAVAILABLE.
        var transport = new Transport((_, _) => Task.FromResult(Reply(502, """{"code":"MODEL_UNAVAILABLE"}""")));
        using var provider = Create(transport);
        var user = Guid.NewGuid();
        var ledger = new PumiUseCasesTests.InMemoryLedgerFake();
        ledger.AddSourceWallet(user, "Tiền mặt", 5_000_000, "cash");
        var recognizer = new LocalHeuristicTextRecognizer();
        var store = new PumiUseCasesTests.InMemoryDraftStore();
        using var work = new InMemoryUnitOfWork();
        var step = new FirstStepWorks(provider.GetRequiredService<IPumiAgentStep>());
        var assistant = new PumiAssistantService(
            work, store, new DraftService(store, recognizer, TimeProvider.System), recognizer, ledger,
            new PumiUseCasesTests.InMemoryPlanningFake(), TimeProvider.System, agentLoop: new PumiAgentLoop(step, recognizer));
        var result = await assistant.QueryAsync(user, Guid.NewGuid(), "Tôi còn bao nhiêu tiền?");
        Assert.Contains("5.000.000 ₫", result.Message);
        Assert.Equal(1, result.UsageToday);
        Assert.Equal(1, transport.Calls);
    }

    private sealed class FirstStepWorks(IPumiAgentStep agent) : IPumiAgentStep
    {
        private bool _called;

        public Task<PumiAgentStepResult> StepAsync(PumiAgentStepRequest request, TimeSpan limit, CancellationToken ct)
        {
            if (_called)
            {
                return agent.StepAsync(request, limit, ct);
            }

            _called = true;
            return Task.FromResult(new PumiAgentStepResult(
                [new PumiAgentCall("c0", "get_balances", JsonSerializer.SerializeToElement(new { }), null)], null));
        }
    }

    [Fact]
    public async Task NarrationHasItsOwnShorterDeadline()
    {
        var transport = new Transport((request, _) =>
        {
            var left = long.Parse(request.Headers.GetValues("X-Pumi-Deadline-Ms").Single()) -
                DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            Assert.InRange(left, 1, 1500);
            return Task.FromResult(Reply(200, """{"text":"ok"}"""));
        });
        using var provider = Create(transport);
        Assert.Equal("ok", await provider.GetRequiredService<IPumiNarrator>().NarrateAsync("answer", "a", [], default));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task CallerCancellationAndLocalTimeoutStopTransportWithoutRetry(bool cancel)
    {
        using var source = new CancellationTokenSource();
        var transport = new Transport(async (_, ct) =>
        {
            if (cancel)
                source.Cancel();
            await Task.Delay(TimeSpan.FromSeconds(5), ct);
            throw new TimeoutException();
        });
        using var provider = Create(transport, cancel ? 4500 : 250);
        var error = await Record.ExceptionAsync(() =>
            provider.GetRequiredService<IPumiTextRecognizer>().RecognizeAsync("test", source.Token));
        if (cancel)
            Assert.IsAssignableFrom<OperationCanceledException>(error);
        else
            Assert.IsType<HttpRequestException>(error);
        Assert.Equal(1, transport.Calls);
    }
}
