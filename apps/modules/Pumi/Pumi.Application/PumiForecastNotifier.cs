// Purpose: Turn daily purpose forecasts into deduplicated notifications without calling a model.
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>Publishes one notice per warning type, purpose and period, and closes it when it no longer applies.</summary>
public sealed class PumiForecastNotifier(
    IUnitOfWork unitOfWork,
    ILedgerQueryFacade ledgerQueries,
    IPlanningQueryFacade planningQueries,
    INotificationPublisher notifications,
    TimeProvider clock)
{
    // Older periods were closed by an earlier sweep.
    private const int ClosedPeriodDays = 62;

    private static readonly (string Status, string Kind, string Title)[] Warnings =
    [
        ("overspend", NotificationKinds.ForecastOverspend, "Có khả năng vượt ngân sách"),
        ("runway-low", NotificationKinds.RunwayLow, "Tiền có thể hết sớm")
    ];

    /// <summary>Returns the current Vietnam date from 09:00, or null earlier in the day.</summary>
    public DateOnly? DueDate =>
        clock.GetUtcNow().ToOffset(BusinessCalendar.Offset).Hour >= 9 ? BusinessCalendar.Today(clock) : null;

    /// <summary>Lists owners with an open or recently closed budget period.</summary>
    public Task<IReadOnlyList<Guid>> ListOwnersAsync(CancellationToken ct = default)
    {
        var today = BusinessCalendar.Today(clock);
        return planningQueries.ListPeriodOwnersAsync(today, today.AddDays(-ClosedPeriodDays), ct);
    }

    /// <summary>Evaluates one owner in an isolated transaction.</summary>
    public Task ProcessOwnerAsync(Guid owner, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
            var today = BusinessCalendar.Today(clock);
            var (overview, purposes, forecasts) = await new PumiForecastReader(ledgerQueries)
                .ReadOpenPeriodAsync(owner, planningQueries, today, token);
            var closed = (overview.Periods ?? [])
                .Where(p => p.EndOnExclusive <= today && p.EndOnExclusive > today.AddDays(-ClosedPeriodDays) && p.Id != overview.OpenPeriod?.Id)
                .ToArray();

            var requests = new List<NotificationRequest>();
            foreach (var purpose in purposes)
            {
                foreach (var period in closed)
                {
                    requests.AddRange(Warnings.Select(w => Request(owner, w, period.Id, purpose.Id, null)));
                }

                if (overview.OpenPeriod is { } open)
                {
                    // The formatter returns nothing for a purpose that is on track or already reported as exceeded.
                    var insight = PumiMessageFormatter.BuildInsights([.. forecasts.Where(f => f.PurposeId == purpose.Id)]).SingleOrDefault();
                    requests.AddRange(Warnings.Select(w =>
                        Request(owner, w, open.Id, purpose.Id, insight?.Status == w.Status ? insight.Message : null)));
                }
            }

            await notifications.PublishBatchAsync(owner, requests, token);
        }, ct: ct);

    private static NotificationRequest Request(
        Guid owner, (string Status, string Kind, string Title) warning, Guid periodId, Guid purposeId, string? message) =>
        new(owner, warning.Kind, $"{warning.Kind}:{periodId}:{purposeId}", warning.Title, message ?? "",
            "purpose", purposeId, message is not null);
}
