// Purpose: Verify Production SePay key separation, OWASP headers, auth IP rate limiting and Account lockout rules.
using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Regression tests for API security hardening and Identity domain lockout behavior.</summary>
public sealed class SecurityHardeningTests
{
    /// <summary>Verifies Production rejects missing or ClientSecret-identical SePay:TokenEncryptionKey.</summary>
    [Fact]
    public async Task ProductionRequiresSeparateSePayTokenEncryptionKey()
    {
        static WebApplicationFactory<Program> BuildFactory(string? tokenKey) =>
            new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Production");
                builder.UseSetting("HOST", "127.0.0.1");
                builder.UseSetting("PORT", "3001");
                builder.UseSetting("SePay:ClientId", "cid");
                builder.UseSetting("SePay:ClientSecret", "secret-value-123456");
                if (tokenKey is not null)
                {
                    builder.UseSetting("SePay:TokenEncryptionKey", tokenKey);
                }
            });

        await using (var missingKeyFactory = BuildFactory(null))
        {
            Assert.Throws<InvalidOperationException>(() => missingKeyFactory.CreateClient());
        }

        await using (var sameKeyFactory = BuildFactory("secret-value-123456"))
        {
            Assert.Throws<InvalidOperationException>(() => sameKeyFactory.CreateClient());
        }

        await using var validFactory = BuildFactory("dedicated-token-encryption-key-32bytes");
        using var client = validFactory.CreateClient();
        var health = await client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
    }

    /// <summary>Verifies OWASP security response headers including HSTS behind HTTPS reverse proxies.</summary>
    [Fact]
    public async Task SecurityHeadersAndHstsAreEmittedOnResponses()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
        });
        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/health");
        request.Headers.Add("X-Forwarded-Proto", "https");

        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("nosniff", Assert.Single(response.Headers.GetValues("X-Content-Type-Options")));
        Assert.Equal("DENY", Assert.Single(response.Headers.GetValues("X-Frame-Options")));
        Assert.Equal("strict-origin-when-cross-origin", Assert.Single(response.Headers.GetValues("Referrer-Policy")));
        Assert.Equal("camera=(), microphone=(), geolocation=()", Assert.Single(response.Headers.GetValues("Permissions-Policy")));
        Assert.Contains("max-age=31536000", Assert.Single(response.Headers.GetValues("Strict-Transport-Security")));
    }

    /// <summary>Verifies auth endpoints enforce per-IP rate limits using X-Forwarded-For.</summary>
    [Fact]
    public async Task AuthEndpointsEnforcePerClientIpRateLimit()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
            builder.UseSetting("Security:AuthRateLimitPerMinute", "2");
        });
        using var client = factory.CreateClient();

        async Task<HttpResponseMessage> PostGoogleAsync(string forwardedIp)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/identity/google")
            {
                Content = JsonContent.Create(new { credential = "invalid" })
            };
            req.Headers.Add("X-Forwarded-For", forwardedIp);
            return await client.SendAsync(req);
        }

        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("203.0.113.10")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("203.0.113.10")).StatusCode);

        var blocked = await PostGoogleAsync("203.0.113.10");
        Assert.Equal(HttpStatusCode.TooManyRequests, blocked.StatusCode);
        var body = await blocked.Content.ReadAsStringAsync();
        Assert.Contains("Quá nhiều yêu cầu", body);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("203.0.113.11")).StatusCode);

        // Two-hop Cloudflare edge (172.68.10.2) -> cloud ingress resolves true client IP (198.51.100.25) and ignores spoofed left-hand hops.
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("198.51.100.25, 172.68.10.2")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("1.1.1.1, 198.51.100.25, 172.68.10.2")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await PostGoogleAsync("8.8.8.8, 198.51.100.25, 172.68.10.2")).StatusCode);

        // Untrusted intermediate public IP (203.0.113.250) stops peeling and cannot spoof 1.2.3.4.
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("1.2.3.4, 203.0.113.250")).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostGoogleAsync("9.9.9.9, 203.0.113.250")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await PostGoogleAsync("4.4.4.4, 203.0.113.250")).StatusCode);
    }

    /// <summary>Verifies Production CORS blocks dev localhost ports and spoofed 10.x domain names while allowing configured origins.</summary>
    /// <returns>A task that completes after checking allowed and rejected origins.</returns>
    [Fact]
    public async Task ProductionCorsBlocksDevPortsAndDomainPrefixSpoofing()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("Cors:AllowedOrigins", "https://pumo.pages.dev");
        });
        using var client = factory.CreateClient();

        async Task<bool> AllowsOriginAsync(string origin)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, "/health");
            req.Headers.Add("Origin", origin);
            var resp = await client.SendAsync(req);
            return resp.Headers.Contains("Access-Control-Allow-Origin");
        }

        Assert.True(await AllowsOriginAsync("https://pumo.pages.dev"));
        Assert.True(await AllowsOriginAsync("capacitor://localhost"));
        Assert.False(await AllowsOriginAsync("http://localhost:5173"));
        Assert.False(await AllowsOriginAsync("https://10.attacker.example"));
    }

    /// <summary>Verifies Account aggregate lockout triggers at 5 failures for User accounts while exempting Moderator accounts from lockout DoS.</summary>
    [Fact]
    public void AccountDomainLockoutTriggersAtFiveFailuresAndClearsAfterWindow()
    {
        var account = new Account { Id = Guid.NewGuid(), Email = "user@pumo.vn", Name = "User" };
        var start = new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero);

        for (var i = 0; i < Account.MaxFailedLoginAttempts - 1; i++)
        {
            Assert.False(account.RecordFailedLogin(start));
            Assert.False(account.IsLockedOutAt(start));
        }

        Assert.True(account.RecordFailedLogin(start));
        Assert.Equal(5, account.FailedLoginAttempts);
        Assert.True(account.IsLockedOutAt(start.AddMinutes(14)));
        Assert.False(account.IsLockedOutAt(start.Add(Account.LockoutDuration)));

        // After expiry, a new failure restarts the counter from 1.
        Assert.False(account.RecordFailedLogin(start.Add(Account.LockoutDuration)));
        Assert.Equal(1, account.FailedLoginAttempts);
        Assert.Null(account.LockoutUntil);

        account.ClearLoginFailures();
        Assert.Equal(0, account.FailedLoginAttempts);

        var mod = Account.CreateModerator(Guid.NewGuid(), "mod@pumo.vn", "Mod", "hash");
        for (var i = 0; i < 10; i++)
        {
            Assert.False(mod.RecordFailedLogin(start));
        }

        Assert.False(mod.IsLockedOutAt(start));
    }

    /// <summary>Verifies shared text validators reject NUL control characters before database persistence.</summary>
    [Fact]
    public void SharedTextValidatorsRejectNullCharacters()
    {
        Assert.False(Pumo.Shared.Validation.InputRules.Name.Validate("Ví\0tiền mặt").IsValid);
        Assert.False(Pumo.Shared.Validation.InputRules.Reason.Validate("Lý do\0khóa").IsValid);
    }
}
