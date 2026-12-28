// Purpose: Verify Gemini HTTP adapters for receipt OCR, multiple/unreadable receipt rejection, minimal-data prompting and 502 error handling without consuming quota.
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Polly.CircuitBreaker;
using Polly.Timeout;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Web;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Pumi.Api;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class GeminiAdapterTests
{
    private sealed class StubGemini(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            handler(request, ct);
    }

    [Fact]
    public async Task ReceiptUsesConfiguredModelWithSchemaAndMapsGeminiOutput()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddPumiModule("test-key", "test-model");
        services.ConfigureHttpClientDefaults(builder => builder.ConfigurePrimaryHttpMessageHandler(() => new StubGemini(async (request, ct) =>
        {
            Assert.Equal("https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent", request.RequestUri!.AbsoluteUri);
            Assert.Equal("test-key", Assert.Single(request.Headers.GetValues("x-goog-api-key")));
            using var json = await request.Content!.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
            var image = json!.RootElement.GetProperty("contents")[0].GetProperty("parts")[0].GetProperty("inline_data");
            Assert.Equal("image/png", image.GetProperty("mime_type").GetString());
            Assert.Equal("AQI=", image.GetProperty("data").GetString());
            var generationConfig = json.RootElement.GetProperty("generationConfig");
            Assert.True(generationConfig.TryGetProperty("responseSchema", out _));
            Assert.Equal(1024, generationConfig.GetProperty("maxOutputTokens").GetInt32());
            Assert.Equal(0, generationConfig.GetProperty("temperature").GetInt32());
            const string text = """{"amountVnd":12000,"isExpense":true,"date":"2026-11-22","merchant":"Cafe"}""";
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    JsonSerializer.Serialize(new { candidates = new[] { new { content = new { parts = new[] { new { text } } } } } }),
                    Encoding.UTF8,
                    "application/json")
            };
        })));

        await using var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        var receipts = scope.ServiceProvider.GetRequiredService<IReceiptRecognizer>();
        var result = await receipts.RecognizeReceiptAsync("image/png", [1, 2], default);
        Assert.Equal(new ReceiptRecognition(12000, true, new DateOnly(2026, 11, 22), "Cafe"), result);
    }

    [Theory]
    [InlineData("timeout")]
    [InlineData("circuit")]
    public async Task GeminiTimeoutOrOpenCircuitMapsToHttpRequestExceptionWithoutConsumingQuota(string faultKind)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddPumiModule("test-key", "test-model");
        services.ConfigureHttpClientDefaults(builder => builder.ConfigurePrimaryHttpMessageHandler(() => new StubGemini((_, _) =>
            throw (faultKind == "timeout"
                ? new TimeoutRejectedException("Simulated Polly timeout")
                : new BrokenCircuitException("Simulated open circuit")))));

        await using var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        var receipts = scope.ServiceProvider.GetRequiredService<IReceiptRecognizer>();

        var directError = await Assert.ThrowsAsync<HttpRequestException>(() =>
            receipts.RecognizeReceiptAsync("image/png", [137, 80, 78, 71, 13, 10, 26, 10], default));
        Assert.Contains("tạm thời không sẵn sàng", directError.Message, StringComparison.Ordinal);

        var draftStore = new InMemoryDraftStore();
        var draftService = new DraftService(draftStore, new LocalHeuristicTextRecognizer(), TimeProvider.System);
        var workflow = new DraftWorkflow(
            new RecordingUnitOfWork(),
            draftService,
            new MinimalLedgerStub(),
            new NoopLedgerCommands(),
            new NoopPlanningCommands(),
            receipts);

        var userId = Guid.NewGuid();
        await Assert.ThrowsAsync<HttpRequestException>(() =>
            workflow.RecognizeReceiptAsync(userId, Guid.NewGuid(), "image/png", [137, 80, 78, 71, 13, 10, 26, 10], default));

        Assert.Equal(0, await draftService.CountTodayAsync(userId, default));
        Assert.Empty(draftStore.Interactions);
    }

    [Theory]
    [InlineData("""{"amountVnd":null,"isExpense":null,"date":null,"merchant":null,"multipleReceipts":true,"unreadable":false}""", "nhiều hóa đơn")]
    [InlineData("""{"amountVnd":null,"isExpense":null,"date":null,"merchant":null,"multipleReceipts":false,"unreadable":true}""", "Không đọc được")]
    public async Task ReceiptRejectsMultipleOrUnreadableReceiptsWithoutSavingDraft(string geminiJson, string expectedSubstring)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddPumiModule("test-key", "test-model");
        services.ConfigureHttpClientDefaults(builder => builder.ConfigurePrimaryHttpMessageHandler(() => new StubGemini((_, _) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    JsonSerializer.Serialize(new { candidates = new[] { new { content = new { parts = new[] { new { text = geminiJson } } } } } }),
                    Encoding.UTF8,
                    "application/json")
            }))));

        await using var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        var receipts = scope.ServiceProvider.GetRequiredService<IReceiptRecognizer>();
        var error = await Assert.ThrowsAsync<DraftRuleException>(() =>
            receipts.RecognizeReceiptAsync("image/png", [137, 80, 78, 71, 13, 10, 26, 10], default));
        Assert.Contains(expectedSubstring, error.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task AssistantSendsMinimalNonPiiPayloadToGeminiAndMaps502OnUpstreamFailure()
    {
        var capturedBodies = new List<string>();
        var callCount = 0;

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddLogging();
        builder.Services.AddSingleton(TimeProvider.System);
        var draftStore = new InMemoryDraftStore();
        var uow = new RecordingUnitOfWork();

        builder.Services.AddPumiModule("test-key", "gemini-2.5-flash");
        builder.Services.Replace(ServiceDescriptor.Singleton<IUnitOfWork>(uow));
        builder.Services.Replace(ServiceDescriptor.Singleton<IDraftStore>(draftStore));
        builder.Services.AddSingleton<ILedgerQueryFacade>(new MinimalLedgerStub());
        builder.Services.AddSingleton<ILedgerCommandFacade>(new NoopLedgerCommands());
        builder.Services.AddSingleton<IPlanningQueryFacade>(new MinimalPlanningStub());
        builder.Services.AddSingleton<IPlanningCommandFacade>(new NoopPlanningCommands());
        builder.Services.ConfigureHttpClientDefaults(http => http.ConfigurePrimaryHttpMessageHandler(() => new StubGemini(async (req, ct) =>
        {
            callCount++;
            var bodyText = await req.Content!.ReadAsStringAsync(ct);
            capturedBodies.Add(bodyText);
            Assert.False(uow.InTransaction);

            if (callCount == 1)
            {
                // First request fails with 429 -> must map to 502 and consume 0 quota
                return new HttpResponseMessage(HttpStatusCode.TooManyRequests);
            }

            if (callCount == 2)
            {
                const string intentJson = """{"intent":"balance","sourceWalletHint":"Tiền mặt"}""";
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(
                        JsonSerializer.Serialize(new { candidates = new[] { new { content = new { parts = new[] { new { text = intentJson } } } } } }),
                        Encoding.UTF8,
                        "application/json")
                };
            }

            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    JsonSerializer.Serialize(new { candidates = new[] { new { content = new { parts = new[] { new { text = "Ví Tiền mặt hiện có 500.000 ₫." } } } } } }),
                    Encoding.UTF8,
                    "application/json")
            };
        })));

        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapPumiEndpoints();
        await app.StartAsync();

        using var client = app.GetTestClient();

        using var failedResp = await client.PostAsJsonAsync("/api/v1/pumi/assistant/query", new
        {
            requestId = Guid.NewGuid(),
            text = "Ví Tiền mặt còn bao nhiêu?"
        });
        Assert.Equal(HttpStatusCode.BadGateway, failedResp.StatusCode);
        Assert.Equal(TimeSpan.FromSeconds(5), failedResp.Headers.RetryAfter?.Delta);
        Assert.Equal(0, await client.GetFromJsonAsync<int>("/api/v1/pumi/usage/today"));

        using var okResp = await client.PostAsJsonAsync("/api/v1/pumi/assistant/query", new
        {
            requestId = Guid.NewGuid(),
            text = "Ví Tiền mặt còn bao nhiêu?"
        });
        Assert.Equal(HttpStatusCode.OK, okResp.StatusCode);
        Assert.Equal(1, await client.GetFromJsonAsync<int>("/api/v1/pumi/usage/today"));

        Assert.Equal(2, capturedBodies.Count);
        foreach (var body in capturedBodies)
        {
            Assert.DoesNotContain("kimhuu@example.com", body, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("Trần Kim Hữu", body, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("Ví bí mật không nhắc tới", body, StringComparison.OrdinalIgnoreCase);
        }
    }

    [Theory]
    [InlineData("""{"candidates":[]}""")]
    [InlineData("""{"candidates":[{"finishReason":"SAFETY"}]}""")]
    [InlineData("""{"candidates":[{"content":{"parts":[{"text":"{\"amountVnd\":12000,\"isExp"}]}}]}""")]
    public async Task GeminiMalformedJsonOrEmptyCandidates_MapsTo502WithoutConsumingQuotaOrPoisoningSameRequestIdRetry(string firstBody)
    {
        var callCount = 0;

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddLogging();
        builder.Services.AddSingleton(TimeProvider.System);
        var draftStore = new InMemoryDraftStore();
        var uow = new RecordingUnitOfWork();

        builder.Services.AddPumiModule("test-key", "gemini-2.5-flash");
        builder.Services.Replace(ServiceDescriptor.Singleton<IUnitOfWork>(uow));
        builder.Services.Replace(ServiceDescriptor.Singleton<IDraftStore>(draftStore));
        builder.Services.AddSingleton<ILedgerQueryFacade>(new MinimalLedgerStub());
        builder.Services.AddSingleton<ILedgerCommandFacade>(new NoopLedgerCommands());
        builder.Services.AddSingleton<IPlanningQueryFacade>(new MinimalPlanningStub());
        builder.Services.AddSingleton<IPlanningCommandFacade>(new NoopPlanningCommands());
        builder.Services.ConfigureHttpClientDefaults(http => http.ConfigurePrimaryHttpMessageHandler(() => new StubGemini((_, _) =>
        {
            callCount++;
            if (callCount == 1)
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(firstBody, Encoding.UTF8, "application/json")
                });
            }

            const string validReceiptJson = """{"amountVnd":45000,"isExpense":true,"date":"2026-11-23","merchant":"Cafe"}""";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    JsonSerializer.Serialize(new { candidates = new[] { new { content = new { parts = new[] { new { text = validReceiptJson } } } } } }),
                    Encoding.UTF8,
                    "application/json")
            });
        })));

        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapPumiEndpoints();
        await app.StartAsync();

        using var client = app.GetTestClient();
        var requestId = Guid.NewGuid();
        var pngBytes = new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4 };

        using var firstResp = await client.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", new
        {
            requestId,
            mimeType = "image/png",
            image = Convert.ToBase64String(pngBytes)
        });
        Assert.Equal(HttpStatusCode.BadGateway, firstResp.StatusCode);
        Assert.Equal(0, await client.GetFromJsonAsync<int>("/api/v1/pumi/usage/today"));
        Assert.Empty(draftStore.Interactions);

        using var retryResp = await client.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", new
        {
            requestId,
            mimeType = "image/png",
            image = Convert.ToBase64String(pngBytes)
        });
        Assert.Equal(HttpStatusCode.OK, retryResp.StatusCode);
        var draft = (await retryResp.Content.ReadFromJsonAsync<DraftSummary>())!;
        var loaded = (await client.GetFromJsonAsync<DraftSummary>($"/api/v1/pumi/drafts/{draft.Id}"))!;
        Assert.Contains("ví nguồn", loaded.MissingFields ?? []);
        Assert.Equal(1, await client.GetFromJsonAsync<int>("/api/v1/pumi/usage/today"));
    }

    [Theory]
    [InlineData(0, 240, null)]
    [InlineData(1_000_000_000_000_001, 0, null)]
    [InlineData(45_000, 240, 45_000L)]
    public async Task R2_BE_05_InvalidReceiptFieldsProduceReplayableDraft(long amount, int merchantLength, long? expectedAmount)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton(TimeProvider.System);
        var draftStore = new InMemoryDraftStore();

        builder.Services.AddPumiModule("test-key", "gemini-2.5-flash");
        builder.Services.Replace(ServiceDescriptor.Singleton<IUnitOfWork>(new RecordingUnitOfWork()));
        builder.Services.Replace(ServiceDescriptor.Singleton<IDraftStore>(draftStore));
        builder.Services.AddSingleton<ILedgerQueryFacade>(new MinimalLedgerStub());
        builder.Services.AddSingleton<ILedgerCommandFacade>(new NoopLedgerCommands());
        builder.Services.AddSingleton<IPlanningQueryFacade>(new MinimalPlanningStub());
        builder.Services.AddSingleton<IPlanningCommandFacade>(new NoopPlanningCommands());
        var merchant = new string('A', merchantLength);
        var responseJson = JsonSerializer.Serialize(new
        {
            candidates = new[] { new { content = new { parts = new[]
            {
                new { text = JsonSerializer.Serialize(new { amountVnd = amount, isExpense = true, merchant, unreadable = false }) }
            } } } }
        });
        var geminiCalls = 0;
        builder.Services.ConfigureHttpClientDefaults(http => http.ConfigurePrimaryHttpMessageHandler(() => new StubGemini((_, _) =>
        {
            geminiCalls++;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(responseJson, Encoding.UTF8, "application/json")
            });
        })));

        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestUserAuthHandler>("Test", null);
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UsePumoExceptionHandling();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapPumiEndpoints();
        await app.StartAsync();

        using var client = app.GetTestClient();
        var body = new
        {
            requestId = Guid.NewGuid(),
            mimeType = "image/png",
            image = Convert.ToBase64String(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 1 })
        };
        using var first = await client.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", body);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var draft = (await first.Content.ReadFromJsonAsync<DraftSummary>())!;
        Assert.Equal(expectedAmount, draft.AmountVnd);
        Assert.Equal(merchantLength == 0 ? null : merchant[..200], draft.Merchant);

        using var replay = await client.PostAsJsonAsync("/api/v1/pumi/drafts/receipt", body);
        Assert.Equal(draft.Id, (await replay.Content.ReadFromJsonAsync<DraftSummary>())!.Id);
        Assert.Equal(1, geminiCalls);
        Assert.Equal(1, await client.GetFromJsonAsync<int>("/api/v1/pumi/usage/today"));
        Assert.Empty(draftStore.Interactions);
    }

    private sealed class RecordingUnitOfWork : IUnitOfWork
    {
        public bool InTransaction { get; private set; }
        public Task ExecuteInTransactionAsync(Func<CancellationToken, Task> operation, System.Data.IsolationLevel isolationLevel = System.Data.IsolationLevel.ReadCommitted, CancellationToken ct = default) =>
            ExecuteInTransactionAsync(async token => { await operation(token); return true; }, isolationLevel, ct);
        public async Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> operation, System.Data.IsolationLevel isolationLevel = System.Data.IsolationLevel.ReadCommitted, CancellationToken ct = default)
        {
            InTransaction = true;
            try { return await operation(ct); }
            finally { InTransaction = false; }
        }
        public Task AcquireOwnerLockAsync(Guid ownerId, int namespaceId = 0, CancellationToken ct = default) => Task.CompletedTask;
        public Task AcquireKeyLockAsync(string key, int namespaceId, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class InMemoryDraftStore : IDraftStore
    {
        public List<Draft> Items { get; } = [];
        public List<PumiInteraction> Interactions { get; } = [];
        public Task<Draft?> FindDraftAsync(Guid userId, Guid draftId, CancellationToken ct) =>
            Task.FromResult(Items.SingleOrDefault(x => x.UserId == userId && x.Id == draftId));
        public Task<Draft?> FindDraftByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
            Task.FromResult(Items.SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));
        public Task<int> CountDraftsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct) =>
            Task.FromResult(Items.Count(x => x.UserId == userId && x.BusinessDate == businessDate));
        public Task AddDraftAsync(Draft draft, CancellationToken ct) { Items.Add(draft); return Task.CompletedTask; }
        public Task<PumiInteraction?> FindInteractionByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
            Task.FromResult(Interactions.SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));
        public Task<int> CountInteractionsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct) =>
            Task.FromResult(Interactions.Count(x => x.UserId == userId && x.BusinessDate == businessDate));
        public Task<IReadOnlyList<PumiInteraction>> ListConversationAsync(
            Guid userId, Guid conversationId, DateTimeOffset since, int take, CancellationToken ct) => throw new NotSupportedException();

        public Task ForgetConversationAsync(Guid userId, Guid conversationId, CancellationToken ct) => throw new NotSupportedException();

        public PumiStyle? Style { get; private set; }

        public Task<PumiStyle?> FindStyleAsync(Guid userId, CancellationToken ct) => Task.FromResult(Style);

        public Task SaveStyleAsync(Guid userId, PumiStyle style, CancellationToken ct)
        {
            Style = style;
            return Task.CompletedTask;
        }

        public Task AddInteractionAsync(PumiInteraction interaction, CancellationToken ct) { Interactions.Add(interaction); return Task.CompletedTask; }
        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class MinimalLedgerStub : ILedgerQueryFacade
    {
        private readonly Guid _walletId = Guid.NewGuid();
        public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(true);
        public Task<IReadOnlyList<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<WalletSummary>>([
                new WalletSummary(_walletId, "Tiền mặt", 500_000, null, false),
                new WalletSummary(Guid.NewGuid(), "Ví bí mật không nhắc tới", 9_000_000, null, false)
            ]);
        public Task<IReadOnlyList<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<PurposeSummary>>([]);
        public Task<IReadOnlyList<DailySpending>> GetDailySpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<DailySpending>>([]);

        public Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, Guid? sourceWalletId = null, Guid? purposeWalletId = null, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<SpendingGroup>>([]);
        public Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(500_000L);
        public Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) => Task.FromResult(new Dictionary<Guid, long>());
        public Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) => Task.FromResult<IReadOnlyList<Guid>>([]);
        public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(0);
        /// <summary>Provides owned goal expense identifiers for Planning notification evaluation.</summary>
        public Task<IReadOnlyList<Guid>> ListGoalExpenseEntryIdsAsync(Guid userId, Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);
        public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) => Task.FromResult(false);
        public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) => Task.FromResult(true);
        public Task<EntrySummary> GetEntryAsync(Guid userId, Guid entryId, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class MinimalPlanningStub : IPlanningQueryFacade
    {
        public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) => Task.FromResult(false);
        public Task<IReadOnlyList<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<GoalSummary>>([]);
        public Task<IReadOnlyList<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);

        public Task<PlanningBudgetOverview> GetBudgetOverviewAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(new PlanningBudgetOverview(null, null, null, []));
    }

    private sealed class NoopLedgerCommands : ILedgerCommandFacade
    {
        public Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand command, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<EntrySummary> ClassifyInTransactionAsync(Guid userId, Guid entryId, Guid? purposeId, CancellationToken ct = default, string? note = null) => throw new NotImplementedException();
        public Task AdjustManualGoalExpenseInTransactionAsync(Guid userId, Guid entryId, Guid goalId, long amountVnd, bool remove, CancellationToken ct = default, Guid? sourceWalletId = null, DateTimeOffset? occurredAt = null, string? note = null) => throw new NotImplementedException();
        public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class NoopPlanningCommands : IPlanningCommandFacade
    {
        public Task<GoalExpenseSummary> ApplyGoalExpenseInTransactionAsync(Guid userId, Guid goalId, Guid transactionId, long amountVnd, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class TestUserAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        private static readonly Guid FixedUserId = Guid.Parse("11111111-1111-4111-8111-111111111111");
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = new ClaimsIdentity(
                [
                    new Claim("sub", FixedUserId.ToString()),
                    new Claim("sid", Guid.NewGuid().ToString()),
                    new Claim("role", "User")
                ],
                "Test",
                "sub",
                "role");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "Test")));
        }
    }
}
