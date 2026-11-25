// Purpose: Verify module migration, transactional delivery and cross-module integration against PostgreSQL.
using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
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

/// <summary>Base fixture creating an isolated PostgreSQL test database and applying all module migrations.</summary>
public abstract class PostgresWorkflowTests : IAsyncLifetime
{
    private readonly string database = "pumo_workflow_test_" + Guid.NewGuid().ToString("N");
    protected readonly TimeProvider clock = TimeProvider.System;
    protected readonly TestSender sender = new();
    protected ServiceProvider services = null!;
    private string admin = "";
    protected string testConnection = "";

    /// <summary>Creates an isolated PostgreSQL test database and applies module migrations.</summary>
    public async Task InitializeAsync()
    {
        admin = Environment.GetEnvironmentVariable("PUMO_TEST_POSTGRES")!;
        await using (var connection = new NpgsqlConnection(admin))
        {
            await connection.OpenAsync();
            await using var create = new NpgsqlCommand($"CREATE DATABASE {database}", connection);
            await create.ExecuteNonQueryAsync();
        }

        var config = new NpgsqlConnectionStringBuilder(admin) { Database = database };
        testConnection = config.ConnectionString;
        var registrations = new ServiceCollection();
        registrations.AddLogging();
        registrations.AddSingleton<TimeProvider>(clock);
        registrations.AddModulePostgres(config.ConnectionString);
        registrations.AddNotificationsModule(new ConfigurationBuilder().Build());
        registrations.AddIdentityModule();
        registrations.AddLedgerModule();
        registrations.AddPlanningModule();
        registrations.AddRecurringModule();
        registrations.AddPumiModule();
        registrations.Replace(ServiceDescriptor.Singleton<IEmailSender>(sender));
        registrations.Replace(ServiceDescriptor.Scoped<IIdentityDirectory, TestRecipients>());
        services = registrations.BuildServiceProvider(new ServiceProviderOptions
        {
            ValidateScopes = true,
            ValidateOnBuild = true
        });

        await using var scope = services.CreateAsyncScope();
        var provider = scope.ServiceProvider;
        await provider.GetRequiredService<IdentityDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<LedgerDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<PlanningDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<NotificationsDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<RecurringDbContext>().Database.MigrateAsync();
        await provider.GetRequiredService<PumiDbContext>().Database.MigrateAsync();
    }

    /// <summary>Disposes service scopes and removes only the isolated database created by this test.</summary>
    public async Task DisposeAsync()
    {
        if (services is not null)
        {
            await services.DisposeAsync();
        }

        if (string.IsNullOrEmpty(admin))
        {
            return;
        }

        await using var connection = new NpgsqlConnection(admin);
        await connection.OpenAsync();
        await using var drop = new NpgsqlCommand($"DROP DATABASE IF EXISTS {database} WITH (FORCE)", connection);
        await drop.ExecuteNonQueryAsync();
    }

    /// <summary>Persists a deduplicated notification and optional email in a scoped unit of work.</summary>
    protected async Task PublishAsync(NotificationRequest request)
    {
        await using var scope = services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<INotificationPublisher>().PublishAsync(request, default);
    }

    /// <summary>Creates a notification request owned by the supplied test account.</summary>
    protected static NotificationRequest Request(Guid owner) =>
        new(owner, NotificationKinds.Due, "test:due", "Due", "Rent is due", "occurrence", Guid.NewGuid());

    private sealed class TestRecipients : IIdentityDirectory
    {
        public Task<string?> FindEmailAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<string?>("recipient@example.com");
    }

    protected sealed class TestSender : IEmailSender
    {
        public bool IsConfigured => true;
        public ConcurrentBag<Guid> Sent { get; } = [];

        public Task SendAsync(Guid deliveryId, string recipient, string subject, string message, CancellationToken ct)
        {
            Sent.Add(deliveryId);
            return Task.CompletedTask;
        }
    }
}
