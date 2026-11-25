// Purpose: Validate DI graph completeness and EF Core migration model consistency without requiring a live Postgres server.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Recurring;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class EfCoreModelIntegrityTests
{
    [Fact]
    public void FullModularMonolithServiceContainerValidatesScopesAndAllDbContextModelsMatchMigrations()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(TimeProvider.System);
        services.AddModulePostgres("Host=127.0.0.1;Port=5432;Database=pumo_model_check;Username=postgres;Password=postgres");
        services.AddNotificationsModule(new ConfigurationBuilder().Build());
        services.AddIdentityModule();
        services.AddLedgerModule();
        services.AddXePayGateway();
        services.AddSePayOAuth(new SePayOAuthOptions("cid", "csec"), "dedicated-token-encryption-key-32b");
        services.AddPlanningModule();
        services.AddRecurringModule();
        services.AddPumiModule("gemini-test-key", "gemini-2.5-flash");

        using var provider = services.BuildServiceProvider(new ServiceProviderOptions
        {
            ValidateScopes = true,
            ValidateOnBuild = true
        });

        using var scope = provider.CreateScope();
        var sp = scope.ServiceProvider;

        DbContext[] contexts =
        [
            sp.GetRequiredService<IdentityDbContext>(),
            sp.GetRequiredService<LedgerDbContext>(),
            sp.GetRequiredService<PlanningDbContext>(),
            sp.GetRequiredService<RecurringDbContext>(),
            sp.GetRequiredService<NotificationsDbContext>(),
            sp.GetRequiredService<PumiDbContext>()
        ];

        foreach (var context in contexts)
        {
            Assert.False(
                context.Database.HasPendingModelChanges(),
                $"{context.GetType().Name} has pending model changes diverging from its migration snapshot.");
        }

        var migrationsBySchema = new Dictionary<string, IEnumerable<string>>
        {
            ["identity"] = sp.GetRequiredService<IdentityDbContext>().Database.GetMigrations(),
            ["ledger"] = sp.GetRequiredService<LedgerDbContext>().Database.GetMigrations(),
            ["planning"] = sp.GetRequiredService<PlanningDbContext>().Database.GetMigrations(),
            ["recurring"] = sp.GetRequiredService<RecurringDbContext>().Database.GetMigrations(),
            ["notifications"] = sp.GetRequiredService<NotificationsDbContext>().Database.GetMigrations(),
            ["pumi"] = sp.GetRequiredService<PumiDbContext>().Database.GetMigrations()
        };

        foreach (var (schema, _, squashedId, legacyIds) in ModulePersistence.SquashedMigrationBaselines)
        {
            var migrations = migrationsBySchema[schema].ToArray();
            Assert.Equal(squashedId, migrations[0]);
            foreach (var legacyId in legacyIds)
            {
                Assert.DoesNotContain(legacyId, migrations);
            }
        }
    }

    [Fact]
    public void NormalizeConnectionStringHandlesSupabaseTransactionPoolerParameters()
    {
        var poolerUri = "postgresql://postgres.abcd:p%40ss@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=5&sslmode=require";
        var normalizedPooler = ModulePersistence.NormalizeConnectionString(poolerUri);
        var parsedPooler = new NpgsqlConnectionStringBuilder(normalizedPooler);
        Assert.Equal(6543, parsedPooler.Port);
        Assert.Equal(0, parsedPooler.MaxAutoPrepare);
        Assert.True(parsedPooler.NoResetOnClose);
    }
}
