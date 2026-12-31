// Purpose: Handle pre-commit Planning integration events for budget threshold alerts, purpose pause reclaim and source archive rebalance.
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Planning;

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
        var requests = new List<NotificationRequest>();
        var allPurposes = await ledgerQueries.ListPurposeWalletsAsync(userId, ct);
        var allPurposeIds = allPurposes.Select(p => p.Id).ToArray();
        await ResolveClosedPeriodNoticesAsync(userId, today, allPurposeIds, requests, ct);
        var openPeriods = await planning.ListOpenPeriodsAsync(userId, today, ct);
        if (openPeriods.Count == 0)
        {
            if (requests.Count > 0)
            {
                await notifications.PublishBatchAsync(userId, requests, ct);
            }

            return;
        }

        var reserved = await goals.ReservedAsync(userId, ct);
        // BUG-13 (#118): a paused purpose has its unspent budget reclaimed, so spent == allocated is expected
        // and must not raise budget threshold alerts.
        var pausedPurposes = allPurposes.Where(p => !p.IsActive).Select(p => p.Id).ToHashSet();
        foreach (var period in openPeriods)
        {
            var snapshot = await ledgerQueries.GetPeriodSnapshotAsync(userId, period.StartOn, period.EndOnExclusive, ct);
            var budget = await planning.SummarizeAsync(period, snapshot.ConfirmedBalanceVnd, reserved, snapshot.PurposeSpending, ct);
            await AddAllocationShortfallStateAsync(userId, period, budget, pausedPurposes, requests, ct);

            var seenPurposeIds = new HashSet<Guid>();
            foreach (var item in budget.Lines)
            {
                seenPurposeIds.Add(item.PurposeId);
                var name = snapshot.PurposeNames.GetValueOrDefault(item.PurposeId, "Ví mục đích");
                var paused = pausedPurposes.Contains(item.PurposeId);
                var near = !paused && item.AllocatedVnd > 0 &&
                           (decimal)item.SpentVnd / item.AllocatedVnd >= 0.8m &&
                           item.SpentVnd < item.AllocatedVnd;
                var exceeded = !paused && item.SpentVnd > 0 && item.SpentVnd >= item.AllocatedVnd;

                requests.Add(new NotificationRequest(
                    userId,
                    NotificationKinds.BudgetNear,
                    $"budget:{period.Id}:{item.PurposeId}:near",
                    "Ngân sách gần hết",
                    $"{name}: đã dùng {item.SpentVnd:N0} đ / {item.AllocatedVnd:N0} đ.",
                    "purpose",
                    item.PurposeId,
                    near));

                requests.Add(new NotificationRequest(
                    userId,
                    NotificationKinds.BudgetExceeded,
                    $"budget:{period.Id}:{item.PurposeId}:exceeded",
                    "Ngân sách đã hết hoặc vượt hạn mức",
                    $"{name}: đã dùng {item.SpentVnd:N0} đ / {item.AllocatedVnd:N0} đ.",
                    "purpose",
                    item.PurposeId,
                    exceeded));
            }

            foreach (var purposeId in allPurposeIds)
            {
                if (seenPurposeIds.Contains(purposeId)) continue;
                requests.Add(Resolved(userId, NotificationKinds.BudgetNear, $"budget:{period.Id}:{purposeId}:near", "purpose", purposeId));
                requests.Add(Resolved(userId, NotificationKinds.BudgetExceeded, $"budget:{period.Id}:{purposeId}:exceeded", "purpose", purposeId));
            }

            requests.Add(new NotificationRequest(
                userId,
                NotificationKinds.FundsShortfall,
                $"funds:{period.Id}",
                "Số dư không đủ bảo đảm tiền đã dành",
                $"Kế hoạch hiện tại thiếu {budget.ShortfallVnd:N0} đ. Mở Ngân sách để điều chỉnh.",
                "budget-period",
                period.Id,
                budget.ShortfallVnd > 0));
        }

        await notifications.PublishBatchAsync(userId, requests, ct);
    }

    /// <summary>
    /// BUG-13 (#118): keeps the start-of-period shortfall notice active only while an automatic grant that fell
    /// short is still not covered (purpose allocation below plan, or an active goal still needing money).
    /// </summary>
    private async Task AddAllocationShortfallStateAsync(
        Guid userId,
        PeriodSummary period,
        BudgetSummary budget,
        HashSet<Guid> pausedPurposes,
        List<NotificationRequest> requests,
        CancellationToken ct)
    {
        var shortGrants = (await planning.AutomaticHistoryAsync(userId, period.Id, ct))
            .Where(g => g.GrantedVnd < g.PlannedVnd)
            .ToArray();
        if (shortGrants.Length == 0)
        {
            return;
        }

        var allocated = budget.Lines.ToDictionary(l => l.PurposeId, l => l.AllocatedVnd);
        var activeGoalCode = GoalStatusCodes.Format(GoalStatus.Active);
        var goalList = (await goals.ListAsync(userId, ct)).ToDictionary(g => g.Id);
        Int128 remainingMissing = 0;
        foreach (var grant in shortGrants)
        {
            if (grant.TargetType == "purpose")
            {
                if (!pausedPurposes.Contains(grant.TargetId))
                {
                    remainingMissing += Int128.Max(0, (Int128)grant.PlannedVnd - allocated.GetValueOrDefault(grant.TargetId));
                }
                continue;
            }

            if (goalList.TryGetValue(grant.TargetId, out var goal) && goal.Status == activeGoalCode)
            {
                var remainingNeed = Int128.Max(0, (Int128)goal.TargetVnd - goal.SpentVnd - goal.SavedVnd);
                var netDeposits = await goals.NetSavingsAfterGrantAsync(userId, period, grant, ct);
                var missing = (Int128)grant.PlannedVnd - grant.GrantedVnd - (Int128)netDeposits;
                remainingMissing += Int128.Max(0, Int128.Min(Int128.Min(missing, (Int128)grant.PlannedVnd), remainingNeed));
            }
        }

        requests.Add(new NotificationRequest(
            userId,
            NotificationKinds.AllocationShortfall,
            $"allocation:{period.Id}",
            "Phân bổ đầu kỳ thiếu tiền",
            $"Kỳ này còn thiếu {remainingMissing:N0} đ so với kế hoạch.",
            "budget-period",
            period.Id,
            remainingMissing > 0));
    }

    /// <summary>BUG-13 (#118): closes funds, allocation and budget threshold notices of periods that already ended.</summary>
    private async Task ResolveClosedPeriodNoticesAsync(
        Guid userId,
        DateOnly today,
        IReadOnlyCollection<Guid> allPurposeIds,
        List<NotificationRequest> requests,
        CancellationToken ct)
    {
        var closed = (await planning.ListPeriodsAsync(userId, ct))
            .Where(p => p.EndOnExclusive <= today)
            .OrderByDescending(p => p.EndOnExclusive)
            .Take(24)
            .ToArray();
        if (closed.Length == 0) return;
        var purposes = (await planning.ListAllocationPurposeIdsByPeriodsAsync(closed.Select(p => p.Id).ToArray(), ct))
            .ToLookup(x => x.PeriodId, x => x.PurposeId);
        foreach (var period in closed)
        {
            requests.Add(Resolved(userId, NotificationKinds.FundsShortfall, $"funds:{period.Id}", "budget-period", period.Id));
            requests.Add(Resolved(userId, NotificationKinds.AllocationShortfall, $"allocation:{period.Id}", "budget-period", period.Id));
            foreach (var purposeId in purposes[period.Id].Union(allPurposeIds))
            {
                requests.Add(Resolved(userId, NotificationKinds.BudgetNear, $"budget:{period.Id}:{purposeId}:near", "purpose", purposeId));
                requests.Add(Resolved(userId, NotificationKinds.BudgetExceeded, $"budget:{period.Id}:{purposeId}:exceeded", "purpose", purposeId));
            }
        }
    }

    private static NotificationRequest Resolved(Guid userId, string kind, string key, string targetType, Guid targetId) =>
        new(userId, kind, key, "", "", targetType, targetId, false);
}

