// Purpose: Enforce Modular Monolith and Clean Architecture dependency boundaries via reflection tests.
using System.Data.Common;
using System.Reflection;
using Microsoft.EntityFrameworkCore;
using Pumo.Identity;
using Pumo.Identity.Api;
using Pumo.Ledger;
using Pumo.Ledger.Api;
using Pumo.Notifications;
using Pumo.Notifications.Api;
using Pumo.Planning;
using Pumo.Planning.Api;
using Pumo.Pumi;
using Pumo.Pumi.Api;
using Pumo.Recurring;
using Pumo.Recurring.Api;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class ArchitectureFitnessTests
{
    private static readonly string[] ModuleNames =
        ["Identity", "Ledger", "Planning", "Recurring", "Notifications", "Pumi"];

    private static readonly Assembly[] AllModuleAssemblies =
    [
        typeof(IIdentityDirectory).Assembly,
        typeof(Account).Assembly,
        typeof(SessionService).Assembly,
        typeof(IdentityDbContext).Assembly,
        typeof(IdentityEndpoints).Assembly,

        typeof(ILedgerQueryFacade).Assembly,
        typeof(SourceWallet).Assembly,
        typeof(LedgerService).Assembly,
        typeof(LedgerDbContext).Assembly,
        typeof(LedgerEndpoints).Assembly,

        typeof(IPlanningQueryFacade).Assembly,
        typeof(Goal).Assembly,
        typeof(PlanningService).Assembly,
        typeof(PlanningDbContext).Assembly,
        typeof(PlanningEndpoints).Assembly,

        typeof(IRecurringQueryFacade).Assembly,
        typeof(Schedule).Assembly,
        typeof(RecurringService).Assembly,
        typeof(RecurringDbContext).Assembly,
        typeof(RecurringEndpoints).Assembly,

        typeof(INotificationPublisher).Assembly,
        typeof(Notification).Assembly,
        typeof(NotificationService).Assembly,
        typeof(NotificationsDbContext).Assembly,
        typeof(NotificationsEndpoints).Assembly,

        typeof(DraftSummary).Assembly,
        typeof(Draft).Assembly,
        typeof(DraftService).Assembly,
        typeof(PumiDbContext).Assembly,
        typeof(PumiEndpoints).Assembly
    ];

    [Fact]
    public void DomainAndContractsAssembliesHaveZeroInfrastructureOrWebDependencies()
    {
        var pureAssemblies = AllModuleAssemblies
            .Where(a => a.GetName().Name!.EndsWith(".Domain", StringComparison.Ordinal) ||
                        a.GetName().Name!.EndsWith(".Contracts", StringComparison.Ordinal))
            .ToArray();

        Assert.Equal(12, pureAssemblies.Length);
        foreach (var assembly in pureAssemblies)
        {
            var refs = assembly.GetReferencedAssemblies().Select(r => r.Name!).ToArray();
            Assert.DoesNotContain(refs, r => r.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal));
            Assert.DoesNotContain(refs, r => r.StartsWith("Npgsql", StringComparison.Ordinal));
            Assert.DoesNotContain(refs, r => r.StartsWith("Microsoft.AspNetCore", StringComparison.Ordinal));

            foreach (var module in ModuleNames)
            {
                Assert.DoesNotContain(refs, r => r.StartsWith($"{module}.", StringComparison.Ordinal));
            }
        }
    }

    [Fact]
    public void ApplicationAssembliesNeverReferenceEfCoreAspNetCoreOrOtherModuleImplementations()
    {
        var appAssemblies = AllModuleAssemblies
            .Where(a => a.GetName().Name!.EndsWith(".Application", StringComparison.Ordinal))
            .ToArray();

        Assert.Equal(6, appAssemblies.Length);
        foreach (var assembly in appAssemblies)
        {
            var ownModule = assembly.GetName().Name!.Split('.')[0];
            var refs = assembly.GetReferencedAssemblies().Select(r => r.Name!).ToArray();

            Assert.DoesNotContain(refs, r => r.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal));
            Assert.DoesNotContain(refs, r => r.StartsWith("Npgsql", StringComparison.Ordinal));
            Assert.DoesNotContain(refs, r => r.StartsWith("Microsoft.AspNetCore", StringComparison.Ordinal));

            foreach (var otherModule in ModuleNames.Where(m => m != ownModule))
            {
                Assert.DoesNotContain(refs, r =>
                    r == $"{otherModule}.Domain" ||
                    r == $"{otherModule}.Application" ||
                    r == $"{otherModule}.Infrastructure" ||
                    r == $"{otherModule}.API");
            }
        }
    }

    [Fact]
    public void InfrastructureAndApiAssembliesRespectStrictBoundedContextAndLayerIsolation()
    {
        var infraAssemblies = AllModuleAssemblies.Where(a => a.GetName().Name!.EndsWith(".Infrastructure", StringComparison.Ordinal)).ToArray();
        var apiAssemblies = AllModuleAssemblies.Where(a => a.GetName().Name!.EndsWith(".API", StringComparison.Ordinal)).ToArray();

        Assert.Equal(6, infraAssemblies.Length);
        Assert.Equal(6, apiAssemblies.Length);

        foreach (var infra in infraAssemblies)
        {
            var ownModule = infra.GetName().Name!.Split('.')[0];
            var refs = infra.GetReferencedAssemblies().Select(r => r.Name!).ToArray();
            Assert.DoesNotContain(refs, r => r.StartsWith("Microsoft.AspNetCore", StringComparison.Ordinal));

            foreach (var otherModule in ModuleNames.Where(m => m != ownModule))
            {
                Assert.DoesNotContain(refs, r =>
                    r == $"{otherModule}.Domain" ||
                    r == $"{otherModule}.Application" ||
                    r == $"{otherModule}.Infrastructure" ||
                    r == $"{otherModule}.API");
            }
        }

        foreach (var api in apiAssemblies)
        {
            var ownModule = api.GetName().Name!.Split('.')[0];
            var refs = api.GetReferencedAssemblies().Select(r => r.Name!).ToArray();
            Assert.DoesNotContain(refs, r => r.EndsWith(".Domain", StringComparison.Ordinal));
            Assert.DoesNotContain(refs, r => r.EndsWith(".Infrastructure", StringComparison.Ordinal));
            Assert.DoesNotContain(refs, r => r.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal));

            foreach (var otherModule in ModuleNames.Where(m => m != ownModule))
            {
                Assert.DoesNotContain(refs, r => r.StartsWith($"{otherModule}.", StringComparison.Ordinal));
            }
        }
    }

    [Fact]
    public void ContractsAndApplicationTypesNeverExposeDbTransactionOrDbContext()
    {
        var checkedAssemblies = AllModuleAssemblies
            .Where(a => a.GetName().Name!.EndsWith(".Contracts", StringComparison.Ordinal) ||
                        a.GetName().Name!.EndsWith(".Application", StringComparison.Ordinal));

        foreach (var assembly in checkedAssemblies)
        {
            foreach (var type in assembly.GetExportedTypes())
            {
                foreach (var method in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static))
                {
                    foreach (var parameter in method.GetParameters())
                    {
                        Assert.False(
                            typeof(DbTransaction).IsAssignableFrom(parameter.ParameterType),
                            $"{type.FullName}.{method.Name} leaks DbTransaction.");
                        Assert.False(
                            typeof(DbContext).IsAssignableFrom(parameter.ParameterType),
                            $"{type.FullName}.{method.Name} leaks DbContext.");
                    }
                }
            }
        }
    }
}
