// Purpose: Implement Planning application services, cross-module workflows and financial notification handlers.
using System.Data;
using System.Text.Json;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Planning;

/// <summary>Application service managing budget plans, periods and manual/automatic allocations.</summary>
public sealed class PlanningService(IPlanningStore store, TimeProvider clock, ILedgerCommandFacade ledger) : IWalletBudgetCalendar
{
    public async Task<DateTimeOffset?> CurrentPeriodEndAsync(Guid owner, CancellationToken ct)
    {
        var today = BusinessCalendar.Today(clock);
        var periods = await ListPeriodsAsync(owner, ct);
        var current = periods.FirstOrDefault(p => p.StartOn <= today && today < p.EndOnExclusive);
        var boundary = current?.EndOnExclusive ?? periods.Where(p => p.StartOn > today).Min(p => (DateOnly?)p.StartOn);
        return boundary is null ? null : new DateTimeOffset(boundary.Value.ToDateTime(TimeOnly.MinValue), BusinessCalendar.Offset).ToUniversalTime();
    }

    public async Task<BudgetPlan?> GetPlanAsync(Guid userId, DateOnly? asOf, CancellationToken ct = default)
    {
        var plan = await store.FindLatestPlanAsync(userId, asOf, ct);
        return plan is null
            ? null
            : new BudgetPlan(plan.EffectiveFrom, plan.Cadence, JsonSerializer.Deserialize<BudgetPlanRule[]>(plan.ItemsJson) ?? []);
    }

    public Task<List<Guid>> ListPlanOwnersAsync(DateOnly today, CancellationToken ct = default) =>
        store.ListPlanOwnersAsync(today, ct);

    public async Task SavePlanAsync(Guid userId, BudgetPlan plan, DateOnly today, CancellationToken ct = default)
    {
        new BudgetPlanInputValidator(today).ValidateAndThrow(plan);
        if (await store.HasOverlappingActivePeriodAsync(userId, today, plan.EffectiveFrom, ct))
        {
            throw new PlanningRuleException("Kế hoạch mới có hiệu lực từ kỳ tiếp theo.");
        }

        await store.UpsertFuturePlanVersionAsync(
            userId, today, plan.EffectiveFrom, plan.Cadence, JsonSerializer.Serialize(plan.Items), ct);
        await store.SaveChangesAsync(ct);
    }

    public async Task<List<AutomaticGrantSummary>> AutomaticHistoryAsync(Guid userId, Guid periodId, CancellationToken ct = default)
    {
        await ReadPeriodAsync(userId, periodId, ct);
        return await store.ListAutomaticGrantsAsync(periodId, ct);
    }

    public async Task RecordAutomaticGrantAsync(
        Guid periodId,
        Guid requestId,
        BudgetPlanRule rule,
        long planned,
        long granted,
        CancellationToken ct = default)
    {
        await store.AddAutomaticGrantAsync(new AutomaticGrant
        {
            Id = requestId,
            PeriodId = periodId,
            TargetId = rule.TargetId,
            TargetType = rule.TargetType,
            PlannedVnd = planned,
            GrantedVnd = granted,
            CreatedAt = clock.GetUtcNow()
        }, ct);
        await store.SaveChangesAsync(ct);
    }

    public Task<PeriodSummary> CreatePeriodAsync(Guid userId, DateOnly start, string cycle, CancellationToken ct = default) =>
        CreatePeriodAsync(userId, start, PeriodEnd(start, cycle), ct);

    public static DateOnly PeriodEnd(DateOnly start, string cycle)
    {
        new BudgetPeriodInputValidator().ValidateAndThrow(new BudgetPeriodInput(start, cycle));
        return cycle == "weekly" ? start.AddDays(7) : start.AddMonths(1);
    }

    public async Task<PeriodSummary> CreatePeriodAsync(Guid userId, DateOnly start, DateOnly end, CancellationToken ct = default)
    {
        var period = new BudgetPeriod(Guid.NewGuid(), userId, start, end);
        if (await store.HasOverlappingPeriodAsync(userId, start, end, ct))
        {
            throw new PlanningRuleException("Khoảng ngày trùng với kỳ ngân sách đã có.");
        }

        await store.AddPeriodAsync(period, ct);
        if (end > BusinessCalendar.Today(clock))
            await ledger.ResumeUnreconciledBalancesFromAsync(userId,
                new DateTimeOffset(start.ToDateTime(TimeOnly.MinValue), BusinessCalendar.Offset).ToUniversalTime(), ct);
        await store.SaveChangesAsync(ct);
        return new PeriodSummary(period.Id, start, end);
    }

