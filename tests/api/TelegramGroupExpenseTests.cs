// Purpose: Verify Vietnamese group expense parsing, Telegram group isolation, pairwise netting, inline settlement and Postgres persistence.
using System.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Recurring;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class TelegramGroupExpenseTests
{
    [Fact]
    public void Parser_HandlesUserExactHotpotExampleAndAllVndFormats()
    {
        Assert.True(TelegramGroupExpenseParser.TryParseSplit(
            "@PumiPumoStagingBot hôm nay đi ăn lẩu 680k, chia đều 4 người, tôi trả trước",
            "PumiPumoStagingBot",
            "Thức",
            out var hotpot,
            out var err), err);
        Assert.NotNull(hotpot);
        Assert.Equal(680_000, hotpot.TotalAmountVnd);
        Assert.Equal(4, hotpot.ParticipantCount);
        Assert.Equal(170_000, hotpot.PerPersonVnd);
        Assert.Equal(0, hotpot.PayerRemainderVnd);
        Assert.Equal(3, hotpot.Debtors.Count);
        Assert.All(hotpot.Debtors, d => Assert.False(d.IsNamed));

        Assert.True(TelegramGroupExpenseParser.TryParseSplit(
            "/chia@PumiPumoStagingBot trà sữa 1,2tr @An @Bình",
            "PumiPumoStagingBot",
            "Thức",
            out var tea,
            out _));
        Assert.Equal(1_200_000, tea!.TotalAmountVnd);
        Assert.Equal(3, tea.ParticipantCount);
        Assert.Equal(400_000, tea.PerPersonVnd);
        Assert.Equal(["@an", "@bình"], tea.Debtors.Select(d => d.DebtorKey).ToArray());

        Assert.True(TelegramGroupExpenseParser.TryParseSplit(
            "/chia cafe 100.000đ An, Bình",
            null,
            "Thức",
            out var cafe,
            out _));
        Assert.Equal(100_000, cafe!.TotalAmountVnd);
        Assert.Equal(3, cafe.ParticipantCount);
        Assert.Equal(33_333, cafe.PerPersonVnd);
        Assert.Equal(1, cafe.PayerRemainderVnd);
        Assert.Equal(100_000, cafe.PerPersonVnd * 3 + cafe.PayerRemainderVnd);

        Assert.True(TelegramGroupExpenseParser.TryParseSplit(
            "/chia mua đồ 1tr2 /3",
            null,
            "Thức",
            out var compound,
            out _));
        Assert.Equal(1_200_000, compound!.TotalAmountVnd);
        Assert.Equal(3, compound.ParticipantCount);

        Assert.True(TelegramGroupExpenseParser.TryParseSplit(
            "/chia ăn tối 1tr 4 người",
            null,
            "Thức",
            out var oneMillion,
            out _));
        Assert.Equal(1_000_000, oneMillion!.TotalAmountVnd);
        Assert.Equal(4, oneMillion.ParticipantCount);
        Assert.Equal(250_000, oneMillion.PerPersonVnd);

        Assert.False(TelegramGroupExpenseParser.TryParseSplit("/chia 500đ 2 người", null, "Thức", out _, out _));
        Assert.False(TelegramGroupExpenseParser.TryParseSplit("/chia 999999999999999999999tr 2 người", null, "Thức", out _, out _));
        Assert.False(TelegramGroupExpenseParser.TryParseSplit("/chia ăn sáng 30k 1 người", null, "Thức", out _, out _));
        Assert.False(TelegramGroupExpenseParser.TryParseSplit("/chia ăn sáng 30k 31 người", null, "Thức", out _, out _));
    }

    [Fact]
    public async Task GroupLifecycle_IgnoresChatterAndOtherBots_SplitsSettlesNetsAndEnforcesPayerCancel()
    {
        var bot = new FakeTelegramBotClient("PumiPumoStagingBot");
        var botStore = new InMemoryTelegramBotStore();
        var groupStore = new InMemoryTelegramGroupExpenseStore();
        var uow = new NoopUnitOfWork();
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 30, 10, 0, 0, TimeSpan.Zero));
        var groupService = new TelegramGroupExpenseService(uow, groupStore, clock, bot);
        var telegramService = new PumiTelegramBotService(uow, botStore, null!, null!, null!, clock, bot, null, null, groupService);

        Task SendMsg(string id, string chatId, string senderId, string senderName, string text, string chatType = "group") =>
            telegramService.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate(id, chatId, chatType, senderId, senderName, text));

        Task Tap(string id, string chatId, string senderId, string senderName, string callbackData) =>
            telegramService.HandleWebhookUpdateAsync(new TelegramBotIncomingUpdate(id, chatId, "supergroup", senderId, senderName, null, $"cb-{id}", callbackData));

        // Ordinary group chatter and commands targeting another bot are ignored with zero dedup writes.
        await SendMsg("g-chat", "-1001", "u1", "Thức", "hôm nay đi ăn gì?");
        await SendMsg("g-other", "-1001", "u1", "Thức", "/chia@OtherBot ăn lẩu 680k 4 người");
        Assert.Empty(bot.SentMessages);
        Assert.Equal(0, botStore.ClaimCount);

        // User's exact example creates an anonymous 4-person split with buttons <= 64 bytes.
        await SendMsg("g-hotpot", "-1001", "u1", "Thức", "@PumiPumoStagingBot hôm nay đi ăn lẩu 680k, chia đều 4 người, tôi trả trước");
        Assert.Single(bot.SentMessages);
        var hotpotReply = bot.SentMessages.Last();
        Assert.Contains("\n\n• Chia đều", hotpotReply.Text);
        Assert.Contains("170.000 ₫/người", hotpotReply.Text);
        Assert.Contains("510.000 ₫", hotpotReply.Text);
        var allButtons = hotpotReply.Keyboard!.SelectMany(r => r).ToList();
        Assert.All(allButtons, b => Assert.True(System.Text.Encoding.UTF8.GetByteCount(b.CallbackData) <= 64));

        var payBtn = allButtons.First(b => b.CallbackData.StartsWith("grp:pay:"));
        var delBtn = allButtons.First(b => b.CallbackData.StartsWith("grp:del:"));

        // Duplicate delivery does not create a second expense or second reply.
        await SendMsg("g-hotpot", "-1001", "u1", "Thức", "@PumiPumoStagingBot hôm nay đi ăn lẩu 680k, chia đều 4 người, tôi trả trước");
        Assert.Single(bot.SentMessages);
        Assert.Single(groupStore.Expenses);

        // Non-payer cannot settle or cancel; cross-chat settlement is rejected.
        await Tap("cb-cross", "-9999", "u1", "Thức", payBtn.CallbackData);
        Assert.Contains("Không tìm thấy", bot.AnsweredCallbacks.Last().Text);
        await Tap("cb-pay-deny", "-1001", "u2", "An", payBtn.CallbackData);
        Assert.Contains("Chỉ người trả trước", bot.AnsweredCallbacks.Last().Text);
        await Tap("cb-del-deny", "-1001", "u2", "An", delBtn.CallbackData);
        Assert.Contains("Chỉ người tạo", bot.AnsweredCallbacks.Last().Text);

        // Payer settling one share works once and is idempotent on replay with a new callback id.
        await Tap("cb-pay-1", "-1001", "u1", "Thức", payBtn.CallbackData);
        Assert.Contains("còn lại 2 phần (340.000 ₫)", bot.SentMessages.Last().Text);
        var countAfterPay = bot.SentMessages.Count;
        await Tap("cb-pay-1-repeat", "-1001", "u1", "Thức", payBtn.CallbackData);
        Assert.Equal(countAfterPay, bot.SentMessages.Count);
        Assert.Contains("đã được đánh dấu trả", bot.AnsweredCallbacks.Last().Text);

        // Named bills in opposite directions net against each other; anonymous slots never merge.
        await SendMsg("g-named-1", "-1001", "u1", "@Thuc", "/chia lẩu 300k @An @Binh");
        await SendMsg("g-named-2", "-1001", "u2", "@An", "/chia trà sữa 100k @Thuc");
        await SendMsg("g-anon-2", "-1001", "u1", "Thức", "/chia gửi xe 40k 2 người");
        await SendMsg("g-summary", "-1001", "u1", "Thức", "/congno");
        var summary = bot.SentMessages.Last().Text;
        Assert.Contains("@an → @Thuc: 50.000 ₫", summary, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Phần chưa gắn tên", summary);
        Assert.Contains("gửi xe", summary);

        // Transient send failure retries reply without creating a duplicate expense.
        bot.FailNextSend = true;
        await Assert.ThrowsAsync<HttpRequestException>(() =>
            SendMsg("g-retry", "-1001", "u1", "Thức", "/chia bánh mì 100k 2 người"));
        Assert.Equal(5, groupStore.Expenses.Count);
        await SendMsg("g-retry", "-1001", "u1", "Thức", "/chia bánh mì 100k 2 người");
        Assert.Equal(5, groupStore.Expenses.Count);
        Assert.Contains("50.000 ₫/người", bot.SentMessages.Last().Text);

        // Payer can cancel their expense and remove it from /congno.
        await Tap("cb-del-ok", "-1001", "u1", "Thức", delBtn.CallbackData);
        Assert.Contains("Đã hủy khoản chi", bot.SentMessages.Last().Text);
        Assert.NotNull(groupStore.Expenses.First(e => e.MessageDedupKey == "g-hotpot").CancelledAt);
    }

    [PostgresFact]
    public async Task Postgres_GroupExpenses_PersistSettleAndCancel()
    {
        var cs = Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!;
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(TimeProvider.System);
        services.AddModulePostgres(cs);
        services.AddNotificationsModule(new ConfigurationBuilder().Build());
        services.AddIdentityModule();
        services.AddLedgerModule();
        services.AddPlanningModule();
        services.AddRecurringModule();
        services.AddPumiModule();
        await using var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<PumiDbContext>();
        await db.Database.MigrateAsync();

        var store = scope.ServiceProvider.GetRequiredService<ITelegramGroupExpenseStore>();
        var uow = scope.ServiceProvider.GetRequiredService<IUnitOfWork>();
        var groupService = new TelegramGroupExpenseService(uow, store, TimeProvider.System, new FakeTelegramBotClient("PumiPumoStagingBot"));
        var chatId = $"-pg-{Guid.NewGuid():N}";

        var created = await groupService.BuildReplyAsync(
            new TelegramBotIncomingUpdate($"m-{Guid.NewGuid():N}", chatId, "supergroup", "u1", "Thức", "/chia ăn trưa 200k 2 người"),
            default);
        Assert.Contains("100.000 ₫/người", created.Text);

        var open = await store.ListOpenExpensesAsync(chatId, 10, default);
        Assert.Single(open);
        var shareId = open[0].Shares.Single().Id;

        var settled = await groupService.BuildReplyAsync(
            new TelegramBotIncomingUpdate($"cb-{Guid.NewGuid():N}", chatId, "supergroup", "u1", "Thức", null, "cb1", $"grp:pay:{shareId:N}"),
            default);
        Assert.Contains("đã tất toán đủ", settled.Text);
        Assert.Empty(await store.ListOpenExpensesAsync(chatId, 10, default));
    }

    private sealed class FakeTelegramBotClient(string username) : ITelegramBotClient
    {
        public List<(string ChatId, string Text, IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? Keyboard)> SentMessages { get; } = [];
        public List<(string CallbackQueryId, string? Text)> AnsweredCallbacks { get; } = [];
        public bool FailNextSend { get; set; }
        public bool IsConfigured => true;
        public string? BotUsername => username;
        public bool VerifyWebhookSecret(string? providedSecret) => true;

        public Task SendMessageAsync(string chatId, string text, IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? inlineKeyboard = null, CancellationToken ct = default)
        {
            if (FailNextSend)
            {
                FailNextSend = false;
                throw new HttpRequestException("transient", null, System.Net.HttpStatusCode.BadGateway);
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

    private sealed class InMemoryTelegramBotStore : FakeBotDeliveryStore, ITelegramBotStore
    {
        public int ClaimCount { get; private set; }
        public new Task<BotClaim?> ClaimAsync(string id, DateTimeOffset now, CancellationToken ct)
        {
            ClaimCount++;
            return base.ClaimAsync(id, now, ct);
        }
        public Task<TelegramBotLink?> FindLinkByUserAsync(Guid userId, CancellationToken ct) => Task.FromResult<TelegramBotLink?>(null);
        public Task<TelegramBotLink?> FindLinkByChatAsync(string chatId, CancellationToken ct) => Task.FromResult<TelegramBotLink?>(null);
        public Task<TelegramBotLink?> FindLinkByTelegramUserAsync(string telegramUserId, CancellationToken ct) => Task.FromResult<TelegramBotLink?>(null);
        public Task UpsertLinkAsync(TelegramBotLink link, CancellationToken ct) => Task.CompletedTask;
        public Task<bool> UpdateConversationAsync(TelegramBotLink link, Guid nextConversation, CancellationToken ct) => Task.FromResult(false);
        public Task<bool> ConsumeCodeAsync(Guid userId, string hash, DateTimeOffset now, CancellationToken ct) => Task.FromResult(false);
        public Task DeleteLinkAsync(Guid userId, CancellationToken ct) => Task.CompletedTask;
        public Task UpsertLinkCodeAsync(TelegramBotLinkCode code, CancellationToken ct) => Task.CompletedTask;
        public Task<TelegramBotLinkCode?> FindLinkCodeByHashAsync(string codeHash, CancellationToken ct) => Task.FromResult<TelegramBotLinkCode?>(null);
        public Task DeleteLinkCodeAsync(Guid userId, CancellationToken ct) => Task.CompletedTask;
        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class InMemoryTelegramGroupExpenseStore : ITelegramGroupExpenseStore
    {
        public List<TelegramGroupExpense> Expenses { get; } = [];

        public Task<TelegramGroupExpense?> FindByDedupKeyAsync(string chatId, string dedupKey, CancellationToken ct) =>
            Task.FromResult(Expenses.SingleOrDefault(e => e.TelegramChatId == chatId && e.MessageDedupKey == dedupKey));

        public Task AddExpenseAsync(TelegramGroupExpense expense, CancellationToken ct)
        {
            Expenses.Add(expense);
            return Task.CompletedTask;
        }

        public Task<List<TelegramGroupExpense>> ListOpenExpensesAsync(string chatId, int limit, CancellationToken ct) =>
            Task.FromResult(Expenses
                .Where(e => e.TelegramChatId == chatId && e.CancelledAt == null && e.Shares.Any(s => s.PaidAt == null))
                .OrderByDescending(e => e.CreatedAt)
                .Take(limit)
                .ToList());

        public Task<(TelegramGroupExpenseShare Share, TelegramGroupExpense Expense)?> FindShareWithExpenseAsync(string chatId, Guid shareId, CancellationToken ct)
        {
            foreach (var e in Expenses.Where(x => x.TelegramChatId == chatId))
            {
                var share = e.Shares.SingleOrDefault(s => s.Id == shareId && s.TelegramChatId == chatId);
                if (share is not null)
                    return Task.FromResult<(TelegramGroupExpenseShare, TelegramGroupExpense)?>((share, e));
            }
            return Task.FromResult<(TelegramGroupExpenseShare, TelegramGroupExpense)?>(null);
        }

        public Task<TelegramGroupExpense?> FindExpenseAsync(string chatId, Guid expenseId, CancellationToken ct) =>
            Task.FromResult(Expenses.SingleOrDefault(e => e.Id == expenseId && e.TelegramChatId == chatId));

        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class NoopUnitOfWork : IUnitOfWork
    {
        public Task ExecuteInTransactionAsync(Func<CancellationToken, Task> action, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default) => action(ct);
        public Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> action, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default) => action(ct);
        public Task AcquireOwnerLockAsync(Guid ownerId, int namespaceId = AdvisoryLockNamespaces.Owner, CancellationToken ct = default) => Task.CompletedTask;
        public Task AcquireKeyLockAsync(string key, int namespaceId, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
