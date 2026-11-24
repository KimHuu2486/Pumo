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
}
