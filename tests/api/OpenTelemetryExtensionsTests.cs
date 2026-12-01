// Purpose: Verify conditional OpenTelemetry OTLP registration in the Pumo API host.
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using OpenTelemetry.Metrics;
using OpenTelemetry.Trace;
using Pumo.Api.Startup;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class OpenTelemetryExtensionsTests
{
    /// <summary>Skips OpenTelemetry provider registration when no OTLP endpoint is configured.</summary>
    [Fact]
    public void SkipsRegistrationWhenEndpointIsNotConfigured()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["OTEL_EXPORTER_OTLP_ENDPOINT"] = ""
        });

        builder.AddPumoOpenTelemetry();

        using var provider = builder.Services.BuildServiceProvider();
        Assert.Null(provider.GetService<TracerProvider>());
        Assert.Null(provider.GetService<MeterProvider>());
    }

    /// <summary>Registers TracerProvider and MeterProvider when an OTLP endpoint is configured.</summary>
    [Fact]
    public void RegistersProvidersWhenEndpointIsConfigured()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["OTEL_EXPORTER_OTLP_ENDPOINT"] = "https://otlp.example.invalid",
            ["OTEL_EXPORTER_OTLP_PROTOCOL"] = "http/protobuf",
            ["OTEL_SERVICE_NAME"] = "pumo-api-test"
        });

        builder.AddPumoOpenTelemetry();

        using var provider = builder.Services.BuildServiceProvider();
        Assert.NotNull(provider.GetService<TracerProvider>());
        Assert.NotNull(provider.GetService<MeterProvider>());
    }
}
