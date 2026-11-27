// Purpose: Implement EF Core persistence, background budget worker and DI registration for Planning.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Ledger;

namespace Pumo.Planning;

/// <summary>EF Core DbContext owning the 'planning' PostgreSQL schema.</summary>
public sealed class PlanningDbContext(
    DbContextOptions<PlanningDbContext> options,
    ScopedDatabaseSession? session = null) : ModuleDbContext(options, session)
{
    public DbSet<BudgetPeriod> Periods => Set<BudgetPeriod>();
    public DbSet<BudgetPlanVersion> Plans => Set<BudgetPlanVersion>();
    public DbSet<AutomaticGrant> AutomaticGrants => Set<AutomaticGrant>();
    public DbSet<AllocationEntry> Entries => Set<AllocationEntry>();
    public DbSet<Goal> Goals => Set<Goal>();
    public DbSet<GoalExpense> GoalExpenses => Set<GoalExpense>();
    public DbSet<GoalMovement> GoalMovements => Set<GoalMovement>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("planning");
        modelBuilder.Entity<BudgetPeriod>().ToTable("budget_periods");
        modelBuilder.Entity<BudgetPeriod>().HasIndex(x => new { x.UserId, x.StartOn }).IsUnique();
        modelBuilder.Entity<BudgetPlanVersion>().ToTable("budget_plan_versions");
        modelBuilder.Entity<BudgetPlanVersion>().HasKey(x => new { x.UserId, x.EffectiveFrom });
        modelBuilder.Entity<BudgetPlanVersion>().Property(x => x.ItemsJson).HasColumnType("jsonb");
        modelBuilder.Entity<AutomaticGrant>().ToTable("automatic_grants");
        modelBuilder.Entity<AutomaticGrant>().HasIndex(x => new { x.PeriodId, x.TargetId }).IsUnique();
        modelBuilder.Entity<AutomaticGrant>().HasOne<BudgetPeriod>().WithMany().HasForeignKey(x => x.PeriodId);
        modelBuilder.Entity<AllocationEntry>().ToTable("allocation_entries");
        modelBuilder.Entity<AllocationEntry>().HasIndex(x => new { x.PeriodId, x.RequestId, x.PurposeId }).IsUnique();
        modelBuilder.Entity<AllocationEntry>().HasOne<BudgetPeriod>().WithMany().HasForeignKey(x => x.PeriodId);
        modelBuilder.Entity<Goal>().ToTable("goals", table => table.HasCheckConstraint(
            "valid_goal",
            """ "TargetVnd" > 0 AND "SavedVnd" >= 0 AND "SpentVnd" >= 0 """));
        modelBuilder.Entity<Goal>().HasIndex(x => new { x.UserId, x.Status });
        modelBuilder.Entity<Goal>().Property(x => x.Status).HasConversion(
            status => GoalStatusCodes.Format(status), code => GoalStatusCodes.Parse(code));
        modelBuilder.Entity<GoalExpense>().ToTable("goal_expenses", table => table.HasCheckConstraint(
            "valid_goal_expense",
            """ "FromSavedVnd" >= 0 AND "TopupVnd" >= 0 """)).HasKey(x => x.TransactionId);
        modelBuilder.Entity<GoalExpense>().HasOne<Goal>().WithMany().HasForeignKey(x => x.GoalId);
        modelBuilder.Entity<GoalMovement>().ToTable("goal_movements");
        modelBuilder.Entity<GoalMovement>().HasIndex(x => new { x.GoalId, x.RequestId }).IsUnique();
        modelBuilder.Entity<GoalMovement>().HasOne<Goal>().WithMany().HasForeignKey(x => x.GoalId);
    }
}

/// <summary>EF Core implementation of IPlanningStore.</summary>
internal sealed class EfPlanningStore(PlanningDbContext db) : IPlanningStore
{
    public Task<BudgetPlanVersion?> FindLatestPlanAsync(Guid userId, DateOnly? asOf, CancellationToken ct) =>
        db.Plans.AsNoTracking()
            .Where(x => x.UserId == userId && (!asOf.HasValue || x.EffectiveFrom <= asOf))
            .OrderByDescending(x => x.EffectiveFrom)
            .FirstOrDefaultAsync(ct);

