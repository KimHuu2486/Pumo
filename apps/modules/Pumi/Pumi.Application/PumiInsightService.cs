// Purpose: Read open-period purpose warnings without starting an assistant interaction.
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>Read-only forecasts for the Pumi conversation.</summary>
public sealed class PumiInsightService(
    ILedgerQueryFacade ledgerQueries,
    IPlanningQueryFacade planningQueries,
    TimeProvider clock,
    PumiFeatureOptions features)
{
    /// <summary>Returns the authenticated owner's highest-priority purpose warnings.</summary>
    public async Task<PumiInsightsResponse> ReadAsync(Guid userId, CancellationToken ct = default)
    {
        if (!features.Forecast)
        {
            return new([]);
        }

        var (_, _, forecasts) = await new PumiForecastReader(ledgerQueries).ReadOpenPeriodAsync(
            userId, planningQueries, BusinessCalendar.Today(clock), ct);
        return new(PumiMessageFormatter.BuildInsights(forecasts).ToArray());
    }
}
