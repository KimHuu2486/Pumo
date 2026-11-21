// Purpose: Provide a base EF Core DbContext that automatically enlists in the scope's shared database session.
using Microsoft.EntityFrameworkCore;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>
/// Base DbContext for bounded-context modules participating in shared-connection transactions.
/// </summary>
public abstract class ModuleDbContext : DbContext
{
    /// <summary>Initializes the module DbContext and registers it with the optional scoped database session.</summary>
    protected ModuleDbContext(DbContextOptions options, ScopedDatabaseSession? session = null) : base(options)
    {
        session?.Track(this);
    }
}
