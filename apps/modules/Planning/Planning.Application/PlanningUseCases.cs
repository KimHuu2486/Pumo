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

    /// <summary>Opens the current planned period and grants available funds in priority order atomically.</summary>
    public Task<PeriodSummary?> ProcessAsync(Guid owner, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync<PeriodSummary?>(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, 0, token);
            var today = Today;
            var plan = await planning.GetPlanAsync(owner, today, token);
            if (plan is null)
            {
                return null;
            }

            var periods = await planning.ListPeriodsAsync(owner, token);
            var current = periods.FirstOrDefault(x => x.StartOn <= today && today < x.EndOnExclusive);
            if (current is not null)
            {
                return current;
            }

            var start = plan.EffectiveFrom;
            var previous = periods.FirstOrDefault(x => x.EndOnExclusive <= today);
            var cadence = plan.Cadence;
            var offset = cadence == "week"
                ? (today.DayNumber - start.DayNumber) / 7
                : (today.Year - start.Year) * 12 + today.Month - start.Month;
            if (cadence == "month" && start.AddMonths(offset) > today)
            {
                offset--;
            }

            var periodStart = cadence == "week" ? start.AddDays(offset * 7) : start.AddMonths(offset);
            if (previous is not null && previous.EndOnExclusive > periodStart)
            {
                periodStart = previous.EndOnExclusive;
            }

            var end = cadence == "week" ? start.AddDays((offset + 1) * 7) : start.AddMonths(offset + 1);
            var upcomingPlan = await planning.GetPlanAsync(owner, null, token);
            if (upcomingPlan is not null && today < upcomingPlan.EffectiveFrom && upcomingPlan.EffectiveFrom < end)
            {
                end = upcomingPlan.EffectiveFrom;
            }

            var nextManualPeriod = periods.Where(x => x.StartOn > today).OrderBy(x => x.StartOn).FirstOrDefault();
            if (nextManualPeriod is not null && nextManualPeriod.StartOn < end)
            {
                end = nextManualPeriod.StartOn;
            }

            var period = await planning.CreatePeriodAsync(owner, periodStart, end, token);
            var balance = await ledgerQueries.GetConfirmedBalanceAsync(owner, token);
            var spent = await ledgerQueries.GetPurposeSpendingAsync(owner, periodStart, end, token);

            foreach (var rule in plan.Items.Where(x => x.Auto).OrderBy(x => x.Priority))
            {
                var planned = rule.Amount;
                if (rule.TargetType == "purpose")
                {
                    if (!await ledgerQueries.IsPurposeActiveAsync(owner, rule.TargetId, token))
                    {
                        continue;
                    }
                }
                else
                {
                    var goal = await goals.FindActiveSummaryAsync(owner, rule.TargetId, token);
                    if (goal is null)
                    {
                        continue;
                    }

                    var remainingNeed = (Int128)goal.TargetVnd - goal.SpentVnd - goal.SavedVnd;
                    planned = remainingNeed <= 0 ? 0L : (long)Int128.Min(planned, remainingNeed);
                }

                var budget = await planning.SummarizeAsync(period, balance, await goals.ReservedAsync(owner, token), spent, token);
                var granted = Math.Min(planned, budget.AvailableVnd);
                var requestId = Guid.NewGuid();
                if (granted > 0 && rule.TargetType == "purpose")
                {
                    await planning.ChangeAllocationAsync(budget, requestId, null, rule.TargetId, granted, token);
                }

                if (granted > 0 && rule.TargetType == "goal")
                {
                    await goals.ChangeSavingsAsync(owner, rule.TargetId, requestId, granted, budget.AvailableVnd, token);
                }

                await planning.RecordAutomaticGrantAsync(period.Id, requestId, rule, planned, granted, token);
            }

            var grants = await planning.AutomaticHistoryAsync(owner, period.Id, token);
            var missing = grants.Sum(x => x.PlannedVnd - x.GrantedVnd);
            await notifications.PublishAsync(new NotificationRequest(
                owner,
                NotificationKinds.AllocationShortfall,
                $"allocation:{period.Id}",
                "Phân bổ đầu kỳ thiếu tiền",
                $"Kỳ này còn thiếu {missing:N0} đ so với kế hoạch.",
                "budget-period",
                period.Id,
                missing > 0), token);

            events.Publish(new FinancialStateChangedEvent(owner));
            return period;
        }, ct: ct);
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
    /// <summary>Validates active plan targets and saves the plan within the owner transaction.</summary>
    public Task<BudgetPlan> SavePlanAsync(Guid ownerId, BudgetPlan plan, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            foreach (var item in plan.Items)
            {
                var eligible = item.TargetType == "purpose"
                    ? await ledgerQueries.IsPurposeActiveAsync(ownerId, item.TargetId, token)
                    : await goals.IsGoalActiveAsync(ownerId, item.TargetId, token);
                if (!eligible)
                {
                    throw new PlanningRuleException("Chọn ví mục đích hoặc mục tiêu đang hoạt động.");
                }
            }

            await planning.SavePlanAsync(ownerId, plan, processor.Today, token);
            events.Publish(new FinancialStateChangedEvent(ownerId));
            return plan;
        }, ct: ct);

    /// <summary>Processes the current planned period or creates the requested period atomically.</summary>
    public async Task<PeriodSummary> CreatePeriodAsync(Guid ownerId, DateOnly startOn, string cycle, CancellationToken ct = default)
    {
        var end = PlanningService.PeriodEnd(startOn, cycle);
        if (startOn <= processor.Today && processor.Today < end &&
            await processor.ProcessAsync(ownerId, ct) is { } current)
        {
            return current;
        }

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            var created = await planning.CreatePeriodAsync(ownerId, startOn, cycle, token);
            events.Publish(new FinancialStateChangedEvent(ownerId));
            return created;
        }, ct: ct);
    }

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

    /// <summary>Updates goal details while holding the owner lock.</summary>
    public Task<GoalSummary> UpdateGoalAsync(
        Guid ownerId,
        Guid goalId,
        string? name,
        long? targetVnd,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            return await goals.UpdateAsync(ownerId, goalId, name, targetVnd, token, color, icon);
        }, ct: ct);

    /// <summary>Changes goal savings using funds available after current budget reservations.</summary>
    public Task<GoalSummary> ChangeGoalSavingsAsync(
        Guid ownerId,
        Guid goalId,
        Guid requestId,
        long amountVnd,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            var today = BusinessCalendar.Today(clock);
            var periods = await planning.ListPeriodsAsync(ownerId, token);
            var activePeriod = periods.SingleOrDefault(period => period.StartOn <= today && today < period.EndOnExclusive);

            long availableVnd;
            if (activePeriod is null)
            {
                var confirmedBalanceVnd = await ledgerQueries.GetConfirmedBalanceAsync(ownerId, token);
                var reservedVnd = await goals.ReservedAsync(ownerId, token);
                availableVnd = Math.Max(0, confirmedBalanceVnd - reservedVnd);
            }
            else
            {
                var budget = await SummarizePeriodAsync(ownerId, activePeriod.Id, token);
                availableVnd = budget.AvailableVnd;
            }

            return await goals.ChangeSavingsAsync(ownerId, goalId, requestId, amountVnd, availableVnd, token);
        }, ct: ct);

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

    /// <summary>Closes a goal and releases its remaining savings atomically.</summary>
    public Task<GoalSummary> CloseGoalAsync(Guid ownerId, Guid goalId, bool completed, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            return await goals.CloseAsync(ownerId, goalId, completed, token);
        }, ct: ct);

    /// <summary>Assigns a linked ledger expense to a goal and records its savings split atomically.</summary>
    public Task<GoalExpenseSummary> AssignLinkedExpenseAsync(Guid ownerId, Guid goalId, Guid entryId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            var entry = await ledgerCommands.AssignGoalInTransactionAsync(ownerId, entryId, goalId, token);
            return await goals.ApplyGoalExpenseInTransactionAsync(ownerId, goalId, entry.Id, entry.AmountVnd, token);
        }, ct: ct);

    /// <summary>Updates a manual goal expense and its ledger entry within one transaction.</summary>
    public Task<GoalExpenseSummary> UpdateGoalExpenseAsync(
        Guid ownerId,
        Guid goalId,
        Guid entryId,
        long amountVnd,
        CancellationToken ct = default,
        Guid? sourceWalletId = null,
        DateTimeOffset? occurredAt = null,
        string? note = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            await ledgerCommands.AdjustManualGoalExpenseInTransactionAsync(
                ownerId, entryId, goalId, amountVnd, remove: false, token, sourceWalletId, occurredAt, note);
            return await goals.AdjustExpenseAsync(ownerId, goalId, entryId, amountVnd, token);
        }, ct: ct);

    /// <summary>Removes a manual goal expense and refunds its savings within one transaction.</summary>
    public Task RemoveGoalExpenseAsync(Guid ownerId, Guid goalId, Guid entryId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(ownerId, 0, token);
            await ledgerCommands.AdjustManualGoalExpenseInTransactionAsync(ownerId, entryId, goalId, 0, remove: true, token);
            await goals.AdjustExpenseAsync(ownerId, goalId, entryId, 0, token);
        }, ct: ct);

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
    /// <summary>Resolves unclassified notifications and publishes current budget threshold and shortfall notifications.</summary>
    public async Task HandleAsync(FinancialStateChangedEvent integrationEvent, CancellationToken ct = default)
    {
        var userId = integrationEvent.UserId;
        if (await ledgerQueries.CountUnclassifiedEntriesAsync(userId, ct) == 0)
        {
            await notifications.ResolveAsync(userId, "unclassified", userId, ct);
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

                await notifications.PublishAsync(new NotificationRequest(
                    userId,
                    NotificationKinds.BudgetNear,
                    $"budget:{period.Id}:{item.PurposeId}:near",
                    "Ngân sách gần hết",
                    $"{name}: đã dùng {item.SpentVnd:N0} đ / {item.AllocatedVnd:N0} đ.",
                    "purpose",
                    item.PurposeId,
                    near), ct);

                await notifications.PublishAsync(new NotificationRequest(
                    userId,
                    NotificationKinds.BudgetExceeded,
                    $"budget:{period.Id}:{item.PurposeId}:exceeded",
                    "Ngân sách đã hết hoặc vượt hạn mức",
                    $"{name}: đã dùng {item.SpentVnd:N0} đ / {item.AllocatedVnd:N0} đ.",
                    "purpose",
                    item.PurposeId,
                    exceeded), ct);
            }

            await notifications.PublishAsync(new NotificationRequest(
                userId,
                NotificationKinds.FundsShortfall,
                $"funds:{period.Id}",
                "Số dư không đủ bảo đảm tiền đã dành",
                $"Kế hoạch hiện tại thiếu {budget.ShortfallVnd:N0} đ. Mở Ngân sách để điều chỉnh.",
                "budget-period",
                period.Id,
                budget.ShortfallVnd > 0), ct);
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
    /// <summary>Reclaims unspent allocations from a paused purpose wallet in the current period.</summary>
    public async Task HandleAsync(PurposeWalletPausedEvent integrationEvent, CancellationToken ct = default)
    {
        var userId = integrationEvent.UserId;
        var today = BusinessCalendar.Today(clock);
        var periods = await planning.ListPeriodsAsync(userId, ct);
        var openPeriod = periods.FirstOrDefault(x => x.StartOn <= today && today < x.EndOnExclusive);
        if (openPeriod is null)
        {
            return;
        }

        var balance = await ledgerQueries.GetConfirmedBalanceAsync(userId, ct);
        var spending = await ledgerQueries.GetPurposeSpendingAsync(userId, openPeriod.StartOn, openPeriod.EndOnExclusive, ct);
        var reserved = await goals.ReservedAsync(userId, ct);
        var budget = await planning.SummarizeAsync(openPeriod, balance, reserved, spending, ct);
        var remaining = budget.Lines.SingleOrDefault(x => x.PurposeId == integrationEvent.PurposeId)?.RemainingVnd ?? 0;
        if (remaining <= 0)
        {
            return;
        }

        await planning.ChangeAllocationAsync(
            budget,
            Guid.NewGuid(),
            from: integrationEvent.PurposeId,
            to: null,
            amount: remaining,
            ct);
    }
}

