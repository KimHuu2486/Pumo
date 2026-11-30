// Purpose: Coordinate multi-replica background workers and migrations using dedicated non-pooled PostgreSQL session advisory lock connections.
using System.Collections.Concurrent;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>
/// Opens dedicated non-pooled PostgreSQL connections for session-scoped advisory locks and startup migrations so disposing
/// the connection always closes the backend session and immediately releases locks without polluting the shared connection pool.
/// </summary>
public sealed class PostgresAdvisoryLockConnectionFactory
{
    private readonly string _nonPooledConnectionString;

    /// <summary>Gets whether the lock connection string targets a transaction-mode pooler (such as PgBouncer/Supavisor port 6543) where session advisory locks cannot be used safely.</summary>
    public bool IsTransactionPooler { get; }

    /// <summary>Creates a non-pooled advisory lock connection factory from the normalized PostgreSQL connection string.</summary>
    public PostgresAdvisoryLockConnectionFactory(string normalizedConnectionString, bool isTransactionPooler = false)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(normalizedConnectionString);
        var builder = new NpgsqlConnectionStringBuilder(normalizedConnectionString) { Pooling = false };
        IsTransactionPooler = isTransactionPooler || builder.Port == 6543;
        if (!IsTransactionPooler)
        {
            builder.NoResetOnClose = false;
            builder.KeepAlive = 30;
        }

        _nonPooledConnectionString = builder.ConnectionString;
    }

    /// <summary>Creates an unopened dedicated non-pooled PostgreSQL connection (for example, to run EF Core startup migrations outside a transaction pooler).</summary>
    public NpgsqlConnection CreateConnection() => new(_nonPooledConnectionString);

    /// <summary>Opens a dedicated non-pooled PostgreSQL connection.</summary>
    public async Task<NpgsqlConnection> OpenAsync(CancellationToken ct)
    {
        var connection = CreateConnection();
        try
        {
            await connection.OpenAsync(ct);
            return connection;
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }
}

/// <summary>Acquires PostgreSQL session advisory locks on dedicated non-pooled connections for workers and startup DDL.</summary>
public sealed class PostgresWorkerLeaderLock(
    PostgresAdvisoryLockConnectionFactory lockConnections,
    ILogger<PostgresWorkerLeaderLock>? logger = null)
{
    private readonly ConcurrentDictionary<(int NamespaceId, string LockName), byte> _loggedPoolerBypasses = new();

    /// <summary>Attempts to acquire a non-blocking session advisory lock; returns null when another replica holds it.</summary>
    public async Task<IAsyncDisposable?> TryAcquireAsync(
        string lockName,
        CancellationToken ct,
        int namespaceId = AdvisoryLockNamespaces.WorkerLeader)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(lockName);
        if (lockConnections.IsTransactionPooler)
        {
            return BypassOnTransactionPooler(lockName, namespaceId);
        }

        var connection = await lockConnections.OpenAsync(ct);
        try
        {
            if (!await TryAcquireOnConnectionAsync(connection, lockName, namespaceId, ct))
            {
                await connection.DisposeAsync();
                return null;
            }

            return new Lease(connection, lockName, namespaceId);
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    /// <summary>Polls until the named session advisory lock is acquired or throws <see cref="TimeoutException"/> when the timeout elapses.</summary>
    public async Task<IAsyncDisposable> AcquireWithTimeoutAsync(
        string lockName,
        int namespaceId,
        TimeSpan timeout,
        TimeSpan pollInterval,
        CancellationToken ct)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(lockName);
        if (lockConnections.IsTransactionPooler)
        {
            return BypassOnTransactionPooler(lockName, namespaceId);
        }

        var connection = await lockConnections.OpenAsync(ct);
        try
        {
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(timeout);
            while (true)
            {
                try
                {
                    if (await TryAcquireOnConnectionAsync(connection, lockName, namespaceId, timeoutCts.Token))
                    {
                        return new Lease(connection, lockName, namespaceId);
                    }

                    await Task.Delay(pollInterval, timeoutCts.Token);
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    throw new TimeoutException(
                        $"Timed out after {timeout.TotalSeconds:0}s waiting for the PostgreSQL startup migration advisory lock.");
                }
            }
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    private NoOpLease BypassOnTransactionPooler(string lockName, int namespaceId)
    {
        if (_loggedPoolerBypasses.TryAdd((namespaceId, lockName), 0))
        {
            logger?.LogWarning(
                "PostgreSQL connection targets a transaction-mode pooler (port 6543 / pgbouncer=true) without ConnectionStrings:PumoDirect; bypassing session advisory lock {LockName} (ns={NamespaceId}) to prevent orphaned pooler locks.",
                lockName,
                namespaceId);
        }

        return NoOpLease.Instance;
    }

    private static async Task<bool> TryAcquireOnConnectionAsync(
        NpgsqlConnection connection,
        string lockName,
        int namespaceId,
        CancellationToken ct)
    {
        await using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT pg_try_advisory_lock(hashtextextended($1, $2))";
        cmd.Parameters.AddWithValue(lockName);
        cmd.Parameters.AddWithValue(namespaceId);
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    private sealed class NoOpLease : IAsyncDisposable
    {
        public static readonly NoOpLease Instance = new();

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class Lease(NpgsqlConnection connection, string lockName, int namespaceId) : IAsyncDisposable
    {
        private int _disposed;

        public async ValueTask DisposeAsync()
        {
            if (Interlocked.Exchange(ref _disposed, 1) != 0)
            {
                return;
            }

            try
            {
                await using var cmd = connection.CreateCommand();
                cmd.CommandText = "SELECT pg_advisory_unlock(hashtextextended($1, $2))";
                cmd.Parameters.AddWithValue(lockName);
                cmd.Parameters.AddWithValue(namespaceId);
                await cmd.ExecuteScalarAsync(CancellationToken.None);
            }
            catch
            {
                // Disposing the dedicated non-pooled connection closes the backend session and releases the lock immediately.
            }
            finally
            {
                await connection.DisposeAsync();
            }
        }
    }
}
