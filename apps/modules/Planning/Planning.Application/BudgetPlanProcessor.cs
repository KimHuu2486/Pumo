// Purpose: Process start-of-period automatic budget grants in priority order with in-memory availability tracking and batched commits.
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Shared;

namespace Pumo.Planning;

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
    /// <summary>Gets the current Vietnam business date.</summary>
    public DateOnly Today => BusinessCalendar.Today(clock);

    /// <summary>Opens the current planned period and grants available funds in priority order atomically.</summary>
    public Task<PeriodSummary?> ProcessAsync(Guid owner, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync<PeriodSummary?>(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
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
            var autoRules = plan.Items.Where(x => x.Auto).OrderBy(x => x.Priority).ToArray();
            long missing = 0;

            if (autoRules.Length > 0)
            {
                var balance = await ledgerQueries.GetConfirmedBalanceAsync(owner, token);
                var spent = await ledgerQueries.GetPurposeSpendingAsync(owner, periodStart, end, token);
                var purposeWallets = await ledgerQueries.ListPurposeWalletsAsync(owner, token);
                var activePurposeIds = purposeWallets.Where(p => p.IsActive).Select(p => p.Id).ToHashSet();
                var allGoals = await goals.ListAsync(owner, token);
                var activeGoalCode = GoalStatusCodes.Format(GoalStatus.Active);
                var activeGoals = allGoals
                    .Where(g => g.Status == activeGoalCode)
                    .ToDictionary(g => g.Id);

                Int128 currentReserved = 0;
                foreach (var activeGoal in activeGoals.Values)
                {
                    currentReserved += activeGoal.SavedVnd;
                }

                var initialReserved = (long)Int128.Min(currentReserved, long.MaxValue);
                var initialBudget = await planning.SummarizeAsync(period, balance, initialReserved, spent, token);
                var allocatedByPurpose = initialBudget.Lines.ToDictionary(line => line.PurposeId, line => line.AllocatedVnd);
                Int128 remainingTotal = 0;
                foreach (var line in initialBudget.Lines)
                {
                    remainingTotal += line.RemainingVnd;
                }

                long ComputeRemainingAvailable()
                {
                    var diff = (Int128)balance - remainingTotal - currentReserved;
                    return diff > 0 ? (long)Int128.Min(diff, long.MaxValue) : 0L;
                }

                var remainingAvailable = ComputeRemainingAvailable();
                var stagedChanges = false;
                // FR-3-01: once an item is short, every lower-priority item receives 0.
                var exhausted = false;

                foreach (var rule in autoRules)
                {
                    var planned = rule.Amount;
                    if (rule.TargetType == "purpose")
                    {
                        if (!activePurposeIds.Contains(rule.TargetId))
                        {
                            continue;
                        }
                    }
                    else
                    {
                        if (!activeGoals.TryGetValue(rule.TargetId, out var goal))
                        {
                            continue;
                        }

                        var remainingNeed = (Int128)goal.TargetVnd - goal.SpentVnd - goal.SavedVnd;
                        planned = remainingNeed <= 0 ? 0L : (long)Int128.Min(planned, remainingNeed);
                    }

                    // BUG-10 (#118): early-period spending already reduced the balance, so the part of it not yet
                    // covered by an allocation can be funded too: the cap is remainingAvailable + uncovered spending.
                    var uncoveredSpent = rule.TargetType == "purpose"
                        ? Math.Max(0L, spent.GetValueOrDefault(rule.TargetId) - allocatedByPurpose.GetValueOrDefault(rule.TargetId))
                        : 0L;
                    var fundable = (long)Int128.Min((Int128)remainingAvailable + uncoveredSpent, long.MaxValue);
                    var granted = exhausted ? 0L : Math.Min(planned, fundable);
                    if (granted < planned)
                    {
                        exhausted = true;
                    }

                    var requestId = Guid.NewGuid();
                    if (granted > 0 && rule.TargetType == "purpose")
                    {
                        await planning.StageAutomaticAllocationAsync(period.Id, requestId, rule.TargetId, granted, token);
                        var oldAllocated = allocatedByPurpose.GetValueOrDefault(rule.TargetId);
                        var used = spent.GetValueOrDefault(rule.TargetId);
                        var oldRemaining = Math.Max(0L, oldAllocated - used);
                        var newAllocated = oldAllocated + granted;
                        var newRemaining = Math.Max(0L, newAllocated - used);
                        allocatedByPurpose[rule.TargetId] = newAllocated;
                        remainingTotal += newRemaining - oldRemaining;
                        remainingAvailable = ComputeRemainingAvailable();
                    }
                    else if (granted > 0 && rule.TargetType == "goal")
                    {
                        await goals.StageAutomaticSavingsAsync(owner, rule.TargetId, requestId, granted, token);
                        currentReserved += granted;
                        remainingAvailable = ComputeRemainingAvailable();
                    }

                    await planning.StageAutomaticGrantAsync(period.Id, requestId, rule, planned, granted, token);
                    missing += planned - granted;
                    stagedChanges = true;
                }

                if (stagedChanges)
                {
                    await planning.SaveChangesAsync(token);
                }
            }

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
