// Purpose: Model recurring Schedule and Occurrence aggregates, lifecycle states and domain rule exceptions.
using Pumo.BuildingBlocks;

namespace Pumo.Recurring;

/// <summary>Domain exception thrown when recurring schedule or occurrence rules are violated.</summary>
public sealed class RecurringRuleException(string message) : DomainRuleException(message);

/// <summary>Lifecycle states of a recurring schedule.</summary>
public enum ScheduleStatus
{
    Active,
    Paused,
    Deleted
}

/// <summary>Canonical external code mapping for ScheduleStatus.</summary>
public static class ScheduleStatusCodes
{
    public static string Format(ScheduleStatus status) => status switch
    {
        ScheduleStatus.Active => "active",
        ScheduleStatus.Paused => "paused",
        ScheduleStatus.Deleted => "deleted",
        _ => throw new ArgumentOutOfRangeException(nameof(status))
    };

    public static ScheduleStatus Parse(string code) =>
        FromCode(code) ?? throw new ArgumentOutOfRangeException(nameof(code));

    public static ScheduleStatus? FromCode(string? code) => code switch
    {
        "active" => ScheduleStatus.Active,
        "paused" => ScheduleStatus.Paused,
        "deleted" => ScheduleStatus.Deleted,
        _ => null
    };
}

/// <summary>Value object encapsulating validated schedule configuration parameters.</summary>
public sealed record ScheduleDetails(
    string Name,
    long ExpectedAmountVnd,
    bool IsExpense,
    string Frequency,
    DateOnly FirstDueOn,
    Guid? SuggestedPurposeId,
    Guid? RequiredGoalId,
    int Interval,
    Guid? ExpectedSourceId)
{
    public const int MaxNameLength = 100;
    public const int MaxInterval = 365;

    public static bool SupportsFrequency(string? frequency) =>
        frequency is "daily" or "weekly" or "monthly" or "yearly";

    public bool HasValidTarget() => IsExpense
        ? !SuggestedPurposeId.HasValue || !RequiredGoalId.HasValue
        : !SuggestedPurposeId.HasValue && !RequiredGoalId.HasValue;
}

/// <summary>Aggregate root representing a user's recurring income or expense schedule.</summary>
public sealed class Schedule
{
    private Schedule()
    {
    }

    public Schedule(Guid id, Guid userId, ScheduleDetails details)
    {
        Id = id;
        UserId = userId;
        Revise(details);
    }

    public Guid Id { get; private set; }
    public Guid UserId { get; private set; }
    public string Name { get; private set; } = "";
    public long ExpectedAmountVnd { get; private set; }
    public bool IsExpense { get; private set; }
    public string Frequency { get; private set; } = "";
    public int Interval { get; private set; } = 1;
    public Guid? ExpectedSourceId { get; private set; }
    public DateOnly FirstDueOn { get; private set; }
    public DateOnly NextDueOn { get; set; }
    public Guid? SuggestedPurposeId { get; private set; }
    public Guid? RequiredGoalId { get; private set; }
    public ScheduleStatus Status { get; private set; } = ScheduleStatus.Active;

    public void Revise(ScheduleDetails details)
    {
        if (Status == ScheduleStatus.Deleted)
        {
            throw new RecurringRuleException("Lịch đã xóa.");
        }

        if (details.Name?.Trim().Length is not (>= 1 and <= ScheduleDetails.MaxNameLength) ||
            details.ExpectedAmountVnd <= 0 ||
            details.Interval is < 1 or > ScheduleDetails.MaxInterval ||
            !ScheduleDetails.SupportsFrequency(details.Frequency) ||
            !details.HasValidTarget())
        {
            throw new RecurringRuleException("Thông tin lịch không hợp lệ.");
        }

        Name = details.Name.Trim();
        ExpectedAmountVnd = details.ExpectedAmountVnd;
        IsExpense = details.IsExpense;
        Frequency = details.Frequency;
        Interval = details.Interval;
        ExpectedSourceId = details.ExpectedSourceId;
        FirstDueOn = NextDueOn = details.FirstDueOn;
        SuggestedPurposeId = details.SuggestedPurposeId;
        RequiredGoalId = details.RequiredGoalId;
    }

    public void AdvanceDueDate()
    {
        var current = NextDueOn;
        var first = FirstDueOn;
        var elapsedMonths = (current.Year - first.Year) * 12 + current.Month - first.Month;
        NextDueOn = Frequency switch
        {
            "daily" => current.AddDays(Interval),
            "weekly" => current.AddDays(7 * Interval),
            "monthly" => first.AddMonths(elapsedMonths + Interval),
            _ => first.AddYears(current.Year - first.Year + Interval)
        };
    }

