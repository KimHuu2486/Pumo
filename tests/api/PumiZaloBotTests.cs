// Purpose: Verify Zalo Pumi Bot pairing, webhook verification, idempotency, draft confirmation and Q&A replies.
using System.Collections.Concurrent;
using System.Data;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Pumi.Api;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiZaloBotTests
{
    private const string WebhookSecret = "test-zalo-bot-webhook-secret-token";

    [Fact]
    public void LinkCodeGenerator_ProducesUnambiguousCodesAndDeterministicHashes()
    {
        var code = BotLinkCodeGenerator.GenerateCode();
        Assert.Equal(8, code.Length);
        Assert.Matches("^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$", code);
        Assert.Equal(
            BotLinkCodeGenerator.HashCode("pumo-zalo-bot", code.ToLowerInvariant()),
            BotLinkCodeGenerator.HashCode("pumo-zalo-bot", $"  {code}  "));
        Assert.NotEqual(
            BotLinkCodeGenerator.HashCode("pumo-zalo-bot", "ABCDEFGH"),
            BotLinkCodeGenerator.HashCode("pumo-zalo-bot", "ABCDEFGJ"));
    }

    [Fact]
    public void IsPairingCommand_MatchesChannelDisconnectSemantics()
    {
        // Zalo only executes exact /ngat or /unlink; extended strings fall through to the assistant.
        Assert.True(PumiBotCommon.IsPairingCommand("/ngat", allowStartCommand: false));
        Assert.True(PumiBotCommon.IsPairingCommand("  /UNLINK  ", allowStartCommand: false));
        Assert.True(PumiBotCommon.IsPairingCommand("/ketnoi ABCD2345", allowStartCommand: false));
        Assert.False(PumiBotCommon.IsPairingCommand("/ngat abc", allowStartCommand: false));
        Assert.False(PumiBotCommon.IsPairingCommand("/ngat@PumiBot", allowStartCommand: false));
        Assert.False(PumiBotCommon.IsPairingCommand("/unlink now", allowStartCommand: false));
        Assert.False(PumiBotCommon.IsPairingCommand("/start ABCD2345", allowStartCommand: false));

        // Telegram normalizes slash commands with @bot suffixes and accepts /start pairing links.
        Assert.True(PumiBotCommon.IsPairingCommand("/ngat", allowStartCommand: true));
        Assert.True(PumiBotCommon.IsPairingCommand("/ngat@PumiBot", allowStartCommand: true));
        Assert.True(PumiBotCommon.IsPairingCommand("/unlink", allowStartCommand: true));
        Assert.True(PumiBotCommon.IsPairingCommand("/start ABCD2345", allowStartCommand: true));
    }

    [Fact]
    public void ReplyFormatter_FormatsDraftWalletPickerAndAssistantReply()
    {
        var draft = new DraftSummary(
            Guid.NewGuid(),
            30_000,
            true,
            false,
            null,
            Note: "Ăn sáng",
            OccurredDate: new DateOnly(2026, 12, 30),
            CandidateSourceWallets:
            [
                new PumiNamedOption(Guid.NewGuid(), "Tiền mặt", "source", 100_000),
                new PumiNamedOption(Guid.NewGuid(), "MBbank", "source", 500_000)
            ]);

        var prompt = BotReplyFormatter.FormatDraftPrompt(draft);
        Assert.Contains("30.000 ₫", prompt);
        Assert.Contains("1. Tiền mặt", prompt);
        Assert.Contains("2. MBbank", prompt);
        Assert.Contains("ok 1", prompt);

        var saved = BotReplyFormatter.FormatSavedConfirmation(draft, "MBbank");
        Assert.Contains("Đã lưu giao dịch", saved);
        Assert.Contains("MBbank", saved);
    }

    [Fact]
    public void HttpClient_VerifiesWebhookSecretInConstantTime()
    {
        using var client = new ZaloBotHttpClient(new ZaloBotOptions
        {
            Token = "bot-token-123",
            WebhookSecret = WebhookSecret,
            BotUsername = "@PumiBot"
        });

        Assert.True(client.IsConfigured);
        Assert.Equal("@PumiBot", client.BotUsername);
        Assert.True(client.VerifyWebhookSecret(WebhookSecret));
        Assert.False(client.VerifyWebhookSecret("wrong-secret"));
        Assert.False(client.VerifyWebhookSecret(null));
        Assert.False(client.VerifyWebhookSecret(""));
        Assert.Equal(
            "https://bot-api.zapps.me/bot123456:abc-DEF_789/sendMessage",
            ZaloBotHttpClient.BuildSendMessageEndpoint("https://bot-api.zapps.me/", "123456:abc-DEF_789"));
        Assert.Equal(
            "https://bot-api.zapps.me/bot123456:a%2Fb/sendMessage",
            ZaloBotHttpClient.BuildSendMessageEndpoint("", "123456:a/b"));
    }

    [Fact]
    public async Task WebhookEndpoint_Returns503WhenUnconfigured()
    {
        await using var app = CreateTestApp(botClient: null);
        await app.StartAsync();
        var client = app.GetTestClient();

        using var response = await client.PostAsJsonAsync("/api/v1/pumi/zalo-bot/webhook", new { });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }

    [Theory]
    [InlineData(null, true)]
    [InlineData(400, false)]
    [InlineData(403, false)]
    [InlineData(408, true)]
    [InlineData(429, true)]
    [InlineData(502, true)]
    public async Task WebhookEndpoint_RetriesOnlyTransientSendsAndAcknowledgesDuplicates(int? status, bool retryable)
    {
        var bot = new FakeZaloBotClient(WebhookSecret) { FailNextSend = true, FailureStatus = (HttpStatusCode?)status };
        await using var app = CreateTestApp(bot);
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Bot-Api-Secret-Token", WebhookSecret);
        var update = new
        {
            update_id = 42,
            message = new { message_id = "42", chat = new { id = "123", type = "private" }, text = "/help" }
        };
        const string path = "/api/v1/pumi/zalo-bot/webhook";
        using var first = await client.PostAsJsonAsync(path, update);
        Assert.Equal(retryable ? HttpStatusCode.ServiceUnavailable : HttpStatusCode.OK, first.StatusCode);
        using var retry = await client.PostAsJsonAsync(path, update);
        using var duplicate = await client.PostAsJsonAsync(path, update);
        Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
        Assert.Equal(HttpStatusCode.OK, duplicate.StatusCode);
        if (retryable) Assert.Single(bot.SentMessages);
        else Assert.Empty(bot.SentMessages);
    }

    [Fact]
    public async Task WebhookEndpoint_RejectsInvalidSecretAndAcceptsPing()
    {
        var fakeBot = new FakeZaloBotClient(WebhookSecret);
        await using var app = CreateTestApp(fakeBot);
        await app.StartAsync();
        var client = app.GetTestClient();

        using var badRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/pumi/zalo-bot/webhook")
        {
            Content = new StringContent("""{"event_name":"message.text.received"}""", Encoding.UTF8, "application/json")
        };
        badRequest.Headers.Add("X-Bot-Api-Secret-Token", "bad");
        using var forbidden = await client.SendAsync(badRequest);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);

        using var pingRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/pumi/zalo-bot/webhook")
        {
            Content = new StringContent("""{"ok":true}""", Encoding.UTF8, "application/json")
        };
        pingRequest.Headers.Add("X-Bot-Api-Secret-Token", WebhookSecret);
        using var pingOk = await client.SendAsync(pingRequest);
        Assert.Equal(HttpStatusCode.OK, pingOk.StatusCode);
        Assert.Empty(fakeBot.SentMessages);
    }

    [Fact]
    public async Task PairingAndDelivery_RespectConcurrentChangesAndRetryOnlyTheReply()
    {
        var userId = Guid.NewGuid();
        var walletCash = new WalletSummary(Guid.NewGuid(), "Tiền mặt", 500_000, null, false, SourceType: "cash", ConfirmedBalanceVnd: 500_000);
        var walletBank = new WalletSummary(Guid.NewGuid(), "MBbank", 2_000_000, null, false, SourceType: "bank", ConfirmedBalanceVnd: 2_000_000);
        var fakeBot = new FakeZaloBotClient(WebhookSecret);
        var store = new InMemoryZaloBotStore();
        var draftStore = new InMemoryDraftStore();
        var ledger = new FakeLedgerFacade([walletCash, walletBank]);
        var planning = new FakePlanningFacade();
        var uow = new NoopUnitOfWork();
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 30, 6, 0, 0, TimeSpan.Zero));
        var draftService = new DraftService(draftStore, new LocalHeuristicTextRecognizer(), clock);
        var draftWorkflow = new DraftWorkflow(uow, draftService, ledger, ledger, planning);
        var assistant = new PumiAssistantService(
            uow, draftStore, draftService, new LocalHeuristicTextRecognizer(), ledger, planning, clock);
        var service = new PumiZaloBotService(uow, store, assistant, draftWorkflow, draftService, clock, ledger, planning, fakeBot);
        Task Send(string id, string text) =>
            service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage(id, "chat", "private", "user", "Test", text));

        var stale = await service.CreateLinkCodeAsync(userId);
        uow.BeforeOwnerLock = () => store.DeleteLinkCodeAsync(userId, default);
        await Send("expired", stale.Command);
        Assert.False((await service.GetStatusAsync(userId)).Linked);

        var pairing = await service.CreateLinkCodeAsync(userId);
        fakeBot.FailNextSend = true;
        await Assert.ThrowsAsync<HttpRequestException>(() => Send("pair", pairing.Command));
        await Send("pair", pairing.Command);
        Assert.Contains("Đã kết nối Pumo", fakeBot.SentMessages.Last().Text);
        var count = fakeBot.SentMessages.Count;
        await Send("pair", pairing.Command);
        Assert.Equal(count, fakeBot.SentMessages.Count);

        uow.BeforeOwnerLock = () => service.UnlinkAsync(userId);
        await Send("late", "/reset");
        Assert.False((await service.GetStatusAsync(userId)).Linked);
    }

    [Fact]
    public async Task QuickCommands_OnlyLinkedPrivateChatsSeeConfirmedBalancesAndCurrentBudget()
    {
        var owner = Guid.NewGuid();
        var food = Guid.NewGuid();
        var fuel = Guid.NewGuid();
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 30, 6, 0, 0, TimeSpan.Zero));
        var ledger = new FakeLedgerFacade([
            new WalletSummary(Guid.NewGuid(), "Ví chính", 10, null, false, ConfirmedBalanceVnd: 250_000),
            new WalletSummary(Guid.NewGuid(), "Ví cũ", 60_000, null, false, ArchivedAt: clock.GetUtcNow())
        ], [new PurposeSummary(food, "Ăn uống", true), new PurposeSummary(fuel, "Xăng", true)], 3);
        var planning = new FakePlanningFacade(new BudgetSummary(Guid.NewGuid(), new DateOnly(2026, 12, 1),
            new DateOnly(2027, 1, 1), 250_000, 0, 0,
            [new BudgetLine(food, 100_000, 125_000, -25_000), new BudgetLine(fuel, 50_000, 40_000, 10_000)]));
        var bot = new FakeZaloBotClient(WebhookSecret);
        var store = new InMemoryZaloBotStore();
        var drafts = new InMemoryDraftStore();
        var uow = new NoopUnitOfWork();
        var recognizer = new LocalHeuristicTextRecognizer();
        var service = new DraftService(drafts, recognizer, clock);
        var workflow = new DraftWorkflow(uow, service, ledger, ledger, planning);
        var assistant = new PumiAssistantService(uow, drafts, service, recognizer, ledger, planning, clock);
        var zalo = new PumiZaloBotService(uow, store, assistant, workflow, service, clock, ledger, planning, bot);
        Task Send(string text, string type = "private") => zalo.HandleWebhookMessageAsync(
            new ZaloBotIncomingMessage(Guid.NewGuid().ToString(), "chat", type, "sender", "Pumo", text));

        await Send("/sodu");
        Assert.Contains("chưa kết nối", bot.SentMessages.Last().Text);
        await Send((await zalo.CreateLinkCodeAsync(owner)).Command);
        await Send("/help");
        Assert.Contains("/sodu", bot.SentMessages.Last().Text);
        Assert.Contains("/ngansach", bot.SentMessages.Last().Text);
        var before = bot.SentMessages.Count;
        await Send("/ngansach", "group");
        Assert.Equal(before, bot.SentMessages.Count);
        await Send("/sodu@PumiBot");
        var balance = bot.SentMessages.Last().Text;
        Assert.Contains("250.000 ₫", balance);
        Assert.DoesNotContain("Ví cũ", balance);
        Assert.Contains("3 giao dịch chờ phân loại", balance);
        await Send("/ngansach");
        var budget = bot.SentMessages.Last().Text;
        Assert.Contains("01/12 – 31/12", budget);
        Assert.Contains("Vượt ngân sách: 15.000 ₫", budget);
        Assert.Contains("🚨 Ăn uống", budget);
        Assert.Contains("⚠️ Xăng", budget);
        Assert.Equal(0, await service.CountTodayAsync(owner));
        Assert.Empty(ledger.RecordedEntries);
    }

    [Fact]
    public async Task FullLifecycle_LinkDraftConfirmMultiWalletCancelQueryResetQuotaAndUnlink()
    {
        var userId = Guid.NewGuid();
        var walletCash = new WalletSummary(Guid.NewGuid(), "Tiền mặt", 500_000, null, false, SourceType: "cash", ConfirmedBalanceVnd: 500_000);
        var walletBank = new WalletSummary(Guid.NewGuid(), "MBbank", 2_000_000, null, false, SourceType: "bank", ConfirmedBalanceVnd: 2_000_000);
        var fakeBot = new FakeZaloBotClient(WebhookSecret);
        var store = new InMemoryZaloBotStore();
        var draftStore = new InMemoryDraftStore();
        var ledger = new FakeLedgerFacade([walletCash, walletBank]);
        var planning = new FakePlanningFacade();
        var uow = new NoopUnitOfWork();
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 30, 6, 0, 0, TimeSpan.Zero));
        var draftService = new DraftService(draftStore, new LocalHeuristicTextRecognizer(), clock);
        var draftWorkflow = new DraftWorkflow(uow, draftService, ledger, ledger, planning);
        var assistant = new PumiAssistantService(
            uow, draftStore, draftService, new LocalHeuristicTextRecognizer(), ledger, planning, clock);
        var service = new PumiZaloBotService(uow, store, assistant, draftWorkflow, draftService, clock, ledger, planning, fakeBot);

        // Unlinked status and guidance message
        var initialStatus = await service.GetStatusAsync(userId);
        Assert.True(initialStatus.Enabled);
        Assert.False(initialStatus.Linked);

        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-unlinked", "chat-1", "private", "z-1", "Thức", "xin chào"));
        Assert.Contains("chưa kết nối", fakeBot.SentMessages.Last().Text);

        // Group chat messages are silently ignored
        var countBeforeGroup = fakeBot.SentMessages.Count;
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-group", "group-1", "group", "z-1", "Thức", "ăn sáng 30k"));
        Assert.Equal(countBeforeGroup, fakeBot.SentMessages.Count);

        // Generate pairing code and redeem via /ketnoi
        var pairing = await service.CreateLinkCodeAsync(userId);
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-link", "chat-1", "private", "z-1", "Thức", pairing.Command));
        Assert.Contains("Đã kết nối Pumo", fakeBot.SentMessages.Last().Text);

        var linkedStatus = await service.GetStatusAsync(userId);
        Assert.True(linkedStatus.Linked);
        Assert.Equal("Thức", linkedStatus.DisplayName);

        // Zalo requires explicit consent. Other owners and muted chats receive nothing.
        Assert.False(linkedStatus.AlertsEnabled);
        var dispatcher = new PumiZaloNotificationDispatcher(store, fakeBot);
        Task Notify(Guid owner) => dispatcher.TryNotifyAsync(owner, Pumo.Notifications.NotificationKinds.BudgetNear,
            "Sắp chạm hạn mức", "Đã dùng 85%.");
        var before = fakeBot.SentMessages.Count;
        await Notify(userId);
        Assert.Equal(before, fakeBot.SentMessages.Count);
        Assert.True((await service.SetAlertsEnabledAsync(userId, true)).AlertsEnabled);
        await Notify(Guid.NewGuid());
        await Notify(userId);
        Assert.Equal(before + 1, fakeBot.SentMessages.Count);
        Assert.Equal("chat-1", fakeBot.SentMessages.Last().ChatId);
        Assert.Contains("⚠️ Sắp chạm hạn mức", fakeBot.SentMessages.Last().Text);
        fakeBot.FailNextSend = true;
        await Notify(userId);
        Assert.False((await service.SetAlertsEnabledAsync(userId, false)).AlertsEnabled);
        await Notify(userId);
        Assert.Equal(before + 1, fakeBot.SentMessages.Count);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => service.SetAlertsEnabledAsync(Guid.NewGuid(), true));

        // Replaying the same pairing code fails because it is single-use
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-link-replay", "chat-2", "private", "z-2", "Khác", pairing.Command));
        Assert.Contains("không hợp lệ", fakeBot.SentMessages.Last().Text);

        // Expense message creates pending draft with numbered wallet choices
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-exp-1", "chat-1", "private", "z-1", "Thức", "Chi ăn sáng 30k"));
        var draftPrompt = fakeBot.SentMessages.Last().Text;
        Assert.Contains("30.000 ₫", draftPrompt);
        Assert.Contains("ok 1", draftPrompt);

        // Duplicate message_id replay is ignored idempotently
        var countBeforeReplay = fakeBot.SentMessages.Count;
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-exp-1", "chat-1", "private", "z-1", "Thức", "Chi ăn sáng 30k"));
        Assert.Equal(countBeforeReplay, fakeBot.SentMessages.Count);

        // Reading financial summaries must leave the numbered draft and AI quota intact.
        var quota = await draftService.CountTodayAsync(userId);
        var pending = (await store.FindLinkByUserAsync(userId, default))!.PendingDraftId;
        Assert.NotNull(pending);
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("balance", "chat-1", "private", "z-1", "Thức", " /SODU "));
        Assert.Contains("2.500.000 ₫", fakeBot.SentMessages.Last().Text);
        Assert.Contains("MBbank", fakeBot.SentMessages.Last().Text);
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("budget", "chat-1", "private", "z-1", "Thức", "/ngansach"));
        Assert.Contains("Chưa có kỳ ngân sách đang mở", fakeBot.SentMessages.Last().Text);
        Assert.Equal(quota, await draftService.CountTodayAsync(userId));
        Assert.Equal(pending, (await store.FindLinkByUserAsync(userId, default))!.PendingDraftId);
        Assert.Empty(ledger.RecordedEntries);

        // Confirm draft choosing wallet #2 (MBbank)
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-ok-2", "chat-1", "private", "z-1", "Thức", "ok 2"));
        Assert.Contains("Đã lưu giao dịch", fakeBot.SentMessages.Last().Text);
        Assert.Contains("MBbank", fakeBot.SentMessages.Last().Text);
        Assert.Single(ledger.RecordedEntries);
        Assert.Equal(walletBank.Id, ledger.RecordedEntries[0].SourceWalletId);
        Assert.Equal(30_000, ledger.RecordedEntries[0].AmountVnd);

        // Second expense draft cancelled via "hủy"
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-exp-2", "chat-1", "private", "z-1", "Thức", "Chi đổ xăng 50k"));
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-cancel", "chat-1", "private", "z-1", "Thức", "hủy"));
        Assert.Contains("Đã hủy bản nháp", fakeBot.SentMessages.Last().Text);
        Assert.Single(ledger.RecordedEntries);

        // Balance Q&A works through existing PumiAssistantService
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-q", "chat-1", "private", "z-1", "Thức", "Ví Tiền mặt còn bao nhiêu?"));
        Assert.Contains("500.000", fakeBot.SentMessages.Last().Text);

        // Quick commands: /luot, /moi, /ngat
        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-quota", "chat-1", "private", "z-1", "Thức", "/luot"));
        Assert.Contains("/15 lượt Pumi", fakeBot.SentMessages.Last().Text);

        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-reset", "chat-1", "private", "z-1", "Thức", "/moi"));
        Assert.Contains("cuộc trò chuyện mới", fakeBot.SentMessages.Last().Text);

        await service.HandleWebhookMessageAsync(new ZaloBotIncomingMessage("m-unlink", "chat-1", "private", "z-1", "Thức", "/ngat"));
        Assert.Contains("Đã ngắt kết nối", fakeBot.SentMessages.Last().Text);
        Assert.False((await service.GetStatusAsync(userId)).Linked);
    }

    private static WebApplication CreateTestApp(IZaloBotClient? botClient)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 30, 6, 0, 0, TimeSpan.Zero));
        builder.Services.AddSingleton<TimeProvider>(clock);
        builder.Services.AddSingleton<IUnitOfWork, NoopUnitOfWork>();
        builder.Services.AddSingleton<IDraftStore, InMemoryDraftStore>();
        builder.Services.AddSingleton<IZaloBotStore, InMemoryZaloBotStore>();
        builder.Services.AddSingleton<IPumiTextRecognizer, LocalHeuristicTextRecognizer>();
        var ledger = new FakeLedgerFacade([]);
        builder.Services.AddSingleton<ILedgerQueryFacade>(ledger);
        builder.Services.AddSingleton<ILedgerCommandFacade>(ledger);
        var planning = new FakePlanningFacade();
        builder.Services.AddSingleton<IPlanningQueryFacade>(planning);
        builder.Services.AddSingleton<IPlanningCommandFacade>(planning);
        builder.Services.AddScoped<DraftService>();
        builder.Services.AddScoped<DraftWorkflow>();
        builder.Services.AddScoped<PumiAssistantService>();
        builder.Services.AddScoped<PumiZaloBotService>();
        builder.Services.AddRateLimiter(options =>
        {
            options.AddPolicy("zalo-bot-webhook", _ => System.Threading.RateLimiting.RateLimitPartition.GetNoLimiter("test"));
        });
        if (botClient is not null)
        {
            builder.Services.AddSingleton(botClient);
        }

        var app = builder.Build();
        app.UseRateLimiter();
        app.MapPumiZaloBotWebhook();
        return app;
    }

    private sealed class FakeZaloBotClient(string secret) : IZaloBotClient
    {
        public List<(string ChatId, string Text)> SentMessages { get; } = [];
        public HttpStatusCode? FailureStatus { get; init; }
        public bool FailNextSend { get; set; }
        public bool IsConfigured => true;
        public string? BotUsername => "@PumiBot";
        public bool VerifyWebhookSecret(string? providedSecret) =>
            string.Equals(providedSecret, secret, StringComparison.Ordinal);

        public Task SendMessageAsync(string chatId, string text, CancellationToken ct = default)
        {
            if (FailNextSend)
            {
                FailNextSend = false;
                throw new HttpRequestException("Provider rejected reply", null, FailureStatus);
            }
            SentMessages.Add((chatId, text));
            return Task.CompletedTask;
        }
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private sealed class NoopUnitOfWork : IUnitOfWork
    {
        public Task ExecuteInTransactionAsync(Func<CancellationToken, Task> action, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default) =>
            action(ct);

        public Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> action, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default) =>
            action(ct);

        public Func<Task>? BeforeOwnerLock { get; set; }
        public Task AcquireOwnerLockAsync(Guid ownerId, int namespaceId = AdvisoryLockNamespaces.Owner, CancellationToken ct = default)
        {
            var action = BeforeOwnerLock;
            BeforeOwnerLock = null;
            return action?.Invoke() ?? Task.CompletedTask;
        }

        public Task AcquireKeyLockAsync(string key, int namespaceId, CancellationToken ct = default) =>
            Task.CompletedTask;
    }

    private sealed class InMemoryZaloBotStore : FakeBotDeliveryStore, IZaloBotStore
    {
        private readonly ConcurrentDictionary<Guid, ZaloBotLink> _links = new();
        private readonly ConcurrentDictionary<Guid, ZaloBotLinkCode> _codes = new();


        public Task<ZaloBotLink?> FindLinkByUserAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(_links.GetValueOrDefault(userId));

        public Task<ZaloBotLink?> FindLinkByChatAsync(string chatId, CancellationToken ct) =>
            Task.FromResult(_links.Values.FirstOrDefault(x => x.ZaloChatId == chatId));

        public Task<ZaloBotLink?> FindLinkByZaloUserAsync(string zaloUserId, CancellationToken ct) =>
            Task.FromResult(_links.Values.FirstOrDefault(x => x.ZaloUserId == zaloUserId));

        public Task UpsertLinkAsync(ZaloBotLink link, CancellationToken ct)
        {
            _links[link.UserId] = new ZaloBotLink
            {
                UserId = link.UserId,
                ZaloChatId = link.ZaloChatId,
                ZaloUserId = link.ZaloUserId,
                DisplayName = link.DisplayName,
                ConversationId = link.ConversationId,
                PendingDraftId = link.PendingDraftId,
                LinkedAt = link.LinkedAt,
                LastInteractionAt = link.LastInteractionAt,
                AlertsEnabled = link.AlertsEnabled
            };
            return Task.CompletedTask;
        }

        public Task<bool> ConsumeCodeAsync(Guid userId, string hash, DateTimeOffset now, CancellationToken ct) =>
            Task.FromResult(_codes.TryGetValue(userId, out var code) && code.CodeHash == hash &&
                code.ExpiresAt > now && _codes.TryRemove(new KeyValuePair<Guid, ZaloBotLinkCode>(userId, code)));

        public Task<bool> UpdateConversationAsync(ZaloBotLink link, Guid nextConversation, CancellationToken ct)
        {
            if (!_links.TryGetValue(link.UserId, out var current) || current.LinkedAt != link.LinkedAt ||
                current.ZaloChatId != link.ZaloChatId || current.ConversationId != link.ConversationId)
                return Task.FromResult(false);
            current.ConversationId = nextConversation;
            current.PendingDraftId = link.PendingDraftId;
            current.LastInteractionAt = link.LastInteractionAt;
            return Task.FromResult(true);
        }

        public Task DeleteLinkAsync(Guid userId, CancellationToken ct)
        {
            _links.TryRemove(userId, out _);
            return Task.CompletedTask;
        }

        public Task UpsertLinkCodeAsync(ZaloBotLinkCode code, CancellationToken ct)
        {
            _codes[code.UserId] = code;
            return Task.CompletedTask;
        }

        public Task<ZaloBotLinkCode?> FindLinkCodeByHashAsync(string codeHash, CancellationToken ct) =>
            Task.FromResult(_codes.Values.FirstOrDefault(x => x.CodeHash == codeHash));

        public Task DeleteLinkCodeAsync(Guid userId, CancellationToken ct)
        {
            _codes.TryRemove(userId, out _);
            return Task.CompletedTask;
        }

        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class InMemoryDraftStore : IDraftStore
    {
        private readonly List<Draft> _drafts = [];
        private readonly List<PumiInteraction> _interactions = [];

        public Task<Draft?> FindDraftAsync(Guid userId, Guid draftId, CancellationToken ct) =>
            Task.FromResult(_drafts.SingleOrDefault(x => x.UserId == userId && x.Id == draftId));

        public Task<Draft?> FindDraftByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
            Task.FromResult(_drafts.SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));

        public Task<int> CountDraftsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct) =>
            Task.FromResult(_drafts.Count(x => x.UserId == userId && x.BusinessDate == businessDate));

        public Task AddDraftAsync(Draft draft, CancellationToken ct)
        {
            _drafts.Add(draft);
            return Task.CompletedTask;
        }

        public Task<PumiInteraction?> FindInteractionByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
            Task.FromResult(_interactions.SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));

        public Task<int> CountInteractionsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct) =>
            Task.FromResult(_interactions.Count(x => x.UserId == userId && x.BusinessDate == businessDate));

        public Task AddInteractionAsync(PumiInteraction interaction, CancellationToken ct)
        {
            _interactions.Add(interaction);
            return Task.CompletedTask;
        }

        public Task<IReadOnlyList<PumiInteraction>> ListConversationAsync(Guid userId, Guid conversationId, DateTimeOffset since, int take, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<PumiInteraction>>([]);

        public Task ForgetConversationAsync(Guid userId, Guid conversationId, CancellationToken ct) =>
            Task.CompletedTask;

        public Task<PumiStyle?> FindStyleAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult<PumiStyle?>(null);

        public Task SaveStyleAsync(Guid userId, PumiStyle style, CancellationToken ct) =>
            Task.CompletedTask;

        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class FakeLedgerFacade(IReadOnlyList<WalletSummary> wallets, IReadOnlyList<PurposeSummary>? purposes = null, int unclassified = 0) : ILedgerQueryFacade, ILedgerCommandFacade
    {
        public List<EntrySummary> RecordedEntries { get; } = [];

        public Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(wallets.Sum(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd));

        public Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
            Task.FromResult(new Dictionary<Guid, long>());

        public Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
            Task.FromResult(new LedgerPeriodSnapshot(
                wallets.Sum(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd),
                new Dictionary<Guid, long>(),
                new Dictionary<Guid, string>()));

        public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);

        public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(unclassified);

        public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) =>
            Task.FromResult(false);

        public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(wallets.Count > 0);

        public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
            Task.FromResult(wallets.Any(w => w.Id == walletId));

        public Task<EntrySummary> GetEntryAsync(Guid ownerId, Guid entryId, CancellationToken ct = default) =>
            Task.FromResult(RecordedEntries.Single(x => x.Id == entryId));

        public Task<IReadOnlyList<Guid>> ListGoalExpenseEntryIdsAsync(Guid userId, Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);

        public Task<IReadOnlyList<WalletSummary>> ListSourceWalletsAsync(Guid ownerId, CancellationToken ct = default) =>
            Task.FromResult(wallets);

        public Task<IReadOnlyList<PurposeSummary>> ListPurposeWalletsAsync(Guid ownerId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<PurposeSummary>>(purposes ?? []);

        public Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(
            Guid userId,
            DateOnly startOn,
            DateOnly endOnExclusive,
            Guid? sourceWalletId = null,
            Guid? purposeWalletId = null,
            CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<SpendingGroup>>([]);

        public Task<IReadOnlyList<DailySpending>> GetDailySpendingAsync(
            Guid userId,
            DateOnly startOn,
            DateOnly endOnExclusive,
            CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<DailySpending>>([]);

        public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) =>
            Task.CompletedTask;

        public Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand command, CancellationToken ct = default)
        {
            var entry = new EntrySummary(
                Guid.NewGuid(),
                command.SourceWalletId,
                command.PurposeWalletId,
                command.AmountVnd,
                command.IsExpense,
                command.OccurredAt,
                command.Note,
                null,
                command.PurposeWalletId.HasValue || command.GoalId.HasValue,
                null,
                command.GoalId);
            RecordedEntries.Add(entry);
            return Task.FromResult(entry);
        }

        public Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default) =>
            throw new NotSupportedException();

        public Task<EntrySummary> ClassifyInTransactionAsync(Guid userId, Guid entryId, Guid? purposeId, CancellationToken ct = default, string? note = null) =>
            throw new NotSupportedException();

        public Task AdjustManualGoalExpenseInTransactionAsync(
            Guid userId,
            Guid entryId,
            Guid goalId,
            long amountVnd,
            bool remove,
            CancellationToken ct = default,
            Guid? sourceWalletId = null,
            DateTimeOffset? occurredAt = null,
            string? note = null) =>
            Task.CompletedTask;
    }

    private sealed class FakePlanningFacade(BudgetSummary? budget = null) : IPlanningQueryFacade, IPlanningCommandFacade
    {
        public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) =>
            Task.FromResult(false);

        public Task<IReadOnlyList<GoalSummary>> ListGoalsAsync(Guid ownerId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<GoalSummary>>([]);

        public Task<PlanningBudgetOverview> GetBudgetOverviewAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(new PlanningBudgetOverview(null, budget, null, []));

        public Task<IReadOnlyList<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);

        public Task<GoalExpenseSummary> ApplyGoalExpenseInTransactionAsync(Guid ownerId, Guid goalId, Guid entryId, long amountVnd, CancellationToken ct = default) =>
            Task.FromResult(new GoalExpenseSummary(entryId, goalId, 0, amountVnd));
    }
}
