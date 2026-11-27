// Purpose: Coordinate multi-replica background workers using non-blocking PostgreSQL session advisory locks.
using Npgsql;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>Acquires non-blocking PostgreSQL session advisory locks so periodic background sweeps run on one replica at a time.</summary>
public sealed class PostgresWorkerLeaderLock(NpgsqlDataSource dataSource)
{
    private const int WorkerLockSeed = 91;

    /// <summary>Attempts to acquire a session-scoped advisory lock for the named worker sweep; returns null when another replica holds it.</summary>
    public async Task<IAsyncDisposable?> TryAcquireAsync(string lockName, CancellationToken ct)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(lockName);

        var connection = await dataSource.OpenConnectionAsync(ct);
        try
        {
            await using var cmd = connection.CreateCommand();
            cmd.CommandText = "SELECT pg_try_advisory_lock(hashtextextended($1, $2))";
            cmd.Parameters.AddWithValue(lockName);
            cmd.Parameters.AddWithValue(WorkerLockSeed);

            var acquired = await cmd.ExecuteScalarAsync(ct) is true;
            if (!acquired)
            {
                await connection.DisposeAsync();
                return null;
            }

            return new Lease(connection, lockName);
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    private sealed class Lease(NpgsqlConnection connection, string lockName) : IAsyncDisposable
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
                cmd.Parameters.AddWithValue(WorkerLockSeed);
                await cmd.ExecuteScalarAsync(CancellationToken.None);
            }
            catch
            {
                // Closing the connection automatically releases the PostgreSQL session advisory lock.
            }
            finally
            {
                await connection.DisposeAsync();
            }
        }
    }
}
