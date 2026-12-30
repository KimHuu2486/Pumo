// Purpose: Model lease completion, retry and pending replies in bot service tests.
using Pumo.Pumi;

namespace Pumo.Api.Tests;

internal abstract class FakeBotDeliveryStore : IBotDeliveryStore
{
    private readonly Dictionary<string, BotClaim?> _receipts = [];

    public Task<BotClaim?> ClaimAsync(string id, DateTimeOffset now, CancellationToken ct)
    {
        if (_receipts.TryGetValue(id, out var previous))
        {
            if (previous is null) return Task.FromResult<BotClaim?>(null);
            if (previous.LeaseId != Guid.Empty) throw new InvalidOperationException();
        }
        var claim = new BotClaim(Guid.NewGuid(), previous?.PendingReply);
        _receipts[id] = claim;
        return Task.FromResult<BotClaim?>(claim);
    }

    public Task SaveReplyAsync(string id, Guid lease, string reply, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        _receipts[id] = new BotClaim(lease, reply);
        return Task.CompletedTask;
    }

    public Task FinishAsync(string id, Guid lease, bool success, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        _receipts[id] = success ? null : new BotClaim(Guid.Empty, _receipts[id]?.PendingReply);
        return Task.CompletedTask;
    }
}
