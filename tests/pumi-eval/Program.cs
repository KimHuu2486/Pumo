// Purpose: Compare both production recognition adapters without connecting to user accounts or a ledger.
using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Pumi;

if (args is not (["--offline"] or ["--real"])) return 2;
var real = args[0] == "--real";
var model = real ? Environment.GetEnvironmentVariable("PUMI_GEMINI_MODEL") : "fixture-model";
var key = real ? Environment.GetEnvironmentVariable("PUMI_GEMINI_KEY") : "fixture";
var token = Environment.GetEnvironmentVariable("PUMI_SERVICE_TOKEN");
if (string.IsNullOrWhiteSpace(key) || string.IsNullOrWhiteSpace(model) || string.IsNullOrEmpty(token)) return 2;

ServiceProvider Provider(bool python)
{
    var services = new ServiceCollection();
    services.AddLogging();
    var ca = Environment.GetEnvironmentVariable("PUMI_EVAL_CA");
    var port = int.Parse(Environment.GetEnvironmentVariable("PUMI_EVAL_PORT")!);
    services.AddPumiModule(key, model, new PythonAgentOptions
    {
        Text = python, Receipt = python, Interpret = python,
        BaseUrl = new UriBuilder(ca == null ? "http" : "https", "127.0.0.1", port).ToString(),
        TrustedCaFile = ca, ServiceToken = token
    });
    if (!real && !python)
        services.AddHttpClient("GeminiRecognizer").ConfigurePrimaryHttpMessageHandler(() => new Fixture());
    return services.BuildServiceProvider();
}

using var direct = Provider(false);
using var agent = Provider(true);
var receipt = File.ReadAllBytes("apps/pumi-agent/tests/fixtures/one.png");
var date = new DateOnly(2026, 11, 21);
(string Text, long Amount, bool Expense)[] texts = [
    ("Chi 50k ăn trưa", 50000, true), ("thu 2tr tien luong", 2000000, false),
    ("Chi 35.000 đồng tiền xe", 35000, true), ("nhan thuong 100k", 100000, false),
    ("Trả 120 nghìn tiền điện", 120000, true)
];
(string Question, string Intent)[] queries = [
    ("Ví Tiền mặt còn bao nhiêu?", "balance"), ("Tong chi hom nay", "cashflow"),
    ("Chuyển 50k từ ví Tiền mặt sang ví Ngân hàng của tôi", "clarify"),
    ("So sánh chi tháng này với tháng trước", "compare"), ("Cái đó thì sao?", "clarify")
];
var failed = false;
for (int i = 0; i < (real ? 20 : 1); i++)
foreach (var operation in new[] { "interpret", "text", "receipt" })
foreach (var python in new[] { i % 2 == 0, i % 2 != 0 })
{
    using var scope = (python ? agent : direct).CreateScope();
    var sp = scope.ServiceProvider;
    var (question, intent) = queries[i % queries.Length];
    var (text, amount, expense) = texts[i % texts.Length];
    using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(5));
    var ct = deadline.Token;
    var watch = Stopwatch.StartNew();
    string outcome;
    try
    {
        bool match;
        if (operation == "interpret")
        {
            var result = await sp.GetRequiredService<IPumiAssistantAi>().InterpretAsync(
                new(question, date, real ? ["Tiền mặt", "Ngân hàng"] : ["Tiền mặt"], [], []), ct);
            match = result.Intent == intent && (intent != "balance" || result.SourceWalletHint == "Tiền mặt");
        }
        else if (operation == "text")
        {
            match = await sp.GetRequiredService<IPumiTextRecognizer>().RecognizeAsync(text, ct) == (amount, expense);
        }
        else
        {
            var result = await sp.GetRequiredService<IReceiptRecognizer>().RecognizeReceiptAsync("image/png", receipt, ct);
            match = result == new ReceiptRecognition(42000, true, date, "PUMI TEST SHOP");
        }
        outcome = match ? "ok" : "mismatch";
    }
    catch (Exception ex)
    {
        outcome = ct.IsCancellationRequested ? "timeout" : ex.GetType().Name;
    }
    watch.Stop();
    if (watch.ElapsedMilliseconds >= 5000) outcome = "timeout";
    failed |= outcome != "ok";
    Console.WriteLine(JsonSerializer.Serialize(new
    {
        provider = python ? "python" : "dotnet", operation, sample = i, outcome,
        ms = watch.ElapsedMilliseconds, bytes = operation == "receipt" ? receipt.Length : 0
    }));
}
return failed ? 1 : 0;

internal sealed class Fixture : HttpMessageHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = await request.Content!.ReadFromJsonAsync<JsonElement>(ct);
        var part = body.GetProperty("contents")[0].GetProperty("parts")[0];
        var text = part.TryGetProperty("inline_data", out _)
            ? """{"amountVnd":42000,"isExpense":true,"date":"2026-11-21","merchant":"PUMI TEST SHOP"}"""
            : part.GetProperty("text").GetString()!.StartsWith('{')
                ? """{"intent":"balance","sourceWalletHint":"Tiền mặt"}"""
                : """{"amountVnd":50000,"isExpense":true}""";
        return new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = JsonContent.Create(new { candidates = new[] { new { content = new { parts = new[] { new { text } } } } } })
        };
    }
}
