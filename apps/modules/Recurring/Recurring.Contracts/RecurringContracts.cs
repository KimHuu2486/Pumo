// Purpose: Define public DTOs and read contracts exposed by the Recurring bounded context.
namespace Pumo.Recurring;

/// <summary>Public projection of a generated recurring occurrence.</summary>
public sealed record OccurrenceSummary(
    Guid Id,
    Guid ScheduleId,
    DateOnly DueOn,
    bool IsExpense,
    long ExpectedAmountVnd,
    Guid? SuggestedPurposeId,
    Guid? RequiredGoalId,
    Guid? TransactionId,
    bool IsSkipped,
    Guid? ExpectedSourceId,
    string Name);

/// <summary>Public projection of a recurring income or expense schedule.</summary>
public sealed record ScheduleSummary(
    Guid Id,
    string Name,
    long ExpectedAmountVnd,
    bool IsExpense,
    string Frequency,
    DateOnly FirstDueOn,
    DateOnly NextDueOn,
    Guid? SuggestedPurposeId,
    Guid? RequiredGoalId,
    string Status,
    int Interval,
    Guid? ExpectedSourceId);

/// <summary>Read-only facade exposing recurring occurrence link status to other bounded contexts.</summary>
public interface IRecurringQueryFacade
{
    Task<bool> HasLinkedOccurrenceAsync(Guid userId, Guid transactionId, CancellationToken ct = default);

    /// <summary>Lists active recurring schedules owned by the user.</summary>
    Task<IReadOnlyList<ScheduleSummary>> ListActiveSchedulesAsync(Guid userId, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<ScheduleSummary>>([]);

    /// <summary>Lists pending recurring occurrences due on or before the supplied business date.</summary>
    Task<IReadOnlyList<OccurrenceSummary>> ListPendingOccurrencesDueUntilAsync(Guid userId, DateOnly until, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<OccurrenceSummary>>([]);
}