    /// <summary>Advances <see cref="NextDueOn"/> in O(1) arithmetic until it reaches or exceeds <paramref name="targetDate"/>.</summary>
    public void AdvanceDueDateToAtLeast(DateOnly targetDate)
    {
        if (NextDueOn >= targetDate)
        {
            return;
        }

        var current = NextDueOn;
        var first = FirstDueOn;
        switch (Frequency)
        {
            case "daily":
            {
                var daysBehind = (long)(targetDate.DayNumber - current.DayNumber);
                var jumps = (daysBehind + Interval - 1) / Interval;
                NextDueOn = current.AddDays((int)(jumps * Interval));
                break;
            }
            case "weekly":
            {
                var stepDays = 7L * Interval;
                var daysBehind = (long)(targetDate.DayNumber - current.DayNumber);
                var jumps = (daysBehind + stepDays - 1) / stepDays;
                NextDueOn = current.AddDays((int)(jumps * stepDays));
                break;
            }
            case "monthly":
            {
                var elapsedMonths = (current.Year - first.Year) * 12 + current.Month - first.Month;
                var targetElapsedMonths = (targetDate.Year - first.Year) * 12 + targetDate.Month - first.Month;
                var monthDiff = targetElapsedMonths - elapsedMonths;
                var jumps = Math.Max(1, monthDiff / Interval);
                var candidate = first.AddMonths(elapsedMonths + jumps * Interval);
                if (candidate < targetDate)
                {
                    candidate = first.AddMonths(elapsedMonths + (jumps + 1) * Interval);
                }

                NextDueOn = candidate;
                break;
            }
            default:
            {
                var elapsedYears = current.Year - first.Year;
                var yearDiff = targetDate.Year - current.Year;
                var jumps = Math.Max(1, yearDiff / Interval);
                var candidate = first.AddYears(elapsedYears + jumps * Interval);
                if (candidate < targetDate)
                {
                    candidate = first.AddYears(elapsedYears + (jumps + 1) * Interval);
                }

                NextDueOn = candidate;
                break;
            }
        }
    }

    /// <summary>Checks whether <paramref name="date"/> lies on this schedule's current recurrence grid starting at <see cref="FirstDueOn"/>.</summary>
    public bool MatchesDueDate(DateOnly date)
    {
        if (date < FirstDueOn || Interval <= 0)
        {
            return false;
        }

        switch (Frequency)
        {
            case "daily":
                return (date.DayNumber - FirstDueOn.DayNumber) % Interval == 0;
            case "weekly":
                return (date.DayNumber - FirstDueOn.DayNumber) % (7 * Interval) == 0;
            case "monthly":
            {
                var elapsedMonths = (date.Year - FirstDueOn.Year) * 12 + date.Month - FirstDueOn.Month;
                return elapsedMonths >= 0 && elapsedMonths % Interval == 0 && FirstDueOn.AddMonths(elapsedMonths) == date;
            }
            default:
            {
                var elapsedYears = date.Year - FirstDueOn.Year;
                return elapsedYears >= 0 && elapsedYears % Interval == 0 && FirstDueOn.AddYears(elapsedYears) == date;
            }
        }
    }

    /// <summary>Checks whether a candidate due date falls in the same recurrence cycle as an already retained occurrence date.</summary>
    public bool IsInSameCycle(DateOnly existingDate, DateOnly candidateDate) => Frequency switch
    {
        "daily" => Math.Abs((long)candidateDate.DayNumber - existingDate.DayNumber) * 2L < Interval,
        "weekly" => Math.Abs((long)candidateDate.DayNumber - existingDate.DayNumber) * 2L < 7L * Interval,
        "monthly" => Math.Abs((candidateDate.Year - existingDate.Year) * 12L + (candidateDate.Month - existingDate.Month)) * 2L < Interval,
        _ => Math.Abs((long)candidateDate.Year - existingDate.Year) * 2L < Interval
    };

    public bool ChangeStatus(ScheduleStatus status)
    {
        if (Status == status)
        {
            return false;
        }

        if (Status == ScheduleStatus.Deleted)
        {
            throw new RecurringRuleException("Lịch đã xóa.");
        }

        Status = status;
        return true;
    }

    public void ClearExpectedSource() => ExpectedSourceId = null;

    public void ClearRequiredGoal() => RequiredGoalId = null;
}

/// <summary>Generated recurring occurrence awaiting confirmation, reconciliation or skip.</summary>
public sealed class Occurrence
{
    public string Name { get; set; } = "";
    public Guid Id { get; set; }
    public Guid ScheduleId { get; set; }
    public Guid UserId { get; set; }
    public DateOnly DueOn { get; set; }
    public bool IsExpense { get; set; }
    public long ExpectedAmountVnd { get; set; }
    public Guid? ExpectedSourceId { get; set; }
    public Guid? SuggestedPurposeId { get; set; }
    public Guid? RequiredGoalId { get; set; }
    public Guid? TransactionId { get; private set; }
    public bool IsSkipped { get; private set; }

    public void Confirm(Guid transactionId, bool isExpense, Guid? goalId)
    {
        if (IsSkipped || IsExpense != isExpense ||
            (RequiredGoalId.HasValue && RequiredGoalId != goalId) ||
            (TransactionId.HasValue && TransactionId != transactionId))
        {
            throw new RecurringRuleException("Giao dịch không phù hợp hoặc đã xác nhận một kỳ khác.");
        }

        TransactionId = transactionId;
    }

    public void UndoConfirmation()
    {
        if (IsSkipped || !TransactionId.HasValue)
        {
            throw new RecurringRuleException("Kỳ định kỳ chưa ở trạng thái đã xác nhận.");
        }

        TransactionId = null;
    }

    public void DropRequiredGoal()
    {
        if (IsSkipped || TransactionId.HasValue)
        {
            throw new RecurringRuleException("Kỳ đã được xử lý.");
        }

        if (!RequiredGoalId.HasValue)
        {
            throw new RecurringRuleException("Kỳ không có mục tiêu bắt buộc.");
        }

        RequiredGoalId = null;
    }

    public void Skip()
    {
        if (TransactionId.HasValue)
        {
            throw new RecurringRuleException("Hủy xác nhận trước khi bỏ qua kỳ.");
        }

        IsSkipped = true;
    }
}
