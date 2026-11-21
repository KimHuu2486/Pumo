// Purpose: Validate DI graph completeness and EF Core migration model consistency without requiring a live Postgres server.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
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
        services.AddPlanningModule();
        services.AddRecurringModule();
        services.AddPumiModule();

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
    }
}