/// <summary>Rebalances budget and goal reservations when source wallet funds are archived.</summary>
public sealed class RebalanceOnSourceArchive(PlanningService planning, GoalService goals,
    ILedgerQueryFacade ledger, TimeProvider clock) : IIntegrationEventHandler<SourceWalletArchivedEvent>
{
    /// <summary>Releases reservations in plan priority order when archived funds leave the confirmed balance.</summary>
    public async Task HandleAsync(SourceWalletArchivedEvent change, CancellationToken ct = default)
    {
        if (!change.RemovedBalance) return;
        var owner = change.UserId;
        var today = BusinessCalendar.Today(clock);
        var period = (await planning.ListPeriodsAsync(owner, ct)).FirstOrDefault(p => p.StartOn <= today && today < p.EndOnExclusive);
        var balance = await ledger.GetConfirmedBalanceAsync(owner, ct);
        var saved = await goals.ListAsync(owner, ct);
        BudgetSummary? budget = null;
        if (period is not null)
        {
            var spent = await ledger.GetPurposeSpendingAsync(owner, period.StartOn, period.EndOnExclusive, ct);
            budget = await planning.SummarizeAsync(period, balance, saved.Sum(x => x.SavedVnd), spent, ct);
        }

        var plan = await planning.GetPlanAsync(owner, today, ct);
        var priorities = plan?.Items.ToDictionary(x => x.TargetId, x => x.Priority) ?? [];
        var reservations = saved.Where(x => x.SavedVnd > 0).Select(x => (x.Id, Amount: x.SavedVnd, Goal: true))
            .Concat((budget?.Lines ?? []).Where(x => x.RemainingVnd > 0).Select(x => (Id: x.PurposeId, Amount: x.RemainingVnd, Goal: false)))
            .OrderBy(x => priorities.GetValueOrDefault(x.Id, int.MaxValue)).ThenBy(x => x.Id);
        foreach (var item in reservations)
        {
            var keep = Math.Min(item.Amount, Math.Max(0, balance));
            balance -= keep;
            if (keep == item.Amount) continue;
            if (item.Goal)
                await goals.ChangeSavingsAsync(owner, item.Id, Guid.NewGuid(), keep - item.Amount, 0, ct);
            else
                await planning.ChangeAllocationAsync(budget!, Guid.NewGuid(), item.Id, null, item.Amount - keep, ct);
        }
    }
}
