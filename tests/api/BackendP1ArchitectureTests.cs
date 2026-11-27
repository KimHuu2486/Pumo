// Purpose: Verify P1 integration-event coalescing, batched BudgetPlanProcessor execution and outbound HTTP resilience/User-Agent rules.
using System.Data;
using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Unit tests validating P1 event deduplication, batched budget plan processing and HTTP client resilience.</summary>
public sealed class BackendP1ArchitectureTests
{
    /// <summary>Verifies InProcessIntegrationEventBus coalesces FinancialStateChangedEvent across cascading handlers into one final pass.</summary>
    [Fact]
    public async Task InProcessIntegrationEventBusCoalescesFinancialStateChangedAcrossCascadingHandlers()
    {
        var userId = Guid.NewGuid();
        var walletId = Guid.NewGuid();
        var trace = new List<string>();
        var services = new ServiceCollection();
        services.AddScoped<InProcessIntegrationEventBus>();
        services.AddScoped<IIntegrationEventPublisher>(sp => sp.GetRequiredService<InProcessIntegrationEventBus>());
        services.AddScoped<IIntegrationEventHandler<SourceWalletArchivedEvent>>(sp =>
            new ArchiveCascadeHandler(sp.GetRequiredService<IIntegrationEventPublisher>(), trace));
        services.AddScoped<IIntegrationEventHandler<FinancialStateChangedEvent>>(_ =>
            new RecordingFinancialStateHandler(trace));

        await using var provider = services.BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();
        var bus = scope.ServiceProvider.GetRequiredService<InProcessIntegrationEventBus>();

        // Mirror WalletService.ArchiveAsync publishing SourceWalletArchivedEvent + FinancialStateChangedEvent,
        // while RebalanceOnSourceArchive publishes another FinancialStateChangedEvent during handling.
        bus.Publish(new SourceWalletArchivedEvent(userId, walletId, RemovedBalance: true));
        bus.Publish(new FinancialStateChangedEvent(userId));
        bus.Publish(new FinancialStateChangedEvent(userId));

        await bus.DispatchPendingAsync(CancellationToken.None);

        Assert.Equal(["archive-rebalance", "financial-state"], trace);
    }

