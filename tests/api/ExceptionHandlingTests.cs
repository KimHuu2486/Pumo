// Purpose: Verify the scaffold's HTTP 501 response and environment-specific error details.
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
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
}
