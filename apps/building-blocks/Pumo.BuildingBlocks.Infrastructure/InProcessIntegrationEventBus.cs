// Purpose: Dispatch queued integration events to scoped handlers within the active database transaction.
using System.Collections.Concurrent;
using System.Reflection;
using Microsoft.Extensions.DependencyInjection;

namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>
/// Scoped in-process integration event bus that deduplicates pending events per pass and coalesces
/// post-mutation events (such as FinancialStateChangedEvent) across cascading handlers in the same flush.
/// </summary>
public sealed class InProcessIntegrationEventBus(IServiceProvider serviceProvider) : IIntegrationEventPublisher
{
    private static readonly ConcurrentDictionary<Type, Func<IServiceProvider, IIntegrationEvent, CancellationToken, Task>> Dispatchers = new();
    private static readonly MethodInfo CreateTypedDispatcherMethod = typeof(InProcessIntegrationEventBus)
        .GetMethod(nameof(CreateTypedDispatcher), BindingFlags.NonPublic | BindingFlags.Static)!;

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
        const int MaxCascadingPasses = 16;
        var passes = 0;
        while (_pending.Count > 0 || _deferred.Count > 0)
        {
            if (++passes > MaxCascadingPasses)
            {
                throw new InvalidOperationException("Integration event dispatch exceeded maximum cascading passes.");
            }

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
                    await DispatchSingleAsync(integrationEvent, ct);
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

    private Task DispatchSingleAsync(IIntegrationEvent integrationEvent, CancellationToken ct)
    {
        var dispatcher = Dispatchers.GetOrAdd(integrationEvent.GetType(), BuildDispatcher);
        return dispatcher(serviceProvider, integrationEvent, ct);
    }

    private static Func<IServiceProvider, IIntegrationEvent, CancellationToken, Task> BuildDispatcher(Type eventType) =>
        (Func<IServiceProvider, IIntegrationEvent, CancellationToken, Task>)
            CreateTypedDispatcherMethod.MakeGenericMethod(eventType).Invoke(null, null)!;

    private static Func<IServiceProvider, IIntegrationEvent, CancellationToken, Task> CreateTypedDispatcher<TEvent>()
        where TEvent : class, IIntegrationEvent =>
        static async (sp, integrationEvent, ct) =>
        {
            var typedEvent = (TEvent)integrationEvent;
            foreach (var handler in sp.GetServices<IIntegrationEventHandler<TEvent>>())
            {
                await handler.HandleAsync(typedEvent, ct);
            }
        };
}
