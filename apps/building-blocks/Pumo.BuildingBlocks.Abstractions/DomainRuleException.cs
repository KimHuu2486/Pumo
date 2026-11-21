// Purpose: Define the base exception for rejected domain and business rule operations across all modules.
namespace Pumo.BuildingBlocks;

/// <summary>
/// Represents a deterministic business or domain invariant violation that maps to HTTP 422 Unprocessable Entity.
/// </summary>
public abstract class DomainRuleException(string message) : Exception(message);
