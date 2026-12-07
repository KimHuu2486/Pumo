// Purpose: Coordinate multi-replica startup EF Core migrations over direct non-pooled PostgreSQL connections, bootstrap moderator accounts, and coalesce readiness probes.
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Recurring;

namespace Pumo.Api.Startup;

/// <summary>Database migration, bootstrap seeding, and single-flight readiness probe extensions for the Pumo API host.</summary>
public static class DatabaseStartupExtensions
{
    private const string MigrationLockName = "pumo:startup-migrations";
    private static readonly TimeSpan MigrationLockTimeout = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan MigrationLockPollInterval = TimeSpan.FromMilliseconds(250);
    private static readonly TimeSpan MigrationExecutionTimeout = TimeSpan.FromSeconds(120);
    private static readonly TimeSpan BootstrapSeedTimeout = TimeSpan.FromSeconds(30);

    /// <summary>
    /// Verifies that hosts running startup migrations or non-Development periodic leader-locked workers do not route
    /// PostgreSQL session advisory locks through a transaction-mode pooler without <c>ConnectionStrings:PumoDirect</c>.
    /// </summary>
    public static void EnsurePumoAdvisoryLockSafety(this WebApplication app, bool migrateOnStartup)
    {
        ArgumentNullException.ThrowIfNull(app);
        var lockConnections = app.Services.GetRequiredService<PostgresAdvisoryLockConnectionFactory>();
        if (!lockConnections.IsTransactionPooler)
        {
            return;
        }

        if (migrateOnStartup)
        {
            throw new InvalidOperationException(
                "Database:MigrateOnStartup requires ConnectionStrings:PumoDirect when ConnectionStrings:Pumo targets a transaction-mode pooler (port 6543 / pgbouncer=true).");
        }

        if (!app.Environment.IsDevelopment() &&
            app.Services.GetServices<IHostedService>().Any(service => service is LeaderPeriodicWorker))
        {
            throw new InvalidOperationException(
                "Background LeaderPeriodicWorker sweeps require ConnectionStrings:PumoDirect outside Development when ConnectionStrings:Pumo targets a transaction-mode pooler (port 6543 / pgbouncer=true).");
        }
    }

    /// <summary>
    /// Applies pending EF Core migrations across all six module DbContexts over a dedicated non-pooled direct PostgreSQL
    /// connection under a bounded session advisory lock so rolling deploys never race on DDL or route migrations through PgBouncer/Supavisor transaction poolers.
    /// </summary>
    public static async Task ApplyPumoMigrationsAsync(this WebApplication app, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(app);
        app.EnsurePumoAdvisoryLockSafety(migrateOnStartup: true);
        var lockConnections = app.Services.GetRequiredService<PostgresAdvisoryLockConnectionFactory>();

        using var migrationTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        migrationTimeout.CancelAfter(MigrationExecutionTimeout);
        var migrationToken = migrationTimeout.Token;

        var leaderLock = app.Services.GetRequiredService<PostgresWorkerLeaderLock>();
        await using var _ = await leaderLock.AcquireWithTimeoutAsync(
            MigrationLockName,
            AdvisoryLockNamespaces.StartupMigration,
            MigrationLockTimeout,
            MigrationLockPollInterval,
            migrationToken);

        await using var directConnection = await lockConnections.OpenAsync(migrationToken);
        await MigrateModuleAsync<IdentityDbContext>(directConnection, "identity", static options => new IdentityDbContext(options), migrationToken);
        await MigrateModuleAsync<LedgerDbContext>(directConnection, "ledger", static options => new LedgerDbContext(options), migrationToken);
        await MigrateModuleAsync<PlanningDbContext>(directConnection, "planning", static options => new PlanningDbContext(options), migrationToken);
        await MigrateModuleAsync<NotificationsDbContext>(directConnection, "notifications", static options => new NotificationsDbContext(options), migrationToken);
        await MigrateModuleAsync<RecurringDbContext>(directConnection, "recurring", static options => new RecurringDbContext(options), migrationToken);
        await MigrateModuleAsync<PumiDbContext>(directConnection, "pumi", static options => new PumiDbContext(options), migrationToken);
    }