    public Task<List<PeriodSummary>> ListPeriodsAsync(Guid userId, CancellationToken ct = default) =>
        store.ListPeriodsAsync(userId, ct);

    public Task<List<PeriodSummary>> ListOpenPeriodsAsync(Guid userId, DateOnly today, CancellationToken ct = default) =>
        store.ListOpenPeriodsAsync(userId, today, ct);

    public async Task<PeriodSummary> ReadPeriodAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        await store.FindPeriodAsync(userId, id, ct)
        ?? throw new PlanningRuleException("Không tìm thấy kỳ ngân sách.");

    public async Task<List<AllocationSummary>> HistoryAsync(Guid userId, Guid id, CancellationToken ct = default)
    {
        await ReadPeriodAsync(userId, id, ct);
        return await store.ListAllocationsAsync(id, ct);
    }

    /// <summary>Returns allocations and automatic grants across all periods of an owner in one batch query.</summary>
    public Task<List<PeriodAllocationsBundle>> ListPeriodBundlesAsync(Guid userId, CancellationToken ct = default) =>
        store.ListPeriodBundlesAsync(userId, ct);

    public async Task<BudgetSummary> SummarizeAsync(
        PeriodSummary period,
        long balance,
        long reserved,
        IReadOnlyDictionary<Guid, long> spent,
        CancellationToken ct = default)
    {
        var allocations = await store.SumPeriodAllocationsAsync(period.Id, ct);
        var lines = allocations.Keys.Union(spent.Keys).Order().Select(id =>
        {
            var allocated = allocations.GetValueOrDefault(id);
            var used = spent.GetValueOrDefault(id);
            return new BudgetLine(id, allocated, used, Math.Max(0, allocated - used));
        }).ToArray();

        Int128 remainingTotal = 0;
        foreach (var line in lines)
        {
            remainingTotal += line.RemainingVnd;
        }

        var difference = (Int128)balance - remainingTotal - reserved;
        var available = difference > 0 ? (long)Int128.Min(difference, long.MaxValue) : 0L;
        var shortfall = difference < 0 ? (long)Int128.Min(-difference, long.MaxValue) : 0L;
        return new BudgetSummary(
            period.Id,
            period.StartOn,
            period.EndOnExclusive,
            balance,
            available,
            shortfall,
            lines);
    }

    public async Task ChangeAllocationAsync(
        BudgetSummary budget,
        Guid requestId,
        Guid? from,
        Guid? to,
        long amount,
        CancellationToken ct = default)
    {
        new AllocationInputValidator().ValidateAndThrow(new AllocationInput(requestId, from, to, amount));
        var previous = await store.FindAllocationsByRequestAsync(budget.PeriodId, requestId, ct);
        if (previous.Count > 0)
        {
            if (previous.Count != (from.HasValue && to.HasValue ? 2 : 1) ||
                previous.Any(x => !(x.PurposeId == from && x.AmountVnd == -amount) && !(x.PurposeId == to && x.AmountVnd == amount)))
            {
                throw new PlanningRuleException("Mã yêu cầu đã được dùng với dữ liệu khác.");
            }

            return;
        }

        var today = BusinessCalendar.Today(clock);
        if (today < budget.StartOn || today >= budget.EndOnExclusive)
        {
            throw new PlanningRuleException("Chỉ được phân bổ trong kỳ đang mở.");
        }

        var available = from is Guid source
            ? budget.Lines.SingleOrDefault(x => x.PurposeId == source)?.RemainingVnd ?? 0
            : budget.AvailableVnd;

        if (amount > available)
        {
            throw new PlanningRuleException("Không đủ tiền có thể phân bổ hoặc điều chuyển.");
        }

        var now = clock.GetUtcNow();
        var entries = new List<AllocationEntry>(2);
        if (from is Guid fromId)
        {
            entries.Add(new AllocationEntry
            {
                Id = Guid.NewGuid(),
                PeriodId = budget.PeriodId,
                RequestId = requestId,
                PurposeId = fromId,
                AmountVnd = -amount,
                CreatedAt = now
            });
        }

        if (to is Guid toId)
        {
            entries.Add(new AllocationEntry
            {
                Id = Guid.NewGuid(),
                PeriodId = budget.PeriodId,
                RequestId = requestId,
                PurposeId = toId,
                AmountVnd = amount,
                CreatedAt = now
            });
        }

        await store.AddAllocationsAsync(entries, ct);
        await store.SaveChangesAsync(ct);
    }
}

