// Purpose: Dispatch queued integration events to scoped handlers within the active database transaction.
using Microsoft.Extensions.DependencyInjection;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>
/// Scoped in-process integration event bus that deduplicates pending events per pass before transaction commit.
/// </summary>
public sealed class InProcessIntegrationEventBus(IServiceProvider serviceProvider) : IIntegrationEventPublisher
{
    private readonly Queue<IIntegrationEvent> _pending = new();
    private readonly HashSet<IIntegrationEvent> _queuedInPass = [];

    /// <inheritdoc />
    public void Publish<TEvent>(TEvent integrationEvent) where TEvent : class, IIntegrationEvent
    {
        ArgumentNullException.ThrowIfNull(integrationEvent);
        if (_queuedInPass.Add(integrationEvent))
        {
            _pending.Enqueue(integrationEvent);
        }
    }

    /// <summary>Dispatches all queued integration events, including cascading events, within the current scope.</summary>
    public async Task DispatchPendingAsync(CancellationToken ct)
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
    }

    /// <summary>Clears any undispatched events if the surrounding transaction rolls back.</summary>
    public void Clear()
    {
        _pending.Clear();
        _queuedInPass.Clear();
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
