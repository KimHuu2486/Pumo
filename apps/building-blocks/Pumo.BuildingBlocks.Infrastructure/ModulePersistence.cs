// Purpose: Register shared PostgreSQL persistence, unit of work and module DbContexts in DI.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>
/// Dependency injection extensions for Modular Monolith PostgreSQL persistence.
/// </summary>
public static class ModulePersistence
{
    /// <summary>Registers the PostgreSQL connection pool, scoped session, unit of work and in-process event bus.</summary>
    public static IServiceCollection AddModulePostgres(
        this IServiceCollection services,
        string connectionString,
        string? directConnectionString = null)
    {
        var normalized = NormalizeConnectionString(connectionString, out var isTransactionPooler);
        string lockNormalized;
        bool lockUsesTransactionPooler;
        if (!string.IsNullOrWhiteSpace(directConnectionString))
        {
            lockNormalized = NormalizeConnectionString(directConnectionString, out lockUsesTransactionPooler);
        }
        else
        {
            lockNormalized = normalized;
            lockUsesTransactionPooler = isTransactionPooler;
        }

        services.AddSingleton(_ => NpgsqlDataSource.Create(normalized));
        services.AddSingleton(_ => new PostgresAdvisoryLockConnectionFactory(lockNormalized, lockUsesTransactionPooler));
        services.AddSingleton<PostgresWorkerLeaderLock>();
        services.AddScoped<ScopedDatabaseSession>();
        services.AddScoped<InProcessIntegrationEventBus>();
        services.AddScoped<IIntegrationEventPublisher>(sp => sp.GetRequiredService<InProcessIntegrationEventBus>());
        services.AddScoped<IUnitOfWork, PostgresUnitOfWork>();
        return services;
    }

    /// <summary>Accepts both standard Npgsql key-value strings and postgres:// or postgresql:// URIs from cloud hosts.</summary>
    public static string NormalizeConnectionString(string connectionString) =>
        NormalizeConnectionString(connectionString, out _);

    /// <summary>Normalizes a PostgreSQL connection string or URI and reports whether it targets a transaction-mode pooler (port 6543 or pgbouncer=true).</summary>
    public static string NormalizeConnectionString(string connectionString, out bool isTransactionPooler)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(connectionString);
        var trimmed = connectionString.Trim();
        if (!trimmed.StartsWith("postgres://", StringComparison.OrdinalIgnoreCase) &&
            !trimmed.StartsWith("postgresql://", StringComparison.OrdinalIgnoreCase))
        {
            isTransactionPooler = IsKeyValueTransactionPooler(trimmed, out var poolerNormalized);
            return poolerNormalized;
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

        isTransactionPooler = builder.Port == 6543;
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
                        // Ignore non-Npgsql query parameters present in cloud PostgreSQL URIs.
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

    private static bool IsKeyValueTransactionPooler(string raw, out string normalized)
    {
        var hasPgBouncerHint = false;
        var strippedPgBouncer = false;
        var filteredParts = new List<string>();
        foreach (var segment in raw.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var eq = segment.IndexOf('=');
            if (eq > 0 && segment[..eq].Trim().Equals("pgbouncer", StringComparison.OrdinalIgnoreCase))
            {
                strippedPgBouncer = true;
                var val = segment[(eq + 1)..].Trim();
                if (val.Equals("true", StringComparison.OrdinalIgnoreCase) || val == "1")
                {
                    hasPgBouncerHint = true;
                }

                continue;
            }

            filteredParts.Add(segment);
        }

        var candidate = strippedPgBouncer ? string.Join(';', filteredParts) : raw;
        try
        {
            var builder = new NpgsqlConnectionStringBuilder(candidate);
            if (hasPgBouncerHint || builder.Port == 6543)
            {
                builder.MaxAutoPrepare = 0;
                builder.NoResetOnClose = true;
                normalized = builder.ConnectionString;
                return true;
            }
        }
        catch (ArgumentException)
        {
            // Keep caller-supplied raw string untouched so Npgsql surfaces standard configuration diagnostics.
        }

        normalized = candidate;
        return hasPgBouncerHint;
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
