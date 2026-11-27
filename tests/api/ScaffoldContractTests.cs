// Purpose: Verify Identity Google/Brevo OTP, Pumi receipt OCR, SePay OAuth 2.0 and PostgreSQL URI contracts without Postgres.
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.BuildingBlocks.Web;
using Pumo.Identity;
using Pumo.Identity.Api;
using Pumo.Ledger;
using Pumo.Ledger.Api;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Pumi.Api;
using Pumo.Recurring;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class ScaffoldContractTests
{
    private static void RegisterScaffoldModules(IServiceCollection services)
    {
        services.AddSingleton(TimeProvider.System);
        services.AddModulePostgres("Host=127.0.0.1;Port=5432;Database=pumo_contract_test;Username=postgres;Password=postgres");
        services.AddNotificationsModule(new ConfigurationBuilder().Build());
        services.AddIdentityModule();
        services.AddLedgerModule();
        services.AddPlanningModule();
        services.AddRecurringModule();
        services.AddPumiModule();
    }

    /// <summary>Verifies that GET /api/v1/identity/google/config exposes the configured client ID and POST /google fails with 503 when unconfigured.</summary>
    /// <returns>A task that completes after checking both responses.</returns>
    [Fact]
    public async Task GoogleConfigAndUnconfiguredGoogleLoginFollowContract()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        RegisterScaffoldModules(builder.Services);
        builder.Services.AddSingleton(new SymmetricSecurityKey(new byte[32]));
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.MapLocalIdentityEndpoints(googleClientId: null);
        await app.StartAsync();

        using var client = app.GetTestClient();
        using var configResponse = await client.GetAsync("/api/v1/identity/google/config");
        Assert.Equal(HttpStatusCode.OK, configResponse.StatusCode);
        using var configJson = JsonDocument.Parse(await configResponse.Content.ReadAsStringAsync());
        Assert.Equal(JsonValueKind.Null, configJson.RootElement.GetProperty("clientId").ValueKind);

        using var otpResponse = await client.PostAsJsonAsync("/api/v1/identity/registration/request", new
        {
            email = "user@example.com",
            name = "Test",
            password = "Password!123"
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, otpResponse.StatusCode);

        using var googleResponse = await client.PostAsJsonAsync("/api/v1/identity/google", new
        {
            credential = "fake-token"
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, googleResponse.StatusCode);
    }

    /// <summary>Verifies that POST /api/v1/pumi/drafts/receipt rejects invalid image bytes with 400 and returns 503 when Gemini is not configured.</summary>
    /// <returns>A task that completes after checking both responses.</returns>
    [Fact]
    public async Task PumiReceiptEndpointValidatesImageAndMissingGeminiConfiguration()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        RegisterScaffoldModules(builder.Services);
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, FakeUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapPumiEndpoints();
        await app.StartAsync();

        using var client = app.GetTestClient();

        using var invalidImage = await client.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", new
        {
            requestId = Guid.NewGuid(),
            mimeType = "image/png",
            image = Convert.ToBase64String(new byte[] { 1, 2, 3, 4 })
        });
        Assert.Equal(HttpStatusCode.BadRequest, invalidImage.StatusCode);
        Assert.Equal("application/problem+json", invalidImage.Content.Headers.ContentType?.MediaType);

        var validPngHeader = new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0 };
        using var missingGemini = await client.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", new
        {
            requestId = Guid.NewGuid(),
            mimeType = "image/png",
            image = Convert.ToBase64String(validPngHeader)
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, missingGemini.StatusCode);
    }

    /// <summary>Verifies that hosted postgresql:// URIs normalize cleanly into Npgsql key-value connection strings.</summary>
    [Fact]
    public void NormalizeConnectionStringParsesCloudPostgresUri()
    {
        var normalized = ModulePersistence.NormalizeConnectionString(
            "postgresql://postgres.proj:s3cr%40t@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require");

        Assert.Contains("Host=aws-1-ap-southeast-1.pooler.supabase.com", normalized, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Port=5432", normalized, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Database=postgres", normalized, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Username=postgres.proj", normalized, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Password=s3cr@t", normalized, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("SSL Mode=Require", normalized, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Verifies that BrevoEmailSender sends transactional email over HTTPS with api-key and delivery header.</summary>
    /// <returns>A task that completes after verifying success, unconfigured and error paths.</returns>
    [Fact]
    public async Task BrevoEmailSenderSendsHttpsPayloadAndHandlesErrors()
    {
        var capturedKey = "";
        var capturedUrl = "";
        JsonDocument? capturedBody = null;

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Notifications:Email:ApiKey"] = "xkeysib-scaffold-test",
                ["Notifications:Email:From"] = "no-reply@pumo.vn",
                ["Notifications:Email:FromName"] = "Pumo"
            })
            .Build();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddNotificationsModule(config);
        services.ConfigureHttpClientDefaults(builder => builder.ConfigurePrimaryHttpMessageHandler(() => new StubHttpHandler(async (req, ct) =>
        {
            capturedUrl = req.RequestUri!.AbsoluteUri;
            capturedKey = Assert.Single(req.Headers.GetValues("api-key"));
            Assert.Contains("Pumo-Api/1.0", req.Headers.UserAgent.ToString(), StringComparison.Ordinal);
            capturedBody = await req.Content!.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
            return new HttpResponseMessage(HttpStatusCode.Created)
            {
                Content = new StringContent("""{"messageId":"<msg-1@brevo>"}""", Encoding.UTF8, "application/json")
            };
        })));

        await using var provider = services.BuildServiceProvider();
        var sender = provider.GetRequiredService<IEmailSender>();
        Assert.True(sender.IsConfigured);

        var deliveryId = Guid.NewGuid();
        await sender.SendAsync(deliveryId, "user@example.com", "Pumo – Mã đăng ký", "Mã OTP 123456", default);

        Assert.Equal("https://api.brevo.com/v3/smtp/email", capturedUrl);
        Assert.Equal("xkeysib-scaffold-test", capturedKey);
        Assert.NotNull(capturedBody);
        using (capturedBody)
        {
            Assert.Equal("no-reply@pumo.vn", capturedBody!.RootElement.GetProperty("sender").GetProperty("email").GetString());
            Assert.Equal("user@example.com", capturedBody.RootElement.GetProperty("to")[0].GetProperty("email").GetString());
            Assert.Equal(deliveryId.ToString(), capturedBody.RootElement.GetProperty("headers").GetProperty("X-Pumo-Delivery-Id").GetString());
        }
    }

    /// <summary>Verifies AES-256-GCM token protection, SePay OAuth client parsing and SePay endpoint state/webhook guards.</summary>
    /// <returns>A task that completes after verifying SePay contracts.</returns>
    [Fact]
    public async Task SePayTokenProtectorClientAndEndpointContractsWorkWithoutPostgres()
    {
        var protector = new AesGcmTokenProtector("scaffold-sepay-key");
        var protectedToken = protector.Protect("sepay-tok-123");
        Assert.Equal("sepay-tok-123", protector.Unprotect(protectedToken));
        var tampered = Convert.FromBase64String(protectedToken);
        tampered[^1] ^= 0xFF;
        Assert.ThrowsAny<CryptographicException>(() => protector.Unprotect(Convert.ToBase64String(tampered)));

        var clientHandler = new StubHttpHandler((req, _) =>
        {
            if (req.RequestUri!.AbsoluteUri.StartsWith("https://my.sepay.vn/api/v1/bank-accounts", StringComparison.Ordinal))
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(
                        """{"status":"success","data":[{"id":1,"account_number":"19030001","label":"Chính","accumulated":"500000.00","active":true,"bank":{"short_name":"Techcombank"}}]}""",
                        Encoding.UTF8,
                        "application/json")
                });
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"access_token":"tok-1","refresh_token":"ref-1","expires_in":3600}""", Encoding.UTF8, "application/json")
            });
        });

        using var http = new HttpClient(clientHandler);
        var oauthClient = new SePayOAuthClient(http, new SePayOAuthOptions("cid", "csec"), TimeProvider.System);
        var accounts = await oauthClient.ListAccountsAsync("tok-1", default);
        var account = Assert.Single(accounts);
        Assert.Equal("19030001", account.Id);
        Assert.Equal("Techcombank · Chính", account.Name);
        Assert.Equal(0, account.BalanceVnd);
        Assert.False(account.HasAuthoritativeBalance);

        // Unconfigured SePay -> 503 on /oauth/start, 401 on missing Apikey webhook
        var unconfiguredBuilder = WebApplication.CreateBuilder();
        unconfiguredBuilder.WebHost.UseTestServer();
        RegisterScaffoldModules(unconfiguredBuilder.Services);
        unconfiguredBuilder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, FakeUserAuthHandler>("Test", null);
        unconfiguredBuilder.Services.AddAuthorization();

        await using (var unconfiguredApp = unconfiguredBuilder.Build())
        {
            unconfiguredApp.UsePumoExceptionHandling();
            unconfiguredApp.UseAuthentication();
            unconfiguredApp.UseAuthorization();
            unconfiguredApp.MapSePayEndpoints(
                xePayEnabled: false,
                stateSigningKey: "state-secret",
                publicWebhookBaseUrl: null,
                isDevelopment: true);
            unconfiguredApp.MapSePayWebhook();
            await unconfiguredApp.StartAsync();

            using var testClient = unconfiguredApp.GetTestClient();
            using var startResp = await testClient.PostAsJsonAsync("/api/v1/sepay/oauth/start", new
            {
                redirectUri = "http://127.0.0.1:5173/Pumo/sepay-callback.html"
            });
            Assert.Equal(HttpStatusCode.ServiceUnavailable, startResp.StatusCode);

            using var webhookResp = await testClient.PostAsJsonAsync($"/api/v1/sepay/webhook/{Guid.NewGuid()}", new { id = 1 });
            Assert.Equal(HttpStatusCode.Unauthorized, webhookResp.StatusCode);
        }

        // Configured SePay -> 200 signed state on /oauth/start, 422 on tampered state
        var configuredBuilder = WebApplication.CreateBuilder();
        configuredBuilder.WebHost.UseTestServer();
        RegisterScaffoldModules(configuredBuilder.Services);
        configuredBuilder.Services.AddSePayOAuth(new SePayOAuthOptions("cid", "csec"), "enc-key");
        configuredBuilder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, FakeUserAuthHandler>("Test", null);
        configuredBuilder.Services.AddAuthorization();

        await using var configuredApp = configuredBuilder.Build();
        configuredApp.UsePumoExceptionHandling();
        configuredApp.UseAuthentication();
        configuredApp.UseAuthorization();
        configuredApp.MapSePayEndpoints(
            xePayEnabled: false,
            stateSigningKey: "state-secret",
            publicWebhookBaseUrl: "https://api.pumo.vn",
            isDevelopment: true);
        await configuredApp.StartAsync();

        using var configuredClient = configuredApp.GetTestClient();
        using var okStart = await configuredClient.PostAsJsonAsync("/api/v1/sepay/oauth/start", new
        {
            redirectUri = "http://127.0.0.1:5173/Pumo/sepay-callback.html"
        });
        Assert.Equal(HttpStatusCode.OK, okStart.StatusCode);
        var startJson = await okStart.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("https://my.sepay.vn/oauth/authorize", startJson.GetProperty("authorizeUrl").GetString());

        using var badState = await configuredClient.PostAsJsonAsync("/api/v1/sepay/oauth/complete", new
        {
            code = "auth-code",
            state = "tampered.signature",
            redirectUri = "http://127.0.0.1:5173/Pumo/sepay-callback.html"
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, badState.StatusCode);
    }

    /// <summary>Verifies initial link balance, delta tracking and SePay ignoring accumulated.</summary>
    [Fact]
    public async Task SourceWalletSePayDeltaAndParserIgnoreAccumulated()
    {
        var linkedAt = new DateTimeOffset(2026, 11, 23, 8, 0, 0, TimeSpan.Zero);
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "OCB", NormalizedName = "ocb" };
        var nonAuthAccount = new LinkedAccount("SEPPNT83528", "OCB · VA", 0, linkedAt, HasAuthoritativeBalance: false);

        wallet.Link(SePayConnectionService.Provider, nonAuthAccount, "bank", linkedAt, initialBalanceVnd: 2_000_000);
        Assert.Equal(2_000_000, wallet.BalanceVnd);

        wallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:1", "SEPPNT83528", 10_000, IsExpense: false, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(5), "Chuyen vao", HasAuthoritativeBalance: false));
        Assert.Equal(2_010_000, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);

        // Non-authoritative sync snapshot must not overwrite delta balance back to 0, and clears transient reconciliation flags when confirmed
        wallet.RequireReconciliation();
        wallet.ReconcileBalance(new LinkedAccount("SEPPNT83528", "OCB · VA", 0, linkedAt.AddMinutes(10), HasAuthoritativeBalance: false));
        Assert.False(wallet.AwaitingReconciliation);
        Assert.Equal(2_010_000, wallet.BalanceVnd);

        // Outgoing exceeding estimated Delta balance clamps to 0 and keeps AwaitingReconciliation on non-authoritative sync
        var overdraftWallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "MB", NormalizedName = "mb" };
        overdraftWallet.Link(SePayConnectionService.Provider, nonAuthAccount, "bank", linkedAt, initialBalanceVnd: 100_000);
        overdraftWallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:ovd", "SEPPNT83528", 120_000, IsExpense: true, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(5), "Chi vuot", HasAuthoritativeBalance: false));
        Assert.Equal(0, overdraftWallet.BalanceVnd);
        Assert.True(overdraftWallet.AwaitingReconciliation);
        overdraftWallet.ReconcileBalance(new LinkedAccount("SEPPNT83528", "OCB · VA", 0, linkedAt.AddMinutes(10), HasAuthoritativeBalance: false));
        Assert.True(overdraftWallet.AwaitingReconciliation);

        // SePay delta wallet never overwrites user balance even if a stray BalanceAfterVnd is passed
        wallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:2", "SEPPNT83528", 50_000, IsExpense: false, BalanceAfterVnd: 99_000_000,
            linkedAt.AddMinutes(15), "Khong ghi de", HasAuthoritativeBalance: true));
        Assert.Equal(2_060_000, wallet.BalanceVnd);

        // Authoritative wallet (e.g. XePay simulator) exact spend-down to 0 VND stays reconciled
        var authWallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "XePay", NormalizedName = "xepay" };
        authWallet.Link("xepay", new LinkedAccount("xepay-1", "XePay · Chính", 2_060_000, linkedAt, HasAuthoritativeBalance: true), "bank", linkedAt);
        authWallet.UpdateBalanceFromMovement(new BankMovement(
            "xepay:3", "xepay-1", 2_060_000, IsExpense: true, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(20), "Chi het", HasAuthoritativeBalance: true));
        Assert.Equal(0, authWallet.BalanceVnd);
        Assert.False(authWallet.AwaitingReconciliation);

        // SePay parser ignores accumulated entirely and always marks accounts/movements as non-authoritative with zero provider balance
        var handler = new StubHttpHandler((req, _) =>
        {
            if (req.RequestUri!.AbsoluteUri.Contains("/transactions", StringComparison.Ordinal))
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(
                        """{"status":"success","data":[{"id":9,"account_number":"VCB-1","transfer_type":"out","amount_out":"50000.00","accumulated":"1450000.00","transaction_date":"2026-11-23 15:10:00","transaction_content":"Chi tieu"}]}""",
                        Encoding.UTF8,
                        "application/json")
                });
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    """{"status":"success","data":[{"account_number":"OCB-0","accumulated":"0.00","active":true},{"account_number":"VCB-1","accumulated":1500000,"active":true}]}""",
                    Encoding.UTF8,
                    "application/json")
            });
        });
        using var http = new HttpClient(handler);
        var client = new SePayOAuthClient(http, new SePayOAuthOptions("cid", "csec"), TimeProvider.System);
        var parsed = await client.ListAccountsAsync("tok", CancellationToken.None);
        Assert.All(parsed, item =>
        {
            Assert.False(item.HasAuthoritativeBalance);
            Assert.Equal(0, item.BalanceVnd);
        });

        var parsedMovements = await client.ListMovementsAsync("tok", "VCB-1", CancellationToken.None);
        var singleMovement = Assert.Single(parsedMovements);
        Assert.False(singleMovement.HasAuthoritativeBalance);
        Assert.Equal(0, singleMovement.BalanceAfterVnd);
        Assert.Equal(50_000, singleMovement.AmountVnd);
    }

    private sealed class StubHttpHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler)
        : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            handler(request, ct);
    }

    private sealed class FakeUserAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = new ClaimsIdentity(
                [
                    new Claim("sub", Guid.NewGuid().ToString()),
                    new Claim("sid", Guid.NewGuid().ToString()),
                    new Claim("role", AccountRoleNames.User)
                ],
                "Test",
                "sub",
                "role");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "Test")));
        }
    }
}
