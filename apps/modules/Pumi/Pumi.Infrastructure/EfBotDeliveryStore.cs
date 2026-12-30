// Purpose: Coordinate bot deliveries across replicas without holding a transaction over network I/O.
using Microsoft.EntityFrameworkCore;

namespace Pumo.Pumi;

internal abstract class EfBotDeliveryStore<T>(PumiDbContext context) : IBotDeliveryStore
    where T : class, IBotReceipt
{
    protected PumiDbContext Db => context;

    protected abstract Task<int> InsertAsync(string id, Guid lease, DateTimeOffset now, DateTimeOffset until, CancellationToken ct);

    public async Task<BotClaim?> ClaimAsync(string id, DateTimeOffset now, CancellationToken ct)
    {
        // Discard abandoned financial replies after one day, retaining the deduplication key.
        var cutoff = now.AddDays(-1);
        await context.Set<T>().Where(x => x.PendingReply != null && x.ProcessedAt < cutoff && x.LeaseUntil <= now)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.LeaseId, (Guid?)null)
                .SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null)
                .SetProperty(x => x.PendingReply, (string?)null), ct);

        var lease = Guid.NewGuid();
        var until = now.AddMinutes(3);
        if (await InsertAsync(id, lease, now, until, ct) == 1)
            return new BotClaim(lease, null);

        var rows = context.Set<T>().Where(x => x.MessageId == id);
        var claimed = await rows.Where(x => x.LeaseUntil <= now)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.LeaseId, lease)
                .SetProperty(x => x.LeaseUntil, until), ct);
        var receipt = await rows.AsNoTracking().SingleAsync(ct);
        if (receipt.LeaseId is null) return null;
        if (claimed != 1 || receipt.LeaseId != lease)
            throw new InvalidOperationException("Delivery already in progress.");
        return new BotClaim(lease, receipt.PendingReply);
    }

    public async Task SaveReplyAsync(string id, Guid lease, string reply, CancellationToken ct)
    {
        var saved = await context.Set<T>().Where(x => x.MessageId == id && x.LeaseId == lease)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.PendingReply, reply), ct);
        if (saved != 1) throw new InvalidOperationException("Delivery lease expired.");
    }

    public async Task FinishAsync(string id, Guid lease, bool success, CancellationToken ct)
    {
        var owned = context.Set<T>().Where(x => x.MessageId == id && x.LeaseId == lease);
        if (success)
            await owned.ExecuteUpdateAsync(s => s.SetProperty(x => x.LeaseId, (Guid?)null)
                .SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null)
                .SetProperty(x => x.PendingReply, (string?)null), ct);
        else
            await owned.ExecuteUpdateAsync(s => s.SetProperty(x => x.LeaseUntil, DateTimeOffset.UnixEpoch), ct);
    }
}
