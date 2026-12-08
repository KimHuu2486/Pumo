// Purpose: Verify Program.cs wires CORS origin and explicit URI allowlists into SePay OAuth redirects in Production.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.IdentityModel.Tokens;
using Pumo.BuildingBlocks;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Exercises SePay redirect validation through the real Production API composition root.</summary>
public sealed class SePayRedirectAllowlistHostTests
{
    /// <summary>Rejects credentials and unrecognized callback paths before starting OAuth.</summary>
    [Fact]
    public async Task SePayOAuthAndWebhook_EnforceOneTimePkceState_RotateSecretOnReconnect_RateLimitWebhook_AndRejectUserInfoUri()
    {
        var state = new Pumo.Ledger.SePayOAuthStateService("key", null, isDevelopment: true);
        // BUG-15 (#117) — Issue #119
        Assert.Throws<Pumo.Ledger.LedgerRuleException>(() => state.ValidateRedirectUri("http://evil@localhost:5173/sepay-callback.html"));
        Assert.Throws<Pumo.Ledger.LedgerRuleException>(() => state.ValidateRedirectUri("http://localhost:5173/evil/sepay-callback.html"));
        var owner = Guid.NewGuid();
        var session = new SessionSummary(Guid.NewGuid(), owner, AccountRoleCodes.UserCode, DateTimeOffset.UtcNow.AddHours(1));
        var ledger = new SePayOAuthTests.StubLedgerStore();
        var protector = new AesGcmTokenProtector("test-pkce-key");
        var oauth = new SePayOAuthTests.FakeSePayOAuthClient
        {
            CustomAccounts = [new LinkedAccount("kept-va", "Kept", 0, DateTimeOffset.UtcNow, false)]
        };
        var old = new BankConnection
        {
            Id = Guid.NewGuid(), UserId = owner, Provider = "sepay", WebhookSecret = "old-secret",
            RemoteWebhookId = "old-hook", ProtectedAccessToken = protector.Protect("old-access"),
            ProtectedRefreshToken = protector.Protect("old-refresh"), AccessTokenExpiresAt = DateTimeOffset.UtcNow.AddHours(1)
        };
        ledger.Connections.Add(old);
        foreach (var id in new[] { "old-account", "KEPT-VA" })
        {
            var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner };
            wallet.Link("sepay", new LinkedAccount(id, id, 0, DateTimeOffset.UtcNow, false), "bank", DateTimeOffset.UtcNow.AddHours(-1), 100);
            ledger.Wallets.Add(wallet);
        }
        await using var factory = CreateFactory(session, ledger, oauth, protector);
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", SecurityHardeningTests.SignTestJwt(
            session, factory.Services.GetRequiredService<SymmetricSecurityKey>()));
        foreach (var uri in new[] { "https://evil@pumo.example/sepay-callback.html", "https://pumo.example/evil/sepay-callback.html" })
        {
            using var rejected = await client.PostAsJsonAsync("/api/v1/sepay/oauth/start", new { redirectUri = uri });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        }
        foreach (var redirectUri in new[] { "https://pumo.example/sepay-callback.html", "https://pumo.example/api/v1/sepay/oauth/mobile-callback" })
        {
            using var start = await client.PostAsJsonAsync("/api/v1/sepay/oauth/start", new { redirectUri });
            Assert.Equal(HttpStatusCode.OK, start.StatusCode);
            var body = await start.Content.ReadFromJsonAsync<JsonElement>();
            var nonce = body.GetProperty("state").GetString()!;
            var verifier = body.GetProperty("codeVerifier").GetString()!;
            var pending = Assert.Single(ledger.OAuthSessions);
            Assert.Equal(Microsoft.IdentityModel.Tokens.Base64UrlEncoder.Encode(
                System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.ASCII.GetBytes(verifier))), pending.CodeChallenge);
            foreach (var proof in new[] { (string?)null, new string('x', 43) })
            {
                using var missing = await client.PostAsJsonAsync("/api/v1/sepay/oauth/complete",
                    new { code = "new", state = nonce, redirectUri, codeVerifier = proof });
                Assert.Equal(HttpStatusCode.UnprocessableEntity, missing.StatusCode);
            }
            using var completed = await client.PostAsJsonAsync("/api/v1/sepay/oauth/complete",
                new { code = "new", state = nonce, redirectUri, codeVerifier = verifier });
            Assert.Equal(HttpStatusCode.OK, completed.StatusCode);
            Assert.Empty(ledger.OAuthSessions);
            using var replay = await client.PostAsJsonAsync("/api/v1/sepay/oauth/complete",
                new { code = "new", state = nonce, redirectUri, codeVerifier = verifier });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, replay.StatusCode);
        }
        Assert.Contains(oauth.DeletedWebhooks, x => x.Token == "old-access" && x.WebhookId == "old-hook");
        Assert.NotEqual("old-secret", old.WebhookSecret);
        Assert.True(ledger.Wallets[0].AwaitingReconciliation);
        Assert.False(ledger.Wallets[1].AwaitingReconciliation);
        Assert.Contains(factory.Services.GetRequiredService<RecordingNotificationPublisher>().Published,
            n => n.Kind == NotificationKinds.SyncError && n.TargetId == ledger.Wallets[0].Id);
        client.DefaultRequestHeaders.Authorization = new("Apikey", "old-secret");
        using var oldSecret = await client.PostAsJsonAsync($"/api/v1/sepay/webhook/{owner}", new { });
        Assert.Equal(HttpStatusCode.Unauthorized, oldSecret.StatusCode);
        client.DefaultRequestHeaders.Authorization = new("Apikey", old.WebhookSecret);
        using var validSecret = await client.PostAsJsonAsync($"/api/v1/sepay/webhook/{owner}", new { });
        Assert.Equal(HttpStatusCode.BadRequest, validSecret.StatusCode);
        using var limited = await client.PostAsJsonAsync($"/api/v1/sepay/webhook/{owner}", new { });
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        using var otherOwner = await client.PostAsJsonAsync($"/api/v1/sepay/webhook/{Guid.NewGuid()}", new { });
        Assert.Equal(HttpStatusCode.Unauthorized, otherOwner.StatusCode);
    }

    /// <summary>Verifies configured web origins and explicit callback URIs can start OAuth while unlisted origins remain rejected.</summary>
    /// <returns>A task that completes after checking the authenticated OAuth start response.</returns>
    [Theory]
    [InlineData("https://pumo.example/Pumo/sepay-callback.html", HttpStatusCode.OK)]
    [InlineData("https://preview.example/oauth/callback", HttpStatusCode.OK)]
    [InlineData("https://evil.example/sepay-callback.html", HttpStatusCode.UnprocessableEntity)]
    public async Task OAuthStartUsesCorsAllowlistInProduction(string redirectUri, HttpStatusCode expectedStatus)
    {
        var session = new SessionSummary(Guid.NewGuid(), Guid.NewGuid(), AccountRoleCodes.UserCode, DateTimeOffset.UtcNow.AddHours(1));
        await using var factory = CreateFactory(session);
        using var client = factory.CreateClient();
        Assert.True(factory.Services.GetRequiredService<IHostEnvironment>().IsProduction());
        client.DefaultRequestHeaders.Authorization = new("Bearer", SecurityHardeningTests.SignTestJwt(
            session,
            factory.Services.GetRequiredService<SymmetricSecurityKey>()));

        using var response = await client.PostAsJsonAsync("/api/v1/sepay/oauth/start", new { redirectUri });

        Assert.Equal(expectedStatus, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        if (expectedStatus == HttpStatusCode.OK)
        {
            Assert.False(string.IsNullOrWhiteSpace(body.GetProperty("state").GetString()));
            var authorizeUri = new Uri(body.GetProperty("authorizeUrl").GetString()!);
            Assert.Equal("https://my.sepay.vn/oauth/authorize", authorizeUri.GetLeftPart(UriPartial.Path));
            Assert.Contains($"redirect_uri={Uri.EscapeDataString(redirectUri)}", authorizeUri.Query, StringComparison.Ordinal);
        }
        else
        {
            Assert.Equal("Redirect URI SePay không được phép.", body.GetProperty("detail").GetString());
        }
    }

    private static WebApplicationFactory<Program> CreateFactory(SessionSummary session,
        SePayOAuthTests.StubLedgerStore? ledger = null, ISePayOAuthClient? oauth = null, ITokenProtector? protector = null)
    {
        var store = new SecurityHardeningTests.InMemoryIdentityStore();
        store.Accounts.Add(new Account { Id = session.AccountId });
        store.Sessions.Add(new Session { Id = session.Id, AccountId = session.AccountId, ExpiresAt = session.ExpiresAt });

        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("ConnectionStrings:Pumo", "Host=127.0.0.1;Port=5432;Database=unused;Username=unused;Password=unused");
            builder.UseSetting("Database:MigrateOnStartup", "false");
            builder.UseSetting("Mod:BootstrapEmail", "");
            builder.UseSetting("Mod:BootstrapPassword", "");
            builder.UseSetting("Identity:SigningKey", new string('k', 32));
            builder.UseSetting("Cors:AllowedOrigins", "https://pumo.example");
            builder.UseSetting("SePay:AllowedRedirectUris", "https://preview.example/oauth/callback");
            builder.UseSetting("SePay:ClientId", "cid");
            builder.UseSetting("SePay:ClientSecret", "secret-value-123456");
            builder.UseSetting("SePay:TokenEncryptionKey", "dedicated-token-encryption-key-32bytes");
            builder.UseSetting("SePay:OAuthBaseUrl", "https://my.sepay.vn/");
            builder.UseSetting("SePay:ApiBaseUrl", "https://my.sepay.vn/api/v1/");
            builder.UseSetting("SePay:PublicWebhookBaseUrl", "https://api.pumo.example");
            builder.UseSetting("Security:SePayWebhookRateLimitPerMinute", "2");
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<Pumo.Ledger.ILedgerStore>();
                services.AddSingleton<ILedgerStore>(ledger ?? new SePayOAuthTests.StubLedgerStore());
                services.RemoveAll<INotificationPublisher>();
                services.AddSingleton<RecordingNotificationPublisher>();
                services.AddSingleton<INotificationPublisher>(sp => sp.GetRequiredService<RecordingNotificationPublisher>());
                services.RemoveAll<IIntegrationEventPublisher>();
                services.AddSingleton<IIntegrationEventPublisher, RecordingIntegrationEventPublisher>();
                if (oauth is not null)
                {
                    services.RemoveAll<ISePayOAuthClient>();
                    services.AddSingleton(oauth);
                }
                if (protector is not null)
                {
                    services.RemoveAll<ITokenProtector>();
                    services.AddSingleton(protector);
                }
                services.RemoveAll<IIdentityStore>();
                services.AddSingleton<IIdentityStore>(store);
                services.RemoveAll<IUnitOfWork>();
                services.AddSingleton<IUnitOfWork>(_ => new InMemoryUnitOfWork());

                // Disable database workers while retaining the host's HTTP services and real endpoint mapping.
                foreach (var worker in services.Where(descriptor =>
                             descriptor.ServiceType == typeof(IHostedService) &&
                             descriptor.ImplementationType?.Namespace?.StartsWith("Pumo.", StringComparison.Ordinal) == true).ToArray())
                {
                    services.Remove(worker);
                }
            });
        });
    }
}
