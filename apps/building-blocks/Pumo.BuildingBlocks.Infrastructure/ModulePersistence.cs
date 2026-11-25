// Purpose: Register shared PostgreSQL persistence, unit of work and module DbContexts in DI.
using System.Data;
using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>
/// Dependency injection extensions for Modular Monolith PostgreSQL persistence.
/// </summary>
public static class ModulePersistence
{
    /// <summary>Canonical mapping from pre-squash prototype migration chains to main's squashed initial migrations.</summary>
    public static readonly IReadOnlyList<(string Schema, string TriggerMigrationId, string SquashedMigrationId, IReadOnlyList<string> LegacyMigrationIds)> SquashedMigrationBaselines =
    [
        ("identity", "20261114190609_KnownDevices", "20261121120547_InitialIdentity",
        [
            "20261113193748_InitialIdentity",
            "20261113194653_ModerationHistory",
            "20261114190609_KnownDevices"
        ]),
        ("ledger", "20261121000000_ReserveArchivedSourceWalletNames", "20261121120552_InitialLedger",
        [
            "20261113191159_InitialLedger",
            "20261113191750_RecordLinkBoundary",
            "20261113191920_ClassifyLedgerMovements",
            "20261113192951_GoalReferences",
            "20261113194905_RetainRemovedTransactions",
            "20261113200833_WalletAppearance",
            "20261120000000_SourceWalletLifecycle",
            "20261121000000_ReserveArchivedSourceWalletNames"
        ]),
        ("planning", "20261118080000_GoalAppearance", "20261121120557_InitialPlanning",
        [
            "20261113192610_InitialPlanning",
            "20261113192958_GoalSavings",
            "20261113204914_BudgetPlans",
            "20261118080000_GoalAppearance"
        ]),
        ("recurring", "20261114190605_MoveNotificationsToOwnModule", "20261121120601_InitialRecurring",
        [
            "20261113192207_InitialRecurring",
            "20261113193500_SkipOccurrences",
            "20261113194403_RecurringGoalsAndStatus",
            "20261113194441_DefaultScheduleStatus",
            "20261113194802_RecurringNotifications",
            "20261113202933_RecurringScheduleDetails",
            "20261114190605_MoveNotificationsToOwnModule"
        ]),
        ("notifications", "20261114190552_InitialNotifications", "20261121120606_InitialNotifications",
        [
            "20261114190552_InitialNotifications"
        ]),
        ("pumi", "20261113194212_InitialPumi", "20261121120611_InitialPumi",
        [
            "20261113194212_InitialPumi"
        ])
    ];

    /// <summary>Reconciles legacy pre-squash __EFMigrationsHistory rows in-place so existing Staging databases upgrade seamlessly without data loss.</summary>
    public static async Task ReconcileSquashedHistoryAsync(DbConnection connection, CancellationToken ct = default)
    {
        var wasClosed = connection.State != ConnectionState.Open;
        if (wasClosed)
        {
            await connection.OpenAsync(ct);
        }

        try
        {
            await using var transaction = await connection.BeginTransactionAsync(ct);
            await using (var lockCmd = connection.CreateCommand())
            {
                lockCmd.Transaction = transaction;
                lockCmd.CommandText = "SELECT pg_advisory_xact_lock(hashtextextended('pumo:migrations:squash-reconcile', 99))";
                await lockCmd.ExecuteNonQueryAsync(ct);
            }

            foreach (var (schema, triggerId, squashedId, legacyIds) in SquashedMigrationBaselines)
            {
                await using (var tableCheck = connection.CreateCommand())
                {
                    tableCheck.Transaction = transaction;
                    tableCheck.CommandText = "SELECT to_regclass(@tableName) IS NOT NULL";
                    var p = tableCheck.CreateParameter();
                    p.ParameterName = "tableName";
                    p.Value = $"{schema}.\"__EFMigrationsHistory\"";
                    tableCheck.Parameters.Add(p);
                    if (await tableCheck.ExecuteScalarAsync(ct) is not true)
                    {
                        continue;
                    }
                }

                await using (var triggerCheck = connection.CreateCommand())
                {
                    triggerCheck.Transaction = transaction;
                    triggerCheck.CommandText = $"SELECT EXISTS (SELECT 1 FROM {schema}.\"__EFMigrationsHistory\" WHERE \"MigrationId\" = @trigger)";
                    var p = triggerCheck.CreateParameter();
                    p.ParameterName = "trigger";
                    p.Value = triggerId;
                    triggerCheck.Parameters.Add(p);
                    if (await triggerCheck.ExecuteScalarAsync(ct) is not true)
                    {
                        continue;
                    }
                }

                await using (var deleteCmd = connection.CreateCommand())
                {
                    deleteCmd.Transaction = transaction;
                    var placeholders = new string[legacyIds.Count];
                    for (var i = 0; i < legacyIds.Count; i++)
                    {
                        var paramName = $"m{i}";
                        placeholders[i] = $"@{paramName}";
                        var param = deleteCmd.CreateParameter();
                        param.ParameterName = paramName;
                        param.Value = legacyIds[i];
                        deleteCmd.Parameters.Add(param);
                    }

                    deleteCmd.CommandText = $"DELETE FROM {schema}.\"__EFMigrationsHistory\" WHERE \"MigrationId\" IN ({string.Join(", ", placeholders)})";
                    await deleteCmd.ExecuteNonQueryAsync(ct);
                }

                await using (var insertCmd = connection.CreateCommand())
                {
                    insertCmd.Transaction = transaction;
                    insertCmd.CommandText =
                        $"INSERT INTO {schema}.\"__EFMigrationsHistory\" (\"MigrationId\", \"ProductVersion\") VALUES (@squashed, '10.0.0') ON CONFLICT (\"MigrationId\") DO NOTHING";
                    var p = insertCmd.CreateParameter();
                    p.ParameterName = "squashed";
                    p.Value = squashedId;
                    insertCmd.Parameters.Add(p);
                    await insertCmd.ExecuteNonQueryAsync(ct);
                }
            }

            await transaction.CommitAsync(ct);
        }
        finally
        {
            if (wasClosed && connection.State == ConnectionState.Open)
            {
                await connection.CloseAsync();
            }
        }
    }
    /// <summary>Registers the PostgreSQL connection pool, scoped session, unit of work and in-process event bus.</summary>
    public static IServiceCollection AddModulePostgres(this IServiceCollection services, string connectionString)
    {
        var normalized = NormalizeConnectionString(connectionString);
        services.AddSingleton(_ => NpgsqlDataSource.Create(normalized));
        services.AddScoped<ScopedDatabaseSession>();
        services.AddScoped<InProcessIntegrationEventBus>();
        services.AddScoped<IIntegrationEventPublisher>(sp => sp.GetRequiredService<InProcessIntegrationEventBus>());
        services.AddScoped<IUnitOfWork, PostgresUnitOfWork>();
        return services;
    }

