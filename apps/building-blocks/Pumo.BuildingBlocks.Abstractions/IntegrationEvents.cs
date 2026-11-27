// Purpose: Define in-process integration event contracts for decoupled cross-module communication.
namespace Pumo.BuildingBlocks;

/// <summary>Marker interface for immutable cross-module integration events dispatched within a unit of work.</summary>
public interface IIntegrationEvent;

/// <summary>
/// Marker interface for post-mutation integration events (such as derived state/notification evaluations)
/// that should be coalesced and dispatched at most once per unique event value after regular events settle.
/// </summary>
public interface ICoalescedIntegrationEvent : IIntegrationEvent;

/// <summary>Queues an integration event to be dispatched before the ambient unit of work commits.</summary>
public interface IIntegrationEventPublisher
{
    /// <summary>Enqueues an integration event for pre-commit in-transaction handling.</summary>
    void Publish<TEvent>(TEvent integrationEvent) where TEvent : class, IIntegrationEvent;
}

/// <summary>Handles an integration event published by another bounded context inside the active transaction.</summary>
public interface IIntegrationEventHandler<in TEvent> where TEvent : class, IIntegrationEvent
{
    /// <summary>Processes the integration event within the caller's transactional scope.</summary>
    Task HandleAsync(TEvent integrationEvent, CancellationToken ct = default);
}
