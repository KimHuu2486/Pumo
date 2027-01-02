// Purpose: Verify Pumi U501-U506 PostgreSQL persistence, shared quota locking, and real cross-module EF Core rollback when PUMO_TEST_POSTGRES is set.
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

[AttributeUsage(AttributeTargets.Method)]
public sealed class PostgresFactAttribute : FactAttribute
{
    public PostgresFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")))
        {
            Skip = "Set PUMO_TEST_POSTGRES to a PostgreSQL connection string to execute live DB tests.";
        }
    }
}

public sealed class DraftWorkflowTests
{
    private sealed class FailingPlanningCommandFacade(
        IPlanningCommandFacade inner,
        bool throwOnce) : IPlanningCommandFacade
    {
        private bool _shouldThrow = throwOnce;

        public Task<GoalExpenseSummary> ApplyGoalExpenseInTransactionAsync(
            Guid userId,
            Guid goalId,
            Guid transactionId,
            long amountVnd,
            CancellationToken ct = default)
        {
            if (_shouldThrow)
            {
                _shouldThrow = false;
                throw new InvalidOperationException("Simulated Planning failure during PostgreSQL transaction test.");
            }

            return inner.ApplyGoalExpenseInTransactionAsync(userId, goalId, transactionId, amountVnd, ct);
        }
    }

    private sealed class FixedReceiptRecognizer : IReceiptRecognizer
    {
        public Task<ReceiptRecognition> RecognizeReceiptAsync(string mime, byte[] bytes, CancellationToken ct) =>
            Task.FromResult(new ReceiptRecognition(65_000, true, new DateOnly(2026, 11, 23), "WinMart"));
    }

    private sealed class BlockingReceiptRecognizer : IReceiptRecognizer
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Resume { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public async Task<ReceiptRecognition> RecognizeReceiptAsync(string mime, byte[] bytes, CancellationToken ct)
        {
            Entered.TrySetResult();
            await Resume.Task.WaitAsync(ct);
            return new ReceiptRecognition(65_000, true, new DateOnly(2026, 11, 23), "WinMart");
        }
    }

