// Purpose: Bound the number and lifetime of large receipt buffers in constrained deployments.
using System.Buffers;
using System.Buffers.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Http;

namespace Pumo.Pumi.Api;

internal sealed class ReceiptUploads(int concurrency, JsonSerializerOptions options) : IDisposable
{
    internal const int BodyLimit = 7_100_000;
    private readonly ConcurrencyLimiter _slots = new(new ConcurrencyLimiterOptions
    {
        PermitLimit = concurrency,
        QueueLimit = 12,
        QueueProcessingOrder = QueueProcessingOrder.OldestFirst
    });
    // Only the binding stage needs the large JSON buffer. Let other uploads progress
    // while decoded images are waiting for the provider or draft persistence.
    private const int ReaderLimit = 2;
    private readonly SemaphoreSlim _readers = new(ReaderLimit, ReaderLimit);
    private readonly ArrayPool<byte> _buffers = ArrayPool<byte>.Create(BodyLimit + 1, ReaderLimit);

    private readonly JsonSerializerOptions _json = new(options) { Converters = { new ReceiptImageConverter() } };

    public async Task<IResult> HandleAsync(HttpRequest http, DraftWorkflow workflow, CancellationToken ct)
    {
        if (!http.HasJsonContentType()) return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);
        if (http.ContentLength > BodyLimit) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        using var lease = await _slots.AcquireAsync(1, ct);
        if (!lease.IsAcquired)
        {
            http.HttpContext.Response.Headers.RetryAfter = "1";
            return Results.Problem(statusCode: 429, detail: "Đang xử lý nhiều hóa đơn. Vui lòng thử lại sau.");
        }

        await _readers.WaitAsync(ct);
        ReceiptRequest? request;
        try
        {
            request = await ReadAsync(http, ct);
        }
        catch (Exception error) when (error is JsonException or EndOfStreamException)
        {
            return Results.BadRequest();
        }
        finally
        {
            _readers.Release();
        }

        if (request is null) return Results.BadRequest();
        return await PumiEndpoints.RecognizeReceiptAsync(http.HttpContext.User, request, workflow, ct);
    }

    private async Task<ReceiptRequest?> ReadAsync(HttpRequest http, CancellationToken ct)
    {
        if (http.ContentLength is < 131072 ||
            http.GetTypedHeaders().ContentType?.Charset.Value is string charset &&
            !charset.Equals("utf-8", StringComparison.OrdinalIgnoreCase))
            return await http.ReadFromJsonAsync<ReceiptRequest>(_json, ct);

        // Use a single pool bucket even when sizes vary. Release it before calling the model.
        var buffer = _buffers.Rent(BodyLimit + 1);
        try
        {
            var length = 0;
            while (length < BodyLimit + 1)
            {
                var read = await http.Body.ReadAsync(buffer.AsMemory(length, BodyLimit + 1 - length), ct);
                if (read == 0) break;
                length += read;
            }
            if (length > BodyLimit)
                throw new BadHttpRequestException("Receipt body too large.", StatusCodes.Status413PayloadTooLarge);

            var json = buffer.AsSpan(0, length);
            if (json.StartsWith(System.Text.Encoding.UTF8.Preamble))
                json = json[System.Text.Encoding.UTF8.Preamble.Length..];
            return JsonSerializer.Deserialize<ReceiptRequest>(json, _json);
        }
        finally
        {
            _buffers.Return(buffer, clearArray: true);
        }
    }

    public void Dispose()
    {
        _slots.Dispose();
        _readers.Dispose();
    }
}

internal sealed class ReceiptImageConverter : JsonConverter<byte[]>
{
    public override byte[] Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options)
    {
        if (reader.TokenType != JsonTokenType.String)
            throw new JsonException("Receipt image must be a Base64 string.");

        // Decode canonical Base64 directly into the exact-sized final image.
        if (!reader.ValueIsEscaped && !reader.HasValueSequence)
        {
            var src = reader.ValueSpan;
            if (src.Length >= 4 && src.Length % 4 == 0)
            {
                var padding = src.EndsWith("=="u8) ? 2 : src.EndsWith("="u8) ? 1 : 0;
                var image = new byte[src.Length / 4 * 3 - padding];
                if (Base64.DecodeFromUtf8(src, image, out var consumed, out var written) == OperationStatus.Done &&
                    consumed == src.Length && written == image.Length)
                    return image;
            }
        }
        return reader.TryGetBytesFromBase64(out var bytes)
            ? bytes
            : throw new JsonException("Receipt image is not valid Base64.");
    }

    public override void Write(Utf8JsonWriter writer, byte[] value, JsonSerializerOptions options) =>
        writer.WriteBase64StringValue(value);
}
