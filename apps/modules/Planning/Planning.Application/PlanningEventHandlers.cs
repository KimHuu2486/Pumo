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
        var openPeriods = await planning.ListOpenPeriodsAsync(userId, today, ct);
        if (openPeriods.Count == 0)
        {
            return;
        }

        var reserved = await goals.ReservedAsync(userId, ct);
        var requests = new List<NotificationRequest>();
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
        var reservations = saved.Where(x => x.SavedVnd > 0).Select(x => (x.Id, Amount: x.SavedVnd, Goal: true))
            .Concat((budget?.Lines ?? []).Where(x => x.RemainingVnd > 0).Select(x => (Id: x.PurposeId, Amount: x.RemainingVnd, Goal: false)))
            .OrderBy(x => priorities.GetValueOrDefault(x.Id, int.MaxValue)).ThenBy(x => x.Id);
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
