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
        services.AddSingleton(_ => NpgsqlDataSource.Create(connectionString));
        services.AddScoped<ScopedDatabaseSession>();
        services.AddScoped<InProcessIntegrationEventBus>();
        services.AddScoped<IIntegrationEventPublisher>(sp => sp.GetRequiredService<InProcessIntegrationEventBus>());
        services.AddScoped<IUnitOfWork, PostgresUnitOfWork>();
        return services;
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
