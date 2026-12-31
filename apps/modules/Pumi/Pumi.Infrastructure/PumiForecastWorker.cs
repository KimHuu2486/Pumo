// Purpose: Run the forecast notifier once per Vietnam day after 09:00.
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks.Infrastructure;

namespace Pumo.Pumi;

/// <summary>Leader-locked daily sweep. A restart may repeat it, which the notice keys make harmless.</summary>
public sealed class PumiForecastWorker(
    IServiceScopeFactory scopes,
    PostgresWorkerLeaderLock leaderLock,
    TimeProvider clock,
    ILogger<PumiForecastWorker> logger)
    : LeaderPeriodicWorker(scopes, leaderLock, clock, logger, "worker:pumi-forecast", TimeSpan.FromMinutes(15))
{
    private DateOnly? _done;

    /// <inheritdoc />
    protected override async Task ExecuteSweepAsync(IServiceProvider services, CancellationToken stoppingToken)
    {
        ArgumentNullException.ThrowIfNull(services);
        var notifier = services.GetRequiredService<PumiForecastNotifier>();
        if (notifier.DueDate is not { } today || today == _done)
        {
            return;
        }

        var failures = await ExecutePerOwnerAsync(
            await notifier.ListOwnersAsync(stoppingToken),
            (sp, owner, ct) => sp.GetRequiredService<PumiForecastNotifier>().ProcessOwnerAsync(owner, ct),
            stoppingToken);
        if (failures == 0)
        {
            _done = today;
        }
    }
}
