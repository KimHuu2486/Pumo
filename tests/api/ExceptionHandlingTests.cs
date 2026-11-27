// Purpose: Verify RFC 9457 ProblemDetails exception handling, environment-specific details and 4xx/422 Error-log suppression.
using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Web;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class ExceptionHandlingTests
{
    /// <summary>Verifies that the exception handler exposes the TODO detail only in Development.</summary>
    /// <param name="environment">Environment of the test API.</param>
    /// <param name="includesDetail">Whether the problem response should include the exception message.</param>
    /// <returns>A task that completes after checking the HTTP response.</returns>
    [Theory]
    [InlineData("Development", true)]
    [InlineData("Production", false)]
    public async Task NotImplementedReturnsProblemDetails(string environment, bool includesDetail)
    {
        const string todo = "TODO: Pumo.Test.UnfinishedUseCase";
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = environment });
        builder.WebHost.UseTestServer();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.MapGet("/unfinished", IResult () => throw new NotImplementedException(todo));
        await app.StartAsync();

        using var client = app.GetTestClient();
        using var response = await client.GetAsync("/unfinished");
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        Assert.Equal(HttpStatusCode.NotImplemented, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(501, json.RootElement.GetProperty("status").GetInt32());
        Assert.Equal(includesDetail, json.RootElement.TryGetProperty("detail", out var detail));
        if (includesDetail)
        {
            Assert.Equal(todo, detail.GetString());
        }
    }

    /// <summary>Verifies that BadHttpRequestException maps to client ProblemDetails status codes instead of HTTP 500.</summary>
    /// <param name="statusCode">Protocol status code on the BadHttpRequestException.</param>
    /// <returns>A task that completes after checking the HTTP response.</returns>
    [Theory]
    [InlineData(400)]
    [InlineData(413)]
    public async Task BadHttpRequestReturnsProblemDetails(int statusCode)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.MapPost("/bad-request", IResult () => throw new BadHttpRequestException("Invalid request payload.", statusCode));
        await app.StartAsync();

        using var client = app.GetTestClient();
        using var response = await client.PostAsync("/bad-request", null);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        Assert.Equal(statusCode, (int)response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(statusCode, json.RootElement.GetProperty("status").GetInt32());
    }

    /// <summary>Verifies unexpected exceptions return RFC 9457 ProblemDetails 500 without leaking raw details in Production.</summary>
    [Theory]
    [InlineData("Development", true)]
    [InlineData("Production", false)]
    public async Task UnhandledExceptionReturnsRfc9457ProblemDetails500(string environment, bool exposesRawDetail)
    {
        const string secretMessage = "Sensitive database failure details";
        var logCollector = new RecordingLoggerProvider();
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = environment });
        builder.WebHost.UseTestServer();
        builder.Logging.ClearProviders();
        builder.Logging.AddProvider(logCollector);
        builder.Services.AddPumoExceptionHandling();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.MapGet("/boom", IResult () => throw new InvalidOperationException(secretMessage));
        await app.StartAsync();

        using var client = app.GetTestClient();
        using var response = await client.GetAsync("/boom");
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(500, json.RootElement.GetProperty("status").GetInt32());
        var detail = json.RootElement.GetProperty("detail").GetString();
        Assert.Equal(exposesRawDetail, string.Equals(detail, secretMessage, StringComparison.Ordinal));
        Assert.Single(logCollector.ErrorEntries);
    }

    /// <summary>Verifies routine 422 domain rules and 400 protocol errors emit zero Error-level log entries.</summary>
    [Fact]
    public async Task RoutineDomainAndBadRequestExceptionsSuppressErrorLevelLogs()
    {
        var logCollector = new RecordingLoggerProvider();
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Logging.ClearProviders();
        builder.Logging.AddProvider(logCollector);
        builder.Services.AddPumoExceptionHandling();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.MapGet("/domain-rule", IResult () => throw new TestDomainRuleException("Số dư không đủ."));
        app.MapGet("/bad-payload", IResult () => throw new BadHttpRequestException("Malformed JSON.", StatusCodes.Status400BadRequest));
        await app.StartAsync();

        using var client = app.GetTestClient();
        using var domainResp = await client.GetAsync("/domain-rule");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, domainResp.StatusCode);
        Assert.Equal("application/problem+json", domainResp.Content.Headers.ContentType?.MediaType);

        using var badResp = await client.GetAsync("/bad-payload");
        Assert.Equal(HttpStatusCode.BadRequest, badResp.StatusCode);
        Assert.Equal("application/problem+json", badResp.Content.Headers.ContentType?.MediaType);

        Assert.Empty(logCollector.ErrorEntries);
    }

    private sealed class TestDomainRuleException(string message) : DomainRuleException(message);

    private sealed class RecordingLoggerProvider : ILoggerProvider
    {
        public ConcurrentBag<string> ErrorEntries { get; } = [];

        public ILogger CreateLogger(string categoryName) => new RecordingLogger(ErrorEntries);

        public void Dispose()
        {
        }

        private sealed class RecordingLogger(ConcurrentBag<string> errors) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(
                LogLevel logLevel,
                EventId eventId,
                TState state,
                Exception? exception,
                Func<TState, Exception?, string> formatter)
            {
                if (logLevel >= LogLevel.Error)
                {
                    errors.Add(formatter(state, exception));
                }
            }
        }
    }
}
