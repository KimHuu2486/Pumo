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
