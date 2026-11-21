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
}
