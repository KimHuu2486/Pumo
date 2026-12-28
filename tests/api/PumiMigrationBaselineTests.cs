// Purpose: Pin the public Pumi HTTP contract and persisted effects across AI provider changes.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Real HTTP pipeline, provider adapters and PostgreSQL. Only outbound HTTP is scripted.</summary>
public sealed class PumiMigrationBaselineTests : LedgerPlanningApiWorkflowTests
{
    private const string Root = "/api/v1/pumi";
    private const string Email = "pumi-baseline@example.com";
    private const string Password = "PumoTest!2026";

    private static void AssertFields(JsonElement payload, string expected) =>
        Assert.Equal(expected.Split(' ').Order(), payload.EnumerateObject().Select(x => x.Name).Order());

    private sealed class Model(params string[] replies) : HttpMessageHandler
    {
        public bool Agent { get; init; }
        public int Calls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal(Agent ? "agent.test" : "generativelanguage.googleapis.com", request.RequestUri!.Host);
            Assert.InRange(Calls, 0, replies.Length - 1);
            var text = replies[Calls++];
            if (text == "throttled")
            {
                var busy = new HttpResponseMessage(HttpStatusCode.BadGateway)
                {
                    Content = JsonContent.Create(new { code = "MODEL_UNAVAILABLE" })
                };
                busy.Headers.RetryAfter = new(TimeSpan.FromSeconds(17));
                return Task.FromResult(busy);
            }
            if (Agent)
            {
                var status = text.Contains("MULTIPLE_RECEIPTS") ? HttpStatusCode.UnprocessableEntity : HttpStatusCode.OK;
                return Task.FromResult(new HttpResponseMessage(status)
                {
                    Content = new StringContent(text, System.Text.Encoding.UTF8, "application/json")
                });
            }
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = JsonContent.Create(new
                {
                    candidates = new[] { new { content = new { parts = new[] { new { text } } } } }
                })
            });
        }
    }

    private static void ConfigureModel(IWebHostBuilder builder, Model model, bool textOnly = false)
    {
        if (model.Agent)
        {
            builder.UseSetting("Pumi:GeminiKey", "");
            builder.UseSetting("Pumi:Agent:BaseUrl", "https://agent.test");
            builder.UseSetting("Pumi:Agent:ServiceToken", "test-only");
            builder.UseSetting("Pumi:Agent:Receipt", (!textOnly).ToString());
            builder.UseSetting("Pumi:Agent:Text", "true");
            builder.UseSetting("Pumi:Agent:Interpret", (!textOnly).ToString());
            builder.ConfigureTestServices(collection => collection.AddHttpClient("PythonAgentClient")
                .ConfigurePrimaryHttpMessageHandler(() => model));
            return;
        }
        builder.UseSetting("Pumi:GeminiKey", "fixture-key");
        builder.UseSetting("Pumi:GeminiModel", "fixture-model");
        builder.ConfigureTestServices(collection => collection.AddHttpClient("GeminiRecognizer")
            .ConfigurePrimaryHttpMessageHandler(() => model));
    }

    private async Task<Guid> PrepareAsync(HttpClient http)
    {
        await RegisterVerifiedUserAsync(Email, "Pumi Baseline", Password);
        await LoginApiClientAsync(http, Email, Password);
        var wallet = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/ledger/source-wallets",
            new { name = "Tiền mặt", openingBalanceVnd = 500_000 });
        await AssertStateAsync(http, 0, 0, 0);
        return wallet.GetProperty("id").GetGuid();
    }

    private async Task AssertStateAsync(HttpClient http, int drafts, int interactions, int entries)
    {
        Assert.Equal(drafts + interactions, await http.GetFromJsonAsync<int>($"{Root}/usage/today"));
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PumiDbContext>();
        Assert.Equal(drafts, await db.Drafts.CountAsync());
        Assert.Equal(interactions, await db.Interactions.CountAsync());
        Assert.Equal(entries, await scope.ServiceProvider.GetRequiredService<Pumo.Ledger.LedgerDbContext>().Entries.CountAsync());
    }

    [PostgresFact]
    public async Task Receipt_RejectionIsBillableAndReplayable_ButInfrastructureFailureCanRetry()
    {
        await CheckReceiptAsync(new Model("""{"multipleReceipts":true}""", "malformed",
            """{"amountVnd":42000,"isExpense":true,"merchant":"Quán A","date":"21/11/2026"}"""));
    }

    [PostgresFact]
    public async Task Conversation_IsOwnedForgettableAndReversibleInPostgres()
    {
        var (owner, other, conversation) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        var now = DateTimeOffset.UtcNow;
        await using var scope = services.CreateAsyncScope();
        var store = scope.ServiceProvider.GetRequiredService<IDraftStore>();
        PumiInteraction Turn(Guid user, string text, int minutesAgo, Guid? id) => PumiInteraction.Create(
            user, Guid.NewGuid(), PumiInteractionKind.Clarify, "f", text, "{}", new(2026, 11, 21), now.AddMinutes(-minutesAgo), id);
        foreach (var turn in new[]
        {
            Turn(owner, "ba", 1, conversation), Turn(owner, "hai", 2, conversation), Turn(owner, "một", 3, conversation),
            Turn(owner, "cũ", 60, conversation), Turn(owner, "khác", 1, Guid.NewGuid()), Turn(owner, "rời", 1, null),
            Turn(other, "người khác", 1, conversation)
        })
        {
            await store.AddInteractionAsync(turn, default);
        }
        await store.SaveChangesAsync(default);

        Assert.Null(await store.FindStyleAsync(owner, default));
        await store.SaveStyleAsync(owner, new(), default);
        var style = new PumiStyle("to-cau", "short", true, "direct");
        await store.SaveStyleAsync(owner, style, default);
        Assert.Equal(style, await store.FindStyleAsync(owner, default));
        Assert.Null(await store.FindStyleAsync(other, default));

        async Task<string> Read(Guid user, int take = 20) => string.Join(' ',
            (await store.ListConversationAsync(user, conversation, now.AddMinutes(-30), take, default)).Select(t => t.PromptText));
        Assert.Equal("một hai ba", await Read(owner));
        Assert.Equal("hai ba", await Read(owner, 2));
        await store.ForgetConversationAsync(owner, conversation, default);
        Assert.Equal("", await Read(owner));
        Assert.Equal("người khác", await Read(other));

        var db = scope.ServiceProvider.GetRequiredService<PumiDbContext>();
        var migrator = Microsoft.EntityFrameworkCore.Infrastructure.AccessorExtensions
            .GetService<Microsoft.EntityFrameworkCore.Migrations.IMigrator>(db.Database);
        const string rows = """
            select coalesce(string_agg(concat_ws('|', "Id", "UserId", "RequestId", "PromptText", "ResponseJson", "CreatedAt"), ';' order by "Id"), '') as "Value"
            from pumi.interactions
            """;
        var before = await db.Database.SqlQueryRaw<string>(rows).SingleAsync();
        await migrator.MigrateAsync("InitialPumi");
        Assert.Equal(before, await db.Database.SqlQueryRaw<string>(rows).SingleAsync());

        // The previous release keeps writing after the rollback, and its rows survive the next upgrade.
        await db.Database.ExecuteSqlRawAsync("""
            create temp table copy as select * from pumi.interactions limit 1;
            update copy set "Id" = gen_random_uuid(), "RequestId" = gen_random_uuid(), "PromptText" = 'bản cũ';
            insert into pumi.interactions select * from copy;
            drop table copy;
            """);
        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();
        Assert.Equal(8, await db.Interactions.CountAsync(t => t.ConversationId == null));
        Assert.Equal(1, await db.Interactions.CountAsync(t => t.PromptText == "bản cũ"));
        Assert.Null(await store.FindStyleAsync(owner, default));
    }

    [PostgresFact]
    public async Task TextOnlyAgent_LeavesLocalChatAndDisabledReceiptUntouched()
    {
        var agent = new Model("""{"amountVnd":42000,"isExpense":true}""") { Agent = true };
        await using var factory = CreateApiFactory(builder => ConfigureModel(builder, agent, textOnly: true));
        using var http = factory.CreateClient();
        await PrepareAsync(http);
        var chat = await SendJsonAsync(http, HttpMethod.Post, $"{Root}/assistant/query",
            new { requestId = Guid.NewGuid(), text = "Chi 50k ăn trưa" });
        Assert.Equal(50000, chat.GetProperty("draft").GetProperty("amountVnd").GetInt64());
        using var receipt = await http.PostAsJsonAsync($"{Root}/drafts/receipt",
            new { requestId = Guid.NewGuid(), mimeType = "image/jpeg", image = new byte[] { 255, 216, 255, 1 } });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, receipt.StatusCode);
        Assert.Equal(0, agent.Calls);
        var draft = await SendJsonAsync(http, HttpMethod.Post, $"{Root}/drafts/text",
            new { requestId = Guid.NewGuid(), text = "Chi 42k" });
        Assert.Equal(42000, draft.GetProperty("amountVnd").GetInt64());
        Assert.Equal(1, agent.Calls);
        await AssertStateAsync(http, 2, 0, 0);
    }

    [PostgresFact]
    public async Task LimitedReceiptUploads_ReleaseReadersAfterInvalidJsonAndChargeConcurrentReplayOnce()
    {
        var model = new Model("""{"amountVnd":42000,"isExpense":true,"merchant":"Quán A","date":"2026-11-21"}""") { Agent = true };
        await using var factory = CreateApiFactory(builder =>
        {
            builder.UseSetting("Pumi:ReceiptConcurrency", "10");
            builder.UseSetting("Pumi:WarmReceiptQueries", "true");
            ConfigureModel(builder, model);
        });
        using var http = factory.CreateClient();
        await PrepareAsync(http);
        const string path = Root + "/drafts/receipt";
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        string[] malformedPayloads =
        [
            "{",
            """{"requestId":"00000000-0000-0000-0000-000000000001","mimeType":"image/jpeg","image":"not-base64!"}""",
            """{"requestId":"00000000-0000-0000-0000-000000000001","mimeType":"image/jpeg","image":123}"""
        ];
        foreach (var body in malformedPayloads)
        {
            using var malformed = new StringContent(body, System.Text.Encoding.UTF8, "application/json");
            using var error = await http.PostAsync(path, malformed, timeout.Token);
            Assert.Equal(HttpStatusCode.BadRequest, error.StatusCode);
        }

        var image = new byte[1024 * 1024];
        image[0] = image[2] = 255;
        image[1] = 216;
        var payload = new { requestId = Guid.NewGuid(), mimeType = "image/jpeg", image };
        var ids = await Task.WhenAll(Enumerable.Range(0, 4).Select(async _ =>
        {
            using var response = await http.PostAsJsonAsync(path, payload, timeout.Token);
            response.EnsureSuccessStatusCode();
            var draft = await response.Content.ReadFromJsonAsync<JsonElement>(timeout.Token);
            return draft.GetProperty("id").GetGuid();
        }));
        Assert.Single(ids.Distinct());
        Assert.Equal(1, model.Calls);
        await AssertStateAsync(http, 1, 0, 0);
    }

    [PostgresFact]
    public async Task LimitedReceiptUploads_KeepSizeValidationReplayAndUsage()
    {
        var model = new Model("""{"amountVnd":42000,"isExpense":true,"merchant":"Quán A","date":"2026-11-21"}""") { Agent = true };
        await using var factory = CreateApiFactory(builder =>
        {
            builder.UseSetting("Pumi:ReceiptConcurrency", "1");
            ConfigureModel(builder, model);
        });
        using var http = factory.CreateClient();
        await PrepareAsync(http);
        const string path = Root + "/drafts/receipt";
        var id = Guid.NewGuid();
        var image = new byte[5_242_881];
        image[0] = image[2] = 255;
        image[1] = 216;

        async Task<HttpResponseMessage> UploadAsync(byte[] bytes)
        {
            var body = JsonSerializer.SerializeToUtf8Bytes(new { requestId = id, mimeType = "image/jpeg", image = bytes });
            using var content = new ByteArrayContent(body);
            content.Headers.ContentType = new("application/json");
            return await http.PostAsync(path, content);
        }

        using var oversized = await UploadAsync(image);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, oversized.StatusCode);
        Array.Resize(ref image, 5_242_880);
        image[0] = 0;
        using var invalid = await UploadAsync(image);
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        Assert.Equal(0, model.Calls);

        image[0] = 255;
        using var first = await UploadAsync(image);
        first.EnsureSuccessStatusCode();
        using var replay = await UploadAsync(image);
        replay.EnsureSuccessStatusCode();
        var original = await first.Content.ReadFromJsonAsync<JsonElement>();
        var persisted = await replay.Content.ReadFromJsonAsync<JsonElement>();
        // The PostgreSQL round trip can truncate the timestamp to microseconds.
        var expiry = original.GetProperty("expiresAt").GetDateTimeOffset();
        Assert.InRange(persisted.GetProperty("expiresAt").GetDateTimeOffset(), expiry.AddMicroseconds(-1), expiry);
        foreach (var property in original.EnumerateObject().Where(x => x.Name != "expiresAt"))
            Assert.True(JsonElement.DeepEquals(property.Value, persisted.GetProperty(property.Name)), property.Name);
        Assert.Equal(1, model.Calls);
        await AssertStateAsync(http, 1, 0, 0);
    }

    [PostgresFact]
    public async Task ForecastEmailChoicesFollowTheNotificationWorkerAndPreserveSavedPreferences()
    {
        const string path = "/api/v1/notifications/preferences";
        const string overspend = path + "/forecast-overspend";
        await RegisterVerifiedUserAsync(Email, "Pumi Baseline", Password);
        var wasEnabled = false;
        foreach (var enabled in new[] { true, false, true })
        {
            await using var factory = CreateApiFactory(builder =>
            {
                builder.UseSetting("Pumi:ForecastNotices", enabled.ToString());
                builder.UseSetting("Pumi:Forecast", (!enabled).ToString());
            });
            using var http = factory.CreateClient();
            await LoginApiClientAsync(http, Email, Password);
            var items = await http.GetFromJsonAsync<JsonElement[]>(path);
            Assert.Equal(enabled ? 13 : 11, items!.Length);
            foreach (var kind in new[] { "forecast-overspend", "runway-low" })
                Assert.Equal(enabled, items.Any(item => item.GetProperty("kind").GetString() == kind));
            if (enabled && wasEnabled)
                Assert.True(items.Single(item => item.GetProperty("kind").GetString() == "forecast-overspend")
                    .GetProperty("emailEnabled").GetBoolean());
            using var saved = await http.PutAsJsonAsync(overspend, new { emailEnabled = enabled });
            wasEnabled |= enabled;
            Assert.Equal(enabled ? HttpStatusCode.NoContent : HttpStatusCode.NotFound, saved.StatusCode);
        }
    }

    [PostgresFact]
    public async Task AgentThrottle_PreservesQuotaAndLetsTheUserRetryTheSameReceipt()
    {
        var model = new Model("throttled",
            """{"amountVnd":42000,"isExpense":true,"merchant":"Quán A","date":"2026-11-21"}""") { Agent = true };
        await using var factory = CreateApiFactory(builder => ConfigureModel(builder, model));
        using var http = factory.CreateClient();
        await PrepareAsync(http);
        const string path = Root + "/drafts/receipt";
        var request = new { requestId = Guid.NewGuid(), mimeType = "image/jpeg", image = new byte[] { 255, 216, 255, 1 } };
        using var limited = await http.PostAsJsonAsync(path, request);
        Assert.Equal(HttpStatusCode.BadGateway, limited.StatusCode);
        Assert.Equal(TimeSpan.FromSeconds(17), limited.Headers.RetryAfter?.Delta);
        var problem = await limited.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("17 giây", problem.GetProperty("detail").GetString());
        Assert.Equal(1, model.Calls);
        await AssertStateAsync(http, 0, 0, 0);

        var draft = await SendJsonAsync(http, HttpMethod.Post, path, request);
        var replay = await SendJsonAsync(http, HttpMethod.Post, path, request);
        Assert.Equal(draft.GetProperty("id").GetGuid(), replay.GetProperty("id").GetGuid());
        Assert.Equal(2, model.Calls);
        await AssertStateAsync(http, 1, 0, 0);
    }

    [PostgresFact]
    public async Task AgentReceipt_PreservesRefusalReplayAndTechnicalRetry()
    {
        await CheckReceiptAsync(new Model("""{"code":"MULTIPLE_RECEIPTS"}""", "malformed",
            """{"amountVnd":42000,"isExpense":true,"merchant":"Quán A","date":"2026-11-21"}""") { Agent = true });
    }

    private async Task CheckReceiptAsync(Model model)
    {
        await using var factory = CreateApiFactory(builder => ConfigureModel(builder, model));
        using var http = factory.CreateClient();
        await PrepareAsync(http);
        const string path = Root + "/drafts/receipt";
        var rejected = new { requestId = Guid.NewGuid(), mimeType = "image/jpeg", image = new byte[] { 255, 216, 255, 1 } };

        for (var attempt = 0; attempt < 2; attempt++)
        {
            using var response = await http.PostAsJsonAsync(path, rejected);
            Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
            var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Contains("nhiều hóa đơn", problem.GetProperty("detail").GetString());
            Assert.Equal(1, model.Calls);
            await AssertStateAsync(http, 0, 1, 0);
        }

        var retry = rejected with { requestId = Guid.NewGuid() };
        using var failed = await http.PostAsJsonAsync(path, retry);
        Assert.Equal(HttpStatusCode.BadGateway, failed.StatusCode);
        Assert.Equal(2, model.Calls);
        await AssertStateAsync(http, 0, 1, 0);

        var start = clock.GetUtcNow();
        var draft = await SendJsonAsync(http, HttpMethod.Post, path, retry);
        AssertFields(draft, "id amountVnd isExpense cancelled transactionId receiptDate merchant expiresAt note " +
            "occurredDate sourceWalletId purposeWalletId goalId missingFields candidateSourceWallets candidatePurposeWallets candidateGoals");
        Assert.Equal(42000, draft.GetProperty("amountVnd").GetInt64());
        Assert.Equal("Quán A", draft.GetProperty("merchant").GetString());
        Assert.Equal("2026-11-21", draft.GetProperty("receiptDate").GetString());
        Assert.InRange(draft.GetProperty("expiresAt").GetDateTimeOffset(), start.AddHours(24), clock.GetUtcNow().AddHours(24));
        var replay = await SendJsonAsync(http, HttpMethod.Post, path, retry);
        Assert.Equal(draft.GetProperty("id").GetGuid(), replay.GetProperty("id").GetGuid());
        Assert.Equal(3, model.Calls);
        await AssertStateAsync(http, 1, 1, 0);
    }

    [PostgresFact]
    public async Task TextAndAssistant_SurviveSwitchToLocal_WithoutSecondChargeOrDuplicateEntry()
    {
        await CheckRollbackAsync(new Model("""{"amountVnd":50000,"isExpense":true}""",
            """{"intent":"balance","sourceWalletHint":"Tiền mặt"}"""));
    }

    [PostgresFact]
    public async Task AgentTextAndAssistant_PreserveReplayAndConfirmationAfterRollback()
    {
        await CheckRollbackAsync(new Model("""{"amountVnd":50000,"isExpense":true}""",
            JsonSerializer.Serialize(new PumiAiIntentResult("balance", SourceWalletHint: "Tiền mặt"),
                JsonSerializerOptions.Web)) { Agent = true });
    }

    private async Task CheckRollbackAsync(Model model)
    {
        await using var factory = CreateApiFactory(builder => ConfigureModel(builder, model));
        using var http = factory.CreateClient();
        var wallet = await PrepareAsync(http);
        var text = new { requestId = Guid.NewGuid(), text = "Chi 50k ăn trưa" };
        var draft = await SendJsonAsync(http, HttpMethod.Post, $"{Root}/drafts/text", text);
        var id = draft.GetProperty("id").GetGuid();
        Assert.Equal(50000, draft.GetProperty("amountVnd").GetInt64());
        Assert.True(draft.GetProperty("isExpense").GetBoolean());
        Assert.Equal(JsonValueKind.Null, draft.GetProperty("expiresAt").ValueKind);
        var query = new { requestId = Guid.NewGuid(), text = "Số dư ví Tiền mặt?" };
        var answer = await SendJsonAsync(http, HttpMethod.Post, $"{Root}/assistant/query", query);
        AssertFields(answer, "kind message usageToday draft clarify answer compare suggestion");
        AssertFields(answer.GetProperty("answer"), "scopeLabel asOf startOn endOnInclusive totalIncomeVnd totalExpenseVnd " +
            "unclassifiedExpenseVnd goalExpenseVnd hasUnknownData unknownReason wallets");
        Assert.Equal("answer", answer.GetProperty("kind").GetString());
        Assert.Equal(2, answer.GetProperty("usageToday").GetInt32());
        Assert.Equal(500000, answer.GetProperty("answer").GetProperty("wallets")[0].GetProperty("balanceVnd").GetInt64());
        Assert.Equal(2, model.Calls);
        await AssertStateAsync(http, 1, 1, 0);

        // Another API host serving the same database after a rollback, with no model configured.
        await using var local = CreateApiFactory(builder => builder.UseSetting("Pumi:GeminiKey", ""));
        using var client = local.CreateClient();
        await LoginApiClientAsync(client, Email, Password);
        var replay = await SendJsonAsync(client, HttpMethod.Post, $"{Root}/drafts/text", text);
        Assert.Equal(id, replay.GetProperty("id").GetGuid());
        var saved = await SendJsonAsync(client, HttpMethod.Post, $"{Root}/assistant/query", query);
        Assert.True(JsonElement.DeepEquals(answer, saved));
        await AssertStateAsync(client, 1, 1, 0);
        var purpose = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/ledger/purpose-wallets", new { name = "Ăn uống" });
        var confirmation = new
        {
            sourceWalletId = wallet,
            purposeWalletId = purpose.GetProperty("id").GetGuid(),
            isExpense = true,
            amountVnd = 50000,
            occurredAt = clock.GetUtcNow().AddMinutes(-1)
        };
        var path = $"{Root}/drafts/{id}/confirmation";
        var confirmed = await SendJsonAsync(client, HttpMethod.Put, path, confirmation);
        var repeated = await SendJsonAsync(client, HttpMethod.Put, path, confirmation);
        Assert.Equal(confirmed.GetProperty("transactionId").GetGuid(), repeated.GetProperty("transactionId").GetGuid());
        await AssertStateAsync(client, 1, 1, 1);
        var wallets = await client.GetFromJsonAsync<Pumo.Ledger.WalletSummary[]>("/api/v1/ledger/source-wallets");
        Assert.Equal(450_000, wallets!.Single(item => item.Id == wallet).BalanceVnd);
    }
}
