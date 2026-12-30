// Purpose: Verify webhook cancellation cannot erase a committed command or reopen an acknowledged send.
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class BotDeliveryTests
{
    private sealed class Store : FakeBotDeliveryStore;

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task CancellationAfterCommitOrSend_DoesNotRepeatCompletedWork(bool cancelAfterBuild)
    {
        var store = new Store();
        var owner = Guid.NewGuid();
        var linkedAt = DateTimeOffset.UtcNow;
        var builds = 0;
        var sends = 0;
        using var disconnected = new CancellationTokenSource();

        Task Deliver(CancellationToken request) =>
            BotDelivery.RunAsync(store, "id", "chat", TimeProvider.System,
                token =>
                {
                    token.ThrowIfCancellationRequested();
                    return Task.FromResult<(Guid?, DateTimeOffset?)>((owner, linkedAt));
                },
                () =>
                {
                    builds++;
                    if (cancelAfterBuild) disconnected.Cancel();
                    return Task.FromResult(new BotReply("saved", PairingCommand: true));
                },
                reply =>
                {
                    Assert.Equal("saved", reply.Text);
                    sends++;
                    disconnected.Cancel();
                    return Task.CompletedTask;
                }, request);

        if (cancelAfterBuild)
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Deliver(disconnected.Token));
        else
            await Deliver(disconnected.Token);

        await Deliver(CancellationToken.None);
        Assert.Equal(1, builds);
        Assert.Equal(1, sends);
    }
}
