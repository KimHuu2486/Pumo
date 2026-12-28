// Purpose: Verify the shared v1 examples against Pumi's existing .NET ports without a model or a database.
using System.Text.Json;
using Pumo.Pumi;
using Pumo.Shared.Validation;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Guards the JSON boundary between Pumo and the future Python agent.</summary>
public sealed class PumiAgentContractTests
{
    private sealed record TextInput(string Text);
    private sealed record TextResult(long? AmountVnd, bool? IsExpense);
    private sealed record NarrateInput(string Kind, string Text, string[] Names);
    private sealed record NarrateResult(string Text);
    private sealed record ErrorResult(string Code);

    /// <summary>Reads a versioned document copied to the test output directory.</summary>
    /// <param name="file">Contract filename.</param>
    /// <returns>The parsed JSON root.</returns>
    private static JsonElement Read(string file) => JsonSerializer.Deserialize<JsonElement>(
        File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "pumi-agent", "v1", file)));

    /// <summary>Detects field loss, incorrect casing and implicit string-to-number conversions.</summary>
    /// <typeparam name="T">Type expected by the consuming port.</typeparam>
    /// <param name="payload">Fixture object.</param>
    /// <returns>The deserialized object.</returns>
    private static T RoundTrip<T>(JsonElement payload) where T : class
    {
        var value = Assert.IsType<T>(payload.Deserialize<T>(JsonSerializerOptions.Web));
        Assert.True(JsonElement.DeepEquals(payload, JsonSerializer.SerializeToElement(value, JsonSerializerOptions.Web)),
            $"The {typeof(T).Name} contract changed: {payload}");
        return value;
    }

    /// <summary>Checks all three ports including explicit nulls, false and ISO dates.</summary>
    [Fact]
    public void SuccessFixturesRoundTripThroughPumiPorts()
    {
        var cases = Read("fixtures.json").GetProperty("success").EnumerateArray().ToArray();
        Assert.Contains(cases, c => c.GetProperty("operation").GetString() == "recognizeText");
        Assert.Contains(cases, c => c.GetProperty("operation").GetString() == "recognizeReceipt");
        Assert.Contains(cases, c => c.GetProperty("operation").GetString() == "interpret");
        foreach (var item in cases)
        {
            var request = item.GetProperty("request");
            var response = item.GetProperty("response");
            switch (item.GetProperty("operation").GetString())
            {
                case "interpret":
                    RoundTrip<PumiAiInterpretRequest>(request);
                    RoundTrip<PumiAiIntentResult>(response);
                    break;
                case "recognizeText":
                    RoundTrip<TextInput>(request);
                    RoundTrip<TextResult>(response);
                    break;
                case "agentStep":
                    // The adapter test covers this shape, which has no matching public record.
                    Assert.Equal(["messages", "style", "today", "tools"], request.EnumerateObject().Select(p => p.Name).Order());
                    Assert.Equal(["text", "toolCalls"], response.EnumerateObject().Select(p => p.Name).Order());
                    break;
                case "narrate":
                    RoundTrip<NarrateInput>(request);
                    RoundTrip<NarrateResult>(response);
                    break;
                case "recognizeReceipt":
                    var bytes = request.GetProperty("bytesBase64").GetBytesFromBase64();
                    Assert.NotEmpty(bytes);
                    RoundTrip<ReceiptRecognition>(response);
                    break;
                default:
                    Assert.Fail("Unknown operation in Pumi fixture.");
                    break;
            }
        }
    }

    /// <summary>Compares the financial bound with the domain and reserves HTTP 422 for two OCR outcomes.</summary>
    [Fact]
    public void AmountLimitsAndReceiptRejectionsMatchExistingRules()
    {
        var schemas = Read("openapi.json").GetProperty("components").GetProperty("schemas");
        foreach (var name in new[] { "InterpretResult", "TextResult", "ReceiptResult" })
        {
            var amount = schemas.GetProperty(name).GetProperty("properties").GetProperty("amountVnd");
            Assert.Equal(1, amount.GetProperty("minimum").GetInt64());
            Assert.Equal(InputRules.MaxVnd, amount.GetProperty("maximum").GetInt64());
        }

        var codes = new List<string>();
        foreach (var item in Read("fixtures.json").GetProperty("errors").EnumerateArray())
        {
            var error = RoundTrip<ErrorResult>(item.GetProperty("response"));
            if (item.GetProperty("status").GetInt32() == 422)
            {
                Assert.Equal("recognizeReceipt", item.GetProperty("operation").GetString());
                codes.Add(error.Code);
            }
        }

        Assert.Equal(new[] { "MULTIPLE_RECEIPTS", "UNREADABLE_RECEIPT" }, codes.Order());
    }
}
