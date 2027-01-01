// Purpose: Verify Telegram Pumi Bot pairing deep links, webhook verification, inline button callbacks, idempotency and Q&A replies.
using System.Collections.Concurrent;
using System.Data;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Pumi.Api;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiTelegramBotTests
{
    private const string WebhookSecret = "test-telegram-bot-webhook-secret-token";

    [Fact]
    public void LinkCodeGenerator_ProducesUnambiguousCodesAndDeterministicHashes()
    {
        var code = BotLinkCodeGenerator.GenerateCode();
        Assert.Equal(8, code.Length);
        Assert.Matches("^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$", code);
        Assert.Equal(
            BotLinkCodeGenerator.HashCode("pumo-telegram-bot", code.ToLowerInvariant()),
            BotLinkCodeGenerator.HashCode("pumo-telegram-bot", $"  {code}  "));
        Assert.NotEqual(
            BotLinkCodeGenerator.HashCode("pumo-telegram-bot", "ABCDEFGH"),
            BotLinkCodeGenerator.HashCode("pumo-telegram-bot", "ABCDEFGJ"));
    }

    [Fact]
    public void HttpClient_VerifiesWebhookSecretAndPreservesTokenColon()
    {
        using var client = new TelegramBotHttpClient(new TelegramBotOptions
        {
            Token = "9057935908:abc-DEF_789",
            WebhookSecret = WebhookSecret,
            BotUsername = "@PumiPumoStagingBot"
        });

        Assert.True(client.IsConfigured);
        Assert.Equal("PumiPumoStagingBot", client.BotUsername);
        Assert.True(client.VerifyWebhookSecret(WebhookSecret));
        Assert.False(client.VerifyWebhookSecret("wrong-secret"));
        Assert.False(client.VerifyWebhookSecret(null));
        Assert.False(client.VerifyWebhookSecret(""));
        Assert.Equal(
            "https://api.telegram.org/bot9057935908:abc-DEF_789/sendMessage",
            TelegramBotHttpClient.BuildEndpoint("https://api.telegram.org/", "9057935908:abc-DEF_789", "sendMessage"));
        Assert.Equal(
            "https://api.telegram.org/bot9057935908:a%2Fb/answerCallbackQuery",
            TelegramBotHttpClient.BuildEndpoint("", "9057935908:a/b", "answerCallbackQuery"));
    }

    [Fact]
    public async Task WebhookEndpoint_Returns503WhenUnconfigured()
    {
        await using var app = CreateTestApp(botClient: null);
        await app.StartAsync();
        var client = app.GetTestClient();

        using var response = await client.PostAsJsonAsync("/api/v1/pumi/telegram-bot/webhook", new { });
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
        var bot = new FakeTelegramBotClient(WebhookSecret) { FailNextSend = true, FailureStatus = (HttpStatusCode?)status };
        await using var app = CreateTestApp(bot);
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Telegram-Bot-Api-Secret-Token", WebhookSecret);
        var update = new
        {
            update_id = 42,
            message = new { message_id = "42", chat = new { id = "123", type = "private" }, text = "/help" }
        };
        const string path = "/api/v1/pumi/telegram-bot/webhook";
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
        var fakeBot = new FakeTelegramBotClient(WebhookSecret);
        await using var app = CreateTestApp(fakeBot);
        await app.StartAsync();
        var client = app.GetTestClient();

        using var badRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/pumi/telegram-bot/webhook")
        {
            Content = new StringContent("""{"update_id":1}""", Encoding.UTF8, "application/json")
        };
        badRequest.Headers.Add("X-Telegram-Bot-Api-Secret-Token", "bad");
        using var forbidden = await client.SendAsync(badRequest);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);

        using var pingRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/pumi/telegram-bot/webhook")
        {
            Content = new StringContent("""{"ok":true}""", Encoding.UTF8, "application/json")
        };
        pingRequest.Headers.Add("X-Telegram-Bot-Api-Secret-Token", WebhookSecret);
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
        var fakeBot = new FakeTelegramBotClient(WebhookSecret);
        var store = new InMemoryTelegramBotStore();
        var draftStore = new InMemoryDraftStore();
        var ledger = new FakeLedgerFacade([walletCash, walletBank]);
        var planning = new FakePlanningFacade();
        var uow = new NoopUnitOfWork();
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 30, 6, 0, 0, TimeSpan.Zero));
        var draftService = new DraftService(draftStore, new LocalHeuristicTextRecognizer(), clock);
        var draftWorkflow = new DraftWorkflow(uow, draftService, ledger, ledger, planning);
        var assistant = new PumiAssistantService(
            uow, draftStore, draftService, new LocalHeuristicTextRecognizer(), ledger, planning, clock);
        var service = new PumiTelegramBotService(uow, store, assistant, draftWorkflow, draftService, clock, fakeBot, ledger, planning);
        Task Send(string id, string text) =>
            service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate(id, "chat", "private", "user", "Test", text));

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

        uow.BeforeOwnerLock = () => service.SetAlertsEnabledAsync(userId, false);
        await Send("toggle", "/reset");
        Assert.False((await service.GetStatusAsync(userId)).AlertsEnabled);

        uow.BeforeOwnerLock = () => service.UnlinkAsync(userId);
        await Send("late", "/reset");
        Assert.False((await service.GetStatusAsync(userId)).Linked);
    }

    [Fact]
    public async Task FullLifecycle_DeepLinkInlineConfirmCancelQueryResetQuotaAndUnlink()
    {
        var userId = Guid.NewGuid();
        var walletCash = new WalletSummary(Guid.NewGuid(), "Tiền mặt", 500_000, null, false, SourceType: "cash", ConfirmedBalanceVnd: 500_000);
        var walletBank = new WalletSummary(Guid.NewGuid(), "MBbank", 2_000_000, null, false, SourceType: "bank", ConfirmedBalanceVnd: 2_000_000);
        var fakeBot = new FakeTelegramBotClient(WebhookSecret);
        var store = new InMemoryTelegramBotStore();
        var draftStore = new InMemoryDraftStore();
        var ledger = new FakeLedgerFacade([walletCash, walletBank]);
        var planning = new FakePlanningFacade();
        var uow = new NoopUnitOfWork();
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 30, 6, 0, 0, TimeSpan.Zero));
        var draftService = new DraftService(draftStore, new LocalHeuristicTextRecognizer(), clock);
        var draftWorkflow = new DraftWorkflow(uow, draftService, ledger, ledger, planning);
        var assistant = new PumiAssistantService(
            uow, draftStore, draftService, new LocalHeuristicTextRecognizer(), ledger, planning, clock);
        var service = new PumiTelegramBotService(uow, store, assistant, draftWorkflow, draftService, clock, fakeBot, ledger, planning);

        // Unlinked status and guidance message
        var initialStatus = await service.GetStatusAsync(userId);
        Assert.True(initialStatus.Enabled);
        Assert.False(initialStatus.Linked);

        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-1", "1001", "private", "2001", "Thức", "xin chào"));
        Assert.Contains("chưa kết nối", fakeBot.SentMessages.Last().Text);

        // Group chat messages are silently ignored
        var countBeforeGroup = fakeBot.SentMessages.Count;
        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-group", "-999", "group", "2001", "Thức", "Chi ăn sáng 30k"));
        Assert.Equal(countBeforeGroup, fakeBot.SentMessages.Count);

        // Generate pairing code + deep link and redeem via /start <CODE>
        var pairing = await service.CreateLinkCodeAsync(userId);
        Assert.Equal($"https://t.me/PumiPumoStagingBot?start={pairing.Code}", pairing.DeepLink);
        Assert.Equal($"/start {pairing.Code}", pairing.Command);

        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-link", "1001", "private", "2001", "Thức", pairing.Command));
        Assert.Contains("Đã kết nối Pumo", fakeBot.SentMessages.Last().Text);

        var linkedStatus = await service.GetStatusAsync(userId);
        Assert.True(linkedStatus.Linked);
        Assert.Equal("Thức", linkedStatus.DisplayName);

        // Single-use pairing code cannot be replayed
        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-link-replay", "1002", "private", "2002", "Khác", pairing.Command));
        Assert.Contains("không hợp lệ", fakeBot.SentMessages.Last().Text);

        // Expense message creates pending draft with inline keyboard buttons
        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-exp-1", "1001", "private", "2001", "Thức", "Chi ăn sáng 30k"));
        var draftMsg = fakeBot.SentMessages.Last();
        Assert.Contains("30.000 ₫", draftMsg.Text);
        Assert.NotNull(draftMsg.Keyboard);
        var flatButtons = draftMsg.Keyboard!.SelectMany(r => r).ToList();
        var bankButton = flatButtons.First(b => b.Text.Contains("MBbank"));
        Assert.StartsWith("ok:", bankButton.CallbackData);
        Assert.EndsWith($":{walletBank.Id:N}"[..9], bankButton.CallbackData);

        // Duplicate update_id replay is ignored idempotently
        var countBeforeReplay = fakeBot.SentMessages.Count;
        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-exp-1", "1001", "private", "2001", "Thức", "Chi ăn sáng 30k"));
        Assert.Equal(countBeforeReplay, fakeBot.SentMessages.Count);

        // Inline button callback confirms draft with MBbank (#2) and answers callback query
        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate(
            "u-cb-1", "1001", "private", "2001", "Thức", null, "cb-id-1", bankButton.CallbackData));
        Assert.Contains("Đã lưu giao dịch", fakeBot.SentMessages.Last().Text);
        Assert.Contains("MBbank", fakeBot.SentMessages.Last().Text);
        Assert.Equal("cb-id-1", fakeBot.AnsweredCallbacks.Last().CallbackQueryId);
        Assert.Single(ledger.RecordedEntries);
        Assert.Equal(walletBank.Id, ledger.RecordedEntries[0].SourceWalletId);
        Assert.Equal(30_000, ledger.RecordedEntries[0].AmountVnd);

        // Second expense draft cancelled via inline cancel button
        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-exp-2", "1001", "private", "2001", "Thức", "Chi đổ xăng 50k"));
        var cancelButton = fakeBot.SentMessages.Last().Keyboard!.SelectMany(r => r).First(b => b.CallbackData.StartsWith("cancel:"));
        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate(
            "u-cb-2", "1001", "private", "2001", "Thức", null, "cb-id-2", cancelButton.CallbackData));
        Assert.Contains("Đã hủy bản nháp", fakeBot.SentMessages.Last().Text);
        Assert.Equal("cb-id-2", fakeBot.AnsweredCallbacks.Last().CallbackQueryId);
        Assert.Single(ledger.RecordedEntries);

        // Q&A + quick commands
        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-q", "1001", "private", "2001", "Thức", "Ví Tiền mặt còn bao nhiêu?"));
        Assert.Contains("500.000", fakeBot.SentMessages.Last().Text);

        // Quick slash commands (direct Ledger/Planning query, zero LLM quota consumed)
        var quotaBeforeSlash = await draftService.CountTodayAsync(userId);
        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-sodu", "1001", "private", "2001", "Thức", "/sodu@PumiPumoStagingBot"));
        Assert.Contains("2.500.000 ₫", fakeBot.SentMessages.Last().Text);
        Assert.Contains("Tiền mặt", fakeBot.SentMessages.Last().Text);
        Assert.Contains("MBbank", fakeBot.SentMessages.Last().Text);

        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-ns", "1001", "private", "2001", "Thức", "/ngansach"));
        Assert.Contains("Chưa có kỳ ngân sách đang mở", fakeBot.SentMessages.Last().Text);
        Assert.Equal(quotaBeforeSlash, await draftService.CountTodayAsync(userId));

        // Proactive alerts dispatcher + settings toggle
        var dispatcher = new PumiTelegramNotificationDispatcher(store, fakeBot);
        var sentBefore = fakeBot.SentMessages.Count;
        await dispatcher.TryNotifyAsync(userId, NotificationKinds.BudgetNear, "Ngân sách Ăn uống sắp chạm hạn mức", "Đã dùng 85% trong tháng.");
        Assert.Equal(sentBefore + 1, fakeBot.SentMessages.Count);
        Assert.Contains("⚠️ Ngân sách Ăn uống sắp chạm hạn mức", fakeBot.SentMessages.Last().Text);

        var disabledStatus = await service.SetAlertsEnabledAsync(userId, false);
        Assert.False(disabledStatus.AlertsEnabled);
        await dispatcher.TryNotifyAsync(userId, NotificationKinds.BudgetExceeded, "Vượt ngân sách", "Đã dùng 110%.");
        Assert.Equal(sentBefore + 1, fakeBot.SentMessages.Count);

        await dispatcher.TryNotifyAsync(Guid.NewGuid(), NotificationKinds.Due, "Đến hạn", "Tiền nhà.");
        Assert.Equal(sentBefore + 1, fakeBot.SentMessages.Count);

        var reEnabledStatus = await service.SetAlertsEnabledAsync(userId, true);
        Assert.True(reEnabledStatus.AlertsEnabled);

        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-quota", "1001", "private", "2001", "Thức", "/luot"));
        Assert.Contains("/15 lượt Pumi", fakeBot.SentMessages.Last().Text);

        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-reset", "1001", "private", "2001", "Thức", "/moi"));
        Assert.Contains("cuộc trò chuyện mới", fakeBot.SentMessages.Last().Text);

        await service.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate("u-unlink", "1001", "private", "2001", "Thức", "/ngat@PumiPumoStagingBot"));
        Assert.Contains("Đã ngắt kết nối", fakeBot.SentMessages.Last().Text);
        Assert.False((await service.GetStatusAsync(userId)).Linked);
    }

    private static WebApplication CreateTestApp(ITelegramBotClient? botClient)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 30, 6, 0, 0, TimeSpan.Zero));
        builder.Services.AddSingleton<TimeProvider>(clock);
        builder.Services.AddSingleton<IUnitOfWork, NoopUnitOfWork>();
        builder.Services.AddSingleton<IDraftStore, InMemoryDraftStore>();
        builder.Services.AddSingleton<ITelegramBotStore, InMemoryTelegramBotStore>();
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
        builder.Services.AddScoped<PumiTelegramBotService>();
        builder.Services.AddRateLimiter(options =>
        {
            options.AddPolicy("telegram-bot-webhook", _ => System.Threading.RateLimiting.RateLimitPartition.GetNoLimiter("test"));
        });
        if (botClient is not null)
        {
            builder.Services.AddSingleton(botClient);
        }

        var app = builder.Build();
        app.UseRateLimiter();
        app.MapPumiTelegramBotWebhook();
        return app;
    }

    private sealed class FakeTelegramBotClient(string secret) : ITelegramBotClient
    {
        public List<(string ChatId, string Text, IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? Keyboard)> SentMessages { get; } = [];
        public List<(string CallbackQueryId, string? Text)> AnsweredCallbacks { get; } = [];
        public HttpStatusCode? FailureStatus { get; init; }
        public bool FailNextSend { get; set; }
        public bool IsConfigured => true;
        public string? BotUsername => "PumiPumoStagingBot";
        public bool VerifyWebhookSecret(string? providedSecret) =>
            string.Equals(providedSecret, secret, StringComparison.Ordinal);

        public Task SendMessageAsync(
            string chatId,
            string text,
            IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? inlineKeyboard = null,
            CancellationToken ct = default)
        {
            if (FailNextSend)
            {
                FailNextSend = false;
                throw new HttpRequestException("Provider rejected reply", null, FailureStatus);
            }
            SentMessages.Add((chatId, text, inlineKeyboard));
            return Task.CompletedTask;
        }

        public Task AnswerCallbackQueryAsync(string callbackQueryId, string? text = null, CancellationToken ct = default)
        {
            AnsweredCallbacks.Add((callbackQueryId, text));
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

    private sealed class InMemoryTelegramBotStore : FakeBotDeliveryStore, ITelegramBotStore
    {
        private readonly ConcurrentDictionary<Guid, TelegramBotLink> _links = new();
        private readonly ConcurrentDictionary<Guid, TelegramBotLinkCode> _codes = new();


        public Task<TelegramBotLink?> FindLinkByUserAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(_links.GetValueOrDefault(userId));

        public Task<TelegramBotLink?> FindLinkByChatAsync(string chatId, CancellationToken ct) =>
            Task.FromResult(_links.Values.FirstOrDefault(x => x.TelegramChatId == chatId));

        public Task<TelegramBotLink?> FindLinkByTelegramUserAsync(string telegramUserId, CancellationToken ct) =>
            Task.FromResult(_links.Values.FirstOrDefault(x => x.TelegramUserId == telegramUserId));

        public Task UpsertLinkAsync(TelegramBotLink link, CancellationToken ct)
        {
            _links[link.UserId] = new TelegramBotLink
            {
                UserId = link.UserId,
                TelegramChatId = link.TelegramChatId,
                TelegramUserId = link.TelegramUserId,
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
                code.ExpiresAt > now && _codes.TryRemove(new KeyValuePair<Guid, TelegramBotLinkCode>(userId, code)));

        public Task<bool> UpdateConversationAsync(TelegramBotLink link, Guid nextConversation, CancellationToken ct)
        {
            if (!_links.TryGetValue(link.UserId, out var current) || current.LinkedAt != link.LinkedAt ||
                current.TelegramChatId != link.TelegramChatId || current.ConversationId != link.ConversationId)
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

        public Task UpsertLinkCodeAsync(TelegramBotLinkCode code, CancellationToken ct)
        {
            _codes[code.UserId] = code;
            return Task.CompletedTask;
        }

        public Task<TelegramBotLinkCode?> FindLinkCodeByHashAsync(string codeHash, CancellationToken ct) =>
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

    private sealed class FakeLedgerFacade(IReadOnlyList<WalletSummary> wallets) : ILedgerQueryFacade, ILedgerCommandFacade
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
            Task.FromResult(0);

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
            Task.FromResult<IReadOnlyList<PurposeSummary>>([]);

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

    private sealed class FakePlanningFacade : IPlanningQueryFacade, IPlanningCommandFacade
    {
        public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) =>
            Task.FromResult(false);

        public Task<IReadOnlyList<GoalSummary>> ListGoalsAsync(Guid ownerId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<GoalSummary>>([]);

        public Task<PlanningBudgetOverview> GetBudgetOverviewAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(new PlanningBudgetOverview(null, null, null, []));

        public Task<IReadOnlyList<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);

        public Task<GoalExpenseSummary> ApplyGoalExpenseInTransactionAsync(Guid ownerId, Guid goalId, Guid entryId, long amountVnd, CancellationToken ct = default) =>
            Task.FromResult(new GoalExpenseSummary(entryId, goalId, 0, amountVnd));
    }
}
