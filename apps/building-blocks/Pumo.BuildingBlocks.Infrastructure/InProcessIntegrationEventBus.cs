// Purpose: Dispatch queued integration events to scoped handlers within the active database transaction.
using Microsoft.Extensions.DependencyInjection;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>
/// Scoped in-process integration event bus that deduplicates pending events per pass and coalesces
/// post-mutation events (such as FinancialStateChangedEvent) across cascading handlers in the same flush.
/// </summary>
public sealed class InProcessIntegrationEventBus(IServiceProvider serviceProvider) : IIntegrationEventPublisher
{
    private readonly Queue<IIntegrationEvent> _pending = new();
    private readonly HashSet<IIntegrationEvent> _queuedInPass = [];
    private readonly Queue<IIntegrationEvent> _deferred = new();
    private readonly HashSet<IIntegrationEvent> _queuedDeferred = [];

    /// <inheritdoc />
    public void Publish<TEvent>(TEvent integrationEvent) where TEvent : class, IIntegrationEvent
    {
        ArgumentNullException.ThrowIfNull(integrationEvent);
        if (integrationEvent is ICoalescedIntegrationEvent)
        {
            if (_queuedDeferred.Add(integrationEvent))
            {
                _deferred.Enqueue(integrationEvent);
            }

            return;
        }

        if (_queuedInPass.Add(integrationEvent))
        {
            _pending.Enqueue(integrationEvent);
        }
    }

    /// <summary>Dispatches all queued integration events, draining cascading regular events before coalesced post-mutation events.</summary>
    public async Task DispatchPendingAsync(CancellationToken ct)
    {
        var dispatchedCoalesced = new HashSet<IIntegrationEvent>();
        while (_pending.Count > 0 || _deferred.Count > 0)
        {
            while (_pending.Count > 0)
            {
                var batch = _pending.ToArray();
                _pending.Clear();
                _queuedInPass.Clear();

                foreach (var integrationEvent in batch)
                {
                    await DispatchSingleAsync(integrationEvent, ct);
                }
            }

            if (_deferred.Count > 0)
            {
                var deferredBatch = _deferred.ToArray();
                _deferred.Clear();
                _queuedDeferred.Clear();

                foreach (var integrationEvent in deferredBatch)
                {
                    if (dispatchedCoalesced.Add(integrationEvent))
                    {
                        await DispatchSingleAsync(integrationEvent, ct);
                    }
                }
            }
        }
    }

    /// <summary>Clears any undispatched events if the surrounding transaction rolls back.</summary>
    public void Clear()
    {
        _pending.Clear();
        _queuedInPass.Clear();
        _deferred.Clear();
        _queuedDeferred.Clear();
    }

    private async Task DispatchSingleAsync(IIntegrationEvent integrationEvent, CancellationToken ct)
    {
        var eventType = integrationEvent.GetType();
        var handlerInterface = typeof(IIntegrationEventHandler<>).MakeGenericType(eventType);
        var handleMethod = handlerInterface.GetMethod(nameof(IIntegrationEventHandler<IIntegrationEvent>.HandleAsync))!;
        var handlers = serviceProvider.GetServices(handlerInterface);

        foreach (var handler in handlers)
        {
            var task = (Task)handleMethod.Invoke(handler, [integrationEvent, ct])!;
            await task;
        }
    }
}