/// <summary>Application service managing savings goals and implementing Planning cross-module command facade.</summary>
public sealed class GoalService(
    IPlanningStore store,
    TimeProvider clock,
    IIntegrationEventPublisher events) : IPlanningCommandFacade
{
    public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) =>
        store.IsGoalActiveAsync(userId, goalId, ct);

    public Task<GoalSummary?> FindActiveSummaryAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        store.FindActiveGoalSummaryAsync(userId, id, ct);

    public Task<List<GoalSummary>> ListAsync(Guid userId, CancellationToken ct = default) =>
        store.ListGoalsAsync(userId, ct);

    public Task<long> ReservedAsync(Guid userId, CancellationToken ct = default) =>
        store.SumReservedGoalsAsync(userId, ct);

    public async Task<GoalSummary> CreateAsync(
        Guid userId,
        string name,
        long target,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null)
    {
        new GoalInputValidator(create: true).ValidateAndThrow(new GoalInput(name, target, color, icon));
        var goal = new Goal(Guid.NewGuid(), userId, name, target, color, icon);
        await store.AddGoalAsync(goal, ct);
        await store.SaveChangesAsync(ct);
        return Describe(goal);
    }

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
        new GoalInputValidator(create: false).ValidateAndThrow(new GoalInput(name, target, color, icon));
        goal.UpdateDetails(name, target, color, icon);
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(userId));
        return Describe(goal);
    }

    public async Task<GoalSummary> ChangeSavingsAsync(
        Guid userId,
        Guid id,
        Guid requestId,
        long amount,
        long available,
        CancellationToken ct = default)
    {
        new SavingsInputValidator().ValidateAndThrow(new SavingsInput(requestId, amount));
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
        events.Publish(new FinancialStateChangedEvent(userId));
        return Describe(goal);
    }

    private async Task<Goal> FindAsync(Guid userId, Guid id, CancellationToken ct) =>
        await store.FindGoalAsync(userId, id, ct)
        ?? throw new PlanningRuleException("Không tìm thấy mục tiêu.");

    private static GoalSummary Describe(Goal goal) =>
        new(goal.Id, goal.Name, goal.TargetVnd, goal.SavedVnd, goal.SpentVnd, GoalStatusCodes.Format(goal.Status), goal.Color, goal.Icon);
}

/// <summary>Read-only Planning query facade exposing goal and current budget summaries across bounded contexts.</summary>
public sealed class PlanningQueryFacade(
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledgerQueries,
    TimeProvider clock) : IPlanningQueryFacade
{
    public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) =>
        goals.IsGoalActiveAsync(userId, goalId, ct);

    public async Task<IReadOnlyList<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct = default) =>
        await goals.ListAsync(userId, ct);

    public async Task<PlanningBudgetOverview> GetBudgetOverviewAsync(Guid userId, CancellationToken ct = default)
    {
        var today = BusinessCalendar.Today(clock);
        var periods = await planning.ListPeriodsAsync(userId, ct);
        var openPeriod = periods.FirstOrDefault(p => p.StartOn <= today && today < p.EndOnExclusive);
        var plan = await planning.GetPlanAsync(userId, today, ct);
        var goalList = await goals.ListAsync(userId, ct);
        if (openPeriod is null)
        {
            return new PlanningBudgetOverview(null, null, plan, goalList, periods);
        }

        var balance = await ledgerQueries.GetConfirmedBalanceAsync(userId, ct);
        var spending = await ledgerQueries.GetPurposeSpendingAsync(userId, openPeriod.StartOn, openPeriod.EndOnExclusive, ct);
        var reserved = goalList.Where(g => g.Status == GoalStatusCodes.Format(GoalStatus.Active)).Sum(g => g.SavedVnd);
        var budget = await planning.SummarizeAsync(openPeriod, balance, reserved, spending, ct);
        return new PlanningBudgetOverview(openPeriod, budget, plan, goalList, periods);
    }
}