    private static ServiceProvider BuildProvider(string connectionString, TimeProvider clock)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(clock);
        services.AddModulePostgres(connectionString);
        services.AddNotificationsModule(new ConfigurationBuilder().Build());
        services.AddIdentityModule();
        services.AddLedgerModule();
        services.AddPlanningModule();
        services.AddRecurringModule();
        services.AddPumiModule();
        return services.BuildServiceProvider(new ServiceProviderOptions
        {
            ValidateScopes = true,
            ValidateOnBuild = true
        });
    }

    private static async Task EnsureMigratedAsync(IServiceProvider sp)
    {
        await sp.GetRequiredService<IdentityDbContext>().Database.MigrateAsync();
        await sp.GetRequiredService<LedgerDbContext>().Database.MigrateAsync();
        await sp.GetRequiredService<PlanningDbContext>().Database.MigrateAsync();
        await sp.GetRequiredService<RecurringDbContext>().Database.MigrateAsync();
        await sp.GetRequiredService<NotificationsDbContext>().Database.MigrateAsync();
        await sp.GetRequiredService<PumiDbContext>().Database.MigrateAsync();
    }

    [PostgresFact]
    public async Task BotDeliveries_ConcurrentClaimsRetryAndPairingChangesUseDatabaseGuards()
    {
        var cs = Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!;
        await using var provider = BuildProvider(cs, TimeProvider.System);
        using var first = provider.CreateScope();
        using var second = provider.CreateScope();
        await EnsureMigratedAsync(first.ServiceProvider);
        var now = DateTimeOffset.UtcNow;

        async Task CheckDelivery(IBotDeliveryStore a, IBotDeliveryStore b)
        {
            var id = Guid.NewGuid().ToString();
            var claim = Assert.IsType<BotClaim>(await a.ClaimAsync(id, now, default));
            await Assert.ThrowsAsync<InvalidOperationException>(() => b.ClaimAsync(id, now, default));
            await a.SaveReplyAsync(id, claim.LeaseId, "saved", default);
            await a.FinishAsync(id, claim.LeaseId, false, default);
            var retry = Assert.IsType<BotClaim>(await b.ClaimAsync(id, now, default));
            Assert.Equal("saved", retry.PendingReply);
            var replacement = Assert.IsType<BotClaim>(await a.ClaimAsync(id, now.AddMinutes(4), default));
            await Assert.ThrowsAsync<InvalidOperationException>(() => b.SaveReplyAsync(id, retry.LeaseId, "late", default));
            await a.FinishAsync(id, replacement.LeaseId, true, default);
            Assert.Null(await b.ClaimAsync(id, now.AddHours(1), default));
        }

        var telegram = first.ServiceProvider.GetRequiredService<ITelegramBotStore>();
        var other = second.ServiceProvider.GetRequiredService<ITelegramBotStore>();
        await CheckDelivery(telegram, other);
        await CheckDelivery(first.ServiceProvider.GetRequiredService<IZaloBotStore>(),
            second.ServiceProvider.GetRequiredService<IZaloBotStore>());

        var zalo = first.ServiceProvider.GetRequiredService<IZaloBotStore>();
        var zaloOwner = Guid.NewGuid();
        var zaloChat = zaloOwner.ToString();
        await zalo.UpsertLinkAsync(new ZaloBotLink
        {
            UserId = zaloOwner, ZaloChatId = zaloChat, ZaloUserId = zaloChat,
            ConversationId = Guid.NewGuid(), LinkedAt = now
        }, default);
        var snapshot = (await zalo.FindLinkByUserAsync(zaloOwner, default))!;
        Assert.False(snapshot.AlertsEnabled);
        var optedIn = (await zalo.FindLinkByUserAsync(zaloOwner, default))!;
        optedIn.AlertsEnabled = true;
        await zalo.UpsertLinkAsync(optedIn, default);
        Assert.True(await zalo.UpdateConversationAsync(snapshot, Guid.NewGuid(), default));
        Assert.True((await zalo.FindLinkByUserAsync(zaloOwner, default))!.AlertsEnabled);
        await zalo.DeleteLinkAsync(zaloOwner, default);

        var owner = Guid.NewGuid();
        var hash = BotLinkCodeGenerator.HashCode("pumo-telegram-bot", owner.ToString());
        await telegram.UpsertLinkCodeAsync(new TelegramBotLinkCode
            { UserId = owner, CodeHash = hash, CreatedAt = now, ExpiresAt = now.AddMinutes(1) }, default);
        var claims = await Task.WhenAll(telegram.ConsumeCodeAsync(owner, hash, now, default),
            other.ConsumeCodeAsync(owner, hash, now, default));
        Assert.Single(claims, won => won);

        var chat = owner.ToString();
        var conversation = Guid.NewGuid();
        await telegram.UpsertLinkAsync(new TelegramBotLink
        {
            UserId = owner, TelegramChatId = chat, TelegramUserId = chat, ConversationId = conversation, LinkedAt = now
        }, default);
        var stale = (await telegram.FindLinkByUserAsync(owner, default))!;
        var current = (await other.FindLinkByUserAsync(owner, default))!;
        current.AlertsEnabled = false;
        await other.UpsertLinkAsync(current, default);
        Assert.True(await telegram.UpdateConversationAsync(stale, conversation, default));
        Assert.False((await other.FindLinkByUserAsync(owner, default))!.AlertsEnabled);
        await other.DeleteLinkAsync(owner, default);
        Assert.False(await telegram.UpdateConversationAsync(stale, conversation, default));
        Assert.Null(await telegram.FindLinkByUserAsync(owner, default));
    }

    [PostgresFact]
    public async Task Postgres_CrossModuleRollbackPreservesLedgerAndDraftAndEnforcesSharedQuota()
    {
        var cs = Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!;
        var clock = TimeProvider.System;
        await using var provider = BuildProvider(cs, clock);

        using (var setupScope = provider.CreateScope())
        {
            await EnsureMigratedAsync(setupScope.ServiceProvider);
        }

        var userId = Guid.NewGuid();
        WalletSummary wallet;
        PurposeSummary purpose;
        GoalSummary goal;
        using (var seedScope = provider.CreateScope())
        {
            var sp = seedScope.ServiceProvider;
            var wallets = sp.GetRequiredService<WalletService>();
            var goals = sp.GetRequiredService<GoalService>();
            wallet = await wallets.CreateWalletAsync(userId, $"Ví Postgres {Guid.NewGuid():N}"[..18], 500_000);
            purpose = await wallets.CreatePurposeAsync(userId, $"Ăn uống {Guid.NewGuid():N}"[..18]);
            goal = await goals.CreateAsync(userId, $"Quỹ PG {Guid.NewGuid():N}"[..18], 1_000_000);
        }

        Guid draftId;
        using (var recognizeScope = provider.CreateScope())
        {
            var draftWorkflow = recognizeScope.ServiceProvider.GetRequiredService<DraftWorkflow>();
            var draft = await draftWorkflow.RecognizeReceiptAsync(
                userId,
                Guid.NewGuid(),
                "image/png",
                [137, 80, 78, 71, 13, 10, 26, 10],
                new FixedReceiptRecognizer(),
                default);
            draftId = draft.Id;
        }

        // Force Planning failure inside a real PostgreSQL transaction -> Ledger & Draft must roll back
        using (var failScope = provider.CreateScope())
        {
            var sp = failScope.ServiceProvider;
            var failingPlanning = new FailingPlanningCommandFacade(
                sp.GetRequiredService<IPlanningCommandFacade>(),
                throwOnce: true);
            var failingWorkflow = new DraftWorkflow(
                sp.GetRequiredService<IUnitOfWork>(),
                sp.GetRequiredService<DraftService>(),
                sp.GetRequiredService<ILedgerQueryFacade>(),
                sp.GetRequiredService<ILedgerCommandFacade>(),
                failingPlanning);

            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                failingWorkflow.ConfirmAsync(
                    userId, draftId, wallet.Id, null, goal.Id, true, 65_000, clock.GetUtcNow(), "WinMart", default));
        }

        using (var verifyRollbackScope = provider.CreateScope())
        {
            var sp = verifyRollbackScope.ServiceProvider;
            var ledgerQueries = sp.GetRequiredService<ILedgerQueryFacade>();
            var draftService = sp.GetRequiredService<DraftService>();
            var reloadedWallet = (await ledgerQueries.ListSourceWalletsAsync(userId)).Single(w => w.Id == wallet.Id);
            var reloadedDraft = await draftService.ReadAsync(userId, draftId);
            Assert.Equal(500_000, reloadedWallet.BalanceVnd);
            Assert.Null(reloadedDraft.TransactionId);
        }

        // Retry confirmation succeeds atomically against PostgreSQL
        using (var confirmScope = provider.CreateScope())
        {
            var sp = confirmScope.ServiceProvider;
            var draftWorkflow = sp.GetRequiredService<DraftWorkflow>();
            var confirmed = await draftWorkflow.ConfirmAsync(
                userId, draftId, wallet.Id, purpose.Id, null, true, 65_000, clock.GetUtcNow(), "WinMart", default);
            Assert.NotNull(confirmed.TransactionId);

            var assistant = sp.GetRequiredService<PumiAssistantService>();
            var answer = await assistant.QueryAsync(userId, Guid.NewGuid(), "Ví còn bao nhiêu?");
            Assert.Equal("answer", answer.Kind);
            Assert.Equal(2, await sp.GetRequiredService<DraftService>().CountTodayAsync(userId));
        }
    }
    private static readonly byte[] SampleReceiptPng = [137, 80, 78, 71, 13, 10, 26, 10];

    private static async Task<(Guid UserId, WalletSummary Wallet, PurposeSummary Purpose)> SeedUserWithWalletAsync(
        ServiceProvider provider,
        long openingBalanceVnd,
        Guid? owner = null)
    {
        var userId = owner ?? Guid.NewGuid();
        using var scope = provider.CreateScope();
        var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
        var wallet = await wallets.CreateWalletAsync(userId, $"Ví {Guid.NewGuid():N}"[..18], openingBalanceVnd);
        var purpose = await wallets.CreatePurposeAsync(userId, $"Ăn uống {Guid.NewGuid():N}"[..18]);
        return (userId, wallet, purpose);
    }

    private static async Task<Guid> RecognizeFixedReceiptAsync(ServiceProvider provider, Guid userId)
    {
        using var scope = provider.CreateScope();
        var workflow = scope.ServiceProvider.GetRequiredService<DraftWorkflow>();
        var draft = await workflow.RecognizeReceiptAsync(
            userId, Guid.NewGuid(), "image/png", SampleReceiptPng, new FixedReceiptRecognizer(), default);
        return draft.Id;
    }

    [PostgresFact]
    public async Task Postgres_ConfirmRejectedByInsufficientBalance_KeepsDraftPendingAndRetrySucceeds()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 3, 0, 0, TimeSpan.Zero));
        await using var provider = BuildProvider(Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!, clock);
        using (var migrateScope = provider.CreateScope())
        {
            await EnsureMigratedAsync(migrateScope.ServiceProvider);
        }

        var (userId, wallet, purpose) = await SeedUserWithWalletAsync(provider, 100_000);
        var draftId = await RecognizeFixedReceiptAsync(provider, userId);

        // 5b: amount above the manual wallet balance is rejected and the draft stays confirmable
        using (var overspendScope = provider.CreateScope())
        {
            var sp = overspendScope.ServiceProvider;
            await Assert.ThrowsAsync<LedgerRuleException>(() =>
                sp.GetRequiredService<DraftWorkflow>().ConfirmAsync(
                    userId, draftId, wallet.Id, purpose.Id, null, true, 100_001, clock.GetUtcNow(), "WinMart", default));
        }

        using (var verifyScope = provider.CreateScope())
        {
            var sp = verifyScope.ServiceProvider;
            var draft = await sp.GetRequiredService<DraftService>().ReadAsync(userId, draftId);
            var balance = (await sp.GetRequiredService<ILedgerQueryFacade>().ListSourceWalletsAsync(userId))
                .Single(w => w.Id == wallet.Id).BalanceVnd;
            Assert.Null(draft.TransactionId);
            Assert.False(draft.Cancelled);
            Assert.Equal(100_000, balance);
        }

        // The same draft can still be confirmed with a valid amount, and boundary 100_000 empties the wallet exactly
        using (var retryScope = provider.CreateScope())
        {
            var sp = retryScope.ServiceProvider;
            var confirmed = await sp.GetRequiredService<DraftWorkflow>().ConfirmAsync(
                userId, draftId, wallet.Id, purpose.Id, null, true, 100_000, clock.GetUtcNow(), "WinMart", default);
            Assert.NotNull(confirmed.TransactionId);
            var balance = (await sp.GetRequiredService<ILedgerQueryFacade>().ListSourceWalletsAsync(userId))
                .Single(w => w.Id == wallet.Id).BalanceVnd;
            Assert.Equal(0, balance);
        }
    }

    [PostgresFact]
    public async Task Postgres_ConfirmRejectedAtDailyManualCap_KeepsDraftPendingUntilNextBusinessDay()
    {
        // 22:00 UTC+7: three hours later the Vietnam business day has rolled over, well inside the 24h receipt draft lifetime
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 15, 0, 0, TimeSpan.Zero));
        await using var provider = BuildProvider(Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!, clock);
        using (var migrateScope = provider.CreateScope())
        {
            await EnsureMigratedAsync(migrateScope.ServiceProvider);
        }

        var (userId, wallet, purpose) = await SeedUserWithWalletAsync(provider, 1_000_000);
        var draftId = await RecognizeFixedReceiptAsync(provider, userId);

        using (var fillScope = provider.CreateScope())
        {
            var ledger = fillScope.ServiceProvider.GetRequiredService<LedgerService>();
            for (var index = 0; index < 200; index++)
            {
                await ledger.RecordAsync(
                    userId, Guid.NewGuid(), wallet.Id, null, false, 1_000, clock.GetUtcNow().AddMinutes(-1), $"Seed {index}");
            }
        }

        // 5a: transaction 201 of the day is refused, the draft is kept and no money moves
        using (var capScope = provider.CreateScope())
        {
            var ex = await Assert.ThrowsAsync<LedgerRuleException>(() =>
                capScope.ServiceProvider.GetRequiredService<DraftWorkflow>().ConfirmAsync(
                    userId, draftId, wallet.Id, purpose.Id, null, true, 65_000, clock.GetUtcNow(), "WinMart", default));
            Assert.Contains("200", ex.Message, StringComparison.Ordinal);
        }

        using (var verifyScope = provider.CreateScope())
        {
            var sp = verifyScope.ServiceProvider;
            var draft = await sp.GetRequiredService<DraftService>().ReadAsync(userId, draftId);
            var balance = (await sp.GetRequiredService<ILedgerQueryFacade>().ListSourceWalletsAsync(userId))
                .Single(w => w.Id == wallet.Id).BalanceVnd;
            Assert.Null(draft.TransactionId);
            Assert.False(draft.Cancelled);
            Assert.Equal(1_200_000, balance);
        }

        // Next business day (01:00 UTC+7) the same draft confirms
        clock.Advance(TimeSpan.FromHours(3));
        using (var nextDayScope = provider.CreateScope())
        {
            var confirmed = await nextDayScope.ServiceProvider.GetRequiredService<DraftWorkflow>().ConfirmAsync(
                userId, draftId, wallet.Id, purpose.Id, null, true, 65_000, clock.GetUtcNow(), "WinMart", default);
            Assert.NotNull(confirmed.TransactionId);
        }
    }

    [PostgresFact]
    public async Task Postgres_ParallelConfirmationsOfOneDraftWriteExactlyOneLedgerEntryAndDeductOnce()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 3, 0, 0, TimeSpan.Zero));
        await using var provider = BuildProvider(Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!, clock);
        using (var migrateScope = provider.CreateScope())
        {
            await EnsureMigratedAsync(migrateScope.ServiceProvider);
        }

        var (userId, wallet, purpose) = await SeedUserWithWalletAsync(provider, 500_000);
        var draftId = await RecognizeFixedReceiptAsync(provider, userId);
        var occurredAt = clock.GetUtcNow();

        var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(async _ =>
        {
            using var scope = provider.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<DraftWorkflow>().ConfirmAsync(
                userId, draftId, wallet.Id, purpose.Id, null, true, 65_000, occurredAt, "WinMart", default);
        }));

        Assert.All(results, result => Assert.NotNull(result.TransactionId));
        Assert.Single(results.Select(result => result.TransactionId).Distinct());

        using var verifyScope = provider.CreateScope();
        var sp = verifyScope.ServiceProvider;
        var entries = await sp.GetRequiredService<LedgerDbContext>().Entries
            .CountAsync(entry => entry.UserId == userId && entry.SourceWalletId == wallet.Id);
        var balance = (await sp.GetRequiredService<ILedgerQueryFacade>().ListSourceWalletsAsync(userId))
            .Single(w => w.Id == wallet.Id).BalanceVnd;
        Assert.Equal(1, entries);
        Assert.Equal(435_000, balance);
    }

    [PostgresFact]
    public async Task Issue148_Postgres_UsersOnSameOldStripeAndAnExistingReplayDoNotWaitForOcr()
    {
        await using var provider = BuildProvider(Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!, TimeProvider.System);
        using (var migrateScope = provider.CreateScope())
        {
            await EnsureMigratedAsync(migrateScope.ServiceProvider);
        }
        var users = Enumerable.Range(0, 257)
            .Select(_ => Guid.NewGuid())
            .GroupBy(owner => owner.GetHashCode() & 255)
            .First(group => group.Count() > 1).Take(2).ToArray();
        await SeedUserWithWalletAsync(provider, 1_000_000, users[0]);
        await SeedUserWithWalletAsync(provider, 1_000_000, users[1]);
        var requestId = Guid.NewGuid();
        const string text = "Chi 50k mua vé";

        using var initialScope = provider.CreateScope();
        var initial = await initialScope.ServiceProvider.GetRequiredService<DraftWorkflow>()
            .RecognizeAsync(users[0], requestId, text);

        using var stalledScope = provider.CreateScope();
        var stalledWorkflow = stalledScope.ServiceProvider.GetRequiredService<DraftWorkflow>();
        var ocr = new BlockingReceiptRecognizer();
        var stalled = stalledWorkflow.RecognizeReceiptAsync(
            users[0], Guid.NewGuid(), "image/png", SampleReceiptPng, ocr, default);
        using var otherScope = provider.CreateScope();
        using var replayScope = provider.CreateScope();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        try
        {
            await ocr.Entered.Task.WaitAsync(timeout.Token);
            var parallel = otherScope.ServiceProvider.GetRequiredService<DraftWorkflow>()
                .RecognizeAsync(users[1], Guid.NewGuid(), text, timeout.Token);
            var replay = replayScope.ServiceProvider.GetRequiredService<DraftWorkflow>()
                .RecognizeAsync(users[0], requestId, text, timeout.Token);
            await Task.WhenAll(parallel, replay);
            Assert.Equal(initial.Id, (await replay).Id);
            Assert.NotEqual(initial.Id, (await parallel).Id);
            Assert.False(stalled.IsCompleted);
        }
        finally
        {
            ocr.Resume.TrySetResult();
            await stalled;
        }
    }

    [PostgresFact]
    public async Task Issue148_Postgres_ReplaysRecognitionAfterLastManualWalletIsArchived()
    {
        await using var provider = BuildProvider(Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!, TimeProvider.System);
        using (var migrateScope = provider.CreateScope())
        {
            await EnsureMigratedAsync(migrateScope.ServiceProvider);
        }

        var (userId, wallet, _) = await SeedUserWithWalletAsync(provider, 1_000_000);
        const string text = "Chi 50k mua vé";
        var requestId = Guid.NewGuid();
        using var scope = provider.CreateScope();
        var workflow = scope.ServiceProvider.GetRequiredService<DraftWorkflow>();
        var saved = await workflow.RecognizeAsync(userId, requestId, text);
        await scope.ServiceProvider.GetRequiredService<WalletService>().ArchiveAsync(userId, wallet.Id, default);

        using var retryScope = provider.CreateScope();
        var retryWorkflow = retryScope.ServiceProvider.GetRequiredService<DraftWorkflow>();
        Assert.Equal(saved.Id, (await retryWorkflow.RecognizeAsync(userId, requestId, text)).Id);
        await Assert.ThrowsAsync<DraftRuleException>(() => retryWorkflow.RecognizeAsync(userId, Guid.NewGuid(), text));
        Assert.Equal(1, await retryScope.ServiceProvider.GetRequiredService<DraftService>().CountTodayAsync(userId));
    }

    [PostgresFact]
    public async Task Issue148_Postgres_RejectsConfirmingIncomeWithAGoalOrExpenseWithAClosedGoal()
    {
        await using var provider = BuildProvider(Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!, TimeProvider.System);
        using (var migrateScope = provider.CreateScope())
        {
            await EnsureMigratedAsync(migrateScope.ServiceProvider);
        }
        var (userId, wallet, _) = await SeedUserWithWalletAsync(provider, 1_000_000);
        var draftId = await RecognizeFixedReceiptAsync(provider, userId);
        using var scope = provider.CreateScope();
        var services = scope.ServiceProvider;
        var goals = services.GetRequiredService<GoalService>();
        var goal = await goals.CreateAsync(userId, "Mục tiêu kiểm thử", 1_000_000);
        var workflow = services.GetRequiredService<DraftWorkflow>();
        await Assert.ThrowsAsync<FluentValidation.ValidationException>(() =>
            workflow.ConfirmAsync(userId, draftId, wallet.Id, null, goal.Id, false, 50_000, DateTimeOffset.UtcNow, null));

        await goals.CloseAsync(userId, goal.Id, completed: false);
        using var retryScope = provider.CreateScope();
        var retry = retryScope.ServiceProvider;
        await Assert.ThrowsAnyAsync<DomainRuleException>(() =>
            retry.GetRequiredService<DraftWorkflow>().ConfirmAsync(userId, draftId, wallet.Id, null, goal.Id, true, 50_000, DateTimeOffset.UtcNow, null));

        Assert.Null((await retry.GetRequiredService<DraftService>().ReadAsync(userId, draftId)).TransactionId);
        Assert.Equal(1_000_000, (await retry.GetRequiredService<ILedgerQueryFacade>().ListSourceWalletsAsync(userId)).Single().BalanceVnd);
    }

    [PostgresFact]
    public async Task Postgres_TwentyParallelRecognitionsAllowFifteenAndQuotaReopensAtVietnamMidnight()
    {
        // 23:59:00 UTC+7 on 2026-11-24 == 16:59:00Z; the next Vietnam business day starts at 17:00:00Z
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 24, 16, 59, 0, TimeSpan.Zero));
        await using var provider = BuildProvider(Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!, clock);
        using (var migrateScope = provider.CreateScope())
        {
            await EnsureMigratedAsync(migrateScope.ServiceProvider);
        }

        var (userId, _, _) = await SeedUserWithWalletAsync(provider, 1_000_000);

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 20).Select(async index =>
        {
            using var scope = provider.CreateScope();
            try
            {
                await scope.ServiceProvider.GetRequiredService<DraftWorkflow>()
                    .RecognizeAsync(userId, Guid.NewGuid(), $"Chi {40 + index}k ăn trưa");
                return (Accepted: true, Error: (Exception?)null);
            }
            catch (DraftRuleException error)
            {
                return (Accepted: false, Error: error);
            }
        }));

        Assert.Equal(15, outcomes.Count(outcome => outcome.Accepted));
        Assert.Equal(5, outcomes.Count(outcome => outcome.Error is not null));
        using (var countScope = provider.CreateScope())
        {
            Assert.Equal(15, await countScope.ServiceProvider.GetRequiredService<DraftService>().CountTodayAsync(userId));
        }

        // One second before the boundary the cap still holds
        clock.Current = new DateTimeOffset(2026, 11, 24, 16, 59, 59, TimeSpan.Zero);
        using (var stillClosedScope = provider.CreateScope())
        {
            await Assert.ThrowsAsync<DraftRuleException>(() =>
                stillClosedScope.ServiceProvider.GetRequiredService<DraftWorkflow>()
                    .RecognizeAsync(userId, Guid.NewGuid(), "Chi 99k ăn tối"));
        }

        // 17:00:00Z == 00:00 UTC+7 of the next business day: the quota counter restarts
        clock.Current = new DateTimeOffset(2026, 11, 24, 17, 0, 0, TimeSpan.Zero);
        using (var reopenedScope = provider.CreateScope())
        {
            var sp = reopenedScope.ServiceProvider;
            var reopened = await sp.GetRequiredService<DraftWorkflow>().RecognizeAsync(userId, Guid.NewGuid(), "Chi 99k ăn tối");
            Assert.NotNull(reopened);
            Assert.Equal(1, await sp.GetRequiredService<DraftService>().CountTodayAsync(userId));
        }
    }
}