    /// <summary>Idempotently creates the configured bootstrap moderator account when credentials are provided.</summary>
    public static async Task EnsureBootstrapModeratorAsync(this WebApplication app, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(app);
        var bootstrapModEmail = app.Configuration["Mod:BootstrapEmail"];
        var bootstrapModPassword = app.Configuration["Mod:BootstrapPassword"];
        if (string.IsNullOrWhiteSpace(bootstrapModEmail) || string.IsNullOrWhiteSpace(bootstrapModPassword))
        {
            return;
        }

        using var seedTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        seedTimeout.CancelAfter(BootstrapSeedTimeout);
        await using var seedScope = app.Services.CreateAsyncScope();
        var bootstrapModName = app.Configuration["Mod:BootstrapName"] ?? "Quản trị viên Pumo";
        await seedScope.ServiceProvider
            .GetRequiredService<ModerationService>()
            .EnsureBootstrapModeratorAsync(bootstrapModEmail, bootstrapModPassword, bootstrapModName, seedTimeout.Token);
    }

    private static async Task MigrateModuleAsync<TContext>(
        NpgsqlConnection directConnection,
        string schema,
        Func<DbContextOptions<TContext>, TContext> contextFactory,
        CancellationToken ct)
        where TContext : DbContext
    {
        var options = new DbContextOptionsBuilder<TContext>()
            .UseNpgsql(directConnection, postgres => postgres.MigrationsHistoryTable("__EFMigrationsHistory", schema))
            .Options;
        await using var context = contextFactory(options);
        await context.Database.MigrateAsync(ct);
    }
}

/// <summary>Single-flight PostgreSQL readiness probe that caches healthy checks briefly without caching unhealthy states.</summary>
public sealed class DatabaseReadinessProbe(
    Func<CancellationToken, Task<bool>> probeExecutor,
    TimeProvider clock,
    TimeSpan? healthyTtl = null)
{
    private readonly Func<CancellationToken, Task<bool>> _probeExecutor = probeExecutor ?? throw new ArgumentNullException(nameof(probeExecutor));
    private readonly TimeProvider _clock = clock ?? throw new ArgumentNullException(nameof(clock));
    private readonly TimeSpan _healthyTtl = healthyTtl ?? TimeSpan.FromSeconds(2);
    private readonly Lock _flightLock = new();
    private long _healthyUntilUtcTicks;
    private Task<bool>? _inFlightProbe;

    /// <summary>Creates a readiness probe executing bounded <c>SELECT 1</c> checks against the supplied <see cref="NpgsqlDataSource"/>.</summary>
    public static DatabaseReadinessProbe ForDataSource(NpgsqlDataSource dataSource, TimeProvider clock, TimeSpan? healthyTtl = null)
    {
        ArgumentNullException.ThrowIfNull(dataSource);
        return new DatabaseReadinessProbe(async ct =>
        {
            await using var conn = await dataSource.OpenConnectionAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT 1";
            await cmd.ExecuteScalarAsync(ct);
            return true;
        }, clock, healthyTtl);
    }

    /// <summary>Checks database readiness, coalescing concurrent callers and serving cached healthy outcomes within the configured TTL.</summary>
    public async Task<bool> CheckAsync(CancellationToken ct = default)
    {
        if (_clock.GetUtcNow().UtcTicks < Volatile.Read(ref _healthyUntilUtcTicks))
        {
            return true;
        }

        Task<bool> sharedProbe;
        lock (_flightLock)
        {
            if (_clock.GetUtcNow().UtcTicks < _healthyUntilUtcTicks)
            {
                return true;
            }

            if (_inFlightProbe is { IsCompleted: false } active)
            {
                sharedProbe = active;
            }
            else
            {
                var created = ExecuteIsolatedProbeAsync();
                _inFlightProbe = created.IsCompleted ? null : created;
                sharedProbe = created;
            }
        }

        return await sharedProbe.WaitAsync(ct);
    }

    private async Task<bool> ExecuteIsolatedProbeAsync()
    {
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            var healthy = await _probeExecutor(timeout.Token);
            if (healthy)
            {
                Volatile.Write(ref _healthyUntilUtcTicks, _clock.GetUtcNow().Add(_healthyTtl).UtcTicks);
            }

            return healthy;
        }
        catch
        {
            return false;
        }
        finally
        {
            lock (_flightLock)
            {
                _inFlightProbe = null;
            }
        }
    }
}
