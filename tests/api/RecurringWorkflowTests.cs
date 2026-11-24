// Purpose: Verify PostgreSQL occurrence generation idempotency and ScheduleStatus persistence for Recurring.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Recurring;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>PostgreSQL integration tests for the Recurring bounded context.</summary>
public sealed class RecurringWorkflowTests : PostgresWorkflowTests
{
    /// <summary>Verifies re-running occurrence generation within the 7-day lookahead preserves existing occurrences.</summary>
    [PostgresFact]
    public async Task GenerationKeepsExistingDatesWithinTheLookahead()
    {
        var owner = Guid.NewGuid();
        var today = Pumo.Shared.BusinessCalendar.Today(clock);
        Guid id;
        Guid existingId;
        await using (var scope = services.CreateAsyncScope())
        {
            var recurring = scope.ServiceProvider.GetRequiredService<RecurringService>();
            id = await recurring.CreateAsync(owner, "Daily", 100, true, "daily", today, null, null, default, 1, null);
            await recurring.GenerateAsync(owner, default);
            var dates = await recurring.ListAsync(owner, default);
            existingId = dates.Single(x => x.DueOn == today).Id;
            Assert.Equal(8, dates.Count);
            var db = scope.ServiceProvider.GetRequiredService<RecurringDbContext>();
            await db.Database.ExecuteSqlInterpolatedAsync($"""UPDATE recurring.schedules SET "NextDueOn" = {today} WHERE "Id" = {id}""");
        }

        await using var rerun = services.CreateAsyncScope();
        var generator = rerun.ServiceProvider.GetRequiredService<RecurringService>();
        await generator.GenerateAsync(owner, default);
        var repeated = await generator.ListAsync(owner, default);
        Assert.Equal(8, repeated.Count);
        Assert.Equal(existingId, repeated.Single(x => x.DueOn == today).Id);
        Assert.Equal(today.AddDays(8), Assert.Single(await generator.ListSchedulesAsync(owner, default)).NextDueOn);
    }

    /// <summary>Verifies ScheduleStatus persists canonical string codes and enforces deleted as a terminal state.</summary>
    [PostgresFact]
    public async Task ScheduleStatusUsesExistingCodesAndDeletedIsTerminal()
    {
        var owner = Guid.NewGuid();
        await using var scope = services.CreateAsyncScope();
        var recurring = scope.ServiceProvider.GetRequiredService<RecurringService>();
        var db = scope.ServiceProvider.GetRequiredService<RecurringDbContext>();
        var id = await recurring.CreateAsync(owner, "Rent", 100, true, "monthly", Pumo.Shared.BusinessCalendar.Today(clock).AddDays(5),
            null, null, default, 1, null);
        Assert.Equal("active", Assert.Single(await recurring.ListSchedulesAsync(owner, default)).Status);
        await recurring.SetStatusAsync(owner, id, "paused", default);
        Assert.Equal("paused", Assert.Single(await recurring.ListSchedulesAsync(owner, default)).Status);
        Assert.Equal("paused", Assert.Single(await db.Database.SqlQuery<string>(
            $"""SELECT "Status" AS "Value" FROM recurring.schedules WHERE "Id" = {id}""").ToListAsync()));
        await recurring.SetStatusAsync(owner, id, "active", default);
        Assert.Equal("active", Assert.Single(await recurring.ListSchedulesAsync(owner, default)).Status);
        await recurring.SetStatusAsync(owner, id, "deleted", default);
        await recurring.SetStatusAsync(owner, id, "deleted", default);
        Assert.Empty(await recurring.ListSchedulesAsync(owner, default));
        await Assert.ThrowsAsync<RecurringRuleException>(() => recurring.SetStatusAsync(owner, id, "active", default));
    }
}
