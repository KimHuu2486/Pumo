// Purpose: Define Planning persistence ports and FluentValidation rules for budgets and goals.
using FluentValidation;
using Pumo.Shared.Validation;

namespace Pumo.Planning;

/// <summary>Persistence port for budget plans, periods, allocations and savings goals.</summary>
public interface IPlanningStore
{
    Task<BudgetPlanVersion?> FindLatestPlanAsync(Guid userId, DateOnly? asOf, CancellationToken ct);
    Task<List<Guid>> ListPlanOwnersAsync(DateOnly today, CancellationToken ct);
    Task<List<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct);
    Task<bool> HasOverlappingActivePeriodAsync(Guid userId, DateOnly today, DateOnly effectiveFrom, CancellationToken ct);
    Task UpsertFuturePlanVersionAsync(Guid userId, DateOnly today, DateOnly effectiveFrom, string cadence, string itemsJson, CancellationToken ct);

    Task<bool> HasOverlappingPeriodAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct);
    Task AddPeriodAsync(BudgetPeriod period, CancellationToken ct);
    Task<List<PeriodSummary>> ListPeriodsAsync(Guid userId, CancellationToken ct);
    Task<List<PeriodSummary>> ListOpenPeriodsAsync(Guid userId, DateOnly today, CancellationToken ct);
    Task<PeriodSummary?> FindPeriodAsync(Guid userId, Guid periodId, CancellationToken ct);

    /// <summary>Lists distinct allocated purpose identifiers across the supplied owned periods in one query.</summary>
    Task<List<(Guid PeriodId, Guid PurposeId)>> ListAllocationPurposeIdsByPeriodsAsync(IReadOnlyCollection<Guid> periodIds, CancellationToken ct);
    Task<List<AllocationSummary>> ListAllocationsAsync(Guid periodId, CancellationToken ct);
    Task<List<AutomaticGrantSummary>> ListAutomaticGrantsAsync(Guid periodId, CancellationToken ct);
    Task<List<PeriodAllocationsBundle>> ListPeriodBundlesAsync(Guid userId, CancellationToken ct);
    Task<Dictionary<Guid, long>> SumPeriodAllocationsAsync(Guid periodId, CancellationToken ct);
    Task<List<AllocationEntry>> FindAllocationsByRequestAsync(Guid periodId, Guid requestId, CancellationToken ct);
    Task AddAllocationsAsync(IEnumerable<AllocationEntry> entries, CancellationToken ct);
    Task AddAutomaticGrantAsync(AutomaticGrant grant, CancellationToken ct);

    Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct);
    Task<List<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct);
    Task<long> SumReservedGoalsAsync(Guid userId, CancellationToken ct);
    Task<Goal?> FindGoalAsync(Guid userId, Guid goalId, CancellationToken ct);
    Task AddGoalAsync(Goal goal, CancellationToken ct);
    Task<GoalMovement?> FindGoalMovementByRequestAsync(Guid goalId, Guid requestId, CancellationToken ct);
    /// <summary>Sums signed savings movements in the given interval, excluding the automatic grant's request.</summary>
    Task<decimal> SumGoalMovementsAsync(Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, Guid excludedRequestId, CancellationToken ct);
    /// <summary>Sums current direct top-ups for the goal's eligible ledger expense entries.</summary>
    Task<decimal> SumGoalExpenseTopupsAsync(Guid goalId, IReadOnlyList<Guid> transactionIds, CancellationToken ct);
    Task AddGoalMovementAsync(GoalMovement movement, CancellationToken ct);
    Task<GoalExpense?> FindGoalExpenseByTransactionAsync(Guid transactionId, CancellationToken ct);
    Task<GoalExpense?> FindGoalExpenseAsync(Guid goalId, Guid transactionId, CancellationToken ct);
    Task AddGoalExpenseAsync(GoalExpense expense, CancellationToken ct);
    Task RemoveGoalExpenseAsync(GoalExpense expense, CancellationToken ct);

    Task SaveChangesAsync(CancellationToken ct);
}

internal sealed record GoalInput(string? Name, long? TargetVnd, string? Color = null, string? Icon = null);
internal sealed record SavingsInput(Guid RequestId, long AmountVnd);
internal sealed record AllocationInput(Guid RequestId, Guid? FromPurposeId, Guid? ToPurposeId, long AmountVnd);
internal sealed record BudgetPeriodInput(DateOnly StartOn, string Cycle);

