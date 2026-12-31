// Purpose: Verify SePay OAuth clients, per-user connections, token protection, webhook authentication and bank balance handling.
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Web;
using Pumo.Ledger;
using Pumo.Ledger.Api;
using Pumo.Notifications;
using Pumo.Recurring;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Verifies Ledger workflows and connection behavior covered by SePayOAuthTests.</summary>
public sealed class SePayOAuthTests
{
    /// <summary>Only a complete update of the registered bank hooks can authorize a local key change.</summary>
    [Theory]
    [InlineData("701,702", false, true)]
    [InlineData("701,702", true, false)]
    [InlineData("701,703", false, false)]
    public async Task RotationRequiresEveryRegisteredBank(string ids, bool rejectSecond, bool success)
    {
        const string url = "https://api.pumo.vn/webhook";
        var patched = new List<string>();
        using var http = new HttpClient(new StubHttpHandler(async (request, ct) =>
        {
            if (request.Method == HttpMethod.Get)
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = JsonContent.Create(new { data = new[] {
                        new { id = 701, webhook_url = url, bank_account_id = 19 },
                        new { id = 702, webhook_url = url, bank_account_id = 25 }
                    } })
                };
            Assert.Equal(HttpMethod.Patch, request.Method);
            var id = request.RequestUri!.Segments.Last();
            patched.Add(id);
            var body = await request.Content!.ReadFromJsonAsync<JsonElement>(ct);
            Assert.Equal(id == "701" ? 19 : 25, body.GetProperty("bank_account_id").GetInt32());
            return new HttpResponseMessage(rejectSecond && id == "702" ? HttpStatusCode.BadGateway : HttpStatusCode.OK);
        }));
        var client = new SePayOAuthClient(http, new SePayOAuthOptions("client", "secret"), new FakeTimeProvider(DateTimeOffset.UtcNow));
        var result = await client.EnsureWebhookAsync("token", url, "new-key", default, ids);
        Assert.Equal(success ? ids : null, result);
        if (ids == "701,702") Assert.Equal(["701", "702"], patched);
        else Assert.Empty(patched);
    }

    /// <summary>A reconnect between token lookup and snapshot must not send the old token to SePay.</summary>
    [Fact]
    public async Task RotationRejectsReconnectionBeforeSnapshot()
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        using var uow = new InMemoryUnitOfWork();
        var oauth = new FakeSePayOAuthClient();
        var protector = new AesGcmTokenProtector("rotate-key");
        var service = new SePayConnectionService(uow, store, clock, protector, oauth);
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        var connection = Assert.Single(store.Connections);
        var oldSecret = connection.WebhookSecret;
        oauth.WebhookCalls.Clear();
        var reads = 0;
        store.BeforeConnectionRead = () =>
        {
            if (++reads == 3) connection.ProtectedAccessToken = protector.Protect("replacement");
        };
        var error = await Assert.ThrowsAsync<LedgerRuleException>(() =>
            service.RotateWebhookSecretAsync(owner, "https://api.pumo.vn", false));
        Assert.Equal(409, error.StatusCode);
        Assert.Empty(oauth.WebhookCalls);
        Assert.Equal(oldSecret, connection.WebhookSecret);
    }

    /// <summary>Rotates only the secret and registration metadata through the authenticated, bodyless endpoint.</summary>
    [Fact]
    public async Task RotateWebhookSecretPreservesOAuthAndLinkedWallets()
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var oauth = new FakeSePayOAuthClient();
        await using var app = await CreateSePayTestServerAsync(clock, store, new AesGcmTokenProtector("rotate-key"),
            oauth, xePayEnabled: true, publicWebhookBaseUrl: "https://api.pumo.vn/");
        using var scope = app.Services.CreateScope();
        var service = scope.ServiceProvider.GetRequiredService<SePayConnectionService>();
        var uow = Assert.IsType<InMemoryUnitOfWork>(scope.ServiceProvider.GetRequiredService<IUnitOfWork>());
        var before = await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", true);
        var connection = Assert.Single(store.Connections);
        var oldSecret = connection.WebhookSecret;
        var tokens = (connection.ProtectedAccessToken, connection.ProtectedRefreshToken, connection.AccessTokenExpiresAt);
        foreach (var id in new[] { "active", "pending" })
        {
            var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = id, NormalizedName = id.ToUpperInvariant() };
            wallet.Link("sepay", new LinkedAccount(id, id, 0, clock.GetUtcNow(), false), "bank", clock.GetUtcNow(), 100_000);
            if (id == "pending") wallet.RequireReconciliation();
            store.Wallets.Add(wallet);
        }
        var wallets = JsonSerializer.Serialize(store.Wallets);
        clock.Advance(TimeSpan.FromMinutes(30));
        oauth.WebhookCalls.Clear();
        oauth.WebhookHook = (_, _, _, _) =>
        {
            Assert.False(uow.InTransaction);
            Assert.Equal(oldSecret, connection.WebhookSecret);
            return Task.FromResult<string?>("wh-rotated");
        };

        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Test-User", owner.ToString());
        using var response = await client.PostAsync("/api/v1/sepay/webhook-secret/rotate", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.Equal(before, JsonSerializer.Deserialize<SePayConnectionStatus>(body, JsonSerializerOptions.Web));
        Assert.DoesNotContain(oldSecret, body);
        Assert.DoesNotContain(connection.WebhookSecret, body);
        Assert.Matches("^[0-9a-f]{64}$", connection.WebhookSecret);
        Assert.False(await service.VerifyWebhookSecretAsync(owner, oldSecret));
        Assert.True(await service.VerifyWebhookSecretAsync(owner, connection.WebhookSecret));
        Assert.Equal(("access-initial", $"https://api.pumo.vn/api/v1/sepay/webhook/{owner}", connection.WebhookSecret),
            Assert.Single(oauth.WebhookCalls));
        Assert.Equal("wh-rotated", connection.RemoteWebhookId);
        Assert.Equal(clock.GetUtcNow(), connection.UpdatedAt);
        Assert.Equal(tokens, (connection.ProtectedAccessToken, connection.ProtectedRefreshToken, connection.AccessTokenExpiresAt));
        Assert.Equal(0, oauth.RefreshCalls);
        Assert.Empty(oauth.DeletedWebhooks);
        Assert.Equal(wallets, JsonSerializer.Serialize(store.Wallets));
    }

    /// <summary>Uses the refreshed access token and post-refresh snapshot when rotating an expired connection.</summary>
    [Fact]
    public async Task RotateWebhookSecretRefreshesExpiredAccessToken()
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        using var uow = new InMemoryUnitOfWork();
        var oauth = new FakeSePayOAuthClient();
        var protector = new AesGcmTokenProtector("rotate-key");
        var service = new SePayConnectionService(uow, store, clock, protector, oauth);
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        var connection = Assert.Single(store.Connections);
        var oldSecret = connection.WebhookSecret;
        clock.Advance(TimeSpan.FromMinutes(61));
        oauth.WebhookCalls.Clear();

        var status = await service.RotateWebhookSecretAsync(owner, "https://api.pumo.vn", false);

        Assert.True(status.WebhookRegistered);
        Assert.Equal(1, oauth.RefreshCalls);
        Assert.Equal("refreshed-from-refresh-initial", protector.Unprotect(connection.ProtectedAccessToken));
        Assert.Equal("refresh-initial-v2", protector.Unprotect(connection.ProtectedRefreshToken!));
        Assert.NotEqual(oldSecret, connection.WebhookSecret);
        Assert.Equal(("refreshed-from-refresh-initial", $"https://api.pumo.vn/api/v1/sepay/webhook/{owner}", connection.WebhookSecret),
            Assert.Single(oauth.WebhookCalls));
    }

    /// <summary>Restores the old key on ambiguous failures and leaves a missing registration eligible for healing.</summary>
    [Theory]
    [InlineData("null", "wh-restored")]
    [InlineData("http", null)]
    [InlineData("json", "wh-restored")]
    [InlineData("timeout", null)]
    public async Task FailedWebhookRotationReassertsOldSecret(string failure, string? restoredId)
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        using var uow = new InMemoryUnitOfWork();
        var oauth = new FakeSePayOAuthClient();
        var service = new SePayConnectionService(uow, store, clock, new AesGcmTokenProtector("rotate-key"), oauth);
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        var connection = Assert.Single(store.Connections);
        var oldSecret = connection.WebhookSecret;
        oauth.WebhookCalls.Clear();
        oauth.WebhookHook = (_, _, key, _) =>
        {
            Assert.False(uow.InTransaction);
            if (key == oldSecret)
                return failure == "http" ? throw new HttpRequestException() : Task.FromResult(restoredId);
            return failure switch
            {
                "http" => throw new HttpRequestException(),
                "json" => throw new JsonException(),
                "timeout" => throw new TaskCanceledException(),
                _ => Task.FromResult<string?>(null)
            };
        };

        var error = await Assert.ThrowsAsync<LedgerRuleException>(() =>
            service.RotateWebhookSecretAsync(owner, "https://api.pumo.vn", false));
        Assert.Equal(502, error.StatusCode);
        Assert.Contains(restoredId is null ? "Chưa xác nhận" : "Khóa cũ vẫn được giữ nguyên", error.Message);
        Assert.Equal(2, oauth.WebhookCalls.Count);
        Assert.NotEqual(oldSecret, oauth.WebhookCalls[0].Secret);
        Assert.Equal(oldSecret, oauth.WebhookCalls[1].Secret);
        Assert.True(await service.VerifyWebhookSecretAsync(owner, oldSecret));
        Assert.False(await service.VerifyWebhookSecretAsync(owner, oauth.WebhookCalls[0].Secret));
        Assert.Equal(restoredId, connection.RemoteWebhookId);
        if (restoredId is null)
        {
            oauth.WebhookHook = null;
            Assert.True(await service.EnsureWebhookRegisteredAsync(owner, "https://api.pumo.vn"));
            Assert.Equal(oldSecret, oauth.WebhookCalls.Last().Secret);
        }
    }

    /// <summary>Stops before SePay is called, but finishes with matching keys once SePay may hold the new one.</summary>
    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task WebhookRotationCancellationKeepsKeysInSync(bool cancelDuringRemoteCall, bool failRegistration)
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        using var uow = new InMemoryUnitOfWork();
        var oauth = new FakeSePayOAuthClient();
        var service = new SePayConnectionService(uow, store, clock, new AesGcmTokenProtector("rotate-key"), oauth);
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        var connection = Assert.Single(store.Connections);
        var oldSecret = connection.WebhookSecret;
        using var cancellation = new CancellationTokenSource();
        oauth.WebhookCalls.Clear();
        oauth.WebhookHook = (_, _, key, ct) =>
        {
            cancellation.Cancel();
            ct.ThrowIfCancellationRequested();
            return Task.FromResult<string?>(failRegistration && key != oldSecret ? null : "wh-kept");
        };
        if (!cancelDuringRemoteCall) cancellation.Cancel();

        var rotation = service.RotateWebhookSecretAsync(owner, "https://api.pumo.vn", false, cancellation.Token);

        if (!cancelDuringRemoteCall)
        {
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => rotation);
            Assert.Empty(oauth.WebhookCalls);
            Assert.Equal(oldSecret, connection.WebhookSecret);
            return;
        }

        if (failRegistration)
            Assert.Equal(502, (await Assert.ThrowsAsync<LedgerRuleException>(() => rotation)).StatusCode);
        else
            await rotation;
        Assert.Equal(failRegistration, connection.WebhookSecret == oldSecret);
        Assert.Equal(oauth.WebhookCalls.Last().Secret, connection.WebhookSecret);
        Assert.Equal("wh-kept", connection.RemoteWebhookId);
    }

    /// <summary>Rejects rotation without configuration, a connection or an HTTPS callback before contacting SePay.</summary>
    [Fact]
    public async Task WebhookRotationRequiresConfiguredConnectionAndHttps()
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        using var uow = new InMemoryUnitOfWork();
        var oauth = new FakeSePayOAuthClient();
        var unconfigured = new SePayConnectionService(uow, store, clock);
        var unavailable = await Assert.ThrowsAsync<LedgerRuleException>(() =>
            unconfigured.RotateWebhookSecretAsync(owner, "https://api.pumo.vn", false));
        Assert.Equal(503, unavailable.StatusCode);
        var service = new SePayConnectionService(uow, store, clock, new AesGcmTokenProtector("rotate-key"), oauth);
        var missing = await Assert.ThrowsAsync<LedgerRuleException>(() =>
            service.RotateWebhookSecretAsync(owner, "https://api.pumo.vn", false));
        Assert.Equal(409, missing.StatusCode);
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", null, false);
        var insecure = await Assert.ThrowsAsync<LedgerRuleException>(() =>
            service.RotateWebhookSecretAsync(owner, "http://api.pumo.vn", false));
        Assert.Equal(409, insecure.StatusCode);
        Assert.Empty(oauth.WebhookCalls);
    }

    /// <summary>Repairs the winning OAuth key or removes the raced registration when disconnect wins.</summary>
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task WebhookRotationDoesNotOverwriteConcurrentConnectionChanges(bool disconnect, bool failRegistration)
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        using var uow = new InMemoryUnitOfWork();
        var oauth = new FakeSePayOAuthClient();
        var service = new SePayConnectionService(uow, store, clock, new AesGcmTokenProtector("rotate-key"), oauth);
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        oauth.WebhookCalls.Clear();
        oauth.WebhookHook = async (_, _, _, ct) =>
        {
            Assert.False(uow.InTransaction);
            if (oauth.WebhookCalls.Count > 1) return "wh-winner";
            if (disconnect)
                await service.DisconnectAsync(owner, ct);
            else
                await service.CompleteOAuthAsync(owner, "winner", "https://app.pumo.vn/callback", "https://api.pumo.vn", false, ct);
            return failRegistration ? null : "wh-loser";
        };

        var error = await Assert.ThrowsAsync<LedgerRuleException>(() =>
            service.RotateWebhookSecretAsync(owner, "https://api.pumo.vn", false));
        Assert.Equal(409, error.StatusCode);
        if (disconnect)
        {
            Assert.Empty(store.Connections);
            Assert.Contains(("access-initial", "wh-loser"), oauth.DeletedWebhooks);
        }
        else
        {
            var winner = Assert.Single(store.Connections);
            Assert.Equal("wh-winner", winner.RemoteWebhookId);
            Assert.Equal(3, oauth.WebhookCalls.Count);
            Assert.Equal(oauth.WebhookCalls[1].Secret, winner.WebhookSecret);
            Assert.Equal(winner.WebhookSecret, oauth.WebhookCalls.Last().Secret);
            Assert.Equal("access-winner", oauth.WebhookCalls.Last().Token);
        }
    }

    /// <summary>Repairs remote secrets for both orders of overlapping OAuth completion and forced webhook refresh.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ConcurrentOAuthAndForcedWebhookRefreshKeepRemoteSecretConsistent(bool oauthFirst)
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var protector = new AesGcmTokenProtector("race-key");
        using var uow = new InMemoryUnitOfWork();
        var oauth = new FakeSePayOAuthClient();
        var service = new SePayConnectionService(uow, store, clock, protector, oauth);
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        oauth.WebhookCalls.Clear();
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        oauth.WebhookHook = async (_, _, _, ct) =>
        {
            Assert.False(uow.InTransaction);
            if (Interlocked.Increment(ref calls) == 1)
            {
                entered.SetResult();
                await release.Task.WaitAsync(ct);
            }
            return "wh-99";
        };
        clock.Advance(TimeSpan.FromSeconds(1));
        Task first = oauthFirst
            ? service.CompleteOAuthAsync(owner, "new", "https://app.pumo.vn/callback", "https://api.pumo.vn", false)
            : service.EnsureWebhookRegisteredAsync(owner, "https://api.pumo.vn", forceRefresh: true);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        clock.Advance(TimeSpan.FromSeconds(1));
        if (oauthFirst)
            await service.EnsureWebhookRegisteredAsync(owner, "https://api.pumo.vn", forceRefresh: true);
        else
            await service.CompleteOAuthAsync(owner, "new", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        release.SetResult();
        await first.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(3, oauth.WebhookCalls.Count);
        Assert.Equal(Assert.Single(store.Connections).WebhookSecret, oauth.WebhookCalls.Last().Secret);
        Assert.Equal("access-new", protector.Unprotect(store.Connections[0].ProtectedAccessToken));
        if (!oauthFirst) Assert.False(await (Task<bool>)first);
    }

    /// <summary>Re-asserts the remote webhook when a concurrent OAuth completion rotates the secret within the same timestamp.</summary>
    [Fact]
    public async Task CompleteOAuthAsync_SameUpdatedAtWithDifferentSecret_ReassertsRemoteWebhook()
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var protector = new AesGcmTokenProtector("same-ts-race-key");
        using var uow = new InMemoryUnitOfWork();
        var oauth = new FakeSePayOAuthClient();
        var service = new SePayConnectionService(uow, store, clock, protector, oauth);
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        oauth.WebhookCalls.Clear();
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        oauth.WebhookHook = async (_, _, _, ct) =>
        {
            Assert.False(uow.InTransaction);
            if (Interlocked.Increment(ref calls) == 1)
            {
                entered.SetResult();
                await release.Task.WaitAsync(ct);
            }
            return "wh-same-ts";
        };
        // Keep clock frozen so both overlapping completions observe identical UpdatedAt while WebhookSecret differs.
        var first = service.CompleteOAuthAsync(owner, "first", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await service.CompleteOAuthAsync(owner, "second", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        release.SetResult();
        await first.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(3, oauth.WebhookCalls.Count);
        Assert.Equal(Assert.Single(store.Connections).WebhookSecret, oauth.WebhookCalls.Last().Secret);
    }

    /// <summary>Rejects OAuth completion after disconnect with HTTP 409 and removes its newly created remote webhook.</summary>
    [Fact]
    public async Task OAuthCompletionAfterDisconnectReturnsConflictAndCleansUpWebhook()
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var protector = new AesGcmTokenProtector("disconnect-race-key");
        var oauth = new FakeSePayOAuthClient();
        await using var app = await CreateSePayTestServerAsync(clock, store, protector, oauth,
            publicWebhookBaseUrl: "https://api.pumo.vn",
            allowedRedirectUris: ["https://app.pumo.vn/callback"]);
        using var scope = app.Services.CreateScope();
        var service = scope.ServiceProvider.GetRequiredService<SePayConnectionService>();
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        oauth.WebhookHook = async (_, _, _, ct) =>
        {
            entered.SetResult();
            await release.Task.WaitAsync(ct);
            return "wh-new";
        };
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Test-User", owner.ToString());
        const string redirectUri = "https://app.pumo.vn/callback";
        using var start = await client.PostAsJsonAsync("/api/v1/sepay/oauth/start", new { redirectUri });
        start.EnsureSuccessStatusCode();
        var state = await start.Content.ReadFromJsonAsync<JsonElement>();
        var completing = client.PostAsJsonAsync("/api/v1/sepay/oauth/complete", new
        {
            code = "new", redirectUri, state = state.GetProperty("state").GetString(),
            codeVerifier = state.GetProperty("codeVerifier").GetString()
        });
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        using var disconnected = await client.DeleteAsync("/api/v1/sepay/connection");
        Assert.Equal(HttpStatusCode.NoContent, disconnected.StatusCode);
        release.SetResult();
        using var result = await completing.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(HttpStatusCode.Conflict, result.StatusCode);
        var problem = await result.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Kết nối SePay vừa bị ngắt, vui lòng liên kết lại.", problem.GetProperty("detail").GetString());
        Assert.Empty(store.Connections);
        Assert.Contains(("access-new", "wh-new"), oauth.DeletedWebhooks);
    }

    /// <summary>Cleans up the current webhook when OAuth replaces it while disconnect deletes its snapshot webhook.</summary>
    [Fact]
    public async Task DisconnectAlsoDeletesWebhookReplacedDuringRemoteCleanup()
    {
        var clock = new FakeTimeProvider(DateTimeOffset.Parse("2026-11-23T00:00:00Z"));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var protector = new AesGcmTokenProtector("delete-race-key");
        using var uow = new InMemoryUnitOfWork();
        var oauth = new FakeSePayOAuthClient();
        var service = new SePayConnectionService(uow, store, clock, protector, oauth);
        await service.CompleteOAuthAsync(owner, "initial", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        oauth.DeleteWebhookHook = async (_, _, ct) =>
        {
            Assert.False(uow.InTransaction);
            if (Interlocked.Increment(ref calls) == 1)
            {
                entered.SetResult();
                await release.Task.WaitAsync(ct);
            }
            return true;
        };
        var disconnecting = service.DisconnectAsync(owner);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        oauth.WebhookHook = (_, _, _, _) => Task.FromResult<string?>("wh-new");
        await service.CompleteOAuthAsync(owner, "new", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        release.SetResult();
        await disconnecting.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Empty(store.Connections);
        Assert.Contains(("access-new", "wh-new"), oauth.DeletedWebhooks);
    }

    /// <summary>Verifies POST /sepay/heal timeout past 5 seconds leaves healthy SePay wallets unlocked and silent.</summary>
    [Fact]
    public async Task HealSePayConnectionTimeoutDoesNotLockHealthyWallets()
    {
        var at = new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero);
        var clock = new ManualTimerTimeProvider(at.AddMinutes(10));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore { Clock = clock };
        var protector = new AesGcmTokenProtector("heal-timeout-key");
        var oauth = new FakeSePayOAuthClient
        {
            CustomAccounts =
            [
                new LinkedAccount("ACC-W1", "VCB · W1", 0, at, HasAuthoritativeBalance: false),
                new LinkedAccount("ACC-W2", "TCB · W2", 0, at, HasAuthoritativeBalance: false)
            ]
        };
        var w1 = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "W1" };
        w1.Link("sepay", oauth.CustomAccounts[0], "bank", at, 1_000_000);
        var w2 = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "W2" };
        w2.Link("sepay", oauth.CustomAccounts[1], "bank", at, 2_000_000);
        store.Wallets.AddRange([w1, w2]);
        store.Connections.Add(new BankConnection
        {
            Id = Guid.NewGuid(),
            UserId = owner,
            Provider = SePayConnectionService.Provider,
            ProtectedAccessToken = protector.Protect("access-heal"),
            ProtectedRefreshToken = protector.Protect("refresh-heal"),
            AccessTokenExpiresAt = at.AddHours(2),
            WebhookSecret = "secret-heal",
            RemoteWebhookId = "wh-heal",
            ConnectedAt = at,
            UpdatedAt = at
        });

        var enteredFirstWallet = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var movementCalls = 0;
        oauth.ListMovementsHook = async (_, _, ct) =>
        {
            if (Interlocked.Increment(ref movementCalls) == 1)
            {
                enteredFirstWallet.SetResult();
                await Task.Delay(Timeout.InfiniteTimeSpan, ct);
            }

            return [];
        };

        await using var app = await CreateSePayTestServerAsync(
            clock, store, protector, oauth, publicWebhookBaseUrl: "https://api.pumo.vn");
        var notices = (RecordingNotificationPublisher)app.Services.GetRequiredService<INotificationPublisher>();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Test-User", owner.ToString());

        var healTask = client.PostAsync("/api/v1/sepay/heal", content: null);
        await enteredFirstWallet.Task.WaitAsync(TimeSpan.FromSeconds(5));
        clock.Advance(TimeSpan.FromSeconds(5));

        using var response = await healTask.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.False(w1.AwaitingReconciliation);
        Assert.False(w2.AwaitingReconciliation);
        Assert.Equal(1, movementCalls);
        Assert.Empty(notices.Published);
    }

    /// <summary>Verifies an internal cancellation not caused by the 5-second heal budget still flags only the failing wallet.</summary>
    [Fact]
    public async Task HealSePayConnectionInternalCancellationMarksOnlyFailingWallet()
    {
        var at = new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero);
        var clock = new ManualTimerTimeProvider(at.AddMinutes(10));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore { Clock = clock };
        var protector = new AesGcmTokenProtector("heal-internal-cancel-key");
        var oauth = new FakeSePayOAuthClient
        {
            CustomAccounts =
            [
                new LinkedAccount("ACC-W1", "VCB · W1", 0, at, HasAuthoritativeBalance: false),
                new LinkedAccount("ACC-W2", "TCB · W2", 0, at, HasAuthoritativeBalance: false)
            ]
        };
        var w1 = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "W1" };
        w1.Link("sepay", oauth.CustomAccounts[0], "bank", at, 1_000_000);
        var w2 = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "W2" };
        w2.Link("sepay", oauth.CustomAccounts[1], "bank", at, 2_000_000);
        store.Wallets.AddRange([w1, w2]);
        store.Connections.Add(new BankConnection
        {
            Id = Guid.NewGuid(),
            UserId = owner,
            Provider = SePayConnectionService.Provider,
            ProtectedAccessToken = protector.Protect("access-heal"),
            ProtectedRefreshToken = protector.Protect("refresh-heal"),
            AccessTokenExpiresAt = at.AddHours(2),
            WebhookSecret = "secret-heal",
            RemoteWebhookId = "wh-heal",
            ConnectedAt = at,
            UpdatedAt = at
        });

        oauth.ListMovementsHook = (_, accountNumber, _) =>
            string.Equals(accountNumber, "ACC-W1", StringComparison.Ordinal)
                ? Task.FromException<IReadOnlyList<BankMovement>>(new OperationCanceledException("HttpClient internal timeout"))
                : Task.FromResult<IReadOnlyList<BankMovement>>([]);

        await using var app = await CreateSePayTestServerAsync(
            clock, store, protector, oauth, publicWebhookBaseUrl: "https://api.pumo.vn");
        var notices = (RecordingNotificationPublisher)app.Services.GetRequiredService<INotificationPublisher>();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Test-User", owner.ToString());

        using var response = await client.PostAsync("/api/v1/sepay/heal", content: null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(w1.AwaitingReconciliation);
        Assert.False(w2.AwaitingReconciliation);
        Assert.Contains(notices.Published, n => n.TargetId == w1.Id && n.Active);
        Assert.DoesNotContain(notices.Published, n => n.TargetId == w2.Id && n.Active);
    }

    /// <summary>Verifies per-account PATCH failure deletes the stale webhook before POSTing a replacement, and skips POST if DELETE fails.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SePayOAuthClientPerAccountPatchFailureDeletesBeforePostAndSkipsPostWhenDeleteFails(bool deleteSucceeds)
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero));
        var options = new SePayOAuthOptions("client-123", "secret-456");
        const string webhookUrl = "https://api.pumo.vn/api/v1/sepay/webhook/user-1";
        var perAccountSequence = new List<string>();
        var activeWebhookIds = new List<string> { "77" };
        var fallbackStarted = false;

        var handler = new StubHttpHandler(async (req, ct) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (req.Method == HttpMethod.Get && path == "/api/v1/webhooks")
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = JsonContent.Create(new
                    {
                        data = new[]
                        {
                            new { id = 77, webhook_url = webhookUrl, bank_account_id = 42 }
                        }
                    })
                };
            }

            if (req.Method == HttpMethod.Post && path == "/api/v1/webhooks")
            {
                var body = await req.Content!.ReadAsStringAsync(ct);
                if (body.Contains("\"bank_mode\":\"all\"", StringComparison.Ordinal))
                {
                    fallbackStarted = true;
                    return new HttpResponseMessage(HttpStatusCode.UnprocessableEntity)
                    {
                        Content = new StringContent("""{"message":"bank_account_id is required"}""", Encoding.UTF8, "application/json")
                    };
                }

                perAccountSequence.Add($"POST {path}");
                activeWebhookIds.Add("88");
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = JsonContent.Create(new { data = new { id = 88 } })
                };
            }

            if (req.Method == HttpMethod.Get && path == "/api/v1/bank-accounts")
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = JsonContent.Create(new
                    {
                        data = new[]
                        {
                            new { id = 42, account_number = "1903888999", active = 1 }
                        }
                    })
                };
            }

            if (req.Method == HttpMethod.Patch && path == "/api/v1/webhooks/77")
            {
                Assert.True(fallbackStarted);
                var payload = await req.Content!.ReadFromJsonAsync<JsonElement>(ct);
                Assert.Equal("new-secret", payload.GetProperty("api_key").GetString());
                perAccountSequence.Add($"PATCH {path}");
                return new HttpResponseMessage(HttpStatusCode.MethodNotAllowed)
                {
                    Content = new StringContent("""{"message":"PATCH not allowed"}""", Encoding.UTF8, "application/json")
                };
            }

            if (req.Method == HttpMethod.Delete && path == "/api/v1/webhooks/77")
            {
                perAccountSequence.Add($"DELETE {path}");
                if (deleteSucceeds)
                {
                    activeWebhookIds.Remove("77");
                    return new HttpResponseMessage(HttpStatusCode.OK);
                }

                return new HttpResponseMessage(HttpStatusCode.InternalServerError);
            }

            throw new Xunit.Sdk.XunitException($"Unexpected request {req.Method} {req.RequestUri}");
        });

        using var http = new HttpClient(handler);
        var client = new SePayOAuthClient(http, options, clock);

        var webhookId = await client.EnsureWebhookAsync("tok-1", webhookUrl, "new-secret", CancellationToken.None);

        if (deleteSucceeds)
        {
            Assert.Equal("88", webhookId);
            Assert.Equal(["PATCH /api/v1/webhooks/77", "DELETE /api/v1/webhooks/77", "POST /api/v1/webhooks"], perAccountSequence);
            Assert.Equal(["88"], activeWebhookIds);
        }
        else
        {
            Assert.Null(webhookId);
            Assert.Equal(["PATCH /api/v1/webhooks/77", "DELETE /api/v1/webhooks/77"], perAccountSequence);
            Assert.Equal(["77"], activeWebhookIds);
        }
    }

    /// <summary>Handles provider amounts beyond Int64 and the movement limit without an internal server error.</summary>
    [Theory]
    [InlineData("\"10000000000000000000\"", false)]
    [InlineData("10000000000000000000", false)]
    [InlineData("\"1000000000000001\"", true)]
    public async Task SePayInvalidAmountsDoNotOverflowAndSyncRequiresReconciliation(string amountJson, bool validLong)
    {
        // R2-BE-02 (#136)
        var at = new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(at.AddHours(1));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "Bank" };
        wallet.Link("sepay", new LinkedAccount("VA", "VA", 0, at, false), "bank", at, 100);
        store.Wallets.Add(wallet);
        var protector = new AesGcmTokenProtector("overflow-test-key");
        store.Connections.Add(new BankConnection
        {
            Id = Guid.NewGuid(), UserId = owner, Provider = "sepay", ProtectedAccessToken = protector.Protect("valid"),
            AccessTokenExpiresAt = at.AddHours(3), WebhookSecret = "secret", RemoteWebhookId = "hook"
        });
        var handler = new StubHttpHandler((request, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(request.RequestUri!.AbsolutePath.EndsWith("/bank-accounts", StringComparison.Ordinal)
                ? """{"data":[{"account_number":"VA","active":true}]}"""
                : """{"data":[{"id":1,"account_number":"VA","amount_in":AMOUNT,"transaction_date":"2026-11-23 07:30:00"}]}""".Replace("AMOUNT", amountJson),
                Encoding.UTF8, "application/json")
        }));
        using var upstream = new HttpClient(handler);
        var oauth = new SePayOAuthClient(upstream, new SePayOAuthOptions("id", "secret"), clock);
        await using var app = await CreateSePayTestServerAsync(clock, store, protector, oauth, mapWebhook: true);
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Test-User", owner.ToString());
        using var webhook = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/sepay/webhook/{owner}")
        {
            Content = new StringContent("""{"id":2,"accountNumber":"VA","transferType":"in","transferAmount":AMOUNT,"transactionDate":"2026-11-23 07:30:00"}""".Replace("AMOUNT", amountJson), Encoding.UTF8, "application/json")
        };
        webhook.Headers.Add("Authorization", "Apikey secret");
        using var webhookResult = await client.SendAsync(webhook);
        Assert.Equal(validLong ? HttpStatusCode.UnprocessableEntity : HttpStatusCode.BadRequest, webhookResult.StatusCode);
        using var synced = await client.PostAsync($"/api/v1/sepay/links/{wallet.Id}/sync", null);
        Assert.Equal(validLong ? HttpStatusCode.BadGateway : HttpStatusCode.OK, synced.StatusCode);
        Assert.Equal(validLong, wallet.AwaitingReconciliation);
        Assert.Empty(store.Entries);
        Assert.Equal(100, wallet.BalanceVnd);
    }

    /// <summary>Revalidates account ownership after offline confirmation and backfills reconnect history only once.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SePayReconnectAfterOfflineConfirmationChecksAccountsAndBackfillsOnce(bool sameAccount)
    {
        // R2-BE-03 (#136)
        var at = new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(at.AddHours(1));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var oauth = new FakeSePayOAuthClient { CustomAccounts = [new LinkedAccount("VA", "VA", 0, at, false)] };
        var protector = new AesGcmTokenProtector("reconnect-test-key");
        await using var app = await CreateSePayTestServerAsync(clock, store, protector, oauth);
        using var scope = app.Services.CreateScope();
        var connections = scope.ServiceProvider.GetRequiredService<SePayConnectionService>();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "Bank" };
        wallet.Link("sepay", oauth.CustomAccounts[0], "bank", at, 100);
        store.Wallets.Add(wallet);
        await connections.CompleteOAuthAsync(owner, "first", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        await connections.DisconnectAsync(owner);
        Assert.True(wallet.AwaitingReconciliation);
        oauth.Movements = [new BankMovement("sepay:before-confirm", "VA", 10, false, 0, clock.Current.AddMinutes(-1), null, false)];
        await wallets.UpdateSourceAsync(owner, wallet.Id, null, null, null, null, confirmedBalanceVnd: 110);
        Assert.False(wallet.AwaitingReconciliation);
        clock.Current = clock.Current.AddMinutes(10);
        oauth.Movements = [.. oauth.Movements, new BankMovement("sepay:after-confirm", "VA", 20, false, 0, clock.Current.AddMinutes(-1), null, false)];
        if (!sameAccount)
            oauth.CustomAccounts = [new LinkedAccount("OTHER", "Other", 0, at, false)];
        await connections.CompleteOAuthAsync(owner, "second", "https://app.pumo.vn/callback", "https://api.pumo.vn", false);
        Assert.Equal(!sameAccount, wallet.AwaitingReconciliation);
        if (!sameAccount)
        {
            var notices = (RecordingNotificationPublisher)scope.ServiceProvider.GetRequiredService<INotificationPublisher>();
            Assert.Contains(notices.Published, n => n.TargetId == wallet.Id && n.Active);
            return;
        }
        Assert.False(string.IsNullOrEmpty(Assert.Single(store.Connections).RemoteWebhookId));
        for (var retry = 0; retry < 2; retry++)
            await bank.HealSePayConnectionAsync(owner, connections, "https://api.pumo.vn", false);
        Assert.Equal(2, store.Entries.Count);
        Assert.Equal(2, store.Entries.Select(e => e.ProviderEventId).Distinct().Count());
        Assert.Equal(130, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);
    }

    /// <summary>Preserves a webhook imported during polling even when the fetched page does not contain it.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ConfirmDeltaBalance_WebhookDuringPagination_ReappliesStoredExpenseExactlyOnce(bool includeInPage)
    {
        var started = DateTimeOffset.Parse("2026-12-03T01:00:00Z");
        var clock = new FakeTimeProvider(started);
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var snapshot = new LinkedAccount("VA", "VA", 0, started.AddHours(-1), false);
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner };
        wallet.Link("sepay", snapshot, "bank", snapshot.AsOf, 900_000);
        store.Wallets.Add(wallet);
        await using var app = await CreateSePayTestServerAsync(clock, store);
        using var scope = app.Services.CreateScope();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        var payload = JsonSerializer.SerializeToElement(new
        {
            id = 900, accountNumber = "VA", transferAmount = 200_000,
            transferType = "out", transactionDate = "2026-12-03 08:00:05"
        });
        var movement = new BankMovement("sepay:900", "VA", 200_000, true, 0, started.AddSeconds(5), null, false);
        var gateway = new WebhookDuringPaginationGateway(snapshot, async () =>
        {
            clock.Advance(TimeSpan.FromSeconds(10));
            Assert.True(await bank.ApplySePayWebhookAsync(owner, payload));
            Assert.Equal(700_000, wallet.BalanceVnd);
            Assert.Single(store.Entries);
            clock.Advance(TimeSpan.FromSeconds(10));
        }, includeInPage ? [movement, movement] : []);

        await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default, 1_000_000);
        Assert.Equal(started, wallet.DeltaBaselineAt);
        Assert.Equal(800_000, wallet.BalanceVnd);
        Assert.Equal("sepay:900", Assert.Single(store.Entries).ProviderEventId);
        Assert.Equal(1, store.StoredProviderEntriesAfterLookupCalls);
        var replayGateway = new BatchStubGateway(snapshot, includeInPage ? [movement] : []);
        await bank.SynchronizeAsync(owner, wallet.Id, "sepay", replayGateway, default);
        Assert.True(await bank.ApplySePayWebhookAsync(owner, payload));
        Assert.Equal(800_000, wallet.BalanceVnd);
        Assert.Single(store.Entries);
        Assert.Equal(1, store.StoredProviderEntriesAfterLookupCalls);
    }

    /// <summary>Orders stored expenses together with newly fetched incomes so a valid confirmed balance never enters a false overdraft.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ConfirmDeltaBalance_MergesStoredAndNewMovements_InChronologicalAndIncomeFirstOrder(bool sameSecond)
    {
        var started = DateTimeOffset.Parse("2026-12-03T01:00:00Z");
        var clock = new FakeTimeProvider(started);
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var snapshot = new LinkedAccount("VA", "VA", 0, started.AddHours(-1), false);
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner };
        wallet.Link("sepay", snapshot, "bank", snapshot.AsOf, 900_000);
        store.Wallets.Add(wallet);
        await using var app = await CreateSePayTestServerAsync(clock, store);
        using var scope = app.Services.CreateScope();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        var income = new BankMovement("sepay:income", "VA", 100_000, false, 0,
            started.AddSeconds(sameSecond ? 5 : 4), null, false);
        var expense = JsonSerializer.SerializeToElement(new
        {
            id = 901, accountNumber = "VA", transferAmount = 200_000,
            transferType = "out", transactionDate = "2026-12-03 08:00:05"
        });
        var gateway = new WebhookDuringPaginationGateway(snapshot, async () =>
        {
            clock.Advance(TimeSpan.FromSeconds(10));
            Assert.True(await bank.ApplySePayWebhookAsync(owner, expense));
        }, [income, income]);
        await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default, 100_000);
        Assert.Equal(0, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);
        Assert.Equal(started.AddSeconds(5), wallet.BalanceConfirmedAt);
        Assert.Equal(2, store.Entries.Count);
        Assert.Equal(1, store.StoredProviderEntriesAfterLookupCalls);
        await bank.SynchronizeAsync(owner, wallet.Id, "sepay", new BatchStubGateway(snapshot, [income]), default);
        Assert.True(await bank.ApplySePayWebhookAsync(owner, expense));
        Assert.Equal(0, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);
        Assert.Equal(2, store.Entries.Count);
    }

    /// <summary>Invokes a real webhook application while the sync is awaiting its movement page.</summary>
    private sealed class WebhookDuringPaginationGateway(
        LinkedAccount snapshot, Func<Task> duringPagination, IReadOnlyList<BankMovement> movements) : IBankGateway
    {
        /// <summary>Lists the fixed provider account.</summary>
        public Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<LinkedAccount>>([snapshot]);
        /// <summary>Returns the account snapshot before the webhook arrives.</summary>
        public Task<LinkedAccount> ReadAccountAsync(string id, CancellationToken ct) => Task.FromResult(snapshot);
        /// <summary>Returns the configured page movements.</summary>
        public Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct) => Task.FromResult(movements);
        /// <summary>Delivers the webhook before returning the fetched page.</summary>
        public async Task<BankMovementPage> ListMovementPageAsync(string id, CancellationToken ct)
        {
            await duringPagination();
            return new BankMovementPage(movements, false);
        }
    }

    /// <summary>Applies movements arriving during pagination once against the balance confirmed at sync start.</summary>
    [Fact]
    public async Task ConfirmDeltaBalance_DuringPagination_AppliesPostStartMovementsExactlyOnce()
    {
        var started = DateTimeOffset.Parse("2026-12-03T01:00:00Z");
        var clock = new FakeTimeProvider(started);
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var snapshot = new LinkedAccount("VA", "VA", 0, started.AddHours(-1), false);
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner };
        wallet.Link("sepay", snapshot, "bank", snapshot.AsOf, 900_000);
        wallet.RequireReconciliation();
        store.Wallets.Add(wallet);
        using var http = new HttpClient(new StubHttpHandler((req, _) =>
        {
            clock.Advance(TimeSpan.FromSeconds(10));
            var query = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(req.RequestUri!.Query);
            var page = query.TryGetValue("page", out var raw) ? int.Parse(raw!) : 1;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = JsonContent.Create(new { transactions = page > 1 ? [] : Enumerable.Range(0, 100)
                    .Select(i => new { id = i, account_number = "VA", amount_in = i == 0 ? 0 : 1,
                        amount_out = i == 0 ? 200_000 : 0,
                        transaction_date = i == 0 ? "2026-12-03 08:00:05" : "2026-12-03 08:00:00" }).ToArray() })
            });
        }));
        var client = new SePayOAuthClient(http, new SePayOAuthOptions("id", "secret"), clock);
        var gateway = new PagingClientGateway(snapshot, client);
        await using var app = await CreateSePayTestServerAsync(clock, store);
        using var scope = app.Services.CreateScope();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default, 1_000_000);
        Assert.True(clock.GetUtcNow() > started.AddSeconds(5));
        Assert.Equal(started, wallet.DeltaBaselineAt);
        Assert.Equal(800_000, wallet.BalanceVnd);
        Assert.Equal(100, store.Entries.Count);
        Assert.Equal(1, store.BatchOwnerEventLookupCalls);
        Assert.Equal(0, store.OwnerProviderEventLookupCalls);
        await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default);
        await bank.ApplyMovementAsync("sepay", new BankMovement("sepay:0", "VA", 200_000, true, 0,
            started.AddSeconds(5), null, false));
        Assert.Equal(800_000, wallet.BalanceVnd);
        Assert.Equal(100, store.Entries.Count);
    }

    /// <summary>Uses the real SePay parser and pagination while retaining a fixed account snapshot.</summary>
    private sealed class PagingClientGateway(LinkedAccount snapshot, SePayOAuthClient client) : IBankGateway
    {
        /// <summary>Lists the fixed account used by the pagination regression.</summary>
        public Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<LinkedAccount>>([snapshot]);
        /// <summary>Returns the snapshot without advancing the test clock.</summary>
        public Task<LinkedAccount> ReadAccountAsync(string id, CancellationToken ct) => Task.FromResult(snapshot);
        /// <summary>Parses movements through the real SePay client.</summary>
        public Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct) => client.ListMovementsAsync("access", id, ct);
        /// <summary>Exercises SePay pagination, including clock advancement between pages.</summary>
        public Task<BankMovementPage> ListMovementPageAsync(string id, CancellationToken ct) => client.ListMovementPageAsync("access", id, ct);
    }

    /// <summary>Polling the main account must defer to a linked VA even when its opening balance already includes the event.</summary>
    [Fact]
    public async Task SePaySync_MainAccountDefersToLinkedSubAccount_AndDeduplicatesAcrossOwner()
    {
        var at = DateTimeOffset.Parse("2026-12-03T00:00:00Z");
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        var main = new SourceWallet { Id = Guid.NewGuid(), UserId = owner };
        var va = new SourceWallet { Id = Guid.NewGuid(), UserId = owner };
        main.Link("sepay", new LinkedAccount("main", "Main", 0, at, false), "bank", at, 0);
        va.Link("sepay", new LinkedAccount("VA", "VA", 0, at.AddHours(1), false), "bank", at.AddHours(1), 500_000);
        store.Wallets.AddRange([main, va]);
        using var http = new HttpClient(new StubHttpHandler((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = JsonContent.Create(new { transactions = new[] {
                new { id = 1, account_number = "main", sub_account = "va", amount_in = 500_000, transaction_date = "2026-12-03 07:30:00" },
                new { id = 2, account_number = "main", sub_account = "va", amount_in = 100_000, transaction_date = "2026-12-03 08:30:00" }
            } })
        })));
        var clock = new FakeTimeProvider(at.AddHours(2));
        var client = new SePayOAuthClient(http, new SePayOAuthOptions("id", "secret"), clock);
        await using var app = await CreateSePayTestServerAsync(clock, store);
        using var scope = app.Services.CreateScope();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        var mainGateway = new PagingClientGateway(new LinkedAccount("main", "Main", 0, at, false), client);
        await bank.SynchronizeAsync(owner, main.Id, "sepay", mainGateway, default);
        Assert.Empty(store.Entries);
        Assert.Equal(0, main.BalanceVnd);
        await bank.SynchronizeAsync(owner, va.Id, "sepay", new PagingClientGateway(new LinkedAccount("VA", "VA", 0, at, false), client), default);
        Assert.Equal(600_000, va.BalanceVnd);
        Assert.Single(store.Entries);
        // After unlinking the VA, owner-wide deduplication must still protect its imported event.
        va.Unlink("VA", 600_000, clock.GetUtcNow());
        var replayed = (await client.ListMovementsAsync("access", "main", default)).Where(m => m.Id == "sepay:2").ToArray();
        await bank.SynchronizeAsync(owner, main.Id, "sepay", new BatchStubGateway(
            new LinkedAccount("main", "Main", 0, at, false), replayed), default);
        Assert.Equal(0, main.BalanceVnd);
        Assert.Single(store.Entries);
        Assert.Equal(2, store.BatchOwnerEventLookupCalls);
        Assert.Equal(0, store.OwnerProviderEventLookupCalls);
    }

    /// <summary>Routes one physical SePay event to its VA and prevents replay through the main account.</summary>
    [Fact]
    public async Task SePayWebhookWithMainAccountAndSubAccountBothLinked_CreditsSingleWalletOnce()
    {
        var linkedAt = new DateTimeOffset(2026, 12, 3, 0, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(linkedAt.AddHours(1));
        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        foreach (var id in new[] { "0071000888", "SEPPNT83528" })
        {
            var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner };
            wallet.Link("sepay", new LinkedAccount(id, id, 0, linkedAt, false), "bank", linkedAt, 100);
            store.Wallets.Add(wallet);
        }
        await using var app = await CreateSePayTestServerAsync(clock, store);
        using var scope = app.Services.CreateScope();
        var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
        var payload = JsonSerializer.SerializeToElement(new
        {
            id = 117, accountNumber = "0071000888", subAccount = "SEPPNT83528",
            transferAmount = 500_000, transferType = "in", transactionDate = "2026-12-03 08:00:00"
        });
        Assert.True(await bank.ApplySePayWebhookAsync(owner, payload));
        // BUG-04 (#117) — Issue #119
        Assert.Equal(100, store.Wallets[0].BalanceVnd);
        Assert.Equal(500_100, store.Wallets[1].BalanceVnd);
        Assert.Single(store.Entries);
        Assert.True(await bank.ApplySePayWebhookAsync(owner, payload));
        // Replaying without subAccount must not move the same event into another wallet.
        Assert.True(await bank.ApplySePayWebhookAsync(owner, JsonSerializer.SerializeToElement(new
        {
            id = 117, accountNumber = "0071000888", transferAmount = 500_000,
            transferType = "in", transactionDate = "2026-12-03 08:00:00"
        })));
        Assert.Single(store.Entries);
        Assert.Equal(500_200, store.Wallets.Sum(w => w.BalanceVnd));
    }

    /// <summary>Preserves subsecond timestamps, same-second links and the exact pagination ceiling.</summary>
    [Fact]
    public async Task SePayParserAndSyncBoundaries_HandleSameSecondLink_Microseconds_Exact500Page_CaseInsensitiveVa_AndIncomeNote()
    {
        // BUG-18 (#117) — Issue #119
        Assert.True(SePayJsonParsing.TryParseVietnamTimestamp("2026-12-03 08:00:00.123456", out var micro));
        Assert.Equal(TimeSpan.FromHours(7), micro.Offset);
        Assert.Equal(1_234_560, micro.Ticks % TimeSpan.TicksPerSecond);
        Assert.True(SePayJsonParsing.TryParseVietnamTimestamp("2026-12-03T01:00:00.123456z", out var utc));
        Assert.Equal(micro.ToUniversalTime(), utc);
        var at = DateTimeOffset.Parse("2026-12-03T00:00:00Z");
        var wallet = new SourceWallet();
        wallet.Link("sepay", new LinkedAccount("VA", "VA", 0, at, false), "bank", at.AddMilliseconds(750), 100);
        Assert.Equal(at, wallet.LinkedAt);
        using var http = new HttpClient(new StubHttpHandler((req, _) =>
        {
            var query = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(req.RequestUri!.Query);
            var page = query.TryGetValue("page", out var raw) ? int.Parse(raw!) : 1;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = JsonContent.Create(new { transactions = page > 5 ? [] : Enumerable.Range((page - 1) * 100, 100)
                    .Select(i => new { id = i, account_number = "VA", amount_in = 1, amount_out = 0,
                        transaction_date = "2026-12-03 08:00:00" }).ToArray() })
            });
        }));
        var client = new SePayOAuthClient(http, new SePayOAuthOptions("id", "secret"), TimeProvider.System);
        var result = await client.ListMovementPageAsync("access", "VA", default);
        Assert.Equal(500, result.Movements.Count);
        Assert.False(result.IsTruncated);

        var owner = Guid.NewGuid();
        var store = new StubLedgerStore();
        wallet.Id = Guid.NewGuid();
        wallet.UserId = owner;
        store.Wallets.Add(wallet);
        var clock = new FakeTimeProvider(at.AddHours(2));
        var protector = new AesGcmTokenProtector("boundary-key");
        store.Connections.Add(new BankConnection
        {
            Id = Guid.NewGuid(), UserId = owner, Provider = "sepay",
            ProtectedAccessToken = protector.Protect("access"), ProtectedRefreshToken = protector.Protect("refresh"),
            AccessTokenExpiresAt = clock.GetUtcNow().AddHours(1), WebhookSecret = "secret", RemoteWebhookId = "hook"
        });
        var oauth = new FakeSePayOAuthClient { CustomAccounts = [new LinkedAccount("va", "VA", 0, at, false)] };
        await using var app = await CreateSePayTestServerAsync(clock, store, protector, oauth);
        using var apiClient = app.GetTestClient();
        apiClient.DefaultRequestHeaders.Add("X-Test-User", owner.ToString());
        using var synced = await apiClient.PostAsync($"/api/v1/sepay/links/{wallet.Id}/sync", null);
        Assert.Equal(HttpStatusCode.OK, synced.StatusCode);
        // BUG-18 (#117) - Issue #119: a movement in the linking second is imported and credited exactly once.
        using (var scope = app.Services.CreateScope())
        {
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var sameSecond = new BankMovement("same-second", "VA", 1, false, 0, at.AddMilliseconds(123.456), null, false);
            await bank.ApplyMovementAsync("sepay", sameSecond);
            await bank.ApplyMovementAsync("sepay", sameSecond);
            Assert.Equal(101, wallet.BalanceVnd);
            Assert.Single(store.Entries, e => e.ProviderEventId == "same-second");
        }
        foreach (var note in new[] { "  Khoản thu hợp lệ  ", "bad\0note", "   " })
        {
            var entry = new LedgerEntry(1, at, "provider note")
            {
                Id = Guid.NewGuid(), UserId = owner, SourceWalletId = wallet.Id, ProviderEventId = Guid.NewGuid().ToString()
            };
            store.Entries.Add(entry);
            using var classified = await apiClient.PutAsJsonAsync($"/api/v1/ledger/transactions/{entry.Id}/classification", new { note });
            if (note.Contains('\0'))
            {
                Assert.Equal(HttpStatusCode.UnprocessableEntity, classified.StatusCode);
                var problem = await classified.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal("Ghi chú chứa ký tự không hợp lệ.", problem.GetProperty("detail").GetString());
                Assert.False(entry.IsClassified);
            }
            else
            {
                Assert.Equal(HttpStatusCode.OK, classified.StatusCode);
                Assert.Equal(string.IsNullOrWhiteSpace(note) ? null : note.Trim(), entry.Note);
                var body = await classified.Content.ReadFromJsonAsync<EntrySummary>();
                Assert.Equal(entry.Note, body!.Note);
            }
        }
        var notices = (RecordingNotificationPublisher)app.Services.GetRequiredService<INotificationPublisher>();
        using (var invalidBalance = await apiClient.PostAsync($"/api/v1/sepay/links/{wallet.Id}/sync?confirmedBalanceVnd=-1", null))
            Assert.True(invalidBalance.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity,
                $"Expected 400 or 422, got {(int)invalidBalance.StatusCode}");
        Assert.DoesNotContain(notices.Published, n => n.Kind == NotificationKinds.SyncError);
        foreach (var failure in new Exception[] { new HttpRequestException("Offline"), new JsonException("Invalid JSON") })
        {
            oauth.AccountFailure = failure;
            using var failed = await apiClient.PostAsync($"/api/v1/sepay/links/{wallet.Id}/sync", null);
            Assert.Equal(HttpStatusCode.BadGateway, failed.StatusCode);
        }
    }

    internal sealed class StubLedgerStore : ILedgerStore
    {
        public List<SePayOAuthSession> OAuthSessions { get; } = [];
        public Task AddOAuthSessionAsync(SePayOAuthSession session, DateTimeOffset now, CancellationToken ct)
        {
            OAuthSessions.RemoveAll(x => x.ExpiresAt <= now);
            OAuthSessions.Add(session);
            return Task.CompletedTask;
        }
        public Task<SePayOAuthSession?> FindOAuthSessionAsync(string hash, CancellationToken ct) =>
            Task.FromResult(OAuthSessions.SingleOrDefault(x => x.StateHash == hash));
        public Task RemoveOAuthSessionAsync(SePayOAuthSession session, CancellationToken ct)
        {
            OAuthSessions.Remove(session);
            return Task.CompletedTask;
        }
        /// <summary>Counts individual owner event lookups to detect polling query regressions.</summary>
        public int OwnerProviderEventLookupCalls { get; private set; }
        public Task<bool> OwnerProviderMovementExistsAsync(Guid owner, string provider, string eventId, CancellationToken ct)
        {
            OwnerProviderEventLookupCalls++;
            return Task.FromResult(Entries.Any(x => x.UserId == owner && x.ProviderEventId == eventId &&
                (eventId.StartsWith(provider + ":", StringComparison.Ordinal) || Wallets.Any(w => w.Id == x.SourceWalletId && w.Provider == provider))));
        }
        /// <summary>Checks owner event candidates in one batch, matching provider history semantics.</summary>
        public Task<HashSet<string>> FindExistingOwnerProviderEventIdsAsync(Guid owner, string provider, IReadOnlyCollection<string> ids, CancellationToken ct)
        {
            BatchOwnerEventLookupCalls++;
            return Task.FromResult(Entries.Where(x => x.UserId == owner && x.ProviderEventId is not null && ids.Contains(x.ProviderEventId) &&
                (x.ProviderEventId.StartsWith(provider + ":", StringComparison.Ordinal) || Wallets.Any(w => w.Id == x.SourceWalletId && w.Provider == provider)))
                .Select(x => x.ProviderEventId!).ToHashSet(StringComparer.Ordinal));
        }
        /// <summary>Counts owner-wide batch lookups independently of per-wallet lookups.</summary>
        public int BatchOwnerEventLookupCalls { get; private set; }
        /// <summary>Counts reads of stored post-baseline movements to detect per-entry queries.</summary>
        public int StoredProviderEntriesAfterLookupCalls { get; private set; }
        /// <summary>Loads synchronized entries for exactly one owner wallet after the cutoff.</summary>
        public Task<List<LedgerEntry>> ListStoredProviderEntriesAfterAsync(Guid userId, Guid walletId, DateTimeOffset after, CancellationToken ct)
        {
            StoredProviderEntriesAfterLookupCalls++;
            return Task.FromResult(Entries.Where(x => x.UserId == userId && x.SourceWalletId == walletId &&
                x.ProviderEventId is not null && x.OccurredAt > after).ToList());
        }
        public List<BankConnection> Connections { get; } = [];
        public List<SourceWallet> Wallets { get; } = [];
        public List<LedgerEntry> Entries { get; } = [];
        private int _trackedBankConnectionReads;
        public Action? BeforeConnectionRead { get; set; }
        private int _readOnlyBankConnectionReads;
        public int SaveChangesCalls { get; private set; }
        public int AddEntriesCalls { get; private set; }
        public int ProviderMovementExistsCalls { get; private set; }
        public int BatchProviderEventLookupCalls { get; private set; }
        public int FindLinkedAccountIdsCalls { get; private set; }
        public string[]? LastQueriedAccountIds { get; private set; }
        public int TrackedBankConnectionReads => Volatile.Read(ref _trackedBankConnectionReads);
        public int ReadOnlyBankConnectionReads => Volatile.Read(ref _readOnlyBankConnectionReads);
        public Action? OnSaveChanges { get; set; }

        public Task<BankConnection?> FindBankConnectionAsync(Guid userId, string provider, CancellationToken ct)
        {
            Interlocked.Increment(ref _trackedBankConnectionReads);
            return Task.FromResult(Connections.SingleOrDefault(x => x.UserId == userId && x.Provider == provider));
        }

        public Task<BankConnection?> FindBankConnectionReadOnlyAsync(Guid userId, string provider, CancellationToken ct)
        {
            BeforeConnectionRead?.Invoke();
            Interlocked.Increment(ref _readOnlyBankConnectionReads);
            var found = Connections.SingleOrDefault(x => x.UserId == userId && x.Provider == provider);
            if (found is null)
            {
                return Task.FromResult<BankConnection?>(null);
            }

            return Task.FromResult<BankConnection?>(new BankConnection
            {
                Id = found.Id,
                UserId = found.UserId,
                Provider = found.Provider,
                ProtectedAccessToken = found.ProtectedAccessToken,
                ProtectedRefreshToken = found.ProtectedRefreshToken,
                AccessTokenExpiresAt = found.AccessTokenExpiresAt,
                WebhookSecret = found.WebhookSecret,
                RemoteWebhookId = found.RemoteWebhookId,
                ConnectedAt = found.ConnectedAt,
                UpdatedAt = found.UpdatedAt
            });
        }

        public Task AddBankConnectionAsync(BankConnection connection, CancellationToken ct)
        {
            Connections.Add(connection);
            return Task.CompletedTask;
        }

        public Task RemoveBankConnectionAsync(BankConnection connection, CancellationToken ct)
        {
            Connections.Remove(connection);
            return Task.CompletedTask;
        }

        public Task<SourceWallet?> FindLinkedWalletByAccountAsync(string provider, string providerAccountId, CancellationToken ct) =>
            Task.FromResult(Wallets.SingleOrDefault(x => x.Provider == provider && x.ProviderAccountId == providerAccountId));

        public Task<HashSet<string>> FindLinkedAccountIdsAsync(string provider, IReadOnlyCollection<string> accountIds, CancellationToken ct)
        {
            FindLinkedAccountIdsCalls++;
            LastQueriedAccountIds = accountIds.ToArray();
            var lookup = accountIds.ToHashSet(StringComparer.Ordinal);
            return Task.FromResult(Wallets
                .Where(x => x.Provider == provider && x.ProviderAccountId != null && lookup.Contains(x.ProviderAccountId))
                .Select(x => x.ProviderAccountId!)
                .ToHashSet(StringComparer.Ordinal));
        }

        public Task SaveChangesAsync(CancellationToken ct)
        {
            SaveChangesCalls++;
            OnSaveChanges?.Invoke();
            return Task.CompletedTask;
        }

        /// <summary>Optional clock used by SumConfirmedBalanceAsync to evaluate future balance exclusions.</summary>
        public TimeProvider? Clock { get; set; }

        public Task<long> SumConfirmedBalanceAsync(Guid userId, CancellationToken ct)
        {
            var now = Clock?.GetUtcNow() ?? DateTimeOffset.UtcNow;
            var sum = Wallets
                .Where(x => x.UserId == userId &&
                            x.ArchivedAt == null &&
                            x.DeletedAt == null &&
                            (x.ExcludeBalanceUntil == null || x.ExcludeBalanceUntil <= now))
                .Sum(x => (decimal)x.ConfirmedBalanceVnd);
            return Task.FromResult((long)Math.Clamp(sum, 0, long.MaxValue));
        }
        public Task<Dictionary<Guid, long>> SumPurposeSpendingAsync(Guid userId, DateTimeOffset fromUtc, DateTimeOffset untilUtc, CancellationToken ct) => throw new NotImplementedException();
        public Task<Dictionary<Guid, string>> GetPurposeNamesAsync(Guid userId, CancellationToken ct) => throw new NotImplementedException();
        public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct) => throw new NotImplementedException();
        public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct) => throw new NotImplementedException();
        /// <summary>Provides owned goal expense identifiers for Planning notification evaluation.</summary>
        public Task<IReadOnlyList<Guid>> ListGoalExpenseEntryIdsAsync(Guid userId, Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);
        public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct) =>
            Task.FromResult(Wallets.Any(x => x.UserId == userId && x.Id == walletId && x.ArchivedAt == null && x.DeletedAt == null));
        public Task<(int SourceCount, int PurposeCount)> CountWalletsAsync(Guid userId, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> SourceNameExistsAsync(Guid userId, string normalizedName, Guid? excludeWalletId, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> PurposeNameExistsAsync(Guid userId, string normalizedName, Guid? excludeWalletId, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> LinkedAccountOrNameExistsAsync(string provider, string providerAccountId, Guid userId, string normalizedName, Guid? excludeWalletId, CancellationToken ct) => throw new NotImplementedException();
        public Task<Guid?> FindOwnerByLinkedAccountAsync(string provider, string providerAccountId, CancellationToken ct) =>
            Task.FromResult(Wallets.SingleOrDefault(x => x.Provider == provider && x.ProviderAccountId == providerAccountId)?.UserId);
        public Task<string?> FindLinkedAccountIdAsync(Guid userId, Guid walletId, string provider, CancellationToken ct) =>
            Task.FromResult(Wallets.SingleOrDefault(x => x.UserId == userId && x.Id == walletId && x.Provider == provider)?.ProviderAccountId);
        public Task<SourceWallet?> FindSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct) =>
            Task.FromResult(Wallets.SingleOrDefault(x => x.UserId == userId && x.Id == walletId && x.ArchivedAt == null && x.DeletedAt == null));
        public Task<List<SourceWallet>> ListActiveLinkedWalletsAsync(Guid userId, string provider, CancellationToken ct) =>
            Task.FromResult(Wallets.Where(x => x.UserId == userId && x.ArchivedAt == null && x.DeletedAt == null &&
                string.Equals(x.Provider, provider, StringComparison.OrdinalIgnoreCase)).ToList());
        public Task<SourceWallet?> FindLifecycleWalletAsync(Guid owner, Guid id, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> HasSourceHistoryAsync(Guid owner, Guid id, CancellationToken ct) => throw new NotImplementedException();
        public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) => throw new NotImplementedException();
        public Task ExpireArchivesAsync(DateTimeOffset cutoff, CancellationToken ct) => throw new NotImplementedException();
        public Task<Dictionary<Guid, SourceWallet>> FindManualWalletsByIdsAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken ct) => throw new NotImplementedException();
        public Task<PurposeWallet?> FindPurposeWalletAsync(Guid userId, Guid purposeId, CancellationToken ct) => throw new NotImplementedException();
        public Task<List<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(Wallets.Where(w => w.UserId == userId)
                .Select(w => new WalletSummary(
                    w.Id,
                    w.Name,
                    w.BalanceVnd,
                    w.Provider,
                    w.AwaitingReconciliation,
                    w.ProviderAccountId,
                    w.SourceType,
                    w.Color,
                    w.Icon,
                    w.BalanceConfirmedAt,
                    w.ArchivedAt,
                    w.DeletedAt,
                    w.ExcludeBalanceUntil,
                    w.ConfirmedBalanceVnd))
                .ToList());
        public Task<List<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct) => throw new NotImplementedException();
        public Task AddSourceWalletAsync(SourceWallet wallet, CancellationToken ct) => throw new NotImplementedException();
        public Task AddPurposeWalletAsync(PurposeWallet wallet, CancellationToken ct) => throw new NotImplementedException();
        public Task<LedgerEntry?> FindEntryAsync(Guid userId, Guid entryId, CancellationToken ct) =>
            Task.FromResult(Entries.SingleOrDefault(x => x.UserId == userId && x.Id == entryId && !x.IsDeleted));
        public Task<LedgerEntry?> FindEntryIncludingDeletedByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) => throw new NotImplementedException();
        public Task<List<LedgerEntry>> FindEntriesByIdsAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken ct) => throw new NotImplementedException();
        /// <summary>Transfer deletion is outside the scope of the SePay store stub.</summary>
        public Task<List<LedgerEntry>> FindTransferLegsIncludingDeletedAsync(Guid userId, Guid transferId, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> ProviderMovementExistsAsync(Guid walletId, string providerEventId, CancellationToken ct)
        {
            ProviderMovementExistsCalls++;
            return Task.FromResult(Entries.Any(x => x.SourceWalletId == walletId && x.ProviderEventId == providerEventId));
        }

        public Task<HashSet<string>> FindExistingProviderEventIdsAsync(Guid walletId, IReadOnlyCollection<string> providerEventIds, CancellationToken ct)
        {
            BatchProviderEventLookupCalls++;
            var lookup = providerEventIds.ToHashSet(StringComparer.Ordinal);
            return Task.FromResult(Entries
                .Where(x => x.SourceWalletId == walletId && x.ProviderEventId is not null && lookup.Contains(x.ProviderEventId))
                .Select(x => x.ProviderEventId!)
                .ToHashSet(StringComparer.Ordinal));
        }
        public Task<bool> TransferIncomingLegExistsAsync(Guid userId, Guid transferId, Guid toWalletId, CancellationToken ct) => throw new NotImplementedException();
        public Task<bool> ManualTransferCounterpartExistsAsync(Guid userId, Guid transferId, Guid excludeEntryId, Guid manualWalletId, CancellationToken ct) => throw new NotImplementedException();
        public Task<int> CountManualEntriesCreatedInRangeAsync(Guid userId, DateTimeOffset dayStartUtc, DateTimeOffset dayEndUtc, CancellationToken ct) => throw new NotImplementedException();
        public Task<List<EntrySummary>> ListEntriesAsync(Guid userId, int limit, int offset, CancellationToken ct, bool? isClassified = null) => throw new NotImplementedException();
        public Task<List<DailySpending>> AggregateDailyAsync(Guid userId, DateTimeOffset fromUtc, DateTimeOffset untilUtc, CancellationToken ct) => throw new NotImplementedException();
        public Task<List<SpendingGroup>> AggregateScopedReportAsync(Guid userId, DateTimeOffset fromUtc, DateTimeOffset untilUtc, Guid? sourceWalletId, Guid? purposeWalletId, CancellationToken ct) => throw new NotImplementedException();
        public Task AddEntryAsync(LedgerEntry entry, CancellationToken ct)
        {
            Entries.Add(entry);
            return Task.CompletedTask;
        }

        public Task AddEntriesAsync(IEnumerable<LedgerEntry> entries, CancellationToken ct)
        {
            AddEntriesCalls++;
            Entries.AddRange(entries);
            return Task.CompletedTask;
        }
        public Task<bool> HasAnyEntriesForPurposeAsync(Guid userId, Guid purposeId, CancellationToken ct) => throw new NotSupportedException();
        public void RemovePurposeWallet(PurposeWallet wallet) => throw new NotSupportedException();
        public Task<List<ClassificationRuleSummary>> ListClassificationRulesAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ClassificationRule?> FindClassificationRuleByPatternAsync(Guid userId, string normalizedPattern, bool isExpense, CancellationToken ct) => throw new NotSupportedException();
        public Task<ClassificationRule?> FindClassificationRuleByIdAsync(Guid userId, Guid ruleId, CancellationToken ct) => throw new NotSupportedException();
        public Task<int> CountClassificationRulesAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public Task AddClassificationRuleAsync(ClassificationRule rule, CancellationToken ct) => throw new NotSupportedException();
        public void RemoveClassificationRule(ClassificationRule rule) => throw new NotSupportedException();
    }

    private sealed class StubWalletBudgetCalendar : IWalletBudgetCalendar
    {
        public Task<DateTimeOffset?> CurrentPeriodEndAsync(Guid owner, CancellationToken ct) =>
            Task.FromResult<DateTimeOffset?>(null);
    }

    /// <summary>TimeProvider supporting deterministic timer firing when tests advance virtual time.</summary>
    private sealed class ManualTimerTimeProvider(DateTimeOffset now) : TimeProvider
    {
        private readonly object _gate = new();
        private readonly List<ManualTimer> _timers = [];
        private DateTimeOffset _now = now;

        public override DateTimeOffset GetUtcNow()
        {
            lock (_gate) return _now;
        }

        public void Advance(TimeSpan delta)
        {
            List<(TimerCallback Callback, object? State)> due = [];
            lock (_gate)
            {
                _now = _now.Add(delta);
                foreach (var timer in _timers)
                {
                    if (timer.TryTakeDue(_now, out var cb, out var state))
                    {
                        due.Add((cb, state));
                    }
                }
            }

            foreach (var (cb, state) in due)
            {
                cb(state);
            }
        }

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            lock (_gate)
            {
                var timer = new ManualTimer(this, callback, state, dueTime == Timeout.InfiniteTimeSpan ? null : _now.Add(dueTime));
                _timers.Add(timer);
                return timer;
            }
        }

        private void Remove(ManualTimer timer)
        {
            lock (_gate) _timers.Remove(timer);
        }

        private sealed class ManualTimer(
            ManualTimerTimeProvider owner,
            TimerCallback callback,
            object? state,
            DateTimeOffset? fireAt) : ITimer
        {
            private DateTimeOffset? _fireAt = fireAt;
            private bool _disposed;

            public bool TryTakeDue(DateTimeOffset now, out TimerCallback cb, out object? st)
            {
                if (!_disposed && _fireAt is { } due && due <= now)
                {
                    _fireAt = null;
                    cb = callback;
                    st = state;
                    return true;
                }

                cb = default!;
                st = null;
                return false;
            }

            public bool Change(TimeSpan dueTime, TimeSpan period)
            {
                lock (owner._gate)
                {
                    if (_disposed) return false;
                    _fireAt = dueTime == Timeout.InfiniteTimeSpan ? null : owner._now.Add(dueTime);
                    return true;
                }
            }

            public void Dispose()
            {
                _disposed = true;
                owner.Remove(this);
            }

            public ValueTask DisposeAsync()
            {
                Dispose();
                return ValueTask.CompletedTask;
            }
        }
    }

    internal static async Task<WebApplication> CreateSePayTestServerAsync(
        TimeProvider clock,
        ILedgerStore store,
        ITokenProtector? protector = null,
        ISePayOAuthClient? oauth = null,
        bool xePayEnabled = false,
        string stateSigningKey = "state-key-secret",
        string? publicWebhookBaseUrl = null,
        string[]? allowedRedirectOrigins = null,
        string[]? allowedRedirectUris = null,
        bool isDevelopment = true,
        bool mapWebhook = false)
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        Pumo.Api.Startup.ProxyAndRateLimitExtensions.AddPumoRateLimiting(builder.Services, builder.Configuration, isDevelopment);
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton(clock);
        builder.Services.AddSingleton<IUnitOfWork, InMemoryUnitOfWork>();
        builder.Services.AddSingleton(store);
        builder.Services.AddSingleton<INotificationPublisher, RecordingNotificationPublisher>();
        builder.Services.AddSingleton<IIntegrationEventPublisher, RecordingIntegrationEventPublisher>();
        builder.Services.AddSingleton<IWalletBudgetCalendar, StubWalletBudgetCalendar>();
        if (protector is not null)
        {
            builder.Services.AddSingleton(protector);
        }

        if (oauth is not null)
        {
            builder.Services.AddSingleton(oauth);
        }

        builder.Services.AddScoped<WalletService>();
        builder.Services.AddScoped<LedgerService>();
        builder.Services.AddScoped<LedgerTransfers>();
        builder.Services.AddScoped<SePayConnectionService>();
        builder.Services.AddScoped<BankSynchronization>();
        builder.Services.AddAuthentication("Test")
            .AddScheme<TestUserAuthHandlerOptions, TestUserAuthHandler>("Test", o => o.RequireHeader = true);
        builder.Services.AddAuthorization();

        var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseRateLimiter();
        app.MapLedgerEndpoints();
        app.MapSePayEndpoints(
            xePayEnabled: xePayEnabled,
            stateSigningKey: stateSigningKey,
            publicWebhookBaseUrl: publicWebhookBaseUrl,
            allowedRedirectOrigins: allowedRedirectOrigins,
            allowedRedirectUris: allowedRedirectUris,
            isDevelopment: isDevelopment);
        if (mapWebhook)
        {
            app.MapSePayWebhook();
        }

        await app.StartAsync();
        return app;
    }

    internal sealed class FakeSePayOAuthClient : ISePayOAuthClient
    {
        public int RefreshCalls { get; private set; }
        public List<(string Token, string Url, string Secret)> WebhookCalls { get; } = [];
        public List<(string Token, string WebhookId)> DeletedWebhooks { get; } = [];
        public IReadOnlyList<LinkedAccount>? CustomAccounts { get; set; }
        /// <summary>Injects an upstream failure when reading accounts through the sync endpoint.</summary>
        public Exception? AccountFailure { get; set; }

        /// <summary>Provides movements fetched during reconnect and sync regressions.</summary>
        public IReadOnlyList<BankMovement> Movements { get; set; } = [];

        /// <summary>Injects malformed webhook-registration responses.</summary>
        public Exception? WebhookFailure { get; set; }

        /// <summary>Optional async hook invoked during EnsureWebhookAsync for deterministic race interleaving.</summary>
        public Func<string, string, string, CancellationToken, Task<string?>>? WebhookHook { get; set; }

        /// <summary>Optional async hook invoked during DeleteWebhookAsync for deterministic race interleaving.</summary>
        public Func<string, string, CancellationToken, Task<bool>>? DeleteWebhookHook { get; set; }

        /// <summary>Optional async hook invoked during ListMovementsAsync for deterministic timeout testing.</summary>
        public Func<string, string, CancellationToken, Task<IReadOnlyList<BankMovement>>>? ListMovementsHook { get; set; }

        public string BuildAuthorizeUrl(string redirectUri, string state) =>
            $"https://my.sepay.vn/oauth/authorize?response_type=code&client_id=cid&redirect_uri={Uri.EscapeDataString(redirectUri)}&state={Uri.EscapeDataString(state)}";

        public Task<OAuthTokenSet> ExchangeCodeAsync(string code, string redirectUri, CancellationToken ct) =>
            Task.FromResult(new OAuthTokenSet(
                $"access-{code}",
                $"refresh-{code}",
                new DateTimeOffset(2026, 11, 23, 1, 0, 0, TimeSpan.Zero)));

        public Task<OAuthTokenSet> RefreshTokenAsync(string refreshToken, CancellationToken ct)
        {
            RefreshCalls++;
            return Task.FromResult(new OAuthTokenSet(
                $"refreshed-from-{refreshToken}",
                $"{refreshToken}-v2",
                new DateTimeOffset(2026, 11, 23, 3, 0, 0, TimeSpan.Zero)));
        }

        public Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(string accessToken, CancellationToken ct) =>
            AccountFailure is { } error ? Task.FromException<IReadOnlyList<LinkedAccount>>(error) : Task.FromResult<IReadOnlyList<LinkedAccount>>(
                CustomAccounts ?? [new LinkedAccount($"ACC-{accessToken}", $"TCB · {accessToken}", 1_500_000, DateTimeOffset.UtcNow)]);

        public Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string accessToken, string accountNumber, CancellationToken ct) =>
            ListMovementsHook is not null
                ? ListMovementsHook(accessToken, accountNumber, ct)
                : Task.FromResult(Movements);

        public Task<string?> EnsureWebhookAsync(string accessToken, string webhookUrl, string webhookApiKey, CancellationToken ct, string? rotationIds = null)
        {
            WebhookCalls.Add((accessToken, webhookUrl, webhookApiKey));
            if (WebhookFailure is { } error)
                return Task.FromException<string?>(error);
            if (WebhookHook is not null)
                return WebhookHook(accessToken, webhookUrl, webhookApiKey, ct);
            return Task.FromResult<string?>("wh-99");
        }

        public Task<bool> DeleteWebhookAsync(string accessToken, string webhookId, CancellationToken ct)
        {
            DeletedWebhooks.Add((accessToken, webhookId));
            if (DeleteWebhookHook is not null)
                return DeleteWebhookHook(accessToken, webhookId, ct);
            return Task.FromResult(true);
        }
    }

    /// <summary>Verifies aes gcm token protector round trips and detects tampering and key mismatch.</summary>
    [Fact]
    public void AesGcmTokenProtectorRoundTripsAndDetectsTamperingAndKeyMismatch()
    {
        var protector = new AesGcmTokenProtector("super-secret-master-key");
        var cipher1 = protector.Protect("sepay_access_token_123");
        var cipher2 = protector.Protect("sepay_access_token_123");

        Assert.NotEqual(cipher1, cipher2);
        Assert.Equal("sepay_access_token_123", protector.Unprotect(cipher1));
        Assert.Equal("sepay_access_token_123", protector.Unprotect(cipher2));

        var tamperedBytes = Convert.FromBase64String(cipher1);
        tamperedBytes[^1] ^= 0xFF;
        Assert.ThrowsAny<CryptographicException>(() => protector.Unprotect(Convert.ToBase64String(tamperedBytes)));

        var otherKeyProtector = new AesGcmTokenProtector("different-master-key");
        Assert.ThrowsAny<CryptographicException>(() => otherKeyProtector.Unprotect(cipher1));
    }

    /// <summary>Verifies se pay oauth client parses authorize token accounts transactions and webhooks.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [Fact]
    public async Task SePayOAuthClientParsesAuthorizeTokenAccountsTransactionsAndWebhooks()
    {
        var now = new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(now);
        var options = new SePayOAuthOptions("client-123", "secret-456");

        var createdWebhookBody = "";
        var handler = new StubHttpHandler(async (req, ct) =>
        {
            var url = req.RequestUri!.AbsoluteUri;
            if (url == "https://my.sepay.vn/oauth/token")
            {
                var form = await req.Content!.ReadAsStringAsync(ct);
                Assert.Contains("client_id=client-123", form);
                Assert.Contains("client_secret=secret-456", form);
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = JsonContent.Create(new
                    {
                        access_token = "tok-abc",
                        refresh_token = "ref-xyz",
                        expires_in = 3600
                    })
                };
            }

            Assert.Equal("Bearer", req.Headers.Authorization?.Scheme);
            Assert.Equal("tok-abc", req.Headers.Authorization?.Parameter);

            if (url.StartsWith("https://my.sepay.vn/api/v1/bank-accounts", StringComparison.Ordinal))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(
                        """
                        {
                          "status": "success",
                          "data": [
                            {
                              "id": 10,
                              "account_number": "1903888999",
                              "label": "Chi tiêu chính",
                              "accumulated": "2500000.00",
                              "active": true,
                              "bank": { "short_name": "Techcombank", "full_name": "Ngân hàng TMCP Kỹ Thương Việt Nam" },
                              "last_transaction": "2026-11-23 09:30:00"
                            },
                            {
                              "id": 11,
                              "account_number": "0000000000",
                              "accumulated": 0,
                              "active": false
                            }
                          ]
                        }
                        """,
                        Encoding.UTF8,
                        "application/json")
                };
            }

            if (url.StartsWith("https://my.sepay.vn/api/v1/transactions", StringComparison.Ordinal))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(
                        """
                        {
                          "status": "success",
                          "data": [
                            {
                              "id": 7771,
                              "account_number": "1903888999",
                              "transaction_date": "2026-11-23 10:15:00",
                              "amount_in": "0.00",
                              "amount_out": "65000.00",
                              "accumulated": "2435000.00",
                              "transaction_content": "HIGHLANDS COFFEE"
                            }
                          ]
                        }
                        """,
                        Encoding.UTF8,
                        "application/json")
                };
            }

            if (req.Method == HttpMethod.Get && url.StartsWith("https://my.sepay.vn/api/v1/webhooks", StringComparison.Ordinal))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"status":"success","data":[]}""", Encoding.UTF8, "application/json")
                };
            }

            if (req.Method == HttpMethod.Post && url == "https://my.sepay.vn/api/v1/webhooks")
            {
                createdWebhookBody = await req.Content!.ReadAsStringAsync(ct);
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"status":"success","data":{"id":501}}""", Encoding.UTF8, "application/json")
                };
            }

            throw new InvalidOperationException($"Unexpected URL {url}");
        });

        using var http = new HttpClient(handler);
        var client = new SePayOAuthClient(http, options, clock);

        var authUrl = client.BuildAuthorizeUrl("http://127.0.0.1:5173/Pumo/sepay-callback.html", "st-1");
        Assert.Contains("response_type=code", authUrl);
        Assert.Contains("client_id=client-123", authUrl);
        Assert.Contains("state=st-1", authUrl);

        var tokens = await client.ExchangeCodeAsync("auth-code", "http://127.0.0.1:5173/Pumo/sepay-callback.html", default);
        Assert.Equal("tok-abc", tokens.AccessToken);
        Assert.Equal("ref-xyz", tokens.RefreshToken);
        Assert.Equal(now.AddSeconds(3600), tokens.ExpiresAt);

        var accounts = await client.ListAccountsAsync("tok-abc", default);
        var account = Assert.Single(accounts);
        Assert.Equal("1903888999", account.Id);
        Assert.Equal("Techcombank · Chi tiêu chính", account.Name);
        Assert.Equal(0, account.BalanceVnd);
        Assert.False(account.HasAuthoritativeBalance);

        var movements = await client.ListMovementsAsync("tok-abc", "1903888999", default);
        var movement = Assert.Single(movements);
        Assert.Equal("sepay:7771", movement.Id);
        Assert.Equal("1903888999", movement.AccountId);
        Assert.True(movement.IsExpense);
        Assert.Equal(65_000, movement.AmountVnd);
        Assert.Equal(0, movement.BalanceAfterVnd);
        Assert.False(movement.HasAuthoritativeBalance);
        Assert.Equal(new DateTimeOffset(2026, 11, 23, 10, 15, 0, TimeSpan.FromHours(7)), movement.OccurredAt);
        Assert.Equal("HIGHLANDS COFFEE", movement.Note);

        var webhookId = await client.EnsureWebhookAsync("tok-abc", "https://api.pumo.vn/api/v1/sepay/webhook/1", "secret-key-1", default);
        Assert.Equal("501", webhookId);
        Assert.Contains("\"authen_type\":\"Api_Key\"", createdWebhookBody);
        Assert.Contains("\"api_key\":\"secret-key-1\"", createdWebhookBody);
        Assert.Contains("\"is_verify_payment\":0", createdWebhookBody);
        Assert.DoesNotContain("\"bank_account_id\":0", createdWebhookBody);
    }

    /// <summary>Verifies se pay oauth client falls back to per account webhooks when all banks mode rejected.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [Fact]
    public async Task SePayOAuthClientFallsBackToPerAccountWebhooksWhenAllBanksModeRejected()
    {
        var now = new DateTimeOffset(2026, 11, 25, 0, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(now);
        var options = new SePayOAuthOptions("client-123", "secret-456");
        var postBodies = new List<string>();
        var deletedPaths = new List<string>();

        var handler = new StubHttpHandler(async (req, ct) =>
        {
            var url = req.RequestUri!.AbsoluteUri;
            if (req.Method == HttpMethod.Get && url == "https://my.sepay.vn/api/v1/webhooks")
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"status":"success","data":[]}""", Encoding.UTF8, "application/json")
                };
            }

            if (req.Method == HttpMethod.Get && url.StartsWith("https://my.sepay.vn/api/v1/bank-accounts", StringComparison.Ordinal))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(
                        """{"status":"success","data":[{"id":19,"account_number":"SEPPNT83528","active":true},{"id":25,"account_number":"0071000888","active":true}]}""",
                        Encoding.UTF8,
                        "application/json")
                };
            }

            if (req.Method == HttpMethod.Post && url == "https://my.sepay.vn/api/v1/webhooks")
            {
                var body = await req.Content!.ReadAsStringAsync(ct);
                postBodies.Add(body);
                if (body.Contains("\"bank_mode\":\"all\"", StringComparison.Ordinal))
                {
                    return new HttpResponseMessage(HttpStatusCode.UnprocessableEntity)
                    {
                        Content = new StringContent("""{"message":"The bank account id field is required."}""", Encoding.UTF8, "application/json")
                    };
                }

                var createdId = body.Contains("\"bank_account_id\":19", StringComparison.Ordinal) ? 701 : 702;
                return new HttpResponseMessage(HttpStatusCode.Created)
                {
                    Content = new StringContent($$"""{"status":"success","id":{{createdId}}}""", Encoding.UTF8, "application/json")
                };
            }

            if (req.Method == HttpMethod.Delete && url.StartsWith("https://my.sepay.vn/api/v1/webhooks/", StringComparison.Ordinal))
            {
                deletedPaths.Add(req.RequestUri.AbsolutePath);
                return new HttpResponseMessage(HttpStatusCode.OK);
            }

            throw new InvalidOperationException($"Unexpected request {req.Method} {url}");
        });

        using var http = new HttpClient(handler);
        var client = new SePayOAuthClient(http, options, clock);
        var registered = await client.EnsureWebhookAsync("tok-abc", "https://pumo-api-staging.onrender.com/api/v1/sepay/webhook/u1", "wh-key", default);

        Assert.Equal("701,702", registered);
        Assert.Equal(3, postBodies.Count);
        Assert.True(await client.DeleteWebhookAsync("tok-abc", registered!, default));
        Assert.Equal(["/api/v1/webhooks/701", "/api/v1/webhooks/702"], deletedPaths);
    }

    /// <summary>Verifies se pay connection service isolates users auto refreshes tokens and verifies per user webhook secret.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [Fact]
    public async Task SePayConnectionServiceIsolatesUsersAutoRefreshesTokensAndVerifiesPerUserWebhookSecret()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero));
        var store = new StubLedgerStore();
        var oauth = new FakeSePayOAuthClient();
        var protector = new AesGcmTokenProtector("test-enc-key");
        var service = new SePayConnectionService(new InMemoryUnitOfWork(), store, clock, protector, oauth);

        var userA = Guid.NewGuid();
        var userB = Guid.NewGuid();

        var statusA = await service.CompleteOAuthAsync(userA, "code-A", "http://127.0.0.1:5173/Pumo/sepay-callback.html", "https://api.pumo.vn", false);
        var statusB = await service.CompleteOAuthAsync(userB, "code-B", "http://127.0.0.1:5173/Pumo/sepay-callback.html", null, false);

        Assert.True(statusA.Connected);
        Assert.True(statusA.WebhookRegistered);
        Assert.True(statusB.Connected);
        Assert.False(statusB.WebhookRegistered);
        Assert.Single(oauth.WebhookCalls);

        var connA = Assert.Single(store.Connections, c => c.UserId == userA);
        var connB = Assert.Single(store.Connections, c => c.UserId == userB);
        Assert.NotEqual(connA.WebhookSecret, connB.WebhookSecret);
        Assert.DoesNotContain("access-code-A", connA.ProtectedAccessToken);

        Assert.True(await service.VerifyWebhookSecretAsync(userA, connA.WebhookSecret));
        Assert.False(await service.VerifyWebhookSecretAsync(userB, connA.WebhookSecret));

        // Token still valid
        Assert.Equal("access-code-A", await service.GetValidAccessTokenAsync(userA));
        Assert.Equal(0, oauth.RefreshCalls);

        // Advance clock to within 2 minutes of expiry -> triggers auto-refresh
        clock.Current = new DateTimeOffset(2026, 11, 23, 0, 59, 0, TimeSpan.Zero);
        Assert.Equal("refreshed-from-refresh-code-A", await service.GetValidAccessTokenAsync(userA));
        Assert.Equal(1, oauth.RefreshCalls);

        // User B remains isolated with its own token
        clock.Current = new DateTimeOffset(2026, 11, 23, 0, 10, 0, TimeSpan.Zero);
        Assert.Equal("access-code-B", await service.GetValidAccessTokenAsync(userB));
    }

    /// <summary>Verifies se pay endpoints enforce signed oauth state and per user webhook authentication.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [Fact]
    public async Task SePayEndpointsEnforceSignedOAuthStateAndPerUserWebhookAuthentication()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero));
        var store = new StubLedgerStore();
        var oauth = new FakeSePayOAuthClient();
        var protector = new AesGcmTokenProtector("endpoint-enc-key");

        await using var app = await CreateSePayTestServerAsync(
            clock,
            store,
            protector,
            oauth,
            xePayEnabled: true,
            stateSigningKey: "state-key-secret",
            publicWebhookBaseUrl: "https://api.pumo.vn",
            isDevelopment: true,
            mapWebhook: true);

        using var client = app.GetTestClient();
        var userA = Guid.NewGuid();
        var userB = Guid.NewGuid();
        const string redirectUri = "http://127.0.0.1:5173/Pumo/sepay-callback.html";

        // Start OAuth as User A
        using var startReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/sepay/oauth/start")
        {
            Content = JsonContent.Create(new { redirectUri })
        };
        startReq.Headers.Add("X-Test-User", userA.ToString());
        using var startResp = await client.SendAsync(startReq);
        Assert.Equal(HttpStatusCode.OK, startResp.StatusCode);
        var started = await startResp.Content.ReadFromJsonAsync<JsonElement>();
        var state = started.GetProperty("state").GetString()!;
        Assert.Contains("https://my.sepay.vn/oauth/authorize", started.GetProperty("authorizeUrl").GetString());

        // Tampered state signature must be rejected
        using var tamperedReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/sepay/oauth/complete")
        {
            Content = JsonContent.Create(new { code = "c-1", state = "tampered.signature", redirectUri })
        };
        tamperedReq.Headers.Add("X-Test-User", userA.ToString());
        using var tamperedResp = await client.SendAsync(tamperedReq);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, tamperedResp.StatusCode);

        // User B attempting to replay User A's state must be rejected
        using var replayReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/sepay/oauth/complete")
        {
            Content = JsonContent.Create(new { code = "c-1", state, redirectUri, codeVerifier = started.GetProperty("codeVerifier").GetString() })
        };
        replayReq.Headers.Add("X-Test-User", userB.ToString());
        using var replayResp = await client.SendAsync(replayReq);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, replayResp.StatusCode);

        // User A completes OAuth cleanly
        using var completeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/sepay/oauth/complete")
        {
            Content = JsonContent.Create(new { code = "c-1", state, redirectUri, codeVerifier = started.GetProperty("codeVerifier").GetString() })
        };
        completeReq.Headers.Add("X-Test-User", userA.ToString());
        using var completeResp = await client.SendAsync(completeReq);
        Assert.Equal(HttpStatusCode.OK, completeResp.StatusCode);
        var status = await completeResp.Content.ReadFromJsonAsync<SePayConnectionStatus>();
        Assert.NotNull(status);
        Assert.True(status!.Connected);
        Assert.True(status.WebhookRegistered);

        // Webhook without Apikey -> 401
        using var unauthHook = await client.PostAsync($"/api/v1/sepay/webhook/{userA}", new StringContent("{}", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Unauthorized, unauthHook.StatusCode);

        // Webhook with wrong Apikey -> 401
        using var wrongKeyReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/sepay/webhook/{userA}")
        {
            Content = new StringContent("{}", Encoding.UTF8, "application/json")
        };
        wrongKeyReq.Headers.Authorization = new AuthenticationHeaderValue("Apikey", "wrong-secret");
        using var wrongKeyResp = await client.SendAsync(wrongKeyReq);
        Assert.Equal(HttpStatusCode.Unauthorized, wrongKeyResp.StatusCode);

        // Webhook with valid Apikey but invalid payload -> 400
        var connA = Assert.Single(store.Connections, c => c.UserId == userA);
        using var badBodyReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/sepay/webhook/{userA}")
        {
            Content = new StringContent("""{"id":1}""", Encoding.UTF8, "application/json")
        };
        badBodyReq.Headers.Authorization = new AuthenticationHeaderValue("Apikey", connA.WebhookSecret);
        using var badBodyResp = await client.SendAsync(badBodyReq);
        Assert.Equal(HttpStatusCode.BadRequest, badBodyResp.StatusCode);
    }

    /// <summary>Verifies se pay oauth start returns503 when server credentials missing.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [Fact]
    public async Task SePayOAuthStartReturns503WhenServerCredentialsMissing()
    {
        var clock = new FakeTimeProvider(DateTimeOffset.UtcNow);
        var store = new StubLedgerStore();

        await using var app = await CreateSePayTestServerAsync(clock, store);

        using var client = app.GetTestClient();
        var userId = Guid.NewGuid();

        using var statusReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/sepay/status");
        statusReq.Headers.Add("X-Test-User", userId.ToString());
        using var statusResp = await client.SendAsync(statusReq);
        Assert.Equal(HttpStatusCode.OK, statusResp.StatusCode);
        var status = await statusResp.Content.ReadFromJsonAsync<SePayConnectionStatus>();
        Assert.NotNull(status);
        Assert.False(status!.OAuthEnabled);
        Assert.False(status.XePayEnabled);
        Assert.False(status.Connected);

        using var startReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/sepay/oauth/start")
        {
            Content = JsonContent.Create(new { redirectUri = "http://127.0.0.1:5173/Pumo/sepay-callback.html" })
        };
        startReq.Headers.Add("X-Test-User", userId.ToString());
        using var startResp = await client.SendAsync(startReq);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, startResp.StatusCode);

        // R2-BE-03 (#136): a persisted connection cannot backfill when server credentials are unavailable.
        store.Connections.Add(new BankConnection { Id = Guid.NewGuid(), UserId = userId, Provider = "sepay" });
        using var healReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/sepay/heal");
        healReq.Headers.Add("X-Test-User", userId.ToString());
        using var healResp = await client.SendAsync(healReq);
        Assert.Equal(HttpStatusCode.OK, healResp.StatusCode);
    }

    /// <summary>Verifies delta balance wallet initializes user balance and applies movements without zero overwrite.</summary>
    [Fact]
    public void DeltaBalanceWalletInitializesUserBalanceAndAppliesMovementsWithoutZeroOverwrite()
    {
        var linkedAt = new DateTimeOffset(2026, 11, 23, 8, 0, 0, TimeSpan.Zero);
        var account = new LinkedAccount("SEPPNT83528", "OCB · VA", 0, linkedAt, HasAuthoritativeBalance: false);
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "OCB", NormalizedName = "ocb" };

        wallet.Link(SePayConnectionService.Provider, account, "bank", linkedAt, initialBalanceVnd: 2_000_000);

        Assert.Equal(2_000_000, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);

        // Incoming +10,000 with accumulated=0 (OCB/MBBank personal)
        wallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:1", "SEPPNT83528", 10_000, IsExpense: false, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(5), "Chuyen khoan vao", HasAuthoritativeBalance: false));
        Assert.Equal(2_010_000, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);

        // Outgoing -50,000 with accumulated=0
        wallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:2", "SEPPNT83528", 50_000, IsExpense: true, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(10), "Chuyen khoan ra", HasAuthoritativeBalance: true));
        Assert.Equal(1_960_000, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);

        // Manual sync snapshot still reports accumulated=0 -> must NOT overwrite 1,960,000 back to 0
        wallet.ReconcileBalance(new LinkedAccount("SEPPNT83528", "OCB · VA", 0, linkedAt.AddMinutes(15), HasAuthoritativeBalance: false));
        Assert.Equal(1_960_000, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);

        // Outgoing exceeding estimated balance clamps at 0, breaks delta chain, and keeps AwaitingReconciliation on non-authoritative sync
        wallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:3", "SEPPNT83528", 2_500_000, IsExpense: true, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(20), "Rut lon hon so du uoc tinh", HasAuthoritativeBalance: true));
        Assert.Equal(0, wallet.BalanceVnd);
        Assert.True(wallet.AwaitingReconciliation);

        wallet.ReconcileBalance(new LinkedAccount("SEPPNT83528", "OCB · VA", 0, linkedAt.AddMinutes(25), HasAuthoritativeBalance: false));
        Assert.True(wallet.AwaitingReconciliation);
        Assert.True(wallet.RequiresManualDeltaConfirmation);
        Assert.Null(wallet.ExcludeBalanceUntil);
    }

    /// <summary>Verifies se pay wallet never overwrites balance with accumulated.</summary>
    [Fact]
    public void SePayWalletNeverOverwritesBalanceWithAccumulated()
    {
        var linkedAt = new DateTimeOffset(2026, 11, 23, 8, 0, 0, TimeSpan.Zero);
        var account = new LinkedAccount("0071000888888", "VCB · 0071000888888", 0, linkedAt, HasAuthoritativeBalance: false);
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "VCB", NormalizedName = "vcb" };

        wallet.Link(SePayConnectionService.Provider, account, "bank", linkedAt, initialBalanceVnd: 1_000_000);

        // Even if a movement carries a stray BalanceAfterVnd, SePay wallet applies only AmountVnd delta
        wallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:10", "0071000888888", 500_000, IsExpense: false, BalanceAfterVnd: 50_000,
            linkedAt.AddMinutes(3), "Nap tien", HasAuthoritativeBalance: true));

        Assert.Equal(1_500_000, wallet.BalanceVnd);
        Assert.False(wallet.AwaitingReconciliation);
    }

    /// <summary>Verifies authoritative wallet marks reconciliation when newer movement lacks authoritative balance.</summary>
    [Fact]
    public void AuthoritativeWalletMarksReconciliationWhenNewerMovementLacksAuthoritativeBalance()
    {
        var linkedAt = new DateTimeOffset(2026, 11, 23, 8, 0, 0, TimeSpan.Zero);
        var account = new LinkedAccount("xepay-88", "XePay · 88", 500_000, linkedAt, HasAuthoritativeBalance: true);
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "XePay", NormalizedName = "xepay" };
        wallet.Link("xepay", account, "bank", linkedAt);

        wallet.UpdateBalanceFromMovement(new BankMovement(
            "xepay:20", "xepay-88", 10_000, IsExpense: false, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(2), "Thieu so du", HasAuthoritativeBalance: false));

        Assert.Equal(500_000, wallet.BalanceVnd);
        Assert.True(wallet.AwaitingReconciliation);
    }

    /// <summary>Verifies se pay oauth client always ignores accumulated field.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [Fact]
    public async Task SePayOAuthClientAlwaysIgnoresAccumulatedField()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 8, 0, 0, TimeSpan.Zero));
        var handler = new StubHttpHandler((req, _) =>
        {
            if (req.RequestUri!.AbsolutePath.EndsWith("/bank-accounts", StringComparison.Ordinal))
            {
                const string json = """
                {
                  "status": "success",
                  "data": [
                    { "account_number": "OCB-ZERO", "accumulated": "0.00", "active": true, "bank": { "short_name": "OCB" } },
                    { "account_number": "MB-NULL", "accumulated": null, "active": true, "bank": { "short_name": "MBBank" } },
                    { "account_number": "VCB-POS", "accumulated": 1500000.00, "active": true, "bank": { "short_name": "VCB" } }
                  ]
                }
                """;
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(json, Encoding.UTF8, "application/json")
                });
            }

            const string txJson = """
            {
              "status": "success",
              "data": [
                { "id": 1, "account_number": "OCB-ZERO", "amount_in": "10000.00", "amount_out": "0.00", "accumulated": "0.00", "transaction_date": "2026-11-23 15:05:00", "transaction_content": "In zero" },
                { "id": 2, "account_number": "MB-NULL", "amount_in": "0.00", "amount_out": "25000.00", "accumulated": null, "transaction_date": "2026-11-23 15:06:00", "transaction_content": "Out null" },
                { "id": 3, "account_number": "VCB-POS", "amount_in": "500000.00", "amount_out": "0.00", "accumulated": "2000000.00", "transaction_date": "2026-11-23 15:07:00", "transaction_content": "In pos" }
              ]
            }
            """;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(txJson, Encoding.UTF8, "application/json")
            });
        });

        using var http = new HttpClient(handler);
        var client = new SePayOAuthClient(http, new SePayOAuthOptions("cid", "csec"), clock);

        var accounts = await client.ListAccountsAsync("tok", CancellationToken.None);
        Assert.Equal(3, accounts.Count);
        Assert.All(accounts, item =>
        {
            Assert.False(item.HasAuthoritativeBalance);
            Assert.Equal(0, item.BalanceVnd);
        });

        var movements = await client.ListMovementsAsync("tok", "OCB-ZERO", CancellationToken.None);
        Assert.Equal(3, movements.Count);
        Assert.All(movements, item =>
        {
            Assert.False(item.HasAuthoritativeBalance);
            Assert.Equal(0, item.BalanceAfterVnd);
        });
    }

    /// <summary>Verifies delta and zero balance authoritative wallets recover cleanly from reconciliation.</summary>
    [Fact]
    public void DeltaAndZeroBalanceAuthoritativeWalletsRecoverCleanlyFromReconciliation()
    {
        var linkedAt = new DateTimeOffset(2026, 11, 23, 8, 0, 0, TimeSpan.Zero);

        // 1. Delta recovery requires owner confirmation; a snapshot cannot release either hold.
        var deltaAccount = new LinkedAccount("OCB-VA-1", "OCB · VA", 0, linkedAt, HasAuthoritativeBalance: false);
        var deltaWallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "OCB", NormalizedName = "ocb" };
        deltaWallet.Link(SePayConnectionService.Provider, deltaAccount, "bank", linkedAt, initialBalanceVnd: 1_500_000);
        deltaWallet.RequireReconciliation();
        deltaWallet.ExcludeBalanceUntil = DateTimeOffset.MaxValue;

        deltaWallet.ReconcileBalance(deltaAccount with { AsOf = linkedAt.AddMinutes(-30) });
        Assert.True(deltaWallet.AwaitingReconciliation);
        Assert.True(deltaWallet.RequiresManualDeltaConfirmation);
        Assert.Equal(DateTimeOffset.MaxValue, deltaWallet.ExcludeBalanceUntil);
        Assert.Equal(1_500_000, deltaWallet.BalanceVnd);
        deltaWallet.ConfirmDeltaBalance(1_500_000, linkedAt.AddMinutes(1));
        Assert.False(deltaWallet.AwaitingReconciliation);
        Assert.False(deltaWallet.RequiresManualDeltaConfirmation);
        Assert.Null(deltaWallet.ExcludeBalanceUntil);
        Assert.Equal(1_500_000, deltaWallet.BalanceVnd);

        // 2. Authoritative wallet (e.g. XePay simulator) spending exact remaining balance down to 0 VND stays healthy
        var authAccount = new LinkedAccount("xepay-001", "XePay · 001", 65_000, linkedAt, HasAuthoritativeBalance: true);
        var authWallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "XePay", NormalizedName = "xepay" };
        authWallet.Link("xepay", authAccount, "bank", linkedAt);

        authWallet.UpdateBalanceFromMovement(new BankMovement(
            "xepay:99", "xepay-001", 65_000, IsExpense: true, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(5), "Spend all remaining funds", HasAuthoritativeBalance: true));
        Assert.Equal(0, authWallet.BalanceVnd);
        Assert.False(authWallet.AwaitingReconciliation);

        // 3. Out-of-order older movement without authoritative balance does not double-count Authoritative wallet
        authWallet.ReconcileBalance(new LinkedAccount("xepay-001", "XePay · 001", 500_000, linkedAt.AddMinutes(10), HasAuthoritativeBalance: true));
        authWallet.UpdateBalanceFromMovement(new BankMovement(
            "xepay:98", "xepay-001", 20_000, IsExpense: true, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(6), "Delayed non-authoritative movement", HasAuthoritativeBalance: false));
        Assert.Equal(500_000, authWallet.BalanceVnd);

        // 4. Authoritative wallet in AwaitingReconciliation reconciles to 0 VND only when an authoritative snapshot reports 0 VND
        authWallet.RequireReconciliation();
        authWallet.ExcludeBalanceUntil = DateTimeOffset.MaxValue;
        authWallet.ReconcileBalance(new LinkedAccount("xepay-001", "XePay · 001", 0, linkedAt.AddMinutes(15), HasAuthoritativeBalance: false));
        Assert.True(authWallet.AwaitingReconciliation);
        Assert.Equal(500_000, authWallet.BalanceVnd);

        authWallet.ReconcileBalance(new LinkedAccount("xepay-001", "XePay · 001", 0, linkedAt.AddMinutes(15), HasAuthoritativeBalance: true));
        Assert.False(authWallet.AwaitingReconciliation);
        Assert.Null(authWallet.ExcludeBalanceUntil);
        Assert.Equal(0, authWallet.BalanceVnd);
    }

    /// <summary>Verifies se pay disconnect and reconnect rotates webhook secret and updates remote webhook.</summary>
    /// <returns>A task that completes after checking the workflow.</returns>
    [Fact]
    public async Task SePayDisconnectAndReconnectRotatesWebhookSecretAndUpdatesRemoteWebhook()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero));
        var store = new StubLedgerStore();
        var oauth = new FakeSePayOAuthClient();
        var protector = new AesGcmTokenProtector("test-enc-key");
        var service = new SePayConnectionService(new InMemoryUnitOfWork(), store, clock, protector, oauth);
        var userId = Guid.NewGuid();

        await service.CompleteOAuthAsync(userId, "code-1", "https://app.pumo.vn/sepay-callback.html", "https://api.pumo.vn", false);
        var firstSecret = Assert.Single(store.Connections).WebhookSecret;
        Assert.True(await service.VerifyWebhookSecretAsync(userId, firstSecret));

        await service.DisconnectAsync(userId);
        Assert.Empty(store.Connections);
        Assert.Equal(("access-code-1", "wh-99"), Assert.Single(oauth.DeletedWebhooks));

        await service.CompleteOAuthAsync(userId, "code-2", "https://app.pumo.vn/sepay-callback.html", "https://api.pumo.vn", false);
        var secondSecret = Assert.Single(store.Connections).WebhookSecret;
        Assert.NotEqual(firstSecret, secondSecret);
        Assert.False(await service.VerifyWebhookSecretAsync(userId, firstSecret));
        Assert.True(await service.VerifyWebhookSecretAsync(userId, secondSecret));
        Assert.Equal(secondSecret, oauth.WebhookCalls.Last().Secret);

        // Verify SePayOAuthClient.EnsureWebhookAsync updates existing webhook via PATCH and falls back to DELETE+POST if PATCH fails
        string? patchedBody = null;
        var patchMode = true;
        var deleteSucceeds = true;
        var deletedIds = new List<string>();
        string? recreatedBody = null;
        var postCalls = 0;
        var handler = new StubHttpHandler(async (req, ct) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (req.Method == HttpMethod.Get && path == "/api/v1/webhooks")
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(
                        """{"status":"success","data":[{"id":701,"webhook_url":"https://api.pumo.vn/api/v1/sepay/webhook/u1","active":false}]}""",
                        Encoding.UTF8,
                        "application/json")
                };
            }

            if (req.Method == HttpMethod.Patch && path == "/api/v1/webhooks/701")
            {
                if (!patchMode)
                {
                    return new HttpResponseMessage(HttpStatusCode.MethodNotAllowed);
                }

                patchedBody = await req.Content!.ReadAsStringAsync(ct);
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"status":"success","data":{"id":701}}""", Encoding.UTF8, "application/json")
                };
            }

            if (req.Method == HttpMethod.Delete && path == "/api/v1/webhooks/701")
            {
                if (!deleteSucceeds)
                {
                    return new HttpResponseMessage(HttpStatusCode.Forbidden);
                }

                deletedIds.Add("701");
                return new HttpResponseMessage(HttpStatusCode.OK);
            }

            if (req.Method == HttpMethod.Post && path == "/api/v1/webhooks")
            {
                postCalls++;
                recreatedBody = await req.Content!.ReadAsStringAsync(ct);
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"status":"success","data":{"id":702}}""", Encoding.UTF8, "application/json")
                };
            }

            throw new InvalidOperationException($"Unexpected request {req.Method} {path}");
        });

        using var http = new HttpClient(handler);
        var client = new SePayOAuthClient(http, new SePayOAuthOptions("cid", "csec"), clock);

        var patchedId = await client.EnsureWebhookAsync("tok", "https://api.pumo.vn/api/v1/sepay/webhook/u1", "rotated-key-patch", default);
        Assert.Equal("701", patchedId);
        Assert.Contains("\"api_key\":\"rotated-key-patch\"", patchedBody);

        patchMode = false;
        var recreatedId = await client.EnsureWebhookAsync("tok", "https://api.pumo.vn/api/v1/sepay/webhook/u1", "rotated-key-recreate", default);
        Assert.Equal("702", recreatedId);
        Assert.Equal(["701"], deletedIds);
        Assert.Equal(1, postCalls);
        Assert.Contains("\"api_key\":\"rotated-key-recreate\"", recreatedBody);

        deleteSucceeds = false;
        var failedDeleteResult = await client.EnsureWebhookAsync("tok", "https://api.pumo.vn/api/v1/sepay/webhook/u1", "rotated-key-blocked", default);
        Assert.Null(failedDeleteResult);
        Assert.Equal(1, postCalls);
    }

    /// <summary>Verifies concurrent request scopes share one refresh exchange and observe the persisted token.</summary>
    /// <returns>A task that completes after checking concurrent token refresh recovery.</returns>
    [Fact]
    public async Task ConcurrentTokenRefreshAcrossScopesUsesOneExchange()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 27, 6, 0, 0, TimeSpan.Zero));
        var store = new StubLedgerStore();
        var protector = new AesGcmTokenProtector("unit-test-token-key");
        var userId = Guid.NewGuid();
        store.Connections.Add(new BankConnection
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Provider = SePayConnectionService.Provider,
            ProtectedAccessToken = protector.Protect("expired-access"),
            ProtectedRefreshToken = protector.Protect("single-use-refresh-1"),
            AccessTokenExpiresAt = clock.Current.AddSeconds(30),
            ConnectedAt = clock.Current.AddHours(-2),
            UpdatedAt = clock.Current.AddHours(-2)
        });

        var firstEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseRefresh = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var refreshAttempt = 0;
        var handler = new StubHttpHandler(async (_, ct) =>
        {
            Interlocked.Increment(ref refreshAttempt);
            firstEntered.TrySetResult();
            await releaseRefresh.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    """{"access_token":"fresh-access-winner","refresh_token":"single-use-refresh-2","expires_in":3600}""",
                    Encoding.UTF8,
                    "application/json")
            };
        });

        using var http = new HttpClient(handler);
        var oauthClient = new SePayOAuthClient(http, new SePayOAuthOptions("cid", "csec"), clock);
        var service = new SePayConnectionService(new InMemoryUnitOfWork(), store, clock, protector, oauthClient);

        using var otherUnitOfWork = new InMemoryUnitOfWork();
        var otherScope = new SePayConnectionService(otherUnitOfWork, store, clock, protector, oauthClient);
        var first = service.GetValidAccessTokenAsync(userId);
        await firstEntered.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var second = otherScope.GetValidAccessTokenAsync(userId);
        releaseRefresh.TrySetResult();
        var results = await Task.WhenAll(first, second);
        Assert.Equal(["fresh-access-winner", "fresh-access-winner"], results);
        Assert.Equal(1, refreshAttempt);
        Assert.Equal(1, store.TrackedBankConnectionReads);
        Assert.Equal(2, store.ReadOnlyBankConnectionReads);
    }

    /// <summary>Verifies Production SePay endpoints enforce RedirectUri allowlists and ignore untrusted Host headers for webhooks.</summary>
    /// <returns>A task that completes after checking RedirectUri allowlist and webhook host isolation.</returns>
    [Fact]
    public async Task ProductionSePayEnforcesRedirectUriAllowlistAndDisablesRequestHostWebhookFallback()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 27, 15, 0, 0, TimeSpan.Zero));
        var store = new StubLedgerStore();
        var protector = new AesGcmTokenProtector("test-enc-key");
        var webhookCalls = 0;
        var handler = new StubHttpHandler((req, _) =>
        {
            // R2-BE-03 (#136): OAuth always checks the connected profile's accounts, including first connection.
            if (req.RequestUri!.AbsolutePath == "/api/v1/bank-accounts")
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"data":[]}""", Encoding.UTF8, "application/json")
                });

            if (req.RequestUri!.AbsoluteUri == "https://my.sepay.vn/oauth/token")
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(
                        """{"access_token":"tok-prod","refresh_token":"ref-prod","expires_in":3600}""",
                        Encoding.UTF8,
                        "application/json")
                });
            }

            if (req.RequestUri!.AbsoluteUri.Contains("/webhooks", StringComparison.Ordinal))
            {
                Interlocked.Increment(ref webhookCalls);
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"data":{"id":99}}""", Encoding.UTF8, "application/json")
                });
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
        });

        using var http = new HttpClient(handler);
        var oauth = new SePayOAuthClient(http, new SePayOAuthOptions("cid-prod", "sec-prod"), clock);

        await using var app = await CreateSePayTestServerAsync(
            clock,
            store,
            protector,
            oauth,
            stateSigningKey: "prod-state-key",
            allowedRedirectOrigins: ["https://pumo.uk"],
            allowedRedirectUris: ["https://partner.pumo.uk/custom-cb"],
            isDevelopment: false);

        using var client = app.GetTestClient();
        var userId = Guid.NewGuid();

        async Task<HttpResponseMessage> PostStartAsync(string redirectUri)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/sepay/oauth/start")
            {
                Content = JsonContent.Create(new { redirectUri })
            };
            req.Headers.Add("X-Test-User", userId.ToString());
            return await client.SendAsync(req);
        }

        // Rejected redirect URIs in Production: untrusted host, plain HTTP, query injection, wrong path
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostStartAsync("https://evil.example/sepay-callback.html")).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostStartAsync("http://pumo.uk/sepay-callback.html")).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostStartAsync("https://pumo.uk/sepay-callback.html?next=https://evil.example")).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostStartAsync("https://pumo.uk/other-path")).StatusCode);

        // Allowed explicit override URI
        Assert.Equal(HttpStatusCode.OK, (await PostStartAsync("https://partner.pumo.uk/custom-cb")).StatusCode);

        // Allowed configured web origin callback
        using var okStart = await PostStartAsync("https://pumo.uk/sepay-callback.html");
        Assert.Equal(HttpStatusCode.OK, okStart.StatusCode);
        var started = await okStart.Content.ReadFromJsonAsync<JsonElement>();
        var state = started.GetProperty("state").GetString()!;

        // Complete OAuth over HTTPS with a spoofed Host header when publicWebhookBaseUrl is null:
        // must NOT register any webhook pointing to attacker.example.
        using var completeReq = new HttpRequestMessage(HttpMethod.Post, "https://attacker.example/api/v1/sepay/oauth/complete")
        {
            Content = JsonContent.Create(new
            {
                code = "auth-code-1",
                codeVerifier = started.GetProperty("codeVerifier").GetString(),
                state,
                redirectUri = "https://pumo.uk/sepay-callback.html"
            })
        };
        completeReq.Headers.Add("X-Test-User", userId.ToString());
        using var completeResp = await client.SendAsync(completeReq);
        Assert.Equal(HttpStatusCode.OK, completeResp.StatusCode);
        var status = await completeResp.Content.ReadFromJsonAsync<SePayConnectionStatus>();
        Assert.NotNull(status);
        Assert.True(status!.Connected);
        Assert.False(status.WebhookRegistered);
        Assert.Equal(0, webhookCalls);
    }

    /// <summary>Verifies bank synchronization batches new movements in one save and skips duplicate event identifiers.</summary>
    /// <returns>A task that completes after checking batched synchronization.</returns>
    [Fact]
    public async Task SynchronizeBatchesMultipleMovementsOnceAndSkipsDuplicateEventIds()
    {
        var linkedAt = new DateTimeOffset(2026, 11, 27, 5, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(linkedAt.AddMinutes(30));
        var store = new StubLedgerStore();
        var owner = Guid.NewGuid();
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "OCB" };
        wallet.Link("sepay", new LinkedAccount("OCB-01", "OCB", 0, linkedAt, HasAuthoritativeBalance: false), "bank", linkedAt, 500_000);
        store.Wallets.Add(wallet);
        store.Entries.Add(new LedgerEntry(15_000, linkedAt.AddMinutes(2), "Already imported")
        {
            Id = Guid.NewGuid(),
            UserId = owner,
            SourceWalletId = wallet.Id,
            IsExpense = true,
            CreatedAt = linkedAt.AddMinutes(3),
            ProviderEventId = "m-existing"
        });

        using var uow = new InMemoryUnitOfWork();
        var events = new RecordingIntegrationEventPublisher();
        var walletService = new WalletService(uow, store, events, clock, new StubWalletBudgetCalendar());
        var sync = new BankSynchronization(uow, store, walletService, clock, new RecordingNotificationPublisher(), events);
        var gateway = new BatchStubGateway(
            new LinkedAccount("OCB-01", "OCB", 0, clock.Current, HasAuthoritativeBalance: false),
            [
                new BankMovement("pre-link", "OCB-01", 99_000, true, 0, linkedAt.AddMinutes(-1), "Ignored pre-link", false),
                new BankMovement("m-existing", "OCB-01", 15_000, true, 0, linkedAt.AddMinutes(2), "Already imported", false),
                new BankMovement("m-1", "OCB-01", 100_000, false, 0, linkedAt.AddMinutes(5), "Top up", false),
                new BankMovement("m-1", "OCB-01", 100_000, false, 0, linkedAt.AddMinutes(5), "Duplicate in batch", false),
                new BankMovement("m-2", "OCB-01", 40_000, true, 0, linkedAt.AddMinutes(10), "Coffee", false)
            ]);

        var summary = await sync.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default);
        Assert.Equal(560_000, summary.BalanceVnd);
        Assert.Equal(3, store.Entries.Count);
        Assert.Equal(1, store.BatchProviderEventLookupCalls);
        Assert.Equal(0, store.ProviderMovementExistsCalls);
        Assert.Equal(1, store.AddEntriesCalls);
        Assert.Equal(1, store.SaveChangesCalls);
    }

    /// <summary>Verifies GET /api/v1/sepay/status is strictly read-only while POST /api/v1/sepay/heal registers missing webhooks.</summary>
    [Fact]
    public async Task SePayStatusIsReadOnlyAndPostHealRegistersMissingWebhook()
    {
        var now = new DateTimeOffset(2026, 11, 27, 8, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(now);
        var store = new StubLedgerStore();
        var oauth = new FakeSePayOAuthClient();
        var protector = new AesGcmTokenProtector("heal-test-key");
        var userId = Guid.NewGuid();
        store.Connections.Add(new BankConnection
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Provider = SePayConnectionService.Provider,
            ProtectedAccessToken = protector.Protect("valid-access"),
            ProtectedRefreshToken = protector.Protect("valid-refresh"),
            AccessTokenExpiresAt = now.AddHours(1),
            WebhookSecret = "sec-123",
            RemoteWebhookId = null,
            ConnectedAt = now.AddMinutes(-10),
            UpdatedAt = now.AddMinutes(-10)
        });

        await using var app = await CreateSePayTestServerAsync(
            clock,
            store,
            protector,
            oauth,
            publicWebhookBaseUrl: "https://api.pumo.uk",
            isDevelopment: false);

        using var client = app.GetTestClient();

        using var statusReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/sepay/status");
        statusReq.Headers.Add("X-Test-User", userId.ToString());
        using var statusResp = await client.SendAsync(statusReq);
        Assert.Equal(HttpStatusCode.OK, statusResp.StatusCode);
        var beforeHeal = await statusResp.Content.ReadFromJsonAsync<SePayConnectionStatus>();
        Assert.NotNull(beforeHeal);
        Assert.True(beforeHeal!.Connected);
        Assert.False(beforeHeal.WebhookRegistered);
        Assert.Empty(oauth.WebhookCalls);
        Assert.Equal(0, store.SaveChangesCalls);

        using var healReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/sepay/heal");
        healReq.Headers.Add("X-Test-User", userId.ToString());
        using var healResp = await client.SendAsync(healReq);
        Assert.Equal(HttpStatusCode.OK, healResp.StatusCode);
        var afterHeal = await healResp.Content.ReadFromJsonAsync<SePayConnectionStatus>();
        Assert.NotNull(afterHeal);
        Assert.True(afterHeal!.WebhookRegistered);
        Assert.Single(oauth.WebhookCalls);
        Assert.Equal(1, store.SaveChangesCalls);

        // R2-BE-02 (#136)
        oauth.WebhookFailure = new JsonException("Malformed webhook registration response");
        using var scope = app.Services.CreateScope();
        var connections = scope.ServiceProvider.GetRequiredService<SePayConnectionService>();
        Assert.False(await connections.EnsureWebhookRegisteredAsync(userId, "https://api.pumo.uk", forceRefresh: true));
        Assert.Equal("wh-99", Assert.Single(store.Connections).RemoteWebhookId);
    }

    /// <summary>Verifies ListAvailableSePayAccountsAsync uses bounded FindLinkedAccountIdsAsync on fetched SePay account IDs instead of scanning all users.</summary>
    [Fact]
    public async Task ListAvailableSePayAccountsQueriesOnlyFetchedAccountIds()
    {
        var now = new DateTimeOffset(2026, 11, 28, 3, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(now);
        var uow = new InMemoryUnitOfWork();
        var store = new StubLedgerStore();
        var protector = new AesGcmTokenProtector("test-sepay-bounded-key");
        var userId = Guid.NewGuid();
        var otherUserId = Guid.NewGuid();

        store.Connections.Add(new BankConnection
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Provider = SePayConnectionService.Provider,
            ProtectedAccessToken = protector.Protect("access-token"),
            ProtectedRefreshToken = protector.Protect("refresh-token"),
            AccessTokenExpiresAt = now.AddHours(1),
            WebhookSecret = "secret",
            ConnectedAt = now,
            UpdatedAt = now
        });

        // Seed unrelated linked accounts from other users plus one matching the user's SePay account.
        var otherWallet = new SourceWallet
        {
            Id = Guid.NewGuid(),
            UserId = otherUserId,
            Name = "Other Linked",
            NormalizedName = "OTHER LINKED"
        };
        otherWallet.Link(
            SePayConnectionService.Provider,
            new LinkedAccount("99990001", "Other Linked", 0, now, HasAuthoritativeBalance: false),
            "bank",
            now,
            0);
        store.Wallets.Add(otherWallet);

        var myLinkedWallet = new SourceWallet
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Name = "My Linked VCB",
            NormalizedName = "MY LINKED VCB"
        };
        myLinkedWallet.Link(
            SePayConnectionService.Provider,
            new LinkedAccount("0123456789", "VCB · 0123456789", 0, now, HasAuthoritativeBalance: false),
            "bank",
            now,
            0);
        store.Wallets.Add(myLinkedWallet);

        var oauth = new FakeSePayOAuthClient
        {
            CustomAccounts =
            [
                new LinkedAccount("0123456789", "VCB · 0123456789", 0, now, HasAuthoritativeBalance: false),
                new LinkedAccount("0987654321", "ACB · 0987654321", 0, now, HasAuthoritativeBalance: false)
            ]
        };

        var connections = new SePayConnectionService(uow, store, clock, protector, oauth);
        var wallets = new WalletService(uow, store, new RecordingIntegrationEventPublisher(), clock, new StubWalletBudgetCalendar());
        var bank = new BankSynchronization(uow, store, wallets, clock, new RecordingNotificationPublisher(), new RecordingIntegrationEventPublisher());

        var available = await bank.ListAvailableSePayAccountsAsync(userId, connections);
        var onlyUnlinked = Assert.Single(available);
        Assert.Equal("0987654321", onlyUnlinked.Id);
        Assert.Equal(1, store.FindLinkedAccountIdsCalls);
        Assert.Equal(["0123456789", "0987654321"], store.LastQueriedAccountIds!);

        // When SePay returns 0 accounts, no database lookup is issued at all.
        oauth.CustomAccounts = [];
        Assert.Empty(await bank.ListAvailableSePayAccountsAsync(userId, connections));
        Assert.Equal(1, store.FindLinkedAccountIdsCalls);
    }

    /// <summary>Verifies automatic retries are limited to GET and mutating requests are sent once.</summary>
    [Theory]
    [InlineData("GET", 3)]
    [InlineData("POST", 1)]
    [InlineData("PATCH", 1)]
    [InlineData("DELETE", 1)]
    [InlineData("HEAD", 1)]
    [InlineData("OPTIONS", 1)]
    public async Task SePayHttpPipelineRetriesOnlyGetRequests(string method, int expectedAttempts)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(TimeProvider.System);
        services.AddSePayOAuth(new SePayOAuthOptions("cid", "csec"), "dedicated-encryption-key");
        var attempts = 0;
        services.AddHttpClient<SePayOAuthClient>().ConfigurePrimaryHttpMessageHandler(() =>
            new StubHttpHandler(request =>
            {
                Interlocked.Increment(ref attempts);
                return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) { RequestMessage = request };
            }));
        using var provider = services.BuildServiceProvider();
        using var client = provider.GetRequiredService<IHttpClientFactory>().CreateClient(nameof(SePayOAuthClient));
        using var request = new HttpRequestMessage(new HttpMethod(method), "https://sepay.test/api/v1/webhooks");
        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal(expectedAttempts, attempts);
        Assert.Equal(SePayOAuthClient.DefaultUserAgent, client.DefaultRequestHeaders.UserAgent.ToString());
    }

    /// <summary>Verifies AddSePayOAuth disables automatic redirects and sets a 2-minute PooledConnectionLifetime.</summary>
    [Fact]
    public void AddSePayOAuthConfiguresSocketsHttpHandlerWithAutoRedirectDisabledAndPooledLifetime()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(TimeProvider.System);
        services.AddSePayOAuth(
            new SePayOAuthOptions(
                ClientId: "cid",
                ClientSecret: "csec"),
            "dedicated-token-encryption-key-32b");

        using var provider = services.BuildServiceProvider();
        var factory = provider.GetRequiredService<IHttpMessageHandlerFactory>();
        using var pipeline = factory.CreateHandler(nameof(SePayOAuthClient));

        HttpMessageHandler? current = pipeline;
        while (current is DelegatingHandler delegating)
        {
            current = delegating.InnerHandler;
        }

        var socketsHandler = Assert.IsType<SocketsHttpHandler>(current);
        Assert.False(socketsHandler.AllowAutoRedirect);
        Assert.Equal(TimeSpan.FromMinutes(2), socketsHandler.PooledConnectionLifetime);
    }

    /// <summary>Verifies P1-3, P1-4, and P2-5: self-counterpart rejection after unlink, same-second credit-before-debit ordering, disconnect flagging, and 500-row truncation detection.</summary>
    [Fact]
    public async Task SePayHardeningCoversUnlinkCounterpartGuardSameSecondOrderDisconnectAndPaginationCap()
    {
        var linkedAt = new DateTimeOffset(2026, 11, 28, 6, 0, 0, TimeSpan.Zero);
        var clock = new FakeTimeProvider(linkedAt.AddMinutes(30));
        var store = new StubLedgerStore();
        var owner = Guid.NewGuid();
        using var uow = new InMemoryUnitOfWork();
        var events = new RecordingIntegrationEventPublisher();
        var notices = new RecordingNotificationPublisher();
        var walletService = new WalletService(uow, store, events, clock, new StubWalletBudgetCalendar(), notices);
        var ledgerService = new LedgerService(uow, store, clock, events);
        var transfers = new LedgerTransfers(uow, store, ledgerService, new NoLinkedRecurringStub(), clock, events);
        var sync = new BankSynchronization(uow, store, walletService, clock, notices, events);

        // 1. P1-4a: Same-second debit + credit returned newest-first by SePay applies credit first without clamping to 0.
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "MBBank", NormalizedName = "MBBANK" };
        wallet.Link("sepay", new LinkedAccount("MB-01", "MBBank", 0, linkedAt, HasAuthoritativeBalance: false), "bank", linkedAt, 0);
        store.Wallets.Add(wallet);

        var sameSecond = linkedAt.AddMinutes(5);
        var sameSecondGateway = new PageStubGateway(
            new LinkedAccount("MB-01", "MBBank", 0, clock.Current, HasAuthoritativeBalance: false),
            [
                new BankMovement("sepay:202", "MB-01", 400_000, IsExpense: true, BalanceAfterVnd: 0, sameSecond, "Auto sweep out", false),
                new BankMovement("sepay:201", "MB-01", 500_000, IsExpense: false, BalanceAfterVnd: 0, sameSecond, "Salary in", false)
            ],
            isTruncated: false);

        var synced = await sync.SynchronizeAsync(owner, wallet.Id, "sepay", sameSecondGateway, default);
        Assert.Equal(100_000, synced.BalanceVnd);
        Assert.False(synced.AwaitingReconciliation);

        // 2. P2-5b: Truncated 500-movement page with un-imported oldest post-link movement flags AwaitingReconciliation until confirmed.
        var truncatedGateway = new PageStubGateway(
            new LinkedAccount("MB-01", "MBBank", 0, clock.Current, HasAuthoritativeBalance: false),
            [
                new BankMovement("sepay:900", "MB-01", 20_000, IsExpense: false, BalanceAfterVnd: 0, linkedAt.AddMinutes(10), "Oldest fetched after gap", false)
            ],
            isTruncated: true);

        var afterTruncatedSync = await sync.SynchronizeAsync(owner, wallet.Id, "sepay", truncatedGateway, default);
        Assert.True(afterTruncatedSync.AwaitingReconciliation);
        Assert.Contains(notices.Published, n => n.Kind == NotificationKinds.SyncError && n.TargetId == wallet.Id);

        // Owner recovers via confirmedBalanceVnd on sync (or UpdateSourceAsync).
        var recovered = await sync.SynchronizeAsync(owner, wallet.Id, "sepay", sameSecondGateway, default, confirmedBalanceVnd: 120_000);
        Assert.False(recovered.AwaitingReconciliation);
        Assert.Equal(120_000, recovered.BalanceVnd);

        // 3. P2-5a: Disconnecting SePay flags active linked SePay wallets with AwaitingReconciliation, and Unlink still succeeds.
        var protector = new AesGcmTokenProtector("sepay-disconnect-test-key");
        var oauth = new FakeSePayOAuthClient();
        var connections = new SePayConnectionService(uow, store, clock, protector, oauth, events);
        await connections.CompleteOAuthAsync(owner, "code-disc", "https://pumo.uk/sepay-callback.html", null, false);
        await connections.DisconnectAsync(owner);
        Assert.True(wallet.AwaitingReconciliation);

        var unlinked = await walletService.UnlinkAsync(owner, wallet.Id, "MB-01", 120_000, default);
        Assert.Null(unlinked.Provider);
        Assert.False(unlinked.AwaitingReconciliation);
        Assert.Equal(120_000, unlinked.BalanceVnd);

        // 4. P1-3: Creating a manual counterpart on the same wallet that originally imported the movement is rejected.
        var importedExpense = store.Entries.First(e => e.ProviderEventId == "sepay:202");
        await Assert.ThrowsAsync<LedgerRuleException>(() =>
            transfers.CreateManualCounterpartAsync(owner, importedExpense.Id, wallet.Id));
        Assert.Equal(120_000, wallet.BalanceVnd);
    }

    /// <summary>Requires explicit owner confirmation after a history gap, disconnect or delta overdraft despite later sync, heal and snapshots.</summary>
    [Fact]
    public async Task SecondSyncWithoutConfirmedBalance_AfterTruncated500GapOrDisconnect_KeepsAwaitingReconciliationTrue()
    {
        foreach (var reason in new[] { "gap", "disconnect", "overdraft" })
        {
            var linkedAt = new DateTimeOffset(2026, 11, 28, 9, 0, 0, TimeSpan.Zero);
            var clock = new FakeTimeProvider(linkedAt.AddHours(1));
            var owner = Guid.NewGuid();
            var store = new StubLedgerStore();
            using var uow = new InMemoryUnitOfWork();
            var events = new RecordingIntegrationEventPublisher();
            var notices = new RecordingNotificationPublisher();
            var wallets = new WalletService(uow, store, events, clock, new StubWalletBudgetCalendar(), notices);
            var bank = new BankSynchronization(uow, store, wallets, clock, notices, events);
            var snapshot = new LinkedAccount("delta-01", "SePay", 0, clock.Current, false);
            var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "SePay" };
            wallet.Link("sepay", snapshot, "bank", linkedAt, 100_000);
            store.Wallets.Add(wallet);
            var gateway = new ReconciliationGateway(snapshot);
            var oauth = new FakeSePayOAuthClient { CustomAccounts = [snapshot] };
            var protector = new AesGcmTokenProtector("reconciliation-regression-key");
            var connections = new SePayConnectionService(uow, store, clock, protector, oauth, events);

            if (reason == "gap")
            {
                gateway.IsTruncated = true;
                gateway.Movements = Enumerable.Range(1, 500).Select(i =>
                    new BankMovement($"gap-{i}", snapshot.Id, 1, true, 0, linkedAt.AddSeconds(i), null, false)).ToArray();
                Assert.True((await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default)).AwaitingReconciliation);
            }
            else if (reason == "disconnect")
            {
                await connections.DisconnectAsync(owner);
            }
            else
            {
                await bank.ApplyMovementAsync("sepay", new BankMovement("overdraft", snapshot.Id, 200_000, true, 0, linkedAt.AddMinutes(1), null, false));
            }

            // BUG-01 (#117) — Issue #119
            Assert.True(wallet.AwaitingReconciliation);
            var resolutions = notices.Resolved.Count;
            for (var retry = 0; retry < 2; retry++)
            {
                Assert.True((await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default)).AwaitingReconciliation);
                Assert.True((await bank.ReconcileAsync(owner, "sepay", snapshot)).AwaitingReconciliation);
            }

            // Reconnecting and healing a missing webhook must not confirm the wallet either.
            store.Connections.Add(new BankConnection
            {
                Id = Guid.NewGuid(), UserId = owner, Provider = "sepay",
                ProtectedAccessToken = protector.Protect("valid"), ProtectedRefreshToken = protector.Protect("refresh"),
                AccessTokenExpiresAt = clock.Current.AddHours(1), ConnectedAt = clock.Current, UpdatedAt = clock.Current
            });
            await bank.HealSePayConnectionAsync(owner, connections, "https://api.pumo.uk", false);
            Assert.True(wallet.AwaitingReconciliation);
            Assert.Equal(resolutions, notices.Resolved.Count);

            Assert.False((await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default, 80_000)).AwaitingReconciliation);
            Assert.Equal(80_000, wallet.BalanceVnd);
            Assert.Contains((owner, "source", wallet.Id), notices.Resolved);
            Assert.False((await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default)).AwaitingReconciliation);
        }
    }

    /// <summary>Records late pre-confirmation movements without reapplying them through either polling or webhooks.</summary>
    [Fact]
    public async Task ConfirmDeltaBalance_DoesNotDoubleApplyLateMovementsPriorToConfirmationBaseline()
    {
        foreach (var viaWebhook in new[] { false, true })
        {
            var linkedAt = new DateTimeOffset(2026, 11, 28, 9, 0, 0, TimeSpan.Zero);
            var clock = new FakeTimeProvider(linkedAt.AddHours(1));
            var owner = Guid.NewGuid();
            var store = new StubLedgerStore();
            using var uow = new InMemoryUnitOfWork();
            var events = new RecordingIntegrationEventPublisher();
            var notices = new RecordingNotificationPublisher();
            var wallets = new WalletService(uow, store, events, clock, new StubWalletBudgetCalendar(), notices);
            var bank = new BankSynchronization(uow, store, wallets, clock, notices, events);
            var snapshot = new LinkedAccount("baseline-01", "SePay", 0, linkedAt, false);
            var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = owner, Name = "SePay" };
            wallet.Link("sepay", snapshot, "bank", linkedAt, 500_000);
            store.Wallets.Add(wallet);
            wallet.RequireReconciliation();
            await wallets.UpdateSourceAsync(owner, wallet.Id, null, null, null, null, confirmedBalanceVnd: 400_000);
            clock.Advance(TimeSpan.FromMinutes(10));
            BankMovement[] movements =
            [
                new("late-0955", snapshot.Id, 100_000, true, 0, linkedAt.AddMinutes(55), null, false),
                new("at-1000", snapshot.Id, 10_000, false, 0, linkedAt.AddHours(1), null, false),
                new("new-1005", snapshot.Id, 30_000, true, 0, linkedAt.AddMinutes(65), null, false),
                // Out-of-order delivery after 10:05 must still apply because the baseline stays at 10:00.
                new("late-1002", snapshot.Id, 5_000, false, 0, linkedAt.AddMinutes(62), null, false)
            ];
            var gateway = new ReconciliationGateway(snapshot) { Movements = movements };
            if (viaWebhook)
            {
                foreach (var movement in movements)
                {
                    await bank.ApplyMovementAsync("sepay", movement);
                    await bank.ApplyMovementAsync("sepay", movement);
                }
            }
            else
            {
                await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default);
                await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default);
            }

            // BUG-02 (#117) — Issue #119
            Assert.Equal(375_000, wallet.BalanceVnd);
            Assert.Equal(4, store.Entries.Count);
            Assert.Equal(linkedAt.AddHours(1), wallet.DeltaBaselineAt);
            // Cross-channel replay also remains idempotent.
            foreach (var movement in movements) await bank.ApplyMovementAsync("sepay", movement);
            await bank.SynchronizeAsync(owner, wallet.Id, "sepay", gateway, default);
            Assert.Equal(375_000, wallet.BalanceVnd);
            Assert.Equal(4, store.Entries.Count);
        }
    }

    private sealed class BatchStubGateway(LinkedAccount snapshot, IReadOnlyList<BankMovement> movements) : IBankGateway
    {
        public Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<LinkedAccount>>([snapshot]);
        public Task<LinkedAccount> ReadAccountAsync(string id, CancellationToken ct) => Task.FromResult(snapshot);
        public Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct) => Task.FromResult(movements);
    }

    private sealed class PageStubGateway(
        LinkedAccount snapshot,
        IReadOnlyList<BankMovement> movements,
        bool isTruncated) : IBankGateway
    {
        public Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<LinkedAccount>>([snapshot]);
        public Task<LinkedAccount> ReadAccountAsync(string id, CancellationToken ct) => Task.FromResult(snapshot);
        public Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct) => Task.FromResult(movements);
        public Task<BankMovementPage> ListMovementPageAsync(string id, CancellationToken ct) =>
            Task.FromResult(new BankMovementPage(movements, isTruncated));
    }

    private sealed class NoLinkedRecurringStub : IRecurringQueryFacade
    {
        public Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct = default) =>
            Task.FromResult(false);
    }
}
