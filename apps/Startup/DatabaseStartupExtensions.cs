// Purpose: Coordinate multi-replica startup EF Core migrations with a PostgreSQL session advisory lock and seed bootstrap moderator accounts.
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Recurring;

namespace Pumo.Api.Startup;

/// <summary>Database migration and bootstrap startup extensions for the Pumo API host.</summary>
public static class DatabaseStartupExtensions
{
    private const string MigrationLockName = "pumo:startup-migrations";
    private const int MigrationLockSeed = 97;

    /// <summary>
    /// Applies pending EF Core migrations across all six module DbContexts under a blocking PostgreSQL
    /// session advisory lock so rolling deploys and multi-replica startups never race on DDL.
    /// </summary>
    public static async Task ApplyPumoMigrationsAsync(this WebApplication app, CancellationToken ct = default)
    {
        var dataSource = app.Services.GetRequiredService<NpgsqlDataSource>();
        await using var lockConnection = await dataSource.OpenConnectionAsync(ct);
        await using (var lockCommand = lockConnection.CreateCommand())
        {
            lockCommand.CommandText = "SELECT pg_advisory_lock(hashtextextended($1, $2))";
            lockCommand.Parameters.AddWithValue(MigrationLockName);
            lockCommand.Parameters.AddWithValue(MigrationLockSeed);
            await lockCommand.ExecuteNonQueryAsync(ct);
        }

        try
        {
            await using var scope = app.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<IdentityDbContext>().Database.MigrateAsync(ct);
            await scope.ServiceProvider.GetRequiredService<LedgerDbContext>().Database.MigrateAsync(ct);
            await scope.ServiceProvider.GetRequiredService<PlanningDbContext>().Database.MigrateAsync(ct);
            await scope.ServiceProvider.GetRequiredService<NotificationsDbContext>().Database.MigrateAsync(ct);
            await scope.ServiceProvider.GetRequiredService<RecurringDbContext>().Database.MigrateAsync(ct);
            await scope.ServiceProvider.GetRequiredService<PumiDbContext>().Database.MigrateAsync(ct);
        }
        finally
        {
            try
            {
                await using var unlockCommand = lockConnection.CreateCommand();
                unlockCommand.CommandText = "SELECT pg_advisory_unlock(hashtextextended($1, $2))";
                unlockCommand.Parameters.AddWithValue(MigrationLockName);
                unlockCommand.Parameters.AddWithValue(MigrationLockSeed);
                await unlockCommand.ExecuteNonQueryAsync(CancellationToken.None);
            }
            catch
            {
                // Disposing the dedicated lockConnection automatically releases the PostgreSQL session advisory lock.
            }
        }
    }

    /// <summary>Idempotently creates the configured bootstrap moderator account when credentials are provided.</summary>
    public static async Task EnsureBootstrapModeratorAsync(this WebApplication app, CancellationToken ct = default)
    {
        var bootstrapModEmail = app.Configuration["Mod:BootstrapEmail"];
        var bootstrapModPassword = app.Configuration["Mod:BootstrapPassword"];
        if (string.IsNullOrWhiteSpace(bootstrapModEmail) || string.IsNullOrWhiteSpace(bootstrapModPassword))
        {
            return;
        }

        await using var seedScope = app.Services.CreateAsyncScope();
        var bootstrapModName = app.Configuration["Mod:BootstrapName"] ?? "Quản trị viên Pumo";
        await seedScope.ServiceProvider
            .GetRequiredService<ModerationService>()
            .EnsureBootstrapModeratorAsync(bootstrapModEmail, bootstrapModPassword, bootstrapModName, ct);
    }
}
