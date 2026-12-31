// Purpose: Implement EF Core persistence, background occurrence worker and DI registration for Recurring.
using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Recurring;

/// <summary>EF Core DbContext owning the 'recurring' PostgreSQL schema.</summary>
public sealed class RecurringDbContext(
    DbContextOptions<RecurringDbContext> options,
    ScopedDatabaseSession? session = null) : ModuleDbContext(options, session)
{
    public DbSet<Schedule> Schedules => Set<Schedule>();
    public DbSet<Occurrence> Occurrences => Set<Occurrence>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("recurring");
        modelBuilder.Entity<Schedule>().ToTable("schedules").Property(x => x.Status)
            .HasConversion(status => ScheduleStatusCodes.Format(status), code => ScheduleStatusCodes.Parse(code))
            .HasDefaultValue(ScheduleStatus.Active);
        modelBuilder.Entity<Schedule>().HasIndex(x => new { x.UserId, x.Status });
        modelBuilder.Entity<Schedule>().HasIndex(x => new { x.Status, x.NextDueOn });
        modelBuilder.Entity<Occurrence>().ToTable("occurrences");
        modelBuilder.Entity<Occurrence>().HasIndex(x => new { x.ScheduleId, x.DueOn }).IsUnique();
        modelBuilder.Entity<Occurrence>().HasIndex(x => new { x.UserId, x.DueOn });
        modelBuilder.Entity<Occurrence>().HasIndex(x => new { x.DueOn, x.ScheduleId, x.UserId })
            .HasDatabaseName("ix_occurrences_pending_due")
            .HasFilter("NOT \"IsSkipped\" AND \"TransactionId\" IS NULL");
        modelBuilder.Entity<Occurrence>().HasIndex(x => x.TransactionId).IsUnique();
        modelBuilder.Entity<Occurrence>().HasOne<Schedule>().WithMany().HasForeignKey(x => x.ScheduleId);
    }
}

/// <summary>EF Core implementation of IRecurringStore.</summary>
internal sealed class EfRecurringStore(RecurringDbContext db) : IRecurringStore
{
    private static readonly Expression<Func<Occurrence, OccurrenceSummary>> ToOccurrenceSummary = x =>
        new OccurrenceSummary(
            x.Id, x.ScheduleId, x.DueOn, x.IsExpense, x.ExpectedAmountVnd,
            x.SuggestedPurposeId, x.RequiredGoalId, x.TransactionId, x.IsSkipped,
            x.ExpectedSourceId, x.Name);

    public Task<List<Guid>> ListOwnersDueAsync(DateOnly until, CancellationToken ct)
    {
        var due = db.Schedules
            .Where(x => x.Status == ScheduleStatus.Active && x.NextDueOn <= until)
            .Select(x => x.UserId);
        var pending = from o in db.Occurrences
                      join s in db.Schedules on o.ScheduleId equals s.Id
                      where !o.IsSkipped && o.TransactionId == null && o.DueOn <= until && s.Status != ScheduleStatus.Deleted
                      select o.UserId;
        return due.Union(pending).ToListAsync(ct);
    }

    public Task<List<ScheduleSummary>> ListSchedulesAsync(Guid userId, CancellationToken ct) =>
        db.Schedules.AsNoTracking()
            .Where(x => x.UserId == userId && x.Status != ScheduleStatus.Deleted)
            .OrderBy(x => x.Name)
            .Select(x => new ScheduleSummary(
                x.Id, x.Name, x.ExpectedAmountVnd, x.IsExpense, x.Frequency,
                x.FirstDueOn, x.NextDueOn, x.SuggestedPurposeId, x.RequiredGoalId,
                ScheduleStatusCodes.Format(x.Status), x.Interval, x.ExpectedSourceId))
            .ToListAsync(ct);

    public Task<Schedule?> FindScheduleAsync(Guid userId, Guid scheduleId, bool excludeDeleted, CancellationToken ct) =>
        db.Schedules.SingleOrDefaultAsync(
            x => x.UserId == userId && x.Id == scheduleId && (!excludeDeleted || x.Status != ScheduleStatus.Deleted), ct);

    public Task AddScheduleAsync(Schedule schedule, CancellationToken ct)
    {
        db.Schedules.Add(schedule);
        return Task.CompletedTask;
    }

    public Task<List<Schedule>> FindDueActiveSchedulesAsync(Guid userId, DateOnly until, CancellationToken ct) =>
        db.Schedules.Where(x => x.UserId == userId && x.Status == ScheduleStatus.Active && x.NextDueOn <= until).ToListAsync(ct);

