// Purpose: Implement IUnitOfWork over the shared PostgreSQL session and pre-commit integration event bus.
using System.Data;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>
/// Re-entrant PostgreSQL unit of work that coordinates cross-module persistence and integration events.
/// </summary>
public sealed class PostgresUnitOfWork(
    ScopedDatabaseSession session,
    InProcessIntegrationEventBus eventBus) : IUnitOfWork
{
    private readonly List<Func<CancellationToken, Task>> _afterCommit = [];

    /// <inheritdoc />
    public Task RunAfterCommitAsync(Func<CancellationToken, Task> callback, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(callback);
        if (session.CurrentTransaction is null)
        {
            return callback(ct);
        }

        _afterCommit.Add(callback);
        return Task.CompletedTask;
    }

    /// <inheritdoc />
    public async Task ExecuteInTransactionAsync(
        Func<CancellationToken, Task> operation,
        IsolationLevel isolationLevel = IsolationLevel.ReadCommitted,
        CancellationToken ct = default)
    {
        await ExecuteInTransactionAsync(async token =>
        {
            await operation(token);
            return true;
        }, isolationLevel, ct);
    }

    /// <inheritdoc />
    public async Task<T> ExecuteInTransactionAsync<T>(
        Func<CancellationToken, Task<T>> operation,
        IsolationLevel isolationLevel = IsolationLevel.ReadCommitted,
        CancellationToken ct = default)
    {
        if (session.CurrentTransaction is not null)
        {
            var currentIsolation = session.CurrentIsolationLevel ?? IsolationLevel.ReadCommitted;
            if (IsStricterIsolation(isolationLevel, currentIsolation))
            {
                throw new InvalidOperationException(
                    $"Cannot nest transaction requesting stricter isolation level {isolationLevel} inside active {currentIsolation} transaction.");
            }

            return await operation(ct);
        }

        var committed = false;
        var transaction = await session.BeginTransactionAsync(isolationLevel, ct);
        try
        {
            var result = await operation(ct);
            await eventBus.DispatchPendingAsync(ct);
            await transaction.CommitAsync(ct);
            committed = true;
            return result;
        }
        catch
        {
            eventBus.Clear();
            _afterCommit.Clear();
            throw;
        }
        finally
        {
            await session.EndTransactionAsync(transaction, clearTrackedState: !committed);
            if (committed)
            {
                await DrainAfterCommitAsync(ct);
            }
        }
    }

    private async Task DrainAfterCommitAsync(CancellationToken ct)
    {
        if (_afterCommit.Count == 0) return;
        var callbacks = _afterCommit.ToArray();
        _afterCommit.Clear();
        foreach (var callback in callbacks)
        {
            try
            {
                await callback(ct);
            }
            catch
            {
                // Best-effort side effects must not fail an already committed operation.
            }
        }
    }

    /// <inheritdoc />
    public Task AcquireOwnerLockAsync(Guid ownerId, int namespaceId = AdvisoryLockNamespaces.Owner, CancellationToken ct = default) =>
        session.AcquireAdvisoryLockAsync(ownerId.ToString(), namespaceId, ct);

    /// <inheritdoc />
    public Task AcquireKeyLockAsync(string key, int namespaceId, CancellationToken ct = default) =>
        session.AcquireAdvisoryLockAsync(key, namespaceId, ct);

    /// <summary>Determines whether a nested transaction requests a strictly stronger isolation guarantee than the active ambient transaction.</summary>
    public static bool IsStricterIsolation(IsolationLevel requested, IsolationLevel current) =>
        IsolationRank(requested) > IsolationRank(current);

    private static int IsolationRank(IsolationLevel level) => level switch
    {
        IsolationLevel.Unspecified or IsolationLevel.Chaos or IsolationLevel.ReadUncommitted => 0,
        IsolationLevel.ReadCommitted => 1,
        IsolationLevel.RepeatableRead => 2,
        IsolationLevel.Snapshot => 3,
        IsolationLevel.Serializable => 4,
        _ => 1
    };
}
