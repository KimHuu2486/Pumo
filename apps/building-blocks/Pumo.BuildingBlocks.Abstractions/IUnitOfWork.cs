// Purpose: Define persistence-agnostic transactional execution and advisory locking contracts.
using System.Data;

namespace Pumo.BuildingBlocks;

/// <summary>
/// Coordinates atomic cross-module transactions and pessimistic advisory locks within a request scope.
/// </summary>
public interface IUnitOfWork
{
    /// <summary>Executes an asynchronous action atomically, joining an existing ambient transaction if present.</summary>
    Task ExecuteInTransactionAsync(
        Func<CancellationToken, Task> operation,
        IsolationLevel isolationLevel = IsolationLevel.ReadCommitted,
        CancellationToken ct = default);

    /// <summary>Executes an asynchronous function atomically, joining an existing ambient transaction if present.</summary>
    Task<T> ExecuteInTransactionAsync<T>(
        Func<CancellationToken, Task<T>> operation,
        IsolationLevel isolationLevel = IsolationLevel.ReadCommitted,
        CancellationToken ct = default);

    /// <summary>Runs a callback strictly after the outermost transaction commits, or immediately when no transaction is active. Skipped on rollback.</summary>
    Task RunAfterCommitAsync(Func<CancellationToken, Task> callback, CancellationToken ct = default) => callback(ct);

    /// <summary>Serializes concurrent mutations for a given account owner inside the active transaction.</summary>
    Task AcquireOwnerLockAsync(Guid ownerId, int namespaceId = AdvisoryLockNamespaces.Owner, CancellationToken ct = default);

    /// <summary>Serializes concurrent mutations for an arbitrary business key inside the active transaction.</summary>
    Task AcquireKeyLockAsync(string key, int namespaceId, CancellationToken ct = default);
}
