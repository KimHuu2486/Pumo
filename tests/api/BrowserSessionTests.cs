// Purpose: Verify first-party cookie sessions, legacy bearer migration and ownership boundaries.
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Checks the browser session contract against the real JWT and PostgreSQL session middleware.</summary>
public sealed class BrowserSessionTests : LedgerPlanningApiWorkflowTests
{
    private const string Email = "browser-session@example.com";
    private const string Password = "PumoTest!2026";
    private const string Header = "X-Pumo-Session";

    private static HttpClient Browser(WebApplicationFactory<Program> factory)
    {
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://api.pumo.uk"),
            HandleCookies = false
        });
        client.DefaultRequestHeaders.Add("Origin", "https://pumo.uk");
        return client;
    }

    [PostgresFact]
    public async Task CookieRequiresExactOriginAndMatchingMarkerAndLogoutRevokesSession()
    {
        await RegisterVerifiedUserAsync(Email, "Browser", Password);
        await using var factory = CreateApiFactory();
        using var client = Browser(factory);
        client.DefaultRequestHeaders.Add(Header, "login");
        using var login = await client.PostAsJsonAsync("/api/v1/identity/login", new { email = Email, password = Password });
        login.EnsureSuccessStatusCode();
        var cookie = Assert.Single(login.Headers.GetValues("Set-Cookie"), v => v.StartsWith("__Host-pumo-user=", StringComparison.Ordinal));
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("secure", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("path=/", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("domain=", cookie, StringComparison.OrdinalIgnoreCase);
        var body = await login.Content.ReadFromJsonAsync<JsonElement>();
        var marker = body.GetProperty("accessToken").GetString()!;
        Assert.StartsWith("cookie:", marker);
        Assert.DoesNotContain(cookie.Split(';')[0].Split('=')[1], body.GetRawText());
        const string profile = "/api/v1/identity/profile";
        client.DefaultRequestHeaders.Remove(Header);
        client.DefaultRequestHeaders.Add(Header, marker);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(profile)).StatusCode);
        client.DefaultRequestHeaders.Add("Cookie", cookie.Split(';')[0]);
        client.DefaultRequestHeaders.Remove(Header);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(profile)).StatusCode);
        client.DefaultRequestHeaders.Add(Header, marker + "0");
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(profile)).StatusCode);
        client.DefaultRequestHeaders.Remove(Header);
        client.DefaultRequestHeaders.Add(Header, marker);
        client.DefaultRequestHeaders.Remove("Origin");
        client.DefaultRequestHeaders.Add("Origin", "https://staging.pumo.uk");
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(profile)).StatusCode);
        client.DefaultRequestHeaders.Remove("Origin");
        client.DefaultRequestHeaders.Add("Origin", "https://pumo.uk");
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(profile)).StatusCode);
        using var logout = await client.PostAsJsonAsync("/api/v1/identity/logout", new { allDevices = false });
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        Assert.Contains(logout.Headers.GetValues("Set-Cookie"), v => v.StartsWith("__Host-pumo-user=;", StringComparison.Ordinal));
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(profile)).StatusCode);
    }

    [PostgresFact]
    public async Task ExistingBearerMigratesWithoutExtendingItsLifetime()
    {
        await RegisterVerifiedUserAsync(Email, "Browser", Password);
        await using var factory = CreateApiFactory();
        using var client = Browser(factory);
        var session = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/identity/login", new { email = Email, password = Password });
        var jwt = session.GetProperty("accessToken").GetString()!;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        client.DefaultRequestHeaders.Add(Header, "migrate");
        using var result = await client.PostAsync("/api/v1/identity/session-cookie", null);
        result.EnsureSuccessStatusCode();
        var body = await result.Content.ReadFromJsonAsync<JsonElement>();
        Assert.StartsWith("cookie:", body.GetProperty("accessToken").GetString()!);
        Assert.Equal(session.GetProperty("expiresAt").GetDateTimeOffset().ToUnixTimeSeconds(),
            body.GetProperty("expiresAt").GetDateTimeOffset().ToUnixTimeSeconds());
        Assert.Contains(result.Headers.GetValues("Set-Cookie"), v => v.StartsWith("__Host-pumo-user=" + jwt + ";", StringComparison.Ordinal));
    }
}
