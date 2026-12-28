// Purpose: Implement budget plan versioning, budget period lifecycle and allocation use cases.
using System.Text.Json;
using FluentValidation;
using Pumo.Ledger;
using Pumo.Shared;

namespace Pumo.Planning;

/// <summary>Application service managing budget plans, periods and manual/automatic allocations.</summary>
public sealed class PlanningService(IPlanningStore store, TimeProvider clock, ILedgerCommandFacade ledger) : IWalletBudgetCalendar
{
    private static readonly BudgetPlanInputValidator PlanValidator = new();
    private static readonly BudgetPeriodInputValidator PeriodValidator = new();
    private static readonly AllocationInputValidator AllocationValidator = new();

    /// <summary>Returns the end UTC boundary of the owner's current or next budget period.</summary>
    public async Task<DateTimeOffset?> CurrentPeriodEndAsync(Guid owner, CancellationToken ct)
    {
        var today = BusinessCalendar.Today(clock);
        var periods = await ListPeriodsAsync(owner, ct);
        var current = periods.FirstOrDefault(p => p.StartOn <= today && today < p.EndOnExclusive);
        var boundary = current?.EndOnExclusive ?? periods.Where(p => p.StartOn > today).Min(p => (DateOnly?)p.StartOn);
        return boundary is null ? null : BusinessCalendar.StartOfDayUtc(boundary.Value);
    }

    /// <summary>Reads the latest budget plan version effective on or before the specified date.</summary>
    public async Task<BudgetPlan?> GetPlanAsync(Guid userId, DateOnly? asOf, CancellationToken ct = default)
    {
        var plan = await store.FindLatestPlanAsync(userId, asOf, ct);
        return plan is null
            ? null
            : new BudgetPlan(plan.EffectiveFrom, plan.Cadence, JsonSerializer.Deserialize<BudgetPlanRule[]>(plan.ItemsJson) ?? []);
    }

    /// <summary>Lists users with an active budget plan needing an automatic period roll-over.</summary>
    public Task<List<Guid>> ListPlanOwnersAsync(DateOnly today, CancellationToken ct = default) =>
        store.ListPlanOwnersAsync(today, ct);

