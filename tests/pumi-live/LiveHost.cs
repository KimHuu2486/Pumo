// Purpose: Serve real Pumo APIs with isolated PostgreSQL and only the Gemini HTTP boundary replaced.
using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Api.Tests;
using Pumo.Ledger;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Live;

/// <summary>Playwright owns stdin. Closing it shuts down Kestrel and drops only this run's database.</summary>
internal sealed class LiveHost : LedgerPlanningApiWorkflowTests
{
    private sealed class RouteTag(string provider) : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (context, run) =>
            {
                var path = context.Request.Path.Value;
                if (path is "/api/v1/pumi/assistant/query" or "/api/v1/pumi/drafts/receipt" or "/api/v1/pumi/drafts/text")
                {
                    Activity.Current?.SetTag("live.path", path);
                    Activity.Current?.SetTag("live.provider", provider);
                }
                await run();
            });
            next(app);
        };
    }

    private sealed class Gemini : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Assert.Equal("generativelanguage.googleapis.com", request.RequestUri!.Host);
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

    private WebApplicationFactory<Program> Start(int port, string provider)
    {
        var factory = CreateApiFactory(builder =>
        {
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", port.ToString());
            if (provider == "mixed")
                builder.UseSetting("Security:PumiRateLimitPerMinute", "12");
            builder.UseSetting("Pumi:GeminiKey", provider is "gemini" or "mixed" ? "fixture" : "");
            builder.UseSetting("Pumi:GeminiModel", "fixture-model");
            builder.UseSetting("Pumi:Agent:BaseUrl", "http://127.0.0.1:8198");
            builder.UseSetting("Pumi:Agent:ServiceToken", Environment.GetEnvironmentVariable("LIVE_TOKEN"));
            foreach (var op in new[] { "Text", "Receipt", "Interpret" })
                builder.UseSetting($"Pumi:Agent:{op}", (provider == "python" || provider == "mixed" && op == "Text").ToString());
            builder.ConfigureTestServices(collection =>
            {
                collection.AddSingleton<IStartupFilter>(new RouteTag(provider));
                collection.AddHttpClient("GeminiRecognizer").ConfigurePrimaryHttpMessageHandler(() => new Gemini());
            });
        });
        factory.UseKestrel(port);
        factory.StartServer();
        return factory;
    }

    private static void Record(Activity span)
    {
        if (span.Kind != ActivityKind.Server || span.GetTagItem("live.path") is not string path) return;
        Console.WriteLine("SPAN " + JsonSerializer.Serialize(new
        {
            server = "api", path, provider = span.GetTagItem("live.provider"),
            trace = span.TraceId.ToString(), id = span.SpanId.ToString(),
            durationMs = span.Duration.TotalMilliseconds
        }));
    }

    private async Task ServeAsync(bool replica)
    {
        using var listener = new ActivityListener
        {
            ShouldListenTo = source => source.Name == "Microsoft.AspNetCore",
            Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData,
            ActivityStopped = Record
        };
        ActivitySource.AddActivityListener(listener);
        if (replica)
        {
            testConnection = Environment.GetEnvironmentVariable("LIVE_DATABASE")!;
            await using var mixed = Start(3201, "mixed");
            Console.WriteLine("REPLICA_READY");
            await Console.In.ReadLineAsync();
            return;
        }

        var password = Environment.GetEnvironmentVariable("LIVE_PASSWORD")!;
        var browser = await RegisterVerifiedUserAsync("browser@example.com", "Browser", password);
        var race = await RegisterVerifiedUserAsync("quota@example.com", "Quota", password);
        await RegisterVerifiedUserAsync("other@example.com", "Other", password);
        await RegisterVerifiedUserAsync("limit@example.com", "Limit", password);
        await using var python = Start(3198, "python");
        await using var local = Start(3199, "local");
        await using var gemini = Start(3200, "gemini");
        // A separate process cannot share PumiQuotaGate's static semaphore.
        using var second = Process.Start(new ProcessStartInfo("dotnet")
        {
            UseShellExecute = false,
            RedirectStandardInput = true,
            ArgumentList = { typeof(LiveHost).Assembly.Location, "--replica" },
            Environment = { ["LIVE_DATABASE"] = testConnection }
        })!;
        try
        {
            Console.WriteLine("LIVE_READY");
            if (await Console.In.ReadLineAsync() != "verify") return;
        }
        finally
        {
            second.StandardInput.Close();
            await second.WaitForExitAsync();
            Assert.Equal(0, second.ExitCode);
        }

        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PumiDbContext>();
        var ledger = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();
        Assert.Equal(15, await db.Drafts.CountAsync(d => d.UserId == race));
        Assert.Equal(2, await db.Interactions.CountAsync(d => d.UserId == browser));
        Assert.Equal(3, await db.Drafts.CountAsync(d => d.UserId == browser));
        Assert.Equal(1, await ledger.Entries.CountAsync());
        Assert.Equal(1, await db.Drafts.CountAsync(d => d.TransactionId != null));
        Console.WriteLine("DB_VERIFIED");
    }

    /// <summary>Run only against the explicitly configured PostgreSQL test fixture.</summary>
    public static async Task Main(string[] args)
    {
        ArgumentException.ThrowIfNullOrEmpty(Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES"));
        var host = new LiveHost();
        if (args is ["--replica"])
        {
            await host.ServeAsync(true);
            return;
        }
        try
        {
            await host.InitializeAsync();
            await host.ServeAsync(false);
        }
        finally
        {
            await host.DisposeAsync();
        }
    }
}
