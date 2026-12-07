// Purpose: Define the base exception for rejected domain and business rule operations across all modules.
namespace Pumo.BuildingBlocks;

/// <summary>
/// Represents a deterministic business or domain invariant violation, defaulting to HTTP 422.
/// </summary>
public abstract class DomainRuleException(string message) : Exception(message)
{
    /// <summary>Gets the response status for the rejected operation.</summary>
    public int StatusCode { get; init; } = 422;
}
