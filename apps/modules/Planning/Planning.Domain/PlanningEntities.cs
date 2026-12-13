// Purpose: Model BudgetPeriod, Allocation, AutomaticGrant and Goal savings/expense aggregates and domain invariants.
using Pumo.BuildingBlocks;

namespace Pumo.Planning;

/// <summary>Domain exception thrown when budget planning or savings goal invariants are violated.</summary>
public sealed class PlanningRuleException(string message) : DomainRuleException(message);

/// <summary>Lifecycle states of a savings goal.</summary>
public enum GoalStatus
{
    Active,
    Completed,
    Cancelled
}

/// <summary>Canonical external code mapping for GoalStatus.</summary>
public static class GoalStatusCodes
{
    public static string Format(GoalStatus status) => status switch
    {
        GoalStatus.Active => "active",
        GoalStatus.Completed => "completed",
        GoalStatus.Cancelled => "cancelled",
        _ => throw new ArgumentOutOfRangeException(nameof(status))
    };

    public static GoalStatus Parse(string code) => code switch
    {
        "active" => GoalStatus.Active,
        "completed" => GoalStatus.Completed,
        "cancelled" => GoalStatus.Cancelled,
        _ => throw new ArgumentOutOfRangeException(nameof(code))
    };
}

/// <summary>Signed allocation ledger record within a budget period.</summary>
public sealed class AllocationEntry
{
    public Guid Id { get; set; }
    public Guid PeriodId { get; set; }
    public Guid RequestId { get; set; }
    public Guid PurposeId { get; set; }
    public long AmountVnd { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>Audit record of an automatic start-of-period allocation or goal grant.</summary>
public sealed class AutomaticGrant
{
    public Guid Id { get; set; }
    public Guid PeriodId { get; set; }
    public Guid TargetId { get; set; }
    public string TargetType { get; set; } = "";
    public long PlannedVnd { get; set; }
    public long GrantedVnd { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>Aggregate representing a non-overlapping weekly or monthly budget cycle.</summary>
public sealed class BudgetPeriod
{
    private BudgetPeriod()
    {
    }

    public BudgetPeriod(Guid id, Guid userId, DateOnly startOn, DateOnly endOnExclusive)
    {
        if (endOnExclusive <= startOn)
        {
            throw new PlanningRuleException("Ngày kết thúc phải sau ngày bắt đầu kỳ ngân sách.");
        }

        Id = id;
        UserId = userId;
        StartOn = startOn;
        EndOnExclusive = endOnExclusive;
    }

    public Guid Id { get; private set; }
    public Guid UserId { get; private set; }
    public DateOnly StartOn { get; private set; }
    public DateOnly EndOnExclusive { get; private set; }
}

/// <summary>Versioned recurring budget allocation plan effective from a business date.</summary>
public sealed class BudgetPlanVersion
{
    public Guid UserId { get; set; }
    public DateOnly EffectiveFrom { get; set; }
    public string Cadence { get; set; } = "";
    public string ItemsJson { get; set; } = "[]";
}

/// <summary>Split record tracking how much of a goal expense came from saved funds vs immediate top-up.</summary>
public sealed class GoalExpense
{
    public Guid TransactionId { get; private set; }
    public Guid GoalId { get; private set; }
    public long FromSavedVnd { get; private set; }
    public long TopupVnd { get; private set; }
    public long AmountVnd => FromSavedVnd + TopupVnd;

    private GoalExpense()
    {
    }

    public GoalExpense(Guid transactionId, Guid goalId, long fromSavedVnd, long topupVnd)
    {
        TransactionId = transactionId;
        GoalId = goalId;
        UpdateSplit(fromSavedVnd, topupVnd);
    }

    public void UpdateSplit(long fromSavedVnd, long topupVnd)
    {
        FromSavedVnd = fromSavedVnd;
        TopupVnd = topupVnd;
    }
}

/// <summary>Idempotent savings contribution or withdrawal ledger record for a goal.</summary>
public sealed class GoalMovement
{
    public Guid Id { get; set; }
    public Guid GoalId { get; set; }
    public Guid RequestId { get; set; }
    public long AmountVnd { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>Aggregate root protecting savings goal funds, partial spending splits and closure invariants.</summary>
public sealed class Goal
{
    public const int MaxNameLength = 100;
    public const long TargetLowerBound = 0;

    public Guid Id { get; private set; }
    public Guid UserId { get; private set; }
    public string Name { get; private set; } = "";
    public long TargetVnd { get; private set; }
    public long SavedVnd { get; private set; }
    public long SpentVnd { get; private set; }
    public GoalStatus Status { get; private set; } = GoalStatus.Active;
    public DateTimeOffset? DeletedAt { get; private set; }
    public string Color { get; private set; } = "#00583B";
    public string Icon { get; private set; } = "target";

    private Goal()
    {
    }

    public Goal(Guid id, Guid userId, string name, long targetVnd, string? color = null, string? icon = null)
    {
        Id = id;
        UserId = userId;
        UpdateDetails(name, targetVnd, color, icon);
    }

    public void UpdateDetails(string? name, long? targetVnd, string? color = null, string? icon = null)
    {
        EnsureActive();
        var updatedName = name?.Trim() ?? Name;
        var updatedTarget = targetVnd ?? TargetVnd;
        if (updatedName.Length is < 1 or > MaxNameLength || updatedTarget <= TargetLowerBound)
        {
            throw new PlanningRuleException("Kiểm tra tên và số tiền mục tiêu.");
        }

        if (targetVnd.HasValue && updatedTarget != TargetVnd && (Int128)updatedTarget < (Int128)SavedVnd + SpentVnd)
        {
            throw new PlanningRuleException("Hạn mức mục tiêu không được thấp hơn số tiền đã tích lũy và đã chi.");
        }

        if (color is not null)
        {
            Color = color;
        }

        if (icon is not null)
        {
            Icon = icon;
        }

        Name = updatedName;
        TargetVnd = updatedTarget;
    }

    public void ChangeSavings(long amountVnd)
    {
        EnsureActive();
        if (amountVnd == 0 || amountVnd < -SavedVnd)
        {
            throw new PlanningRuleException("Số tiền có thể dùng không đủ hoặc số tiền không hợp lệ.");
        }

        // The 10^15 ceiling only blocks increases, so legacy over-ceiling savings can still be reduced.
        if (amountVnd > 0 && (decimal)SavedVnd + amountVnd > 1_000_000_000_000_000L)
        {
            throw new PlanningRuleException("Số tiền còn dành vượt giới hạn.");
        }

        SavedVnd += amountVnd;
    }

    public GoalExpense RecordExpense(Guid transactionId, long amountVnd)
    {
        EnsureActive();
        if (amountVnd <= 0 || amountVnd > long.MaxValue - SpentVnd)
        {
            throw new PlanningRuleException("Mục tiêu hoặc số tiền giao dịch không hợp lệ.");
        }

        var fromSaved = Math.Min(SavedVnd, amountVnd);
        SavedVnd -= fromSaved;
        SpentVnd += amountVnd;
        return new GoalExpense(transactionId, Id, fromSaved, amountVnd - fromSaved);
    }

    public void AdjustExpense(GoalExpense expense, long amountVnd)
    {
        EnsureActive();
        if (expense.GoalId != Id || amountVnd < 0 || expense.AmountVnd > SpentVnd)
        {
            throw new PlanningRuleException("Mục tiêu hoặc số tiền giao dịch không hợp lệ.");
        }

        var delta = amountVnd - expense.AmountVnd;
        if (delta > 0)
        {
            if (delta > long.MaxValue - SpentVnd)
            {
                throw new PlanningRuleException("Số tiền đã dùng vượt giới hạn.");
            }

            var fromSaved = Math.Min(SavedVnd, delta);
            expense.UpdateSplit(expense.FromSavedVnd + fromSaved, expense.TopupVnd + (delta - fromSaved));
            SavedVnd -= fromSaved;
        }
        else if (delta < 0)
        {
            var topupReduction = Math.Min(-delta, expense.TopupVnd);
            var refund = -delta - topupReduction;
            if (refund > long.MaxValue - SavedVnd)
            {
                throw new PlanningRuleException("Số tiền còn dành vượt giới hạn.");
            }

            expense.UpdateSplit(expense.FromSavedVnd - refund, expense.TopupVnd - topupReduction);
            SavedVnd += refund;
        }

        SpentVnd += delta;
    }

    public long? Close(bool completed)
    {
        var status = completed ? GoalStatus.Completed : GoalStatus.Cancelled;
        if (Status == status)
        {
            return null;
        }

        EnsureActive();
        var released = SavedVnd;
        SavedVnd = 0;
        Status = status;
        return released;
    }

    /// <summary>Hides a cancelled goal after verifying that it holds no savings.</summary>
    public void Delete(DateTimeOffset now)
    {
        if (DeletedAt is not null)
        {
            return;
        }

        if (Status != GoalStatus.Cancelled)
        {
            throw new PlanningRuleException("Chỉ xóa được mục tiêu đã hủy.");
        }

        if (SavedVnd != 0)
        {
            throw new PlanningRuleException("Không thể xóa mục tiêu còn tiền đang dành.");
        }

        DeletedAt = now;
    }

    private void EnsureActive()
    {
        if (Status != GoalStatus.Active)
        {
            throw new PlanningRuleException("Mục tiêu đã đóng.");
        }
    }
}
