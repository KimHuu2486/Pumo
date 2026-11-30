// Purpose: Base background worker coordinating leader-locked periodic sweeps and per-owner scoped execution.
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>Base hosted worker running periodic leader-elected sweeps with scoped DI and fault isolation.</summary>
public abstract class LeaderPeriodicWorker(
    IServiceScopeFactory scopes,
    PostgresWorkerLeaderLock leaderLock,
    TimeProvider clock,
    ILogger logger,
    string lockName,
    TimeSpan interval) : BackgroundService
{
    /// <summary>Service scope factory used to create isolated scopes per sweep or owner.</summary>
    protected IServiceScopeFactory Scopes { get; } = scopes ?? throw new ArgumentNullException(nameof(scopes));

    /// <summary>Clock driving both periodic ticks and business timestamps.</summary>
    protected TimeProvider Clock { get; } = clock ?? throw new ArgumentNullException(nameof(clock));

    /// <summary>Returns whether the current tick is eligible to attempt acquiring the leader lock.</summary>
    protected virtual ValueTask<bool> ShouldRunSweepAsync(CancellationToken stoppingToken) => ValueTask.FromResult(true);

    /// <summary>Executes one leader-locked sweep using the supplied scoped service provider.</summary>
    protected abstract Task ExecuteSweepAsync(IServiceProvider services, CancellationToken stoppingToken);

    /// <summary>Executes an action per owner in isolated DI scopes so a single owner failure never aborts the sweep.</summary>
    protected async Task ExecutePerOwnerAsync(
        IEnumerable<Guid> owners,
        Func<IServiceProvider, Guid, CancellationToken, Task> action,
        CancellationToken stoppingToken)
    {
        ArgumentNullException.ThrowIfNull(owners);
        ArgumentNullException.ThrowIfNull(action);
        foreach (var owner in owners)
        {
            await using var ownerScope = Scopes.CreateAsyncScope();
            try
            {
                await action(ownerScope.ServiceProvider, owner, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception error)
            {
                logger.LogError(error, "Background sweep {LockName} failed for owner {Owner}.", lockName, owner);
            }
        }
    }

    /// <inheritdoc />
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(interval, Clock);
        try
        {
            do
            {
                try
                {
                    if (!await ShouldRunSweepAsync(stoppingToken))
                    {
                        continue;
                    }

                    await using var lease = await leaderLock.TryAcquireAsync(lockName, stoppingToken);
                    if (lease is null)
                    {
                        continue;
                    }

                    await using var scope = Scopes.CreateAsyncScope();
                    await ExecuteSweepAsync(scope.ServiceProvider, stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception error)
                {
                    logger.LogError(error, "Background sweep {LockName} failed.", lockName);
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Graceful host shutdown.
        }
    }
}
