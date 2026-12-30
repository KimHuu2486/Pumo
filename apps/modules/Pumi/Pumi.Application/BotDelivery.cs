// Purpose: Separate bot business processing from retryable delivery of the resulting reply.
using System.Text.Json;

namespace Pumo.Pumi;

/// <summary>A claimed delivery, possibly resuming a reply saved before a transport failure.</summary>
public sealed record BotClaim(Guid LeaseId, string? PendingReply);

/// <summary>A null claim indicates a completed message. An active conflicting lease must request redelivery.</summary>
public interface IBotDeliveryStore
{
    Task<BotClaim?> ClaimAsync(string id, DateTimeOffset now, CancellationToken ct);
    Task SaveReplyAsync(string id, Guid lease, string reply, CancellationToken ct);
    Task FinishAsync(string id, Guid lease, bool success, CancellationToken ct);
}

/// <summary>Do not publish the result of work for a pairing that has since been revoked.</summary>
internal sealed class PairingChangedException : Exception;

/// <summary>Provider-independent response retained only while delivery is outstanding.</summary>
internal sealed record BotReply(string? Text, IReadOnlyList<IReadOnlyList<TelegramInlineButton>>? Keyboard = null,
    string? Toast = null, bool PairingCommand = false);

internal static class BotDelivery
{
    private sealed record Envelope(string Chat, Guid? Owner, DateTimeOffset? LinkedAt, BotReply Reply);

    public static async Task RunAsync(IBotDeliveryStore store, string? key, string chat, TimeProvider clock,
        Func<CancellationToken, Task<(Guid? Owner, DateTimeOffset? LinkedAt)>> pairing,
        Func<Task<BotReply>> build, Func<BotReply, Task> send, CancellationToken ct, Action<int>? onRejected = null)
    {
        var id = key?.Trim();
        BotClaim? claim = null;
        if (!string.IsNullOrEmpty(id))
        {
            claim = await store.ClaimAsync(id, clock.GetUtcNow(), ct);
            if (claim is null) return;
        }

        try
        {
            Envelope envelope;
            if (claim?.PendingReply is { } json)
            {
                envelope = JsonSerializer.Deserialize<Envelope>(json) ?? throw new InvalidDataException();
            }
            else
            {
                var before = await pairing(ct);
                BotReply reply;
                try { reply = await build(); }
                catch (PairingChangedException) { reply = new BotReply(null); }
                // Only pairing and unlink commands can intentionally change the binding.
                // Once the command has committed, a disconnected webhook cannot cancel its checkpoint.
                using var checkpoint = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                var binding = reply.PairingCommand ? await pairing(checkpoint.Token) : before;
                envelope = new Envelope(chat, binding.Owner, binding.LinkedAt, reply);
                if (claim is not null)
                    await store.SaveReplyAsync(id!, claim.LeaseId, JsonSerializer.Serialize(envelope), checkpoint.Token);
            }

            if (chat == envelope.Chat && await pairing(ct) == (envelope.Owner, envelope.LinkedAt))
            {
                try
                {
                    await send(envelope.Reply);
                }
                catch (HttpRequestException ex) when (
                    (int?)ex.StatusCode is >= 400 and < 500 and not 408 and not 429)
                {
                    // Only terminal provider responses during delivery should consume the receipt.
                    onRejected?.Invoke((int)ex.StatusCode!.Value);
                }
            }

            if (claim is not null)
            {
                using var completion = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                await store.FinishAsync(id!, claim.LeaseId, true, completion.Token);
            }
        }
        catch
        {
            if (claim is not null)
            {
                using var cleanup = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                await store.FinishAsync(id!, claim.LeaseId, false, cleanup.Token);
            }
            throw;
        }
    }
}
