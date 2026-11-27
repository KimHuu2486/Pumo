// Purpose: Compute date-bounded Ledger cashflow reports excluding internal transfers.
using FluentValidation;

namespace Pumo.Ledger;

/// <summary>Application query service computing date-bounded cashflow breakdowns.</summary>
public sealed class LedgerReports(ILedgerStore store)
{
    /// <summary>Returns spending groups for a validated business date range.</summary>
    public Task<List<SpendingGroup>> ReportAsync(Guid userId, DateOnly start, DateOnly end, CancellationToken ct = default)
    {
        new ReportRangeInputValidator().ValidateAndThrow(new ReportRangeInput(start, end));
        var (fromUtc, untilUtc) = LedgerService.ToUtcWindow(start, end);
        return store.AggregateReportAsync(userId, fromUtc, untilUtc, ct);
    }
}
