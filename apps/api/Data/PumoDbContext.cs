// Purpose: Define the EF Core context for Pumo. Input: provider options. Output: database access.
using Microsoft.EntityFrameworkCore;

namespace Pumo.Api.Data;

/// <summary>Provides the EF Core context for Pumo data.</summary>
/// <param name="options">The database provider and connection options.</param>
public sealed class PumoDbContext(DbContextOptions<PumoDbContext> options) : DbContext(options)
{
}