/// <summary>Processes start-of-period automatic grants ordered by priority.</summary>
public sealed class BudgetPlanProcessor(
    IUnitOfWork unitOfWork,
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledgerQueries,
    TimeProvider clock,
    INotificationPublisher notifications,
    IIntegrationEventPublisher events)
{
    public DateOnly Today => BusinessCalendar.Today(clock);

    public Task<PeriodSummary?> ProcessAsync(Guid owner, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.BudgetPlanProcessor.ProcessAsync");
}

/// <summary>Application workflow orchestrating cross-module budget and savings goal commands via Contracts.</summary>
public sealed class PlanningWorkflow(
    IUnitOfWork unitOfWork,
    PlanningService planning,
    GoalService goals,
    BudgetPlanProcessor processor,
    ILedgerQueryFacade ledgerQueries,
    ILedgerCommandFacade ledgerCommands,
    TimeProvider clock,
    IIntegrationEventPublisher events)
{
    public Task<BudgetPlan> SavePlanAsync(Guid ownerId, BudgetPlan plan, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.SavePlanAsync");

    public async Task<PeriodSummary> CreatePeriodAsync(Guid ownerId, DateOnly startOn, string cycle, CancellationToken ct = default) =>
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            var created = await planning.CreatePeriodAsync(ownerId, startOn, cycle, token);
            events.Publish(new FinancialStateChangedEvent(ownerId));
            return created;
        }, ct: ct);

    public Task<BudgetSummary> ReadBudgetAsync(Guid ownerId, Guid periodId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(
            token => SummarizePeriodAsync(ownerId, periodId, token),
            IsolationLevel.RepeatableRead,
            ct);

    public Task<BudgetSummary> ChangeAllocationAsync(
        Guid ownerId,
        Guid periodId,
        Guid requestId,
        Guid? fromPurposeId,
        Guid? toPurposeId,
        long amountVnd,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            if (toPurposeId is Guid destination && !await ledgerQueries.IsPurposeActiveAsync(ownerId, destination, token))
            {
                throw new PlanningRuleException("Chọn ví mục đích đang hoạt động.");
            }

            var budget = await SummarizePeriodAsync(ownerId, periodId, token);
            await planning.ChangeAllocationAsync(budget, requestId, fromPurposeId, toPurposeId, amountVnd, token);
            events.Publish(new FinancialStateChangedEvent(ownerId));
            return await SummarizePeriodAsync(ownerId, periodId, token);
        }, ct: ct);

    public Task<GoalSummary> UpdateGoalAsync(
        Guid ownerId,
        Guid goalId,
        string? name,
        long? targetVnd,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.UpdateGoalAsync");

    public Task<GoalSummary> ChangeGoalSavingsAsync(
        Guid ownerId,
        Guid goalId,
        Guid requestId,
        long amountVnd,
        CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.ChangeGoalSavingsAsync");

    public Task<GoalExpenseSummary> RecordGoalExpenseAsync(
        Guid ownerId,
        Guid goalId,
        Guid requestId,
        Guid sourceWalletId,
        long amountVnd,
        DateTimeOffset occurredAt,
        string? note,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            var entry = await ledgerCommands.RecordManualEntryInTransactionAsync(
                new RecordManualEntryCommand(ownerId, requestId, sourceWalletId, null, true, amountVnd, occurredAt, note, goalId),
                token);
            return await goals.ApplyGoalExpenseInTransactionAsync(ownerId, goalId, entry.Id, entry.AmountVnd, token);
        }, ct: ct);

    public Task<GoalSummary> CloseGoalAsync(Guid ownerId, Guid goalId, bool completed, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.CloseGoalAsync");

    public Task<GoalExpenseSummary> AssignLinkedExpenseAsync(Guid ownerId, Guid goalId, Guid entryId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.AssignLinkedExpenseAsync");

    public Task<GoalExpenseSummary> UpdateGoalExpenseAsync(
        Guid ownerId,
        Guid goalId,
        Guid entryId,
        long amountVnd,
        CancellationToken ct = default,
        Guid? sourceWalletId = null,
        DateTimeOffset? occurredAt = null,
        string? note = null) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.UpdateGoalExpenseAsync");

    public Task RemoveGoalExpenseAsync(Guid ownerId, Guid goalId, Guid entryId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Planning.PlanningWorkflow.RemoveGoalExpenseAsync");

    private async Task<BudgetSummary> SummarizePeriodAsync(Guid userId, Guid periodId, CancellationToken ct)
    {
        var period = await planning.ReadPeriodAsync(userId, periodId, ct);
        var balance = await ledgerQueries.GetConfirmedBalanceAsync(userId, ct);
        var spending = await ledgerQueries.GetPurposeSpendingAsync(userId, period.StartOn, period.EndOnExclusive, ct);
        var reserved = await goals.ReservedAsync(userId, ct);
        return await planning.SummarizeAsync(period, balance, reserved, spending, ct);
    }
}

/// <summary>
/// Pre-commit integration event handler evaluating budget 80%/100% thresholds, funds shortfall and unclassified resolution.
/// </summary>
public sealed class FinancialNotificationEventHandler(
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledgerQueries,
    INotificationPublisher notifications,
    TimeProvider clock) : IIntegrationEventHandler<FinancialStateChangedEvent>
{
    public async Task HandleAsync(FinancialStateChangedEvent integrationEvent, CancellationToken ct = default)
    {
        var userId = integrationEvent.UserId;
        if (await ledgerQueries.CountUnclassifiedEntriesAsync(userId, ct) == 0)
        {
            await TryNotifyAsync(() => notifications.ResolveAsync(userId, "unclassified", userId, ct));
        }

        var today = BusinessCalendar.Today(clock);
        var openPeriods = await planning.ListOpenPeriodsAsync(userId, today, ct);
        if (openPeriods.Count == 0)
        {
            return;
        }

        var reserved = await goals.ReservedAsync(userId, ct);
        foreach (var period in openPeriods)
        {
            var snapshot = await ledgerQueries.GetPeriodSnapshotAsync(userId, period.StartOn, period.EndOnExclusive, ct);
            var budget = await planning.SummarizeAsync(period, snapshot.ConfirmedBalanceVnd, reserved, snapshot.PurposeSpending, ct);

            foreach (var item in budget.Lines)
            {
                var name = snapshot.PurposeNames.GetValueOrDefault(item.PurposeId, "Ví mục đích");
                var near = item.AllocatedVnd > 0 &&
                           (decimal)item.SpentVnd / item.AllocatedVnd >= 0.8m &&
                           item.SpentVnd < item.AllocatedVnd;
                var exceeded = item.SpentVnd > 0 && item.SpentVnd >= item.AllocatedVnd;

                await TryNotifyAsync(() => notifications.PublishAsync(new NotificationRequest(
                    userId,
                    NotificationKinds.BudgetNear,
                    $"budget:{period.Id}:{item.PurposeId}:near",
                    "Ngân sách gần hết",
                    $"{name}: đã dùng {item.SpentVnd:N0} đ / {item.AllocatedVnd:N0} đ.",
                    "purpose",
                    item.PurposeId,
                    near), ct));

                await TryNotifyAsync(() => notifications.PublishAsync(new NotificationRequest(
                    userId,
                    NotificationKinds.BudgetExceeded,
                    $"budget:{period.Id}:{item.PurposeId}:exceeded",
                    "Ngân sách đã hết hoặc vượt hạn mức",
                    $"{name}: đã dùng {item.SpentVnd:N0} đ / {item.AllocatedVnd:N0} đ.",
                    "purpose",
                    item.PurposeId,
                    exceeded), ct));
            }

            await TryNotifyAsync(() => notifications.PublishAsync(new NotificationRequest(
                userId,
                NotificationKinds.FundsShortfall,
                $"funds:{period.Id}",
                "Số dư không đủ bảo đảm tiền đã dành",
                $"Kế hoạch hiện tại thiếu {budget.ShortfallVnd:N0} đ. Mở Ngân sách để điều chỉnh.",
                "budget-period",
                period.Id,
                budget.ShortfallVnd > 0), ct));
        }
    }

    private static async Task TryNotifyAsync(Func<Task> action)
    {
        try
        {
            await action();
        }
        catch (NotImplementedException)
        {
            // Notifications module may still be scaffolded on main; do not abort Ledger/Pumi commits for unimplemented notification handlers.
        }
    }
}

/// <summary>
/// Pre-commit integration event handler automatically reclaiming unspent open-period budget when a purpose wallet is paused.
/// </summary>
public sealed class ReclaimAllocationOnPurposePausedHandler(
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledgerQueries,
    TimeProvider clock) : IIntegrationEventHandler<PurposeWalletPausedEvent>
{
    public Task HandleAsync(PurposeWalletPausedEvent integrationEvent, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.ReclaimAllocationOnPurposePausedHandler.HandleAsync");
}

public sealed class RebalanceOnSourceArchive(PlanningService planning, GoalService goals,
    ILedgerQueryFacade ledger, TimeProvider clock) : IIntegrationEventHandler<SourceWalletArchivedEvent>
{
    public Task HandleAsync(SourceWalletArchivedEvent change, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Planning.RebalanceOnSourceArchive.HandleAsync");
}
