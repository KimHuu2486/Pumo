// Purpose: Verify linked wallets reject manual entries, including submissions from stale sessions.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Pumo.Ledger;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Verifies Ledger workflows and connection behavior covered by LinkedWalletApiTests.</summary>
public sealed class LinkedWalletApiTests : PostgresWorkflowTests
{
    /// <summary>Verifies manual transaction on linked wallet is rejected without changing ledger.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task ManualTransactionOnLinkedWalletIsRejectedWithoutChangingLedger()
    {
        const string email = "linked-wallet@example.com";
        const string password = "PumoTest!2026";
        const string transactions = "/api/v1/ledger/transactions";
        const string sourceWallets = "/api/v1/ledger/source-wallets";
        const long openingBalance = 50_000;

        Guid linkedWalletId;
        Guid manualWalletId;
        Guid purposeWalletId;
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var code = await verification.RequestCodeAsync(email, "Linked Wallet", password, false, default);
            var account = await verification.ConfirmCodeAsync(email, code!.Code, null, false, default);
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var externalAccount = new LinkedAccount("test-bank-account", "XePay", openingBalance, clock.GetUtcNow());
            linkedWalletId = (await bank.LinkAsync(account.Id, "xepay", externalAccount)).Id;
            manualWalletId = (await wallets.CreateWalletAsync(account.Id, "Cash", openingBalance)).Id;
            purposeWalletId = (await wallets.CreatePurposeAsync(account.Id, "Food")).Id;
        }

        await using var factory = CreateFactory();
        using var client = factory.CreateClient();
        await LoginAsync(client, email, password);

        var transaction = new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = linkedWalletId,
            purposeWalletId,
            isExpense = true,
            amountVnd = 10_000,
            occurredAt = clock.GetUtcNow().AddMinutes(-1)
        };
        using var rejected = await client.PostAsJsonAsync(transactions, transaction);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        var problem = await rejected.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Chọn ví nguồn thủ công của bạn.", problem.GetProperty("detail").GetString());

        var entries = await client.GetFromJsonAsync<EntrySummary[]>(transactions);
        Assert.Empty(entries!);
        var sources = await client.GetFromJsonAsync<WalletSummary[]>(sourceWallets);
        var linkedWallet = Assert.Single(sources!, wallet => wallet.Id == linkedWalletId);
        Assert.Equal("xepay", linkedWallet.Provider);
        Assert.Equal(openingBalance, linkedWallet.BalanceVnd);

        using var accepted = await client.PostAsJsonAsync(transactions, transaction with
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = manualWalletId
        });
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
    }

    /// <summary>Verifies second session with stale wallet state cannot write after linking.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [PostgresFact]
    public async Task SecondSessionWithStaleWalletStateCannotWriteAfterLinking()
    {
        const string email = "two-sessions@example.com";
        const string password = "PumoTest!2026";
        const string transactions = "/api/v1/ledger/transactions";
        const string sourceWallets = "/api/v1/ledger/source-wallets";
        const long openingBalance = 50_000;
        Guid walletId;
        Guid purposeWalletId;
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var code = await verification.RequestCodeAsync(email, "Two Sessions", password, false, default);
            var account = await verification.ConfirmCodeAsync(email, code!.Code, null, false, default);
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            walletId = (await wallets.CreateWalletAsync(account.Id, "Cash", openingBalance)).Id;
            purposeWalletId = (await wallets.CreatePurposeAsync(account.Id, "Food")).Id;
        }

        var externalAccount = new LinkedAccount("bank123", "XePay", openingBalance, clock.GetUtcNow());
        await using var factory = CreateFactory(externalAccount);
        using var machineA = factory.CreateClient();
        using var machineB = factory.CreateClient();
        var sessionA = await LoginAsync(machineA, email, password);
        var sessionB = await LoginAsync(machineB, email, password);
        Assert.NotEqual(sessionA, sessionB);

        var staleWallet = Assert.Single((await machineB.GetFromJsonAsync<WalletSummary[]>(sourceWallets))!);
        Assert.Equal(walletId, staleWallet.Id);
        Assert.Null(staleWallet.Provider);

        using var linkResponse = await machineA.PostAsJsonAsync("/api/v1/xepay/links", new
        {
            accountId = externalAccount.Id,
            existingWalletId = walletId,
            expectedManualBalanceVnd = openingBalance,
            expectedProviderBalanceVnd = openingBalance
        });
        Assert.Equal(HttpStatusCode.OK, linkResponse.StatusCode);
        var linkedWallet = Assert.IsType<WalletSummary>(await linkResponse.Content.ReadFromJsonAsync<WalletSummary>());
        Assert.Equal(walletId, linkedWallet.Id);
        Assert.Equal("xepay", linkedWallet.Provider);

        using var rejected = await machineB.PostAsJsonAsync(transactions, new
        {
            requestId = Guid.NewGuid(),
            sourceWalletId = staleWallet.Id,
            purposeWalletId,
            isExpense = true,
            amountVnd = 10_000,
            occurredAt = clock.GetUtcNow().AddMinutes(-1)
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        var problem = await rejected.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Chọn ví nguồn thủ công của bạn.", problem.GetProperty("detail").GetString());

        var entries = await machineB.GetFromJsonAsync<EntrySummary[]>(transactions);
        Assert.Empty(entries!);
        var refreshed = Assert.Single((await machineB.GetFromJsonAsync<WalletSummary[]>(sourceWallets))!);
        Assert.Equal("xepay", refreshed.Provider);
        Assert.Equal(openingBalance, refreshed.BalanceVnd);
    }

    private WebApplicationFactory<Program> CreateFactory(LinkedAccount? externalAccount = null) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("ConnectionStrings:Pumo", testConnection);
            builder.UseSetting("Identity:SigningKey", new string('z', 32));
            builder.UseSetting("Logging:LogLevel:Default", "Warning");
            if (externalAccount is not null)
            {
                builder.UseSetting("XePay:WebhookKey", new string('a', 64));
                builder.ConfigureTestServices(services => services.AddSingleton<IBankGateway>(new TestBankGateway(externalAccount)));
            }
        });

    private static async Task<string> LoginAsync(HttpClient client, string email, string password)
    {
        using var login = await client.PostAsJsonAsync("/api/v1/identity/login", new { email, password });
        login.EnsureSuccessStatusCode();
        var response = await login.Content.ReadFromJsonAsync<JsonElement>();
        var token = response.GetProperty("accessToken").GetString()!;
        client.DefaultRequestHeaders.Authorization = new("Bearer", token);
        return token;
    }

    private sealed class TestBankGateway(LinkedAccount account) : IBankGateway
    {
        public Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<LinkedAccount>>([account]);

        public Task<LinkedAccount> ReadAccountAsync(string id, CancellationToken ct)
        {
            Assert.Equal(account.Id, id);
            return Task.FromResult(account);
        }

        public Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<BankMovement>>([]);
    }
}