    /// <summary>Lists users with a started budget period that ends after the given date.</summary>
    public Task<List<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct = default) =>
        store.ListPeriodOwnersAsync(today, endsAfter, ct);

    /// <summary>Validates a budget plan input against schema and date rules before persisting or checking targets.</summary>
    internal static void ValidatePlan(BudgetPlan? plan, DateOnly today)
    {
        if (plan is null)
        {
            throw new ValidationException([new FluentValidation.Results.ValidationFailure("plan", "Dữ liệu kế hoạch ngân sách không hợp lệ.")]);
        }

        var context = new ValidationContext<BudgetPlan>(plan);
        context.RootContextData[BudgetPlanInputValidator.TodayContextKey] = today;
        var validation = PlanValidator.Validate(context);
        if (!validation.IsValid)
        {
            throw new ValidationException(validation.Errors);
        }
    }

    /// <summary>Validates and upserts a future budget plan version.</summary>
    public async Task SavePlanAsync(Guid userId, BudgetPlan plan, DateOnly today, CancellationToken ct = default)
    {
        ValidatePlan(plan, today);
        if (await store.HasOverlappingActivePeriodAsync(userId, today, plan.EffectiveFrom, ct))
        {
            throw new PlanningRuleException("Kế hoạch mới có hiệu lực từ kỳ tiếp theo.");
        }

        await store.UpsertFuturePlanVersionAsync(
            userId, today, plan.EffectiveFrom, plan.Cadence, JsonSerializer.Serialize(plan.Items), ct);
        await store.SaveChangesAsync(ct);
    }

    /// <summary>Returns automatic grant history recorded for an owner's budget period.</summary>
    public async Task<List<AutomaticGrantSummary>> AutomaticHistoryAsync(Guid userId, Guid periodId, CancellationToken ct = default)
    {
        await ReadPeriodAsync(userId, periodId, ct);
        return await store.ListAutomaticGrantsAsync(periodId, ct);
    }

    /// <summary>Creates a budget period from a start date and weekly/monthly cycle.</summary>
    public Task<PeriodSummary> CreatePeriodAsync(Guid userId, DateOnly start, string cycle, CancellationToken ct = default) =>
        CreatePeriodAsync(userId, start, PeriodEnd(start, cycle), ct);

    /// <summary>Calculates the exclusive end date for a validated budget cycle.</summary>
    public static DateOnly PeriodEnd(DateOnly start, string cycle)
    {
        PeriodValidator.ValidateAndThrow(new BudgetPeriodInput(start, cycle));
        return cycle == "weekly" ? start.AddDays(7) : start.AddMonths(1);
    }

    /// <summary>Creates a non-overlapping budget period and resumes excluded balances when open or upcoming.</summary>
    public async Task<PeriodSummary> CreatePeriodAsync(Guid userId, DateOnly start, DateOnly end, CancellationToken ct = default)
    {
        var period = new BudgetPeriod(Guid.NewGuid(), userId, start, end);
        if (await store.HasOverlappingPeriodAsync(userId, start, end, ct))
        {
            throw new PlanningRuleException("Khoảng ngày trùng với kỳ ngân sách đã có.");
        }

        await store.AddPeriodAsync(period, ct);
        if (end > BusinessCalendar.Today(clock))
            await ledger.ResumeUnreconciledBalancesFromAsync(userId, BusinessCalendar.StartOfDayUtc(start), ct);
        await store.SaveChangesAsync(ct);
        return new PeriodSummary(period.Id, start, end);
    }

    /// <summary>Lists all budget periods owned by the user.</summary>
    public Task<List<PeriodSummary>> ListPeriodsAsync(Guid userId, CancellationToken ct = default) =>
        store.ListPeriodsAsync(userId, ct);

    /// <summary>Lists budget periods currently open on the given business date.</summary>
    public Task<List<PeriodSummary>> ListOpenPeriodsAsync(Guid userId, DateOnly today, CancellationToken ct = default) =>
        store.ListOpenPeriodsAsync(userId, today, ct);

    /// <summary>Reads a single budget period owned by the user.</summary>
    public async Task<PeriodSummary> ReadPeriodAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        await store.FindPeriodAsync(userId, id, ct)
        ?? throw new PlanningRuleException("Không tìm thấy kỳ ngân sách.");

    /// <summary>Lists allocated purposes for periods already selected from the owner's period list.</summary>
    internal Task<List<(Guid PeriodId, Guid PurposeId)>> ListAllocationPurposeIdsByPeriodsAsync(
        IReadOnlyCollection<Guid> periodIds, CancellationToken ct) =>
        store.ListAllocationPurposeIdsByPeriodsAsync(periodIds, ct);

    /// <summary>Returns allocation history entries for a budget period.</summary>
    public async Task<List<AllocationSummary>> HistoryAsync(Guid userId, Guid id, CancellationToken ct = default)
    {
        await ReadPeriodAsync(userId, id, ct);
        return await store.ListAllocationsAsync(id, ct);
    }

    /// <summary>Returns allocations and automatic grants across all periods of an owner in one batch query.</summary>
    public Task<List<PeriodAllocationsBundle>> ListPeriodBundlesAsync(Guid userId, CancellationToken ct = default) =>
        store.ListPeriodBundlesAsync(userId, ct);

    /// <summary>Computes per-purpose allocations, spending, remaining funds, available balance and shortfall.</summary>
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

    /// <summary>Records an idempotent manual allocation, reclaim or purpose-to-purpose reallocation in an open period.</summary>
    public async Task ChangeAllocationAsync(
        BudgetSummary budget,
        Guid requestId,
        Guid? from,
        Guid? to,
        long amount,
        CancellationToken ct = default)
    {
        AllocationValidator.ValidateAndThrow(new AllocationInput(requestId, from, to, amount));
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

    internal Task StageAutomaticAllocationAsync(Guid periodId, Guid requestId, Guid purposeId, long amount, CancellationToken ct) =>
        store.AddAllocationsAsync(
            [
                new AllocationEntry
                {
                    Id = Guid.NewGuid(),
                    PeriodId = periodId,
                    RequestId = requestId,
                    PurposeId = purposeId,
                    AmountVnd = amount,
                    CreatedAt = clock.GetUtcNow()
                }
            ],
            ct);

    internal Task StageAutomaticGrantAsync(
        Guid periodId,
        Guid requestId,
        BudgetPlanRule rule,
        long planned,
        long granted,
        CancellationToken ct) =>
        store.AddAutomaticGrantAsync(
            new AutomaticGrant
            {
                Id = requestId,
                PeriodId = periodId,
                TargetId = rule.TargetId,
                TargetType = rule.TargetType,
                PlannedVnd = planned,
                GrantedVnd = granted,
                CreatedAt = clock.GetUtcNow()
            },
            ct);

    internal Task SaveChangesAsync(CancellationToken ct) => store.SaveChangesAsync(ct);
}
