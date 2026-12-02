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
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Exercises SePay redirect validation through the real Production API composition root.</summary>
public sealed class SePayRedirectAllowlistHostTests
{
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

    private static WebApplicationFactory<Program> CreateFactory(SessionSummary session)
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
            builder.ConfigureTestServices(services =>
            {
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
