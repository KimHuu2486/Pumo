// Purpose: Define public DTOs and cross-module facades exposed by the Planning bounded context.
namespace Pumo.Planning;

/// <summary>Budget usage summary for a single purpose wallet within a period.</summary>
public sealed record BudgetLine(Guid PurposeId, long AllocatedVnd, long SpentVnd, long RemainingVnd);

/// <summary>Complete budget summary for a period including unallocated funds and shortfall.</summary>
public sealed record BudgetSummary(
    Guid PeriodId,
    DateOnly StartOn,
    DateOnly EndOnExclusive,
    long ConfirmedBalanceVnd,
    long AvailableVnd,
    long ShortfallVnd,
    IReadOnlyList<BudgetLine> Lines);

/// <summary>Public projection of a budget period range.</summary>
public sealed record PeriodSummary(Guid Id, DateOnly StartOn, DateOnly EndOnExclusive);

/// <summary>Public projection of a manual or automatic allocation ledger entry.</summary>
public sealed record AllocationSummary(Guid RequestId, Guid PurposeId, long AmountVnd, DateTimeOffset CreatedAt);

/// <summary>Public projection of an automatic start-of-period grant execution.</summary>
public sealed record AutomaticGrantSummary(
    Guid Id,
    Guid TargetId,
    string TargetType,
    long PlannedVnd,
    long GrantedVnd,
    DateTimeOffset CreatedAt);

/// <summary>Bundled allocations and automatic grants per period to avoid N+1 client roundtrips.</summary>
public sealed record PeriodAllocationsBundle(
    Guid PeriodId,
    IReadOnlyList<AllocationSummary> Allocations,
    IReadOnlyList<AutomaticGrantSummary> AutomaticGrants);

/// <summary>Rule item inside a recurring budget plan version.</summary>
public sealed record BudgetPlanRule(Guid TargetId, string TargetType, long Amount, int Priority, bool Auto);

/// <summary>Versioned recurring budget plan configuration.</summary>
public sealed record BudgetPlan(DateOnly EffectiveFrom, string Cadence, IReadOnlyList<BudgetPlanRule> Items);

/// <summary>Public projection of a savings goal.</summary>
public sealed record GoalSummary(
    Guid Id,
    string Name,
    long TargetVnd,
    long SavedVnd,
    long SpentVnd,
    string Status,
    string Color = "#00583B",
    string Icon = "target");

/// <summary>Public projection of an expense split funded by a savings goal.</summary>
public sealed record GoalExpenseSummary(Guid TransactionId, Guid GoalId, long FromSavedVnd, long TopupVnd);

/// <summary>Snapshot of the caller's active budget period, plan, and savings goals for assistant queries.</summary>
public sealed record PlanningBudgetOverview(
    PeriodSummary? OpenPeriod,
    BudgetSummary? Budget,
    BudgetPlan? Plan,
    IReadOnlyList<GoalSummary> Goals,
    IReadOnlyList<PeriodSummary>? Periods = null,
    BudgetPlan? LatestPlan = null);

/// <summary>Read-only facade exposing Planning state to other bounded contexts.</summary>
public interface IPlanningQueryFacade
{
    Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default);
    Task<IReadOnlyList<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct = default);
    Task<PlanningBudgetOverview> GetBudgetOverviewAsync(Guid userId, CancellationToken ct = default);
    /// <summary>Lists owners with a budget period that has started and ends after the given date.</summary>
    Task<IReadOnlyList<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct = default);
}

/// <summary>
/// Published when a savings goal is completed or cancelled (BUG-09, #118) so other modules, such as Recurring,
/// can drop references that required the goal to stay active (U403 3d, U404 4b).
/// </summary>
public sealed record GoalClosedEvent(Guid UserId, Guid GoalId) : Pumo.BuildingBlocks.IIntegrationEvent;

/// <summary>Write facade exposing goal expense recording to cross-module workflows.</summary>
public interface IPlanningCommandFacade
{
    Task<GoalExpenseSummary> ApplyGoalExpenseInTransactionAsync(
        Guid userId,
        Guid goalId,
        Guid transactionId,
        long amountVnd,
        CancellationToken ct = default);
}
