// Purpose: Implement EF Core persistence, background occurrence worker and DI registration for Recurring.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Ledger;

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
        modelBuilder.Entity<Occurrence>().HasIndex(x => x.TransactionId).IsUnique();
        modelBuilder.Entity<Occurrence>().HasOne<Schedule>().WithMany().HasForeignKey(x => x.ScheduleId);
    }
}

/// <summary>EF Core implementation of IRecurringStore.</summary>
internal sealed class EfRecurringStore(RecurringDbContext db) : IRecurringStore
{
    public Task<List<Guid>> ListOwnersDueAsync(DateOnly until, CancellationToken ct)
    {
        var due = db.Schedules
            .Where(x => x.Status == ScheduleStatus.Active && x.NextDueOn <= until)
            .Select(x => x.UserId);
        var pending = db.Occurrences
            .Where(x => !x.IsSkipped && x.TransactionId == null && x.DueOn <= until)
            .Select(x => x.UserId);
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

    public async Task<(List<DateOnly> RetainedDates, List<Guid> ReplacedIds)> RemoveFuturePendingOccurrencesAsync(
        Guid scheduleId,
        DateOnly today,
        CancellationToken ct)
    {
        var retainedDates = await db.Occurrences
            .Where(x => x.ScheduleId == scheduleId &&
                        (x.DueOn == today || (x.DueOn > today && (x.TransactionId != null || x.IsSkipped))))
            .Select(x => x.DueOn)
            .ToListAsync(ct);
        var replaceable = db.Occurrences.Where(x => x.ScheduleId == scheduleId && x.DueOn > today && x.TransactionId == null && !x.IsSkipped);
        var replacedIds = await replaceable.Select(x => x.Id).ToListAsync(ct);
        await replaceable.ExecuteDeleteAsync(ct);
        return (retainedDates, replacedIds);
    }

    public async Task<(DateOnly? EarliestDue, List<Guid> RemovedIds)> RemoveFuturePendingAndGetEarliestDueAsync(
        Guid scheduleId,
        DateOnly today,
        CancellationToken ct)
    {
        var future = await db.Occurrences
            .Where(x => x.ScheduleId == scheduleId && x.DueOn > today && x.TransactionId == null && !x.IsSkipped)
            .OrderBy(x => x.DueOn)
            .ToListAsync(ct);

        if (future.Count == 0)
        {
            return (null, []);
        }

        var earliest = future[0].DueOn;
        var removedIds = future.Select(x => x.Id).ToList();
        db.Occurrences.RemoveRange(future);
        return (earliest, removedIds);
    }

    public Task AddOccurrenceAsync(Occurrence occurrence, CancellationToken ct)
    {
        db.Occurrences.Add(occurrence);
        return Task.CompletedTask;
    }

    public Task<List<Occurrence>> ListPendingOccurrencesDueUntilAsync(Guid userId, DateOnly until, CancellationToken ct) =>
        db.Occurrences.AsNoTracking()
            .Where(x => x.UserId == userId && !x.IsSkipped && x.TransactionId == null && x.DueOn <= until)
            .ToListAsync(ct);

    public Task<List<OccurrenceSummary>> ListOccurrencesAsync(Guid userId, CancellationToken ct) =>
        db.Occurrences.AsNoTracking()
            .Where(x => x.UserId == userId)
            .OrderByDescending(x => x.DueOn)
            .Take(200)
            .Select(x => new OccurrenceSummary(
                x.Id, x.ScheduleId, x.DueOn, x.IsExpense, x.ExpectedAmountVnd,
                x.SuggestedPurposeId, x.RequiredGoalId, x.TransactionId, x.IsSkipped,
                x.ExpectedSourceId, x.Name))
            .ToListAsync(ct);

    public Task<Occurrence?> FindOccurrenceAsync(Guid userId, Guid occurrenceId, CancellationToken ct) =>
        db.Occurrences.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == occurrenceId, ct);

    public Task<bool> IsTransactionUsedByOtherOccurrenceAsync(Guid excludeOccurrenceId, Guid transactionId, CancellationToken ct) =>
        db.Occurrences.AnyAsync(x => x.Id != excludeOccurrenceId && x.TransactionId == transactionId, ct);

    public Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct) =>
        db.Occurrences.AnyAsync(x => x.UserId == userId && x.TransactionId == transactionId, ct);

    public Task<int> UnlinkTransactionAsync(Guid userId, Guid transactionId, CancellationToken ct) =>
        db.Occurrences
            .Where(x => x.UserId == userId && x.TransactionId == transactionId)
            .ExecuteUpdateAsync(u => u.SetProperty(x => x.TransactionId, (Guid?)null), ct);

    public Task SaveChangesAsync(CancellationToken ct) => db.SaveChangesAsync(ct);
}

/// <summary>Hosted background worker generating upcoming occurrences within the 7-day lookahead window.</summary>
public sealed class RecurringWorker(
    IServiceScopeFactory scopes,
    PostgresWorkerLeaderLock leaderLock,
    TimeProvider clock,
    ILogger<RecurringWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(10), clock);
        do
        {
            try
            {
                await using var lease = await leaderLock.TryAcquireAsync("worker:recurring", stoppingToken);
                if (lease is null)
                {
                    continue;
                }

                await using var scope = scopes.CreateAsyncScope();
                var recurring = scope.ServiceProvider.GetRequiredService<RecurringService>();
                foreach (var owner in await recurring.ListOwnersDueAsync(stoppingToken))
                {
                    await using var ownerScope = scopes.CreateAsyncScope();
                    try
                    {
                        await ownerScope.ServiceProvider.GetRequiredService<RecurringService>()
                            .GenerateAsync(owner, stoppingToken);
                    }
                    catch (Exception error) when (!stoppingToken.IsCancellationRequested)
                    {
                        logger.LogError(error, "Unable to generate recurring occurrences for {Owner}.", owner);
                    }
                }
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(error, "Unable to generate recurring occurrences.");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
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
        services.AddHostedService<RecurringWorker>();
        return services;
    }
}

internal sealed class ClearArchivedScheduleSource(RecurringDbContext db, TimeProvider clock) : IIntegrationEventHandler<SourceWalletArchivedEvent>
{
    public async Task HandleAsync(SourceWalletArchivedEvent change, CancellationToken ct = default)
    {
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        await db.Schedules.Where(x => x.UserId == change.UserId && x.ExpectedSourceId == change.WalletId)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.ExpectedSourceId, (Guid?)null), ct);
        await db.Occurrences.Where(x => x.UserId == change.UserId && x.ExpectedSourceId == change.WalletId &&
            x.DueOn >= today && !x.IsSkipped && x.TransactionId == null)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.ExpectedSourceId, (Guid?)null), ct);
    }
}
