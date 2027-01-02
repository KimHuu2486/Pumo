// Purpose: Adapt the recognition narration and agent step ports to the stateless Pumi Agent v1 HTTP contract.
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using Pumo.Shared.Validation;

namespace Pumo.Pumi;

/// <summary>Single-attempt internal client. Only explicit receipt refusals are business outcomes.</summary>
internal sealed class PythonAgentClient(HttpClient http, PythonAgentOptions options, TimeProvider? clock = null)
    : IPumiAssistantAi, IPumiTextRecognizer, IReceiptRecognizer, IPumiNarrator, IPumiAgentStep
{
    private const int NarrateLimitMs = 1500;
    private const string ReceiptPath = "/internal/v1/recognize/receipt";
    private const string StepPath = "/internal/v1/agent/step";
    private sealed record TextResult(long? AmountVnd, bool? IsExpense);
    private sealed record NarrateResult(string Text);
    private sealed record StepCall(string Id, string Name, JsonElement Arguments, string? Signature);
    private sealed record StepResult(StepCall[] ToolCalls, string? Text);
    private sealed record Failure(string Code);

    // Optional constructor arguments on the application records are still required keys on the wire.
    private static readonly JsonSerializerOptions Wire = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        TypeInfoResolver = new DefaultJsonTypeInfoResolver
        {
            Modifiers = { info =>
            {
                foreach (var property in info.Properties)
                    property.IsRequired = true;
            } }
        }
    };

    /// <inheritdoc />
    public async Task<PumiAiIntentResult> InterpretAsync(PumiAiInterpretRequest request, CancellationToken ct)
    {
        var payload = request with { Text = request.Text.Trim() };
        var result = await SendAsync<PumiAiIntentResult>("/internal/v1/interpret", JsonContent.Create(payload), ct);
        ValidateAmount(result.AmountVnd);
        if (result.Intent is not ("transaction" or "balance" or "cashflow" or "compare" or "budget" or "clarify") ||
            result.Note?.Length > 200 || result.SourceWalletHint?.Length > 120 ||
            result.PurposeOrGoalHint?.Length > 120 || result.ClarifyReason?.Length > 300)
            throw InvalidResponse();
        return result;
    }

    /// <inheritdoc />
    public async Task<(long? AmountVnd, bool? IsExpense)> RecognizeAsync(string text, CancellationToken ct = default)
    {
        var result = await SendAsync<TextResult>("/internal/v1/recognize/text", JsonContent.Create(new { text = text.Trim() }), ct);
        ValidateAmount(result.AmountVnd);
        return (result.AmountVnd, result.IsExpense);
    }

    /// <inheritdoc />
    public async Task<ReceiptRecognition> RecognizeReceiptAsync(string mime, byte[] bytes, CancellationToken ct)
    {
        var image = new ByteArrayContent(bytes);
        image.Headers.ContentType = new MediaTypeHeaderValue(mime);
        var result = await SendAsync<ReceiptRecognition>(ReceiptPath, image, ct);
        ValidateAmount(result.AmountVnd);
        if (result.Merchant?.Length > 200)
            throw InvalidResponse();
        return result;
    }

    /// <inheritdoc />
    public async Task<string> NarrateAsync(string kind, string maskedText, IReadOnlyList<string> names, CancellationToken ct) =>
        (await SendAsync<NarrateResult>(
            "/internal/v1/narrate", JsonContent.Create(new { kind, text = maskedText, names }), ct, NarrateLimitMs)).Text;

    /// <inheritdoc />
    public async Task<PumiAgentStepResult> StepAsync(PumiAgentStepRequest request, TimeSpan limit, CancellationToken ct)
    {
        if (limit <= TimeSpan.Zero)
            throw new HttpRequestException("Pumi Agent deadline exceeded.");
        var result = await SendAsync<StepResult>(
            StepPath, JsonContent.Create(request), ct, Math.Max(1, (int)limit.TotalMilliseconds));
        if ((result.ToolCalls.Length == 0) == string.IsNullOrWhiteSpace(result.Text))
            throw InvalidResponse();
        return new PumiAgentStepResult(
            [.. result.ToolCalls.Select(c => new PumiAgentCall(c.Id, c.Name, c.Arguments, c.Signature))], result.Text);
    }

    private static void ValidateAmount(long? amount)
    {
        if (amount is <= 0 or > InputRules.MaxVnd)
            throw InvalidResponse();
    }

    private static HttpRequestException InvalidResponse() => new("Invalid Pumi Agent response.");

    private async Task<T> SendAsync<T>(string path, HttpContent content, CancellationToken ct, int? limitMs = null) where T : class
    {
        using var message = new HttpRequestMessage(HttpMethod.Post, path) { Content = content };
        ct.ThrowIfCancellationRequested();
        var activity = Activity.Current;
        var incoming = activity;
        while (incoming is { Kind: not ActivityKind.Server, Parent: not null })
            incoming = incoming.Parent;
        var now = (clock ?? TimeProvider.System).GetUtcNow();
        var started = incoming is null ? now : new DateTimeOffset(incoming.StartTimeUtc);
        var budgetMs = path == ReceiptPath ? options.ReceiptBudgetMs ?? options.BudgetMs
            : path == StepPath ? options.StepBudgetMs ?? 9000
            : options.BudgetMs;
        var deadline = started.AddMilliseconds(budgetMs);
        if (limitMs is { } limit && now.AddMilliseconds(limit) is var capped && capped < deadline)
            deadline = capped;
        var remaining = deadline - now;
        if (remaining <= TimeSpan.Zero)
            throw new HttpRequestException("Pumi Agent deadline exceeded.");

        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
        budget.CancelAfter(remaining);
        var traceParent = activity?.IdFormat == ActivityIdFormat.W3C
            ? $"00-{activity.TraceId}-{activity.SpanId}-{(activity.Recorded ? "01" : "00")}"
            : $"00-{ActivityTraceId.CreateRandom()}-{ActivitySpanId.CreateRandom()}-00";
        message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.ServiceToken);
        message.Headers.Add("traceparent", traceParent);
        message.Headers.Add("X-Pumi-Operation-Id", Guid.NewGuid().ToString("D"));
        message.Headers.Add("X-Pumi-Deadline-Ms", deadline.ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture));

        try
        {
            using var response = await http.SendAsync(message, budget.Token);
            budget.Token.ThrowIfCancellationRequested();
            if (!string.Equals(response.Content.Headers.ContentType?.MediaType, "application/json", StringComparison.OrdinalIgnoreCase))
                throw InvalidResponse();

            if (response.StatusCode == HttpStatusCode.OK)
                return await ReadAsync<T>(response.Content, budget.Token);

            if (response.StatusCode == HttpStatusCode.BadGateway &&
                response.Headers.RetryAfter?.Delta?.TotalSeconds is >= 1 and <= 60 and double seconds &&
                (await ReadAsync<Failure>(response.Content, budget.Token)).Code == "MODEL_UNAVAILABLE")
                throw new PumiProviderBusyException((int)seconds);

            if (path == ReceiptPath && response.StatusCode == HttpStatusCode.UnprocessableEntity)
            {
                var failure = await ReadAsync<Failure>(response.Content, budget.Token);
                throw failure.Code switch
                {
                    "MULTIPLE_RECEIPTS" => new DraftRuleException("Ảnh chứa nhiều hóa đơn. Vui lòng tách riêng từng hóa đơn trước khi nhận diện."),
                    "UNREADABLE_RECEIPT" => new DraftRuleException("Không đọc được một hóa đơn rõ ràng. Vui lòng chọn ảnh rõ hơn hoặc nhập thủ công."),
                    _ => InvalidResponse()
                };
            }

            throw InvalidResponse();
        }
        catch (PumiProviderBusyException)
        {
            ct.ThrowIfCancellationRequested();
            throw;
        }
        catch (Exception error) when (error is JsonException or IOException or HttpRequestException or InvalidOperationException ||
            (error is OperationCanceledException && !ct.IsCancellationRequested))
        {
            ct.ThrowIfCancellationRequested();
            throw new HttpRequestException("Pumi Agent unavailable or invalid response.");
        }
    }

    private static async Task<T> ReadAsync<T>(HttpContent content, CancellationToken ct) where T : class
    {
        var bytes = await content.ReadAsByteArrayAsync(ct);
        var result = JsonSerializer.Deserialize<T>(bytes, Wire) ?? throw InvalidResponse();
        ct.ThrowIfCancellationRequested();
        return result;
    }
}
