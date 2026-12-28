// Purpose: Verify daily forecast notices are timed, deduplicated and closed without a model.
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiForecastNotifierTests
{
    private readonly Guid _owner = Guid.NewGuid();
    private readonly PumiUseCasesTests.InMemoryLedgerFake _ledger = new();
    private readonly PumiUseCasesTests.InMemoryPlanningFake _planning = new();
    private readonly RecordingNotificationPublisher _notices = new();
    private readonly PeriodSummary _october = new(Guid.NewGuid(), new(2026, 10, 1), new(2026, 11, 1));
    private readonly PeriodSummary _november = new(Guid.NewGuid(), new(2026, 11, 1), new(2026, 12, 1));

    private PumiForecastNotifier Create(int utcHour = 5) => new(
        new InMemoryUnitOfWork(), _ledger, _planning, _notices,
        new FakeTimeProvider(new DateTimeOffset(2026, 11, 20, utcHour, 0, 0, TimeSpan.Zero)));

    private Guid Purpose(string name, long perEntry, int[] days)
    {
        var id = _ledger.AddPurposeWallet(_owner, name, true);
        var cash = _ledger.AddSourceWallet(_owner, "Tiền mặt", 5_000_000, "cash");
        foreach (var day in days)
        {
            _ledger.SeedEntry(_owner, cash, id, null, perEntry, true, new(2026, 11, day, 5, 0, 0, TimeSpan.Zero), null);
        }

        return id;
    }

    [Theory]
    [InlineData(1, false)]
    [InlineData(2, true)]
    public void Sweep_WaitsForNineInVietnam(int utcHour, bool due) =>
        Assert.Equal(due ? new DateOnly(2026, 11, 20) : null, Create(utcHour).DueDate);

    [Fact]
    public async Task Owner_GetsOneActiveNoticePerWarningAndOthersAreClosed()
    {
        var over = Purpose("Ăn uống", 200_000, [3, 8, 14, 20]);
        var soon = Purpose("Đi lại", 200_000, [18, 19, 20]);
        var exceeded = Purpose("Giải trí", 300_000, [3, 8, 14]);
        var fine = Purpose("Sách", 10_000, [3, 8, 14]);
        _planning.AddClosedPeriod(_owner, _october);
        _planning.SetOpenPeriod(_owner, _november, 5_000_000, 0, 0,
        [
            new(over, 1_000_000, 800_000, 200_000), new(soon, 950_000, 600_000, 350_000),
            new(exceeded, 500_000, 900_000, 0), new(fine, 1_000_000, 30_000, 970_000)
        ]);

        Assert.Equal([_owner], await Create().ListOwnersAsync());
        await Create().ProcessOwnerAsync(_owner);

        var active = _notices.Published.Where(r => r.Active).ToArray();
        Assert.Equal(
            [$"forecast-overspend:{_november.Id}:{over}", $"runway-low:{_november.Id}:{soon}"],
            active.Select(r => r.DeduplicationKey));
        Assert.All(active, r => Assert.Equal((_owner, "purpose"), (r.UserId, r.TargetType)));
        Assert.Contains("Ăn uống có khả năng vượt ngân sách", active[0].Message);
        Assert.Contains("Đi lại còn đủ khoảng", active[1].Message);
        // Two kinds, four purposes and two periods, minus the two active notices.
        Assert.Equal(14, _notices.Published.Count(r => !r.Active));
        Assert.Contains(_notices.Published, r => r.DeduplicationKey == $"forecast-overspend:{_october.Id}:{over}" && !r.Active);
        Assert.All(_notices.Published, r => Assert.Contains(r.Kind, NotificationKinds.All));
    }

    [Fact]
    public async Task OwnerWithoutOpenPeriod_PublishesNoWarning()
    {
        Purpose("Ăn uống", 200_000, [3, 8, 14]);
        await Create().ProcessOwnerAsync(_owner);
        Assert.Empty(_notices.Published);
    }
}
