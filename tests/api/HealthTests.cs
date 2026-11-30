// Purpose: Verify public health endpoints and single-flight readiness probe TTL caching behavior.
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Pumo.Api.Startup;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class HealthTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    /// <summary>Verifies the original health contract through the ASP.NET Core request pipeline.</summary>
    /// <returns>A task that completes after the response assertions.</returns>
    [Fact]
    public async Task HealthReturnsTheExpectedJson()
    {
        using var client = factory.CreateClient();
        using var response = await client.GetAsync("/health");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/json", response.Content.Headers.ContentType?.MediaType);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var status = Assert.Single(document.RootElement.EnumerateObject());
        Assert.Equal("status", status.Name);
        Assert.Equal("ok", status.Value.GetString());
    }

    /// <summary>Verifies DatabaseReadinessProbe coalesces concurrent checks, caches healthy outcomes for 2s, and never caches failures.</summary>
    [Fact]
    public async Task DatabaseReadinessProbeCoalescesConcurrentChecksCachesHealthyTtlAndNeverCachesFailures()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 30, 12, 0, 0, TimeSpan.Zero));
        var executions = 0;
        var shouldSucceed = true;
        var gate = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

        var probe = new DatabaseReadinessProbe(async _ =>
        {
            Interlocked.Increment(ref executions);
            await gate.Task;
            return shouldSucceed;
        }, clock, TimeSpan.FromSeconds(2));

        var concurrentBatch = Enumerable.Range(0, 8).Select(_ => probe.CheckAsync()).ToArray();
        gate.SetResult(true);
        var results = await Task.WhenAll(concurrentBatch);

        Assert.All(results, Assert.True);
        Assert.Equal(1, executions);

        // Within 2s TTL: served from cache with zero additional probe calls.
        clock.Advance(TimeSpan.FromMilliseconds(1500));
        Assert.True(await probe.CheckAsync());
        Assert.Equal(1, executions);

        // Past 2s TTL: re-probes; failures are never cached so immediate recovery succeeds on the very next check.
        clock.Advance(TimeSpan.FromMilliseconds(600));
        shouldSucceed = false;
        Assert.False(await probe.CheckAsync());
        Assert.Equal(2, executions);

        shouldSucceed = true;
        Assert.True(await probe.CheckAsync());
        Assert.Equal(3, executions);
    }
}