    public async Task<HashSet<(Guid ScheduleId, DateOnly DueOn)>> FindScheduledDatesWithinAsync(
        Guid userId,
        DateOnly until,
        CancellationToken ct)
    {
        var due = db.Schedules.Where(x => x.UserId == userId && x.Status == ScheduleStatus.Active && x.NextDueOn <= until);
        var scheduledDates = await (from occurrence in db.Occurrences
                                    join schedule in due on occurrence.ScheduleId equals schedule.Id
                                    where occurrence.DueOn >= schedule.NextDueOn && occurrence.DueOn <= until
                                    select new { occurrence.ScheduleId, occurrence.DueOn }).ToListAsync(ct);
        return scheduledDates.Select(x => (x.ScheduleId, x.DueOn)).ToHashSet();
    }

    private IQueryable<Occurrence> QueryFuturePending(Guid scheduleId, DateOnly today) =>
        db.Occurrences.Where(x => x.ScheduleId == scheduleId && x.DueOn > today && x.TransactionId == null && !x.IsSkipped);

    public async Task<(List<DateOnly> RetainedDates, List<Guid> ReplacedIds)> RemoveFuturePendingOccurrencesAsync(
        Guid scheduleId,
        DateOnly today,
        CancellationToken ct)
    {
        var retainedDates = await db.Occurrences
            .Where(x => x.ScheduleId == scheduleId &&
                        (x.DueOn <= today || x.TransactionId != null || x.IsSkipped))
            .Select(x => x.DueOn)
            .ToListAsync(ct);
        var replaceable = QueryFuturePending(scheduleId, today);
        var replacedIds = await replaceable.Select(x => x.Id).ToListAsync(ct);
        await replaceable.ExecuteDeleteAsync(ct);
        return (retainedDates, replacedIds);
    }

    public async Task<(DateOnly? EarliestDue, List<Guid> RemovedIds)> RemoveFuturePendingAndGetEarliestDueAsync(
        Guid scheduleId,
        DateOnly today,
        CancellationToken ct)
    {
        var future = await QueryFuturePending(scheduleId, today)
            .OrderBy(x => x.DueOn)
            .ToListAsync(ct);

        if (future.Count == 0)
        {
            return (null, []);
        }

        var removedIds = future.Select(x => x.Id).ToList();
        db.Occurrences.RemoveRange(future);
        return (future[0].DueOn, removedIds);
    }

    public Task<List<Guid>> ListPendingOccurrenceIdsAsync(Guid scheduleId, CancellationToken ct) =>
        db.Occurrences
            .Where(x => x.ScheduleId == scheduleId && !x.IsSkipped && x.TransactionId == null)
            .Select(x => x.Id)
            .ToListAsync(ct);

    public Task AddOccurrenceAsync(Occurrence occurrence, CancellationToken ct)
    {
        db.Occurrences.Add(occurrence);
        return Task.CompletedTask;
    }

    public Task<List<Occurrence>> ListPendingOccurrencesDueUntilAsync(Guid userId, DateOnly until, CancellationToken ct) =>
        (from o in db.Occurrences.AsNoTracking()
         join s in db.Schedules.AsNoTracking() on o.ScheduleId equals s.Id
         where o.UserId == userId && !o.IsSkipped && o.TransactionId == null && o.DueOn <= until && s.Status != ScheduleStatus.Deleted
         orderby o.DueOn
         select o)
        .Take(500)
        .ToListAsync(ct);

    public async Task<List<OccurrenceSummary>> ListOccurrencesAsync(Guid userId, CancellationToken ct)
    {
        var pending = await db.Occurrences.AsNoTracking()
            .Where(x => x.UserId == userId && !x.IsSkipped && x.TransactionId == null)
            .OrderByDescending(x => x.DueOn)
            .ThenBy(x => x.Id)
            .Select(ToOccurrenceSummary)
            .ToListAsync(ct);

        var processed = await db.Occurrences.AsNoTracking()
            .Where(x => x.UserId == userId && (x.IsSkipped || x.TransactionId != null))
            .OrderByDescending(x => x.DueOn)
            .ThenByDescending(x => x.Id)
            .Take(200)
            .Select(ToOccurrenceSummary)
            .ToListAsync(ct);

        pending.AddRange(processed);
        return pending;
    }

