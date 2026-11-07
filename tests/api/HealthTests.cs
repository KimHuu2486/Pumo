// Purpose: Verify the public health endpoint. Input: HTTP requests to the API. Output: test assertions.
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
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
}
