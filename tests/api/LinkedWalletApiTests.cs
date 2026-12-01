// Purpose: Verify linked wallets reject manual entries, including submissions from stale sessions.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Ledger;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Verifies Ledger workflows and connection behavior covered by LinkedWalletApiTests.</summary>
public sealed class LinkedWalletApiTests : LedgerPlanningApiWorkflowTests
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

        var accountId = await RegisterVerifiedUserAsync(email, "Linked Wallet", password);
        Guid linkedWalletId;
        Guid manualWalletId;
        Guid purposeWalletId;
        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var externalAccount = new LinkedAccount("test-bank-account", "XePay", openingBalance, clock.GetUtcNow());
            linkedWalletId = (await bank.LinkAsync(accountId, "xepay", externalAccount)).Id;
            manualWalletId = (await wallets.CreateWalletAsync(accountId, "Cash", openingBalance)).Id;
            purposeWalletId = (await wallets.CreatePurposeAsync(accountId, "Food")).Id;
        }

        await using var factory = CreateApiFactory();
        using var client = factory.CreateClient();
        await LoginApiClientAsync(client, email, password);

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
        var accountId = await RegisterVerifiedUserAsync(email, "Two Sessions", password);
        Guid walletId;
        Guid purposeWalletId;
        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            walletId = (await wallets.CreateWalletAsync(accountId, "Cash", openingBalance)).Id;
            purposeWalletId = (await wallets.CreatePurposeAsync(accountId, "Food")).Id;
        }

        var externalAccount = new LinkedAccount("bank123", "XePay", openingBalance, clock.GetUtcNow());
        await using var factory = CreateApiFactory(builder =>
        {
            builder.UseSetting("XePay:WebhookKey", new string('a', 64));
            builder.ConfigureTestServices(s => s.AddSingleton<IBankGateway>(new TestBankGateway(externalAccount)));
        });
        using var machineA = factory.CreateClient();
        using var machineB = factory.CreateClient();
        var sessionA = await LoginApiClientAsync(machineA, email, password);
        var sessionB = await LoginApiClientAsync(machineB, email, password);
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