/// <summary>
/// BUG-13 (#118): returns budget left on a paused purpose wallet (for example after its spending was deleted or
/// reduced) to free funds, so a paused wallet never keeps RemainingVnd &gt; 0.
/// </summary>
public sealed class ReclaimPausedPurposeRemainderHandler(
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledgerQueries,
    TimeProvider clock) : IIntegrationEventHandler<FinancialStateChangedEvent>
{
    /// <summary>Reclaims the remaining allocation of every paused purpose wallet in the open period.</summary>
    public async Task HandleAsync(FinancialStateChangedEvent integrationEvent, CancellationToken ct = default)
    {
        var userId = integrationEvent.UserId;
        var today = BusinessCalendar.Today(clock);
        var openPeriod = (await planning.ListOpenPeriodsAsync(userId, today, ct)).FirstOrDefault();
        if (openPeriod is null)
        {
            return;
        }

        var paused = (await ledgerQueries.ListPurposeWalletsAsync(userId, ct))
            .Where(p => !p.IsActive).Select(p => p.Id).ToHashSet();
        if (paused.Count == 0)
        {
            return;
        }

        var (balance, spending, reserved, budget) = await PlanningSnapshot.SummarizePeriodAsync(
            planning, goals, ledgerQueries, userId, openPeriod, ct);
        var targets = budget.Lines
            .Where(l => paused.Contains(l.PurposeId) && l.RemainingVnd > 0)
            .Select(l => (l.PurposeId, l.RemainingVnd))
            .ToArray();
        foreach (var (purposeId, remaining) in targets)
        {
            budget = await PausedPurposeReclaimer.ReclaimAsync(
                planning, openPeriod, balance, reserved, spending, budget, purposeId, remaining, ct);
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
        var openPeriods = await planning.ListOpenPeriodsAsync(userId, today, ct);
        var openPeriod = openPeriods.FirstOrDefault();
        if (openPeriod is null)
        {
            return;
        }

        var (balance, spending, reserved, budget) = await PlanningSnapshot.SummarizePeriodAsync(
            planning, goals, ledgerQueries, userId, openPeriod, ct);
        var remaining = budget.Lines.SingleOrDefault(x => x.PurposeId == integrationEvent.PurposeId)?.RemainingVnd ?? 0;
        if (remaining <= 0)
        {
            return;
        }

        await PausedPurposeReclaimer.ReclaimAsync(
            planning, openPeriod, balance, reserved, spending, budget, integrationEvent.PurposeId, remaining, ct);
    }
}

file static class PausedPurposeReclaimer
{
    internal static async Task<BudgetSummary> ReclaimAsync(
        PlanningService planning,
        PeriodSummary openPeriod,
        long balance,
        long reserved,
        IReadOnlyDictionary<Guid, long> spending,
        BudgetSummary budget,
        Guid purposeId,
        long remaining,
        CancellationToken ct)
    {
        while (remaining > 0)
        {
            var amount = Math.Min(remaining, InputRules.MaxVnd);
            await planning.ChangeAllocationAsync(budget, Guid.NewGuid(), from: purposeId, to: null, amount, ct);
            remaining -= amount;
            if (remaining > 0)
            {
                budget = await planning.SummarizeAsync(openPeriod, balance, reserved, spending, ct);
            }
        }

        return budget;
    }
}

/// <summary>Rebalances budget and goal reservations when source wallet funds are archived.</summary>
public sealed class RebalanceOnSourceArchive(
    PlanningService planning,
    GoalService goals,
    ILedgerQueryFacade ledger,
    TimeProvider clock) : IIntegrationEventHandler<SourceWalletArchivedEvent>
{
    /// <summary>Releases reservations in plan priority order when archived funds leave the confirmed balance.</summary>
    public async Task HandleAsync(SourceWalletArchivedEvent change, CancellationToken ct = default)
    {
        if (!change.RemovedBalance) return;
        var owner = change.UserId;
        var today = BusinessCalendar.Today(clock);
        var period = (await planning.ListOpenPeriodsAsync(owner, today, ct)).FirstOrDefault();
        var balance = await ledger.GetConfirmedBalanceAsync(owner, ct);
        var saved = await goals.ListAsync(owner, ct);
        BudgetSummary? budget = null;
        if (period is not null)
        {
            var spent = await ledger.GetPurposeSpendingAsync(owner, period.StartOn, period.EndOnExclusive, ct);
            Int128 totalSaved = 0;
            foreach (var goal in saved)
            {
                totalSaved += goal.SavedVnd;
            }

            budget = await planning.SummarizeAsync(period, balance, (long)Int128.Min(totalSaved, long.MaxValue), spent, ct);
        }

        var plan = await planning.GetPlanAsync(owner, today, ct);
        var priorities = plan?.Items.ToDictionary(x => x.TargetId, x => x.Priority) ?? [];
        // BUG-19 (#118): equal priorities keep the plan's array order; only items outside the plan fall back to Id.
        var planOrder = plan?.Items.Select((x, index) => (x.TargetId, index)).ToDictionary(x => x.TargetId, x => x.index) ?? [];
        var reservations = saved.Where(x => x.SavedVnd > 0).Select(x => (x.Id, Amount: x.SavedVnd, Goal: true))
            .Concat((budget?.Lines ?? []).Where(x => x.RemainingVnd > 0).Select(x => (Id: x.PurposeId, Amount: x.RemainingVnd, Goal: false)))
            .OrderBy(x => priorities.GetValueOrDefault(x.Id, int.MaxValue))
            .ThenBy(x => planOrder.GetValueOrDefault(x.Id, int.MaxValue))
            .ThenBy(x => x.Id);
        foreach (var item in reservations)
        {
            var keep = Math.Min(item.Amount, Math.Max(0, balance));
            balance -= keep;
            if (keep == item.Amount) continue;
            var release = item.Amount - keep;
            while (release > 0)
            {
                var chunk = Math.Min(release, InputRules.MaxVnd);
                if (item.Goal)
                    await goals.ChangeSavingsAsync(owner, item.Id, Guid.NewGuid(), -chunk, 0, ct);
                else
                    await planning.ChangeAllocationAsync(budget!, Guid.NewGuid(), item.Id, null, chunk, ct);
                release -= chunk;
            }
        }
    }
}
