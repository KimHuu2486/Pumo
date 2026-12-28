// Purpose: Implement savings goal lifecycle, savings movements, goal expenses and Planning command facade.
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Shared.Validation;

namespace Pumo.Planning;

/// <summary>Application service managing savings goals and implementing Planning cross-module command facade.</summary>
public sealed class GoalService(
    IPlanningStore store,
    TimeProvider clock,
    IIntegrationEventPublisher events,
    ILedgerQueryFacade ledgerQueries) : IPlanningCommandFacade
{
    private static readonly GoalInputValidator CreateGoalValidator = new(create: true);
    private static readonly GoalInputValidator UpdateGoalValidator = new(create: false);
    private static readonly SavingsInputValidator SavingsValidator = new();

    /// <summary>Checks whether the specified goal exists and is currently active.</summary>
    public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) =>
        store.IsGoalActiveAsync(userId, goalId, ct);

    /// <summary>Lists visible savings goals owned by the user.</summary>
    public Task<List<GoalSummary>> ListAsync(Guid userId, CancellationToken ct = default) =>
        store.ListGoalsAsync(userId, ct);

    /// <summary>Computes total funds currently reserved across active savings goals.</summary>
    public Task<long> ReservedAsync(Guid userId, CancellationToken ct = default) =>
        store.SumReservedGoalsAsync(userId, ct);

    /// <summary>Computes net deposits and direct expense top-ups after the automatic grant within the period.</summary>
    internal async Task<decimal> NetSavingsAfterGrantAsync(Guid userId, PeriodSummary period, AutomaticGrantSummary grant, CancellationToken ct)
    {
        var start = Pumo.Shared.BusinessCalendar.StartOfDayUtc(period.StartOn);
        var end = Pumo.Shared.BusinessCalendar.StartOfDayUtc(period.EndOnExclusive);
        var from = grant.CreatedAt > start ? grant.CreatedAt : start;
        var deposits = await store.SumGoalMovementsAsync(grant.TargetId, from, end, grant.Id, ct);
        var expenseIds = await ledgerQueries.ListGoalExpenseEntryIdsAsync(userId, grant.TargetId, from, end, ct);
        return deposits + (expenseIds.Count == 0 ? 0 : await store.SumGoalExpenseTopupsAsync(grant.TargetId, expenseIds, ct));
    }

    /// <summary>Creates a new savings goal after validating its name, target amount and appearance.</summary>
    public async Task<GoalSummary> CreateAsync(
        Guid userId,
        string name,
        long target,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null)
    {
        CreateGoalValidator.ValidateAndThrow(new GoalInput(name, target, color, icon));
        var goal = new Goal(Guid.NewGuid(), userId, name, target, color, icon);
        await store.AddGoalAsync(goal, ct);
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(userId));
        return Describe(goal);
    }

    /// <summary>Updates details of an existing savings goal.</summary>
    public async Task<GoalSummary> UpdateAsync(
        Guid userId,
        Guid id,
        string? name,
        long? target,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null)
    {
        var goal = await FindAsync(userId, id, ct);
        UpdateGoalValidator.ValidateAndThrow(new GoalInput(name, target, color, icon));
        goal.UpdateDetails(name, target, color, icon);
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(userId));
        return Describe(goal);
    }

    /// <summary>Deposits or withdraws savings on a goal with request idempotency.</summary>
    public async Task<GoalSummary> ChangeSavingsAsync(
        Guid userId,
        Guid id,
        Guid requestId,
        long amount,
        long available,
        CancellationToken ct = default)
    {
        SavingsValidator.ValidateAndThrow(new SavingsInput(requestId, amount));
        var goal = await FindAsync(userId, id, ct);
        var previous = await store.FindGoalMovementByRequestAsync(id, requestId, ct);
        if (previous is not null)
        {
            if (previous.AmountVnd != amount)
            {
                throw new PlanningRuleException("Mã yêu cầu đã được dùng với dữ liệu khác.");
            }

            return Describe(goal);
        }

        if (amount > available)
        {
            throw new PlanningRuleException("Số tiền có thể dùng không đủ.");
        }

        goal.ChangeSavings(amount);
        await store.AddGoalMovementAsync(new GoalMovement
        {
            Id = Guid.NewGuid(),
            GoalId = id,
            RequestId = requestId,
            AmountVnd = amount,
            CreatedAt = clock.GetUtcNow()
        }, ct);
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(userId));
        return Describe(goal);
    }

    /// <summary>Applies an idempotent goal expense split inside the active cross-module transaction.</summary>
    public async Task<GoalExpenseSummary> ApplyGoalExpenseInTransactionAsync(
        Guid userId,
        Guid goalId,
        Guid transactionId,
        long amountVnd,
        CancellationToken ct = default)
    {
        var goal = await FindAsync(userId, goalId, ct);
        var existing = await store.FindGoalExpenseByTransactionAsync(transactionId, ct);
        if (existing is not null)
        {
            if (existing.GoalId != goalId || existing.AmountVnd != amountVnd)
            {
                throw new PlanningRuleException("Giao dịch đã gắn với dữ liệu mục tiêu khác.");
            }

            return new GoalExpenseSummary(transactionId, goalId, existing.FromSavedVnd, existing.TopupVnd);
        }

        InputRules.PositiveAmount.ValidateAndThrow(amountVnd);
        var expense = goal.RecordExpense(transactionId, amountVnd);
        await store.AddGoalExpenseAsync(expense, ct);
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(userId));
        return new GoalExpenseSummary(transactionId, goalId, expense.FromSavedVnd, expense.TopupVnd);
    }

    /// <summary>Adjusts or refunds a previously recorded goal expense.</summary>
    public async Task<GoalExpenseSummary> AdjustExpenseAsync(
        Guid userId,
        Guid id,
        Guid transactionId,
        long amount,
        CancellationToken ct = default)
    {
        var goal = await FindAsync(userId, id, ct);
        var expense = await store.FindGoalExpenseAsync(id, transactionId, ct)
            ?? throw new PlanningRuleException("Không tìm thấy khoản chi mục tiêu.");
        goal.AdjustExpense(expense, amount);
        if (amount == 0)
        {
            await store.RemoveGoalExpenseAsync(expense, ct);
        }

        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(userId));
        return new GoalExpenseSummary(transactionId, id, expense.FromSavedVnd, expense.TopupVnd);
    }

    /// <summary>Closes a savings goal as completed or cancelled and releases remaining saved funds.</summary>
    public async Task<GoalSummary> CloseAsync(Guid userId, Guid id, bool completed, CancellationToken ct = default)
    {
        var goal = await FindAsync(userId, id, ct);
        var released = goal.Close(completed);
        if (released is null)
        {
            return Describe(goal);
        }

        if (released.Value > 0)
        {
            await store.AddGoalMovementAsync(new GoalMovement
            {
                Id = Guid.NewGuid(),
                GoalId = id,
                RequestId = Guid.NewGuid(),
                AmountVnd = -released.Value,
                CreatedAt = clock.GetUtcNow()
            }, ct);
        }

        await store.SaveChangesAsync(ct);
        events.Publish(new GoalClosedEvent(userId, id));
        events.Publish(new FinancialStateChangedEvent(userId));
        return Describe(goal);
    }

    /// <summary>Hides a cancelled goal and invalidates financial views on the first deletion.</summary>
    public async Task DeleteAsync(Guid userId, Guid id, CancellationToken ct = default)
    {
        var goal = await FindAsync(userId, id, ct, includeDeleted: true);
        if (goal.DeletedAt is not null)
        {
            return;
        }

        goal.Delete(clock.GetUtcNow());
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(userId));
    }

    internal async Task StageAutomaticSavingsAsync(
        Guid userId,
        Guid goalId,
        Guid requestId,
        long amount,
        CancellationToken ct)
    {
        var goal = await FindAsync(userId, goalId, ct);
        goal.ChangeSavings(amount);
        await store.AddGoalMovementAsync(new GoalMovement
        {
            Id = Guid.NewGuid(),
            GoalId = goalId,
            RequestId = requestId,
            AmountVnd = amount,
            CreatedAt = clock.GetUtcNow()
        }, ct);
    }

    private async Task<Goal> FindAsync(Guid userId, Guid id, CancellationToken ct, bool includeDeleted = false)
    {
        var goal = await store.FindGoalAsync(userId, id, ct);
        return goal is not null && (includeDeleted || goal.DeletedAt is null)
            ? goal
            : throw new PlanningRuleException("Không tìm thấy mục tiêu.");
    }

    private static GoalSummary Describe(Goal goal) =>
        new(goal.Id, goal.Name, goal.TargetVnd, goal.SavedVnd, goal.SpentVnd, GoalStatusCodes.Format(goal.Status), goal.Color, goal.Icon);
}