internal sealed class BudgetPeriodInputValidator : AbstractValidator<BudgetPeriodInput>
{
    public BudgetPeriodInputValidator()
    {
        RuleFor(input => input.StartOn).GreaterThanOrEqualTo(new DateOnly(1900, 1, 1))
            .LessThan(new DateOnly(9998, 1, 1));
        RuleFor(input => input.Cycle).Must(cycle => cycle is "weekly" or "monthly");
    }
}

internal sealed class GoalInputValidator : AbstractValidator<GoalInput>
{
    public GoalInputValidator(bool create)
    {
        RuleFor(input => input.Name).Cascade(CascadeMode.Stop).NotEmpty()
            .Must(name => !name!.Contains('\0')).WithMessage("Tên mục tiêu chứa ký tự không hợp lệ.")
            .Must(name => name!.Trim().Length <= Goal.MaxNameLength).When(input => create || input.Name is not null);
        RuleFor(input => input.TargetVnd).NotNull().GreaterThan(Goal.TargetLowerBound).LessThanOrEqualTo(InputRules.MaxVnd)
            .When(input => create || input.TargetVnd.HasValue);
        RuleFor(input => input.Color).Must(InputRules.IsValidHexColor)
            .WithMessage("Màu phải có dạng #RRGGBB.")
            .When(input => input.Color is not null);
        RuleFor(input => input.Icon).Must(InputRules.IsValidAppearanceIcon)
            .WithMessage("Biểu tượng mục tiêu không hợp lệ.")
            .When(input => input.Icon is not null);
    }
}

internal sealed class SavingsInputValidator : AbstractValidator<SavingsInput>
{
    public SavingsInputValidator()
    {
        RuleFor(input => input.RequestId).NotEmpty();
        RuleFor(input => input.AmountVnd)
            .NotEqual(0)
            .InclusiveBetween(-InputRules.MaxVnd, InputRules.MaxVnd);
    }
}

internal sealed class AllocationInputValidator : AbstractValidator<AllocationInput>
{
    public AllocationInputValidator()
    {
        RuleFor(input => input.RequestId).NotEmpty();
        RuleFor(input => input.AmountVnd).GreaterThan(0).LessThanOrEqualTo(InputRules.MaxVnd);
        RuleFor(input => input.FromPurposeId).NotEqual(input => input.ToPurposeId)
            .WithMessage("Chọn mục đích gửi hoặc nhận khác nhau.");
    }
}

internal sealed class BudgetPlanInputValidator : AbstractValidator<BudgetPlan>
{
    internal const string TodayContextKey = "Today";
    private static readonly BudgetPlanRuleInputValidator RuleValidator = new();

    public BudgetPlanInputValidator()
    {
        RuleFor(plan => plan.EffectiveFrom)
            .Must((_, effectiveFrom, context) =>
                !context.RootContextData.TryGetValue(TodayContextKey, out var rawToday) ||
                rawToday is not DateOnly today ||
                effectiveFrom >= today)
            .WithMessage("Ngày hiệu lực kế hoạch không được nhỏ hơn hôm nay.")
            .LessThan(new DateOnly(9998, 1, 1));
        RuleFor(plan => plan.Cadence).Must(cadence => cadence is "week" or "month");
        RuleFor(plan => plan.Items).NotNull();
        When(plan => plan.Items is not null, () =>
        {
            RuleForEach(plan => plan.Items).NotNull().SetValidator(RuleValidator);
            RuleFor(plan => plan.Items)
                .Must(items => items.Where(item => item is not null).Select(item => item.TargetId).Distinct().Count() == items.Count)
                .WithMessage("Mỗi đối tượng chỉ xuất hiện một lần trong kế hoạch.");
        });
    }
}

internal sealed class BudgetPlanRuleInputValidator : AbstractValidator<BudgetPlanRule>
{
    public BudgetPlanRuleInputValidator()
    {
        RuleFor(item => item.TargetId).NotEmpty();
        RuleFor(item => item.TargetType).Must(type => type is "purpose" or "goal");
        RuleFor(item => item.Amount).InclusiveBetween(0, InputRules.MaxVnd);
        RuleFor(item => item.Priority).GreaterThanOrEqualTo(0);
    }
}