    public Task<List<Guid>> ListPlanOwnersAsync(DateOnly today, CancellationToken ct) =>
        db.Plans
            .Where(x => x.EffectiveFrom <= today &&
                        !db.Periods.Any(p => p.UserId == x.UserId && p.StartOn <= today && p.EndOnExclusive > today))
            .Select(x => x.UserId)
            .Distinct()
            .ToListAsync(ct);

    public Task<bool> HasOverlappingActivePeriodAsync(Guid userId, DateOnly today, DateOnly effectiveFrom, CancellationToken ct) =>
        db.Periods.AnyAsync(x => x.UserId == userId && x.StartOn <= today && x.EndOnExclusive > effectiveFrom, ct);

    public async Task UpsertFuturePlanVersionAsync(
        Guid userId,
        DateOnly today,
        DateOnly effectiveFrom,
        string cadence,
        string itemsJson,
        CancellationToken ct)
    {
        var minEffective = effectiveFrom > today ? today.AddDays(1) : today;
        var versions = await db.Plans.Where(x => x.UserId == userId && x.EffectiveFrom >= minEffective).ToListAsync(ct);
        var version = versions.SingleOrDefault(x => x.EffectiveFrom == effectiveFrom);
        db.Plans.RemoveRange(versions.Where(x => x != version));
        if (version is null)
        {
            version = new BudgetPlanVersion { UserId = userId, EffectiveFrom = effectiveFrom };
            db.Plans.Add(version);
        }

        version.Cadence = cadence;
        version.ItemsJson = itemsJson;
    }

    public Task<bool> HasOverlappingPeriodAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct) =>
        db.Periods.AnyAsync(x => x.UserId == userId && x.StartOn < endOnExclusive && x.EndOnExclusive > startOn, ct);

    public Task AddPeriodAsync(BudgetPeriod period, CancellationToken ct)
    {
        db.Periods.Add(period);
        return Task.CompletedTask;
    }

    public Task<List<PeriodSummary>> ListPeriodsAsync(Guid userId, CancellationToken ct) =>
        db.Periods.AsNoTracking()
            .Where(x => x.UserId == userId)
            .OrderByDescending(x => x.StartOn)
            .Select(x => new PeriodSummary(x.Id, x.StartOn, x.EndOnExclusive))
            .ToListAsync(ct);

    public Task<List<PeriodSummary>> ListOpenPeriodsAsync(Guid userId, DateOnly today, CancellationToken ct) =>
        db.Periods.AsNoTracking()
            .Where(x => x.UserId == userId && x.StartOn <= today && x.EndOnExclusive > today)
            .OrderByDescending(x => x.StartOn)
            .Select(x => new PeriodSummary(x.Id, x.StartOn, x.EndOnExclusive))
            .ToListAsync(ct);

    public Task<PeriodSummary?> FindPeriodAsync(Guid userId, Guid periodId, CancellationToken ct) =>
        db.Periods.AsNoTracking()
            .Where(x => x.UserId == userId && x.Id == periodId)
            .Select(x => new PeriodSummary(x.Id, x.StartOn, x.EndOnExclusive))
            .SingleOrDefaultAsync(ct);

    public Task<List<AllocationSummary>> ListAllocationsAsync(Guid periodId, CancellationToken ct) =>
        db.Entries.AsNoTracking()
            .Where(x => x.PeriodId == periodId)
            .OrderByDescending(x => x.CreatedAt)
            .Select(x => new AllocationSummary(x.RequestId, x.PurposeId, x.AmountVnd, x.CreatedAt))
            .ToListAsync(ct);

    public Task<List<AutomaticGrantSummary>> ListAutomaticGrantsAsync(Guid periodId, CancellationToken ct) =>
        db.AutomaticGrants.AsNoTracking()
            .Where(x => x.PeriodId == periodId)
            .Select(x => new AutomaticGrantSummary(x.Id, x.TargetId, x.TargetType, x.PlannedVnd, x.GrantedVnd, x.CreatedAt))
            .ToListAsync(ct);

    public async Task<List<PeriodAllocationsBundle>> ListPeriodBundlesAsync(Guid userId, CancellationToken ct)
    {
        var periodIds = await db.Periods.AsNoTracking()
            .Where(x => x.UserId == userId)
            .OrderByDescending(x => x.StartOn)
            .Select(x => x.Id)
            .ToListAsync(ct);

        if (periodIds.Count == 0)
        {
            return [];
        }

        var allocations = await db.Entries.AsNoTracking()
            .Where(x => periodIds.Contains(x.PeriodId))
            .OrderByDescending(x => x.CreatedAt)
            .ToListAsync(ct);

        var grants = await db.AutomaticGrants.AsNoTracking()
            .Where(x => periodIds.Contains(x.PeriodId))
            .ToListAsync(ct);

        var allocByPeriod = allocations.ToLookup(
            x => x.PeriodId,
            x => new AllocationSummary(x.RequestId, x.PurposeId, x.AmountVnd, x.CreatedAt));
        var grantsByPeriod = grants.ToLookup(
            x => x.PeriodId,
            x => new AutomaticGrantSummary(x.Id, x.TargetId, x.TargetType, x.PlannedVnd, x.GrantedVnd, x.CreatedAt));

        return periodIds
            .Select(id => new PeriodAllocationsBundle(id, allocByPeriod[id].ToArray(), grantsByPeriod[id].ToArray()))
            .ToList();
    }

    public Task<Dictionary<Guid, long>> SumPeriodAllocationsAsync(Guid periodId, CancellationToken ct) =>
        db.Entries
            .Where(x => x.PeriodId == periodId)
            .GroupBy(x => x.PurposeId)
            .Select(x => new { Id = x.Key, Amount = x.Sum(y => y.AmountVnd) })
            .ToDictionaryAsync(x => x.Id, x => x.Amount, ct);

    public Task<List<AllocationEntry>> FindAllocationsByRequestAsync(Guid periodId, Guid requestId, CancellationToken ct) =>
        db.Entries.Where(x => x.PeriodId == periodId && x.RequestId == requestId).ToListAsync(ct);

    public Task AddAllocationsAsync(IEnumerable<AllocationEntry> entries, CancellationToken ct)
    {
        db.Entries.AddRange(entries);
        return Task.CompletedTask;
    }

    public Task AddAutomaticGrantAsync(AutomaticGrant grant, CancellationToken ct)
    {
        db.AutomaticGrants.Add(grant);
        return Task.CompletedTask;
    }

    public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct) =>
        db.Goals.AnyAsync(x => x.UserId == userId && x.Id == goalId && x.Status == GoalStatus.Active, ct);

    public Task<GoalSummary?> FindActiveGoalSummaryAsync(Guid userId, Guid goalId, CancellationToken ct) =>
        db.Goals.AsNoTracking()
            .Where(x => x.UserId == userId && x.Id == goalId && x.Status == GoalStatus.Active)
            .Select(x => new GoalSummary(x.Id, x.Name, x.TargetVnd, x.SavedVnd, x.SpentVnd, GoalStatusCodes.Format(x.Status), x.Color, x.Icon))
            .SingleOrDefaultAsync(ct);

    public Task<List<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct) =>
        db.Goals.AsNoTracking()
            .Where(x => x.UserId == userId)
            .OrderBy(x => x.Name)
            .Select(x => new GoalSummary(x.Id, x.Name, x.TargetVnd, x.SavedVnd, x.SpentVnd, GoalStatusCodes.Format(x.Status), x.Color, x.Icon))
            .ToListAsync(ct);

    public Task<long> SumReservedGoalsAsync(Guid userId, CancellationToken ct) =>
        db.Goals.Where(x => x.UserId == userId && x.Status == GoalStatus.Active).SumAsync(x => x.SavedVnd, ct);

    public Task<Goal?> FindGoalAsync(Guid userId, Guid goalId, CancellationToken ct) =>
        db.Goals.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == goalId, ct);

    public Task AddGoalAsync(Goal goal, CancellationToken ct)
    {
        db.Goals.Add(goal);
        return Task.CompletedTask;
    }

    public Task<GoalMovement?> FindGoalMovementByRequestAsync(Guid goalId, Guid requestId, CancellationToken ct) =>
        db.GoalMovements.SingleOrDefaultAsync(x => x.GoalId == goalId && x.RequestId == requestId, ct);

    public Task AddGoalMovementAsync(GoalMovement movement, CancellationToken ct)
    {
        db.GoalMovements.Add(movement);
        return Task.CompletedTask;
    }

    public Task<GoalExpense?> FindGoalExpenseByTransactionAsync(Guid transactionId, CancellationToken ct) =>
        db.GoalExpenses.SingleOrDefaultAsync(x => x.TransactionId == transactionId, ct);

    public Task<GoalExpense?> FindGoalExpenseAsync(Guid goalId, Guid transactionId, CancellationToken ct) =>
        db.GoalExpenses.SingleOrDefaultAsync(x => x.TransactionId == transactionId && x.GoalId == goalId, ct);

    public Task AddGoalExpenseAsync(GoalExpense expense, CancellationToken ct)
    {
        db.GoalExpenses.Add(expense);
        return Task.CompletedTask;
    }

    public Task RemoveGoalExpenseAsync(GoalExpense expense, CancellationToken ct)
    {
        db.GoalExpenses.Remove(expense);
        return Task.CompletedTask;
    }

    public Task SaveChangesAsync(CancellationToken ct) => db.SaveChangesAsync(ct);
}