    /// <summary>Verifies BudgetPlanProcessor tracks remaining available funds in memory, commits once and skips AutomaticHistory re-queries.</summary>
    [Fact]
    public async Task BudgetPlanProcessorTracksAvailabilityInMemoryCommitsOnceAndAvoidsGrantRequery()
    {
        var owner = Guid.NewGuid();
        var purpose1 = Guid.NewGuid();
        var purpose2 = Guid.NewGuid();
        var goalId = Guid.NewGuid();
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 27, 4, 0, 0, TimeSpan.Zero));
        var store = new InMemoryPlanningStore();
        store.Plans.Add(new BudgetPlanVersion
        {
            UserId = owner,
            EffectiveFrom = new DateOnly(2026, 11, 1),
            Cadence = "month",
            ItemsJson = JsonSerializer.Serialize(new[]
            {
                new BudgetPlanRule(purpose1, "purpose", 300_000, 1, Auto: true),
                new BudgetPlanRule(goalId, "goal", 250_000, 2, Auto: true),
                new BudgetPlanRule(purpose2, "purpose", 200_000, 3, Auto: true)
            })
        });
        store.Goals.Add(new Goal(goalId, owner, "Quỹ dự phòng", 1_000_000));

        var uow = new ImmediateUnitOfWork();
        var events = new RecordingEvents();
        var notifications = new RecordingNotifications();
        var ledger = new StubLedgerFacade(
            confirmedBalance: 500_000,
            spending: new Dictionary<Guid, long> { [purpose1] = 100_000 },
            purposes: [new PurposeSummary(purpose1, "Ăn uống", true), new PurposeSummary(purpose2, "Đi lại", true)]);

        var planning = new PlanningService(store, clock, ledger);
        var goals = new GoalService(store, clock, events);
        var processor = new BudgetPlanProcessor(uow, planning, goals, ledger, clock, notifications, events);

        var period = await processor.ProcessAsync(owner);

        Assert.NotNull(period);
        // Purpose1 had 100k already spent; granting 300k adds only 200k to remainingTotal, leaving 300k available.
        // Goal takes 250k -> leaving 50k available. Purpose2 plans 200k -> granted 50k (shortfall 150k).
        Assert.Equal(3, store.Grants.Count);
        Assert.Equal(300_000, store.Grants.Single(g => g.TargetId == purpose1).GrantedVnd);
        Assert.Equal(250_000, store.Grants.Single(g => g.TargetId == goalId).GrantedVnd);
        Assert.Equal(50_000, store.Grants.Single(g => g.TargetId == purpose2).GrantedVnd);
        Assert.Equal(250_000, Assert.Single(store.Goals).SavedVnd);

        // SaveChanges called once for CreatePeriodAsync + once batched for all grants/allocations/goal movements.
        Assert.Equal(2, store.SaveChangesCalls);
        Assert.Equal(1, store.SumPeriodAllocationsCalls);
        Assert.Equal(0, store.ListAutomaticGrantsCalls);

        var shortfallNotice = Assert.Single(notifications.Published);
        Assert.True(shortfallNotice.Active);
        Assert.Contains("150", shortfallNotice.Message, StringComparison.Ordinal);
        Assert.Single(events.Published.OfType<FinancialStateChangedEvent>());
    }

    /// <summary>Verifies SePayOAuthClient sends Pumo-Api/1.0 User-Agent and retries transient GET 503 while never retrying POST.</summary>
    [Fact]
    public async Task SePayHttpClientSendsUserAgentAndRetriesIdempotentGetOnly()
    {
        var getAttempts = 0;
        var postAttempts = 0;
        var seenUserAgents = new List<string>();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<TimeProvider>(new FixedClock(new DateTimeOffset(2026, 11, 27, 4, 0, 0, TimeSpan.Zero)));
        services.AddSePayOAuth(new SePayOAuthOptions("cid", "csec"), "enc-key-32-bytes-minimum");
        services.ConfigureHttpClientDefaults(builder => builder.ConfigurePrimaryHttpMessageHandler(() => new DelegateHandler(req =>
        {
            seenUserAgents.Add(req.Headers.UserAgent.ToString());
            if (req.Method == HttpMethod.Get)
            {
                getAttempts++;
                if (getAttempts == 1)
                {
                    return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
                }

                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"status":"success","data":[]}""", Encoding.UTF8, "application/json")
                };
            }

            postAttempts++;
            return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
        })));

        await using var provider = services.BuildServiceProvider();
        var client = provider.GetRequiredService<ISePayOAuthClient>();

        var accounts = await client.ListAccountsAsync("tok", CancellationToken.None);
        Assert.Empty(accounts);
        Assert.Equal(2, getAttempts);

        await Assert.ThrowsAsync<HttpRequestException>(() =>
            client.ExchangeCodeAsync("code-1", "https://pumo.uk/sepay-callback.html", CancellationToken.None));
        Assert.Equal(1, postAttempts);
        Assert.All(seenUserAgents, ua => Assert.Contains("Pumo-Api/1.0", ua, StringComparison.Ordinal));
    }

    private sealed class ArchiveCascadeHandler(IIntegrationEventPublisher events, List<string> trace)
        : IIntegrationEventHandler<SourceWalletArchivedEvent>
    {
        public Task HandleAsync(SourceWalletArchivedEvent integrationEvent, CancellationToken ct = default)
        {
            trace.Add("archive-rebalance");
            events.Publish(new FinancialStateChangedEvent(integrationEvent.UserId));
            return Task.CompletedTask;
        }
    }

    private sealed class RecordingFinancialStateHandler(List<string> trace)
        : IIntegrationEventHandler<FinancialStateChangedEvent>
    {
        public Task HandleAsync(FinancialStateChangedEvent integrationEvent, CancellationToken ct = default)
        {
            trace.Add("financial-state");
            return Task.CompletedTask;
        }
    }

    private sealed class DelegateHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(responder(request));
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private sealed class ImmediateUnitOfWork : IUnitOfWork
    {
        public Task ExecuteInTransactionAsync(Func<CancellationToken, Task> operation, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default) =>
            operation(ct);
        public Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> operation, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default) =>
            operation(ct);
        public Task AcquireOwnerLockAsync(Guid ownerId, int namespaceId = 0, CancellationToken ct = default) => Task.CompletedTask;
        public Task AcquireKeyLockAsync(string key, int namespaceId, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class RecordingEvents : IIntegrationEventPublisher
    {
        public List<IIntegrationEvent> Published { get; } = [];
        public void Publish<TEvent>(TEvent integrationEvent) where TEvent : class, IIntegrationEvent => Published.Add(integrationEvent);
    }

    private sealed class RecordingNotifications : INotificationPublisher
    {
        public List<NotificationRequest> Published { get; } = [];
        public Task PublishAsync(NotificationRequest request, CancellationToken ct = default) { Published.Add(request); return Task.CompletedTask; }
        public Task ResolveAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class StubLedgerFacade(
        long confirmedBalance,
        Dictionary<Guid, long> spending,
        PurposeSummary[] purposes) : ILedgerQueryFacade, ILedgerCommandFacade
    {
        public Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(confirmedBalance);
        public Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) => Task.FromResult(spending);
        public Task<IReadOnlyList<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<PurposeSummary>>(purposes);
        public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) => Task.FromResult(purposes.Any(p => p.Id == purposeId && p.IsActive));
        public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) => Task.CompletedTask;
        public Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) => throw new NotImplementedException();
        public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(0);
        public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(true);
        public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) => Task.FromResult(true);
        public Task<EntrySummary> GetEntryAsync(Guid userId, Guid entryId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<WalletSummary>>([]);
        public Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, Guid? sourceWalletId = null, Guid? purposeWalletId = null, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<SpendingGroup>>([]);
        public Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand command, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task AdjustManualGoalExpenseInTransactionAsync(Guid userId, Guid entryId, Guid goalId, long amountVnd, bool remove, CancellationToken ct = default, Guid? sourceWalletId = null, DateTimeOffset? occurredAt = null, string? note = null) => throw new NotImplementedException();
    }

    private sealed class InMemoryPlanningStore : IPlanningStore
    {
        public List<BudgetPlanVersion> Plans { get; } = [];
        public List<BudgetPeriod> Periods { get; } = [];
        public List<AllocationEntry> Allocations { get; } = [];
        public List<AutomaticGrant> Grants { get; } = [];
        public List<Goal> Goals { get; } = [];
        public List<GoalMovement> Movements { get; } = [];
        public int SaveChangesCalls { get; private set; }
        public int SumPeriodAllocationsCalls { get; private set; }
        public int ListAutomaticGrantsCalls { get; private set; }

        public Task<BudgetPlanVersion?> FindLatestPlanAsync(Guid userId, DateOnly? asOf, CancellationToken ct) =>
            Task.FromResult(Plans.Where(p => p.UserId == userId && (!asOf.HasValue || p.EffectiveFrom <= asOf)).OrderByDescending(p => p.EffectiveFrom).FirstOrDefault());
        public Task<List<Guid>> ListPlanOwnersAsync(DateOnly today, CancellationToken ct) => Task.FromResult(new List<Guid>());
        public Task<bool> HasOverlappingActivePeriodAsync(Guid userId, DateOnly today, DateOnly effectiveFrom, CancellationToken ct) => Task.FromResult(false);
        public Task UpsertFuturePlanVersionAsync(Guid userId, DateOnly today, DateOnly effectiveFrom, string cadence, string itemsJson, CancellationToken ct) => Task.CompletedTask;
        public Task<bool> HasOverlappingPeriodAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct) =>
            Task.FromResult(Periods.Any(p => p.UserId == userId && p.StartOn < endOnExclusive && p.EndOnExclusive > startOn));
        public Task AddPeriodAsync(BudgetPeriod period, CancellationToken ct) { Periods.Add(period); return Task.CompletedTask; }
        public Task<List<PeriodSummary>> ListPeriodsAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(Periods.Where(p => p.UserId == userId).OrderByDescending(p => p.StartOn).Select(p => new PeriodSummary(p.Id, p.StartOn, p.EndOnExclusive)).ToList());
        public Task<List<PeriodSummary>> ListOpenPeriodsAsync(Guid userId, DateOnly today, CancellationToken ct) =>
            Task.FromResult(Periods.Where(p => p.UserId == userId && p.StartOn <= today && p.EndOnExclusive > today).Select(p => new PeriodSummary(p.Id, p.StartOn, p.EndOnExclusive)).ToList());
        public Task<PeriodSummary?> FindPeriodAsync(Guid userId, Guid periodId, CancellationToken ct) =>
            Task.FromResult(Periods.Where(p => p.UserId == userId && p.Id == periodId).Select(p => new PeriodSummary(p.Id, p.StartOn, p.EndOnExclusive)).SingleOrDefault());
        public Task<List<AllocationSummary>> ListAllocationsAsync(Guid periodId, CancellationToken ct) => Task.FromResult(new List<AllocationSummary>());
        public Task<List<AutomaticGrantSummary>> ListAutomaticGrantsAsync(Guid periodId, CancellationToken ct)
        {
            ListAutomaticGrantsCalls++;
            return Task.FromResult(Grants.Where(g => g.PeriodId == periodId).Select(g => new AutomaticGrantSummary(g.Id, g.TargetId, g.TargetType, g.PlannedVnd, g.GrantedVnd, g.CreatedAt)).ToList());
        }
        public Task<List<PeriodAllocationsBundle>> ListPeriodBundlesAsync(Guid userId, CancellationToken ct) => Task.FromResult(new List<PeriodAllocationsBundle>());
        public Task<Dictionary<Guid, long>> SumPeriodAllocationsAsync(Guid periodId, CancellationToken ct)
        {
            SumPeriodAllocationsCalls++;
            return Task.FromResult(Allocations.Where(a => a.PeriodId == periodId).GroupBy(a => a.PurposeId).ToDictionary(g => g.Key, g => g.Sum(x => x.AmountVnd)));
        }
        public Task<List<AllocationEntry>> FindAllocationsByRequestAsync(Guid periodId, Guid requestId, CancellationToken ct) => Task.FromResult(new List<AllocationEntry>());
        public Task AddAllocationsAsync(IEnumerable<AllocationEntry> entries, CancellationToken ct) { Allocations.AddRange(entries); return Task.CompletedTask; }
        public Task AddAutomaticGrantAsync(AutomaticGrant grant, CancellationToken ct) { Grants.Add(grant); return Task.CompletedTask; }
        public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct) =>
            Task.FromResult(Goals.Any(g => g.UserId == userId && g.Id == goalId && g.Status == GoalStatus.Active));
        public Task<GoalSummary?> FindActiveGoalSummaryAsync(Guid userId, Guid goalId, CancellationToken ct) =>
            Task.FromResult(Goals.Where(g => g.UserId == userId && g.Id == goalId && g.Status == GoalStatus.Active).Select(g => new GoalSummary(g.Id, g.Name, g.TargetVnd, g.SavedVnd, g.SpentVnd, GoalStatusCodes.Format(g.Status), g.Color, g.Icon)).SingleOrDefault());
        public Task<List<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(Goals.Where(g => g.UserId == userId).Select(g => new GoalSummary(g.Id, g.Name, g.TargetVnd, g.SavedVnd, g.SpentVnd, GoalStatusCodes.Format(g.Status), g.Color, g.Icon)).ToList());
        public Task<long> SumReservedGoalsAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(Goals.Where(g => g.UserId == userId && g.Status == GoalStatus.Active).Sum(g => g.SavedVnd));
        public Task<Goal?> FindGoalAsync(Guid userId, Guid goalId, CancellationToken ct) =>
            Task.FromResult(Goals.SingleOrDefault(g => g.UserId == userId && g.Id == goalId));
        public Task AddGoalAsync(Goal goal, CancellationToken ct) { Goals.Add(goal); return Task.CompletedTask; }
        public Task<GoalMovement?> FindGoalMovementByRequestAsync(Guid goalId, Guid requestId, CancellationToken ct) => Task.FromResult<GoalMovement?>(null);
        public Task AddGoalMovementAsync(GoalMovement movement, CancellationToken ct) { Movements.Add(movement); return Task.CompletedTask; }
        public Task<GoalExpense?> FindGoalExpenseByTransactionAsync(Guid transactionId, CancellationToken ct) => Task.FromResult<GoalExpense?>(null);
        public Task<GoalExpense?> FindGoalExpenseAsync(Guid goalId, Guid transactionId, CancellationToken ct) => Task.FromResult<GoalExpense?>(null);
        public Task AddGoalExpenseAsync(GoalExpense expense, CancellationToken ct) => Task.CompletedTask;
        public Task RemoveGoalExpenseAsync(GoalExpense expense, CancellationToken ct) => Task.CompletedTask;
        public Task SaveChangesAsync(CancellationToken ct) { SaveChangesCalls++; return Task.CompletedTask; }
    }
}