    /// <summary>Accepts both standard Npgsql key-value strings and postgres:// or postgresql:// URIs from cloud hosts.</summary>
    public static string NormalizeConnectionString(string connectionString)
    {
        var trimmed = connectionString.Trim();
        if (!trimmed.StartsWith("postgres://", StringComparison.OrdinalIgnoreCase) &&
            !trimmed.StartsWith("postgresql://", StringComparison.OrdinalIgnoreCase))
        {
            return trimmed;
        }

        var uri = new Uri(trimmed);
        var builder = new NpgsqlConnectionStringBuilder
        {
            Host = uri.Host,
            Port = uri.IsDefaultPort || uri.Port <= 0 ? 5432 : uri.Port,
            Database = Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/'))
        };

        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            var separator = uri.UserInfo.IndexOf(':');
            if (separator >= 0)
            {
                builder.Username = Uri.UnescapeDataString(uri.UserInfo[..separator]);
                builder.Password = Uri.UnescapeDataString(uri.UserInfo[(separator + 1)..]);
            }
            else
            {
                builder.Username = Uri.UnescapeDataString(uri.UserInfo);
            }
        }

        var isTransactionPooler = builder.Port == 6543;
        var query = uri.Query.TrimStart('?');
        if (!string.IsNullOrEmpty(query))
        {
            foreach (var pair in query.Split('&', StringSplitOptions.RemoveEmptyEntries))
            {
                var eq = pair.IndexOf('=');
                if (eq <= 0)
                {
                    continue;
                }

                var key = Uri.UnescapeDataString(pair[..eq]).Trim();
                var value = Uri.UnescapeDataString(pair[(eq + 1)..]).Trim();
                if (key.Equals("pgbouncer", StringComparison.OrdinalIgnoreCase))
                {
                    if (value.Equals("true", StringComparison.OrdinalIgnoreCase) || value == "1")
                    {
                        isTransactionPooler = true;
                    }

                    continue;
                }

                if (key.Equals("supa", StringComparison.OrdinalIgnoreCase) ||
                    key.Equals("connection_limit", StringComparison.OrdinalIgnoreCase) ||
                    key.Equals("pool_timeout", StringComparison.OrdinalIgnoreCase) ||
                    key.Equals("schema", StringComparison.OrdinalIgnoreCase) ||
                    key.Equals("statement_cache_size", StringComparison.OrdinalIgnoreCase) ||
                    key.Equals("prepared_statements", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (key.Equals("sslmode", StringComparison.OrdinalIgnoreCase) &&
                    Enum.TryParse<SslMode>(value, ignoreCase: true, out var sslMode))
                {
                    builder.SslMode = sslMode;
                }
                else
                {
                    try
                    {
                        builder[key] = value;
                    }
                    catch (ArgumentException)
                    {
                        // Ignore non-Npgsql proxy/ORM query parameters on cloud PostgreSQL URIs.
                    }
                }
            }
        }

        if (isTransactionPooler)
        {
            builder.MaxAutoPrepare = 0;
            builder.NoResetOnClose = true;
        }

        return builder.ConnectionString;
    }

    /// <summary>Registers a module's DbContext using the shared scoped connection and schema-isolated migration history.</summary>
    public static IServiceCollection AddModuleDbContext<TContext>(this IServiceCollection services, string schema)
        where TContext : ModuleDbContext
    {
        services.AddDbContext<TContext>((sp, options) => options.UseNpgsql(
            sp.GetRequiredService<ScopedDatabaseSession>().Connection,
            postgres => postgres.MigrationsHistoryTable("__EFMigrationsHistory", schema)));
        return services;
    }
}