/// <summary>Hosted background worker automatically opening and funding due budget periods.</summary>
public sealed class BudgetPlanWorker(
    IServiceScopeFactory scopes,
    PostgresWorkerLeaderLock leaderLock,
    TimeProvider clock,
    ILogger<BudgetPlanWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(10), clock);
        do
        {
            try
            {
                await using var lease = await leaderLock.TryAcquireAsync("worker:budget-plan", stoppingToken);
                if (lease is null)
                {
                    continue;
                }

                await using var scope = scopes.CreateAsyncScope();
                var services = scope.ServiceProvider;
                var processor = services.GetRequiredService<BudgetPlanProcessor>();
                var owners = await services.GetRequiredService<PlanningService>()
                    .ListPlanOwnersAsync(processor.Today, stoppingToken);

                foreach (var owner in owners)
                {
                    await using var ownerScope = scopes.CreateAsyncScope();
                    try
                    {
                        await ownerScope.ServiceProvider.GetRequiredService<BudgetPlanProcessor>()
                            .ProcessAsync(owner, stoppingToken);
                    }
                    catch (Exception error) when (!stoppingToken.IsCancellationRequested)
                    {
                        logger.LogError(error, "Unable to process budget period for {Owner}.", owner);
                    }
                }
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(error, "Unable to load budget plans.");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}

/// <summary>DI registration entry point for the Planning bounded context.</summary>
public static class PlanningModule
{
    public static IServiceCollection AddPlanningModule(this IServiceCollection services)
    {
        services.AddModuleDbContext<PlanningDbContext>("planning");
        services.AddScoped<IPlanningStore, EfPlanningStore>();
        services.AddScoped<PlanningService>();
        services.AddScoped<IWalletBudgetCalendar>(sp => sp.GetRequiredService<PlanningService>());
        services.AddScoped<IIntegrationEventHandler<SourceWalletArchivedEvent>, RebalanceOnSourceArchive>();
        services.AddScoped<GoalService>();
        services.AddScoped<IPlanningQueryFacade, PlanningQueryFacade>();
        services.AddScoped<IPlanningCommandFacade>(sp => sp.GetRequiredService<GoalService>());
        services.AddScoped<BudgetPlanProcessor>();
        services.AddScoped<PlanningWorkflow>();
        services.AddScoped<IIntegrationEventHandler<PurposeWalletPausedEvent>, ReclaimAllocationOnPurposePausedHandler>();
        services.AddScoped<IIntegrationEventHandler<FinancialStateChangedEvent>, FinancialNotificationEventHandler>();
        services.AddHostedService<BudgetPlanWorker>();
        return services;
    }
}