    public Task<Occurrence?> FindOccurrenceAsync(Guid userId, Guid occurrenceId, CancellationToken ct) =>
        db.Occurrences.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == occurrenceId, ct);

    public Task<bool> IsTransactionUsedByOtherOccurrenceAsync(Guid excludeOccurrenceId, Guid transactionId, CancellationToken ct) =>
        db.Occurrences.AnyAsync(x => x.Id != excludeOccurrenceId && x.TransactionId == transactionId, ct);

    public Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct) =>
        db.Occurrences.AnyAsync(x => x.UserId == userId && x.TransactionId == transactionId, ct);

    public Task<List<Occurrence>> FindLinkedOccurrencesAsync(Guid userId, Guid transactionId, CancellationToken ct) =>
        db.Occurrences
            .Where(x => x.UserId == userId && x.TransactionId == transactionId && !x.IsSkipped)
            .ToListAsync(ct);

    public void RemoveOccurrence(Occurrence occurrence) => db.Occurrences.Remove(occurrence);

    public async Task ClearArchivedSourceAsync(Guid userId, Guid walletId, CancellationToken ct)
    {
        await db.Schedules
            .Where(x => x.UserId == userId && x.ExpectedSourceId == walletId)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.ExpectedSourceId, (Guid?)null), ct);
        await db.Occurrences
            .Where(x => x.UserId == userId && x.ExpectedSourceId == walletId && !x.IsSkipped && x.TransactionId == null)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.ExpectedSourceId, (Guid?)null), ct);
    }

    public async Task ClearClosedGoalAsync(Guid userId, Guid goalId, DateOnly today, CancellationToken ct)
    {
        await db.Schedules
            .Where(x => x.UserId == userId && x.RequiredGoalId == goalId)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.RequiredGoalId, (Guid?)null), ct);
        await db.Occurrences
            .Where(x => x.UserId == userId && x.RequiredGoalId == goalId && x.DueOn > today && !x.IsSkipped && x.TransactionId == null)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.RequiredGoalId, (Guid?)null), ct);
    }

    public Task SaveChangesAsync(CancellationToken ct) => db.SaveChangesAsync(ct);
}

/// <summary>Hosted background worker generating upcoming occurrences within the 7-day lookahead window.</summary>
public sealed class RecurringWorker(
    IServiceScopeFactory scopes,
    PostgresWorkerLeaderLock leaderLock,
    TimeProvider clock,
    ILogger<RecurringWorker> logger)
    : LeaderPeriodicWorker(scopes, leaderLock, clock, logger, "worker:recurring", TimeSpan.FromMinutes(10))
{
    /// <inheritdoc />
    protected override async Task ExecuteSweepAsync(IServiceProvider services, CancellationToken stoppingToken)
    {
        ArgumentNullException.ThrowIfNull(services);
        var owners = await services.GetRequiredService<RecurringService>().ListOwnersDueAsync(stoppingToken);
        await ExecutePerOwnerAsync(
            owners,
            (sp, owner, ct) => sp.GetRequiredService<RecurringService>().GenerateAsync(owner, ct),
            stoppingToken);
    }
}

/// <summary>DI registration entry point for the Recurring bounded context.</summary>
public static class RecurringModule
{
    public static IServiceCollection AddRecurringModule(this IServiceCollection services)
    {
        services.AddModuleDbContext<RecurringDbContext>("recurring");
        services.AddScoped<IRecurringStore, EfRecurringStore>();
        services.AddScoped<RecurringService>();
        services.AddScoped<IRecurringQueryFacade>(sp => sp.GetRequiredService<RecurringService>());
        services.AddScoped<OccurrenceWorkflow>();
        services.AddScoped<IIntegrationEventHandler<SourceWalletArchivedEvent>, ClearArchivedScheduleSource>();
        services.AddScoped<IIntegrationEventHandler<LedgerEntryRemovedEvent>, UnlinkOccurrenceOnEntryRemovedHandler>();
        services.AddScoped<IIntegrationEventHandler<GoalClosedEvent>, ClearClosedGoalOnGoalClosedHandler>();
        services.AddScoped<IPurposeWalletUsageChecker, RecurringPurposeWalletUsageChecker>();
        services.AddHostedService<RecurringWorker>();
        return services;
    }
}

internal sealed class RecurringPurposeWalletUsageChecker(RecurringDbContext db) : IPurposeWalletUsageChecker
{
    public async Task<bool> HasReferencesAsync(Guid userId, Guid purposeId, CancellationToken ct = default) =>
        await db.Schedules.AnyAsync(s => s.UserId == userId && s.SuggestedPurposeId == purposeId, ct) ||
        await db.Occurrences.AnyAsync(o => o.UserId == userId && o.SuggestedPurposeId == purposeId, ct);
}

internal sealed class ClearArchivedScheduleSource(IRecurringStore store) : IIntegrationEventHandler<SourceWalletArchivedEvent>
{
    public Task HandleAsync(SourceWalletArchivedEvent change, CancellationToken ct = default) =>
        store.ClearArchivedSourceAsync(change.UserId, change.WalletId, ct);
}
