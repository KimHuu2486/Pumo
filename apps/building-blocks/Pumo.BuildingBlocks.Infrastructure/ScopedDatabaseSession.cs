// Purpose: Coordinate a shared PostgreSQL connection and enlist module DbContexts in ambient transactions.
using System.Data;
using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>
/// Owns the per-scope PostgreSQL connection and synchronizes active transactions across all module DbContexts.
/// </summary>
public sealed class ScopedDatabaseSession(NpgsqlDataSource dataSource) : IAsyncDisposable, IDisposable
{
    private readonly List<DbContext> _trackedContexts = [];
    private readonly HashSet<(int NamespaceId, string Key)> _heldAdvisoryLocks = [];
    public DbConnection Connection { get; } = dataSource.CreateConnection();
    public DbTransaction? CurrentTransaction { get; private set; }
    public IsolationLevel? CurrentIsolationLevel { get; private set; }

    /// <summary>Gets the number of distinct transaction-scoped advisory locks currently held in the active transaction.</summary>
    public int HeldAdvisoryLockCount => _heldAdvisoryLocks.Count;

    /// <summary>Registers a module DbContext in this scope and enlists it if a transaction is already active.</summary>
    public void Track(DbContext context)
    {
        if (!_trackedContexts.Contains(context))
        {
            _trackedContexts.Add(context);
        }

        if (CurrentTransaction is not null && context.Database.CurrentTransaction is null)
        {
            context.Database.UseTransaction(CurrentTransaction);
        }
    }

    /// <summary>Begins a new transaction on the shared connection and enlists all tracked DbContexts.</summary>
    public async Task<DbTransaction> BeginTransactionAsync(IsolationLevel isolationLevel, CancellationToken ct)
    {
        if (CurrentTransaction is not null)
        {
            throw new InvalidOperationException("An ambient database transaction is already active in this scope.");
        }

        if (Connection.State != ConnectionState.Open)
        {
            await Connection.OpenAsync(ct);
        }

        _heldAdvisoryLocks.Clear();
        var transaction = await Connection.BeginTransactionAsync(isolationLevel, ct);
        CurrentTransaction = transaction;
        CurrentIsolationLevel = isolationLevel;
        foreach (var context in _trackedContexts)
        {
            if (context.Database.CurrentTransaction is null)
            {
                await context.Database.UseTransactionAsync(transaction, ct);
            }
        }

        return transaction;
    }

    /// <summary>Detaches all tracked DbContexts, clears aborted state on rollback, disposes the transaction and returns the connection to the pool.</summary>
    public async Task EndTransactionAsync(DbTransaction transaction, bool clearTrackedState = false)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        CurrentTransaction = null;
        CurrentIsolationLevel = null;
        _heldAdvisoryLocks.Clear();
        foreach (var context in _trackedContexts)
        {
            try
            {
                if (context.Database.CurrentTransaction is not null)
                {
                    await context.Database.UseTransactionAsync(null, CancellationToken.None);
                }

                if (clearTrackedState)
                {
                    context.ChangeTracker.Clear();
                }
            }
            catch
            {
                // Preserve the original commit/execution exception if the underlying connection aborted.
            }
        }

        await transaction.DisposeAsync();
        try
        {
            if (Connection.State == ConnectionState.Open)
            {
                await Connection.CloseAsync();
            }
        }
        catch
        {
            // Ignore pool return errors after an aborted socket.
        }
    }

    /// <summary>Acquires a transaction-scoped PostgreSQL advisory lock using hashtextextended, skipping redundant SQL roundtrips when already held in the active transaction.</summary>
    public async Task AcquireAdvisoryLockAsync(string key, int namespaceId, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(key);
        if (CurrentTransaction is null)
        {
            throw new InvalidOperationException("PostgreSQL transaction-scoped advisory locks require an active transaction.");
        }

        if (_heldAdvisoryLocks.Contains((namespaceId, key)))
        {
            return;
        }

        await using var command = Connection.CreateCommand();
        command.Transaction = CurrentTransaction;
        command.CommandText = "SELECT pg_advisory_xact_lock(hashtextextended(@key, @ns))";

        var keyParam = command.CreateParameter();
        keyParam.ParameterName = "key";
        keyParam.Value = key;
        command.Parameters.Add(keyParam);

        var nsParam = command.CreateParameter();
        nsParam.ParameterName = "ns";
        nsParam.DbType = DbType.Int64;
        nsParam.Value = (long)namespaceId;
        command.Parameters.Add(nsParam);

        await command.ExecuteNonQueryAsync(ct);
        _heldAdvisoryLocks.Add((namespaceId, key));
    }

    /// <inheritdoc />
    public void Dispose()
    {
        _heldAdvisoryLocks.Clear();
        Connection.Dispose();
    }

    /// <inheritdoc />
    public ValueTask DisposeAsync()
    {
        _heldAdvisoryLocks.Clear();
        return Connection.DisposeAsync();
    }
}
