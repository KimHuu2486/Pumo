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

    public Task<List<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct) =>
        db.Periods.Where(x => x.StartOn <= today && x.EndOnExclusive > endsAfter).Select(x => x.UserId).Distinct().ToListAsync(ct);

    public Task<bool> HasOverlappingActivePeriodAsync(Guid userId, DateOnly today, DateOnly effectiveFrom, CancellationToken ct)
    {
        // BUG-19 (#118): besides the open period, a future manual period that already covers effectiveFrom
        // also collides with the new plan version.
        var latestStart = effectiveFrom > today ? effectiveFrom : today;
        return db.Periods.AnyAsync(x => x.UserId == userId && x.StartOn <= latestStart && x.EndOnExclusive > effectiveFrom, ct);
    }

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

    /// <summary>Loads distinct period-purpose pairs in one database query.</summary>
    public async Task<List<(Guid PeriodId, Guid PurposeId)>> ListAllocationPurposeIdsByPeriodsAsync(
        IReadOnlyCollection<Guid> periodIds, CancellationToken ct)
    {
        if (periodIds.Count == 0)
        {
            return [];
        }

        var pairs = await db.Entries.AsNoTracking().Where(x => periodIds.Contains(x.PeriodId))
            .Select(x => new { x.PeriodId, x.PurposeId }).Distinct().ToListAsync(ct);
        return pairs.Select(x => (x.PeriodId, x.PurposeId)).ToList();
    }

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

    public Task<List<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct) =>
        db.Goals.AsNoTracking()
            .Where(x => x.UserId == userId && x.DeletedAt == null)
            .OrderBy(x => x.Name)
            .Select(x => new GoalSummary(x.Id, x.Name, x.TargetVnd, x.SavedVnd, x.SpentVnd, GoalStatusCodes.Format(x.Status), x.Color, x.Icon))
            .ToListAsync(ct);

    public async Task<long> SumReservedGoalsAsync(Guid userId, CancellationToken ct) =>
        (long)Math.Clamp(await db.Goals.Where(x => x.UserId == userId && x.Status == GoalStatus.Active)
            .SumAsync(x => (decimal)x.SavedVnd, ct), 0, long.MaxValue);

    public Task<Goal?> FindGoalAsync(Guid userId, Guid goalId, CancellationToken ct) =>
        db.Goals.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == goalId, ct);

    public Task AddGoalAsync(Goal goal, CancellationToken ct)
    {
        db.Goals.Add(goal);
        return Task.CompletedTask;
    }

    public Task<GoalMovement?> FindGoalMovementByRequestAsync(Guid goalId, Guid requestId, CancellationToken ct) =>
        db.GoalMovements.SingleOrDefaultAsync(x => x.GoalId == goalId && x.RequestId == requestId, ct);

    /// <summary>Sums deposits minus withdrawals after an automatic grant, within the period's business date boundaries.</summary>
    public Task<decimal> SumGoalMovementsAsync(Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, Guid excludedRequestId, CancellationToken ct) =>
        db.GoalMovements.Where(x => x.GoalId == goalId && x.CreatedAt >= fromInclusive &&
                                   x.CreatedAt < untilExclusive && x.RequestId != excludedRequestId)
            .SumAsync(x => (decimal)x.AmountVnd, ct);

    public Task AddGoalMovementAsync(GoalMovement movement, CancellationToken ct)
    {
        db.GoalMovements.Add(movement);
        return Task.CompletedTask;
    }

    /// <summary>Sums direct top-ups for the supplied eligible expense identifiers.</summary>
    public Task<decimal> SumGoalExpenseTopupsAsync(Guid goalId, IReadOnlyList<Guid> transactionIds, CancellationToken ct) =>
        db.GoalExpenses.Where(x => x.GoalId == goalId && transactionIds.Contains(x.TransactionId))
            .SumAsync(x => (decimal)x.TopupVnd, ct);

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
    ILogger<BudgetPlanWorker> logger)
    : LeaderPeriodicWorker(scopes, leaderLock, clock, logger, "worker:budget-plan", TimeSpan.FromMinutes(10))
{
    /// <inheritdoc />
    protected override async Task ExecuteSweepAsync(IServiceProvider services, CancellationToken stoppingToken)
    {
        ArgumentNullException.ThrowIfNull(services);
        var processor = services.GetRequiredService<BudgetPlanProcessor>();
        var owners = await services.GetRequiredService<PlanningService>().ListPlanOwnersAsync(processor.Today, stoppingToken);
        await ExecutePerOwnerAsync(
            owners,
            (sp, owner, ct) => sp.GetRequiredService<BudgetPlanProcessor>().ProcessAsync(owner, ct),
            stoppingToken);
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
        // Reclaim paused purpose remainders before notifications evaluate the resulting budget (BUG-13).
        services.AddScoped<IIntegrationEventHandler<FinancialStateChangedEvent>, ReclaimPausedPurposeRemainderHandler>();
        services.AddScoped<IIntegrationEventHandler<FinancialStateChangedEvent>, FinancialNotificationEventHandler>();
        services.AddScoped<IPurposeWalletUsageChecker, PlanningPurposeWalletUsageChecker>();
        services.AddHostedService<BudgetPlanWorker>();
        return services;
    }
}

internal sealed class PlanningPurposeWalletUsageChecker(PlanningDbContext db) : IPurposeWalletUsageChecker
{
    public async Task<bool> HasReferencesAsync(Guid userId, Guid purposeId, CancellationToken ct = default)
    {
        if (await db.Entries.AnyAsync(e => e.PurposeId == purposeId && db.Periods.Any(p => p.Id == e.PeriodId && p.UserId == userId), ct))
        {
            return true;
        }

        if (await db.AutomaticGrants.AnyAsync(g => g.TargetId == purposeId && db.Periods.Any(p => p.Id == g.PeriodId && p.UserId == userId), ct))
        {
            return true;
        }

        var planJsons = await db.Plans.AsNoTracking()
            .Where(p => p.UserId == userId)
            .Select(p => p.ItemsJson)
            .ToListAsync(ct);
        foreach (var json in planJsons)
        {
            var items = System.Text.Json.JsonSerializer.Deserialize<BudgetPlanRule[]>(json);
            if (items is not null && items.Any(item => item.TargetId == purposeId))
            {
                return true;
            }
        }

        return false;
    }
}
