// Purpose: Model Dual-Wallet (Source & Purpose) aggregates, LedgerEntry invariants, bank snapshots and domain rules.
using Pumo.BuildingBlocks;

namespace Pumo.Ledger;

/// <summary>Domain exception thrown when a wallet, balance or transaction invariant is violated.</summary>
public sealed class LedgerRuleException(string message) : DomainRuleException(message);

/// <summary>Balance tracking strategy for a linked bank or e-wallet source.</summary>
public enum BalanceSyncMode
{
    Authoritative,
    Delta
}

/// <summary>Canonical external code mapping for BalanceSyncMode.</summary>
public static class BalanceSyncModeCodes
{
    public static string Format(BalanceSyncMode mode) => mode switch
    {
        BalanceSyncMode.Authoritative => "authoritative",
        BalanceSyncMode.Delta => "delta",
        _ => throw new ArgumentOutOfRangeException(nameof(mode), mode, null)
    };

    public static BalanceSyncMode? FromCode(string? code) => code switch
    {
        "authoritative" => BalanceSyncMode.Authoritative,
        "delta" => BalanceSyncMode.Delta,
        _ => null
    };

    public static BalanceSyncMode Parse(string code) =>
        FromCode(code) ?? throw new ArgumentOutOfRangeException(nameof(code), code, null);
}

/// <summary>Provider-neutral snapshot of an external bank or e-wallet account.</summary>
public sealed record LinkedAccount(
    string Id,
    string Name,
    long BalanceVnd,
    DateTimeOffset AsOf,
    bool HasAuthoritativeBalance = true,
    bool ZeroBalanceReported = false);

/// <summary>Provider-neutral balance movement pushed via webhook or polled from an external gateway.</summary>
public sealed record BankMovement(
    string Id,
    string AccountId,
    long AmountVnd,
    bool IsExpense,
    long BalanceAfterVnd,
    DateTimeOffset OccurredAt,
    string? Note,
    bool HasAuthoritativeBalance = true);

/// <summary>Purpose wallet entity used to categorize user expenses without holding physical funds.</summary>
public sealed class PurposeWallet
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public string Name { get; set; } = "";
    public string NormalizedName { get; set; } = "";
    public bool IsActive { get; set; } = true;
    public string Color { get; set; } = "#00583B";
    public string Icon { get; set; } = "wallet";
}

/// <summary>Source wallet aggregate representing physical money storage (cash, bank account or e-wallet).</summary>
public sealed class SourceWallet
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public string Name { get; set; } = "";
    public string NormalizedName { get; set; } = "";
    public DateTimeOffset? ArchivedAt { get; set; }
    public DateTimeOffset? DeletedAt { get; set; }
    public DateTimeOffset? UnlinkedAt { get; private set; }
    public DateTimeOffset? ExcludeBalanceUntil { get; set; }

    public void Delete(DateTimeOffset now)
    {
        DeletedAt = now;
        Name = "Ví đã xóa";
        Provider = null;
        ProviderAccountId = null;
        if (BalanceVnd < 0)
        {
            BalanceVnd = 0;
        }

        BalanceSyncMode = BalanceSyncMode.Authoritative;
    }

    public void Unlink(string accountId, long expectedBalance, DateTimeOffset now)
    {
        if (ArchivedAt.HasValue || DeletedAt.HasValue || Provider is null ||
            ProviderAccountId != accountId || AwaitingReconciliation || BalanceVnd < 0 || BalanceVnd != expectedBalance)
            throw new LedgerRuleException("Đồng bộ và kiểm tra lại ví trước khi ngắt liên kết.");

        Provider = null;
        ProviderAccountId = null;
        LinkedAt = null;
        UnlinkedAt = now;
        BalanceConfirmedAt = null;
        ExcludeBalanceUntil = null;
        BalanceSyncMode = BalanceSyncMode.Authoritative;
    }

    public long BalanceVnd { get; private set; }
    public string? Provider { get; private set; }
    public string? ProviderAccountId { get; private set; }
    public DateTimeOffset? BalanceConfirmedAt { get; private set; }
    public DateTimeOffset? LinkedAt { get; private set; }
    public bool AwaitingReconciliation { get; private set; }
    public BalanceSyncMode BalanceSyncMode { get; private set; } = BalanceSyncMode.Authoritative;
    public string SourceType { get; set; } = "cash";
    public string Color { get; set; } = "#00583B";
    public string Icon { get; set; } = "cash";

    public void ValidateManualBalanceChange(long deltaVnd)
    {
        if (Provider is not null)
        {
            throw new LedgerRuleException("Chọn ví nguồn thủ công của bạn.");
        }

        if (deltaVnd < -BalanceVnd || deltaVnd > long.MaxValue - BalanceVnd)
        {
            throw new LedgerRuleException("Số dư sau giao dịch không hợp lệ.");
        }
    }

    public void ApplyManualBalanceChange(long deltaVnd)
    {
        ValidateManualBalanceChange(deltaVnd);
        BalanceVnd += deltaVnd;
    }

    public void Link(
        string provider,
        LinkedAccount account,
        string sourceType,
        DateTimeOffset? linkedAt = null,
        long? initialBalanceVnd = null)
    {
        if (Provider is not null)
        {
            throw new LedgerRuleException("Ví nguồn đã được liên kết.");
        }

        if (initialBalanceVnd is < 0)
        {
            throw new LedgerRuleException("Số dư ban đầu không hợp lệ.");
        }

        var effectiveLinkedAt = (linkedAt ?? account.AsOf).ToUniversalTime();
        Provider = provider;
        ProviderAccountId = account.Id;
        LinkedAt = effectiveLinkedAt;
        SourceType = sourceType;
        AwaitingReconciliation = false;

        if (account.HasAuthoritativeBalance)
        {
            BalanceSyncMode = BalanceSyncMode.Authoritative;
            SetProviderBalance(account.BalanceVnd, account.AsOf);
        }
        else
        {
            BalanceSyncMode = BalanceSyncMode.Delta;
            SetProviderBalance(initialBalanceVnd ?? account.BalanceVnd, effectiveLinkedAt);
        }
    }

    public void RequireReconciliation()
    {
        if (Provider is null)
        {
            throw new LedgerRuleException("Chọn ví đã liên kết.");
        }

        AwaitingReconciliation = true;
    }

    public void UpdateBalanceFromMovement(BankMovement movement)
    {
        EnsureLinkedAccount(movement.AccountId);
        var occurredAt = movement.OccurredAt.ToUniversalTime();

        if (BalanceSyncMode == BalanceSyncMode.Delta)
        {
            if (movement.HasAuthoritativeBalance &&
                movement.BalanceAfterVnd > 0 &&
                (BalanceConfirmedAt is null || occurredAt >= BalanceConfirmedAt))
            {
                BalanceSyncMode = BalanceSyncMode.Authoritative;
                SetProviderBalance(movement.BalanceAfterVnd, occurredAt);
                AwaitingReconciliation = false;
                return;
            }

            ApplyDeltaMovement(movement, occurredAt);
            return;
        }

        if (!movement.HasAuthoritativeBalance)
        {
            if (BalanceConfirmedAt is not null && occurredAt < BalanceConfirmedAt)
            {
                return;
            }

            BalanceSyncMode = BalanceSyncMode.Delta;
            ApplyDeltaMovement(movement, occurredAt);
            return;
        }

        var exactZeroSpendDown = !AwaitingReconciliation &&
                                 (BalanceConfirmedAt is null || occurredAt > BalanceConfirmedAt) &&
                                 movement.IsExpense &&
                                 movement.BalanceAfterVnd == 0 &&
                                 BalanceVnd == movement.AmountVnd;
        if (exactZeroSpendDown)
        {
            SetProviderBalance(0, occurredAt);
            return;
        }

        if (movement.BalanceAfterVnd == 0 || (occurredAt == BalanceConfirmedAt && movement.BalanceAfterVnd != BalanceVnd))
        {
            RequireReconciliation();
        }
        else if (!AwaitingReconciliation && (BalanceConfirmedAt is null || occurredAt > BalanceConfirmedAt))
        {
            SetProviderBalance(movement.BalanceAfterVnd, occurredAt);
        }
    }

    public void ReconcileBalance(LinkedAccount account)
    {
        EnsureLinkedAccount(account.Id);
        if (!account.HasAuthoritativeBalance)
        {
            if (BalanceSyncMode == BalanceSyncMode.Delta)
            {
                if (BalanceConfirmedAt is not null && BalanceVnd >= 0)
                {
                    AwaitingReconciliation = false;
                    ExcludeBalanceUntil = null;
                }

                return;
            }

            if (BalanceSyncMode == BalanceSyncMode.Authoritative &&
                account.ZeroBalanceReported &&
                account.BalanceVnd == 0 &&
                (BalanceConfirmedAt is null || account.AsOf >= BalanceConfirmedAt))
            {
                SetProviderBalance(0, account.AsOf);
                AwaitingReconciliation = false;
                ExcludeBalanceUntil = null;
            }

            return;
        }

        if (BalanceConfirmedAt is null || account.AsOf >= BalanceConfirmedAt)
        {
            BalanceSyncMode = BalanceSyncMode.Authoritative;
            SetProviderBalance(account.BalanceVnd, account.AsOf);
            AwaitingReconciliation = false;
            ExcludeBalanceUntil = null;
        }
    }

    private void ApplyDeltaMovement(BankMovement movement, DateTimeOffset occurredAt)
    {
        var delta = movement.IsExpense ? -movement.AmountVnd : movement.AmountVnd;
        if (delta < 0 && BalanceVnd < -delta)
        {
            BalanceVnd = 0;
            BalanceConfirmedAt = null;
            ExcludeBalanceUntil = DateTimeOffset.MaxValue;
            RequireReconciliation();
            return;
        }
        else if (delta > 0 && delta > long.MaxValue - BalanceVnd)
        {
            throw new LedgerRuleException("Số dư sau giao dịch không hợp lệ.");
        }
        else if (!AwaitingReconciliation || BalanceConfirmedAt is not null)
        {
            BalanceVnd += delta;
        }

        if (BalanceConfirmedAt is not null && occurredAt > BalanceConfirmedAt)
        {
            BalanceConfirmedAt = occurredAt;
        }
    }

    private void EnsureLinkedAccount(string accountId)
    {
        if (Provider is null || ProviderAccountId != accountId)
        {
            throw new LedgerRuleException("Chọn tài khoản đã liên kết.");
        }
    }

    private void SetProviderBalance(long balanceVnd, DateTimeOffset confirmedAt)
    {
        BalanceVnd = balanceVnd;
        BalanceConfirmedAt = confirmedAt.ToUniversalTime();
    }
}

/// <summary>Recorded financial ledger entry (income, expense or leg of an internal transfer).</summary>
public sealed class LedgerEntry
{
    private LedgerEntry()
    {
    }

    public LedgerEntry(long amountVnd, DateTimeOffset occurredAt, string? note)
    {
        AmountVnd = amountVnd;
        OccurredAt = occurredAt;
        Note = note;
    }

    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public Guid SourceWalletId { get; set; }
    public Guid? PurposeWalletId { get; private set; }
    public long AmountVnd { get; private set; }
    public bool IsExpense { get; set; }
    public DateTimeOffset OccurredAt { get; private set; }
    public DateTimeOffset CreatedAt { get; set; }
    public string? Note { get; private set; }
    public string? ProviderEventId { get; set; }
    public Guid? RequestId { get; set; }
    public Guid? TransferId { get; private set; }
    public bool IsClassified { get; private set; }
    public Guid? GoalId { get; private set; }
    public bool IsDeleted { get; private set; }

    public static bool HasValidManualTarget(bool isExpense, Guid? purposeId, Guid? goalId) => isExpense
        ? purposeId.HasValue != goalId.HasValue
        : !purposeId.HasValue && !goalId.HasValue;

    public void EnsureManualChangeAllowed(bool isManualWallet)
    {
        if (!isManualWallet || ProviderEventId is not null || GoalId.HasValue || TransferId.HasValue || IsDeleted)
        {
            throw new LedgerRuleException("Giao dịch này không sửa hoặc xóa được qua luồng thu chi thủ công.");
        }
    }

    public void EnsureGoalAmountChangeAllowed(bool isManualWallet)
    {
        if (!isManualWallet || ProviderEventId is not null || !GoalId.HasValue || IsDeleted)
        {
            throw new LedgerRuleException("Chỉ sửa số tiền của khoản chi thủ công.");
        }
    }

    public void CheckManualEditTarget(Guid? purposeId)
    {
        if (!HasValidManualTarget(IsExpense, purposeId, null))
        {
            throw new LedgerRuleException("Chọn ví mục đích phù hợp với loại giao dịch.");
        }
    }

    public void ReviseManual(
        long amount,
        DateTimeOffset occurredAt,
        Guid? purposeId,
        string? note,
        Guid? sourceWalletId = null)
    {
        RecordManualClassification(purposeId, null);
        if (sourceWalletId.HasValue)
        {
            SourceWalletId = sourceWalletId.Value;
        }

        AmountVnd = amount;
        OccurredAt = occurredAt.ToUniversalTime();
        Note = note;
    }

    public void ReviseGoalAmount(
        long amount,
        Guid? sourceWalletId = null,
        DateTimeOffset? occurredAt = null,
        string? note = null)
    {
        if (sourceWalletId.HasValue)
        {
            SourceWalletId = sourceWalletId.Value;
        }

        if (occurredAt.HasValue)
        {
            OccurredAt = occurredAt.Value.ToUniversalTime();
        }

        if (note is not null)
        {
            Note = note;
        }

        AmountVnd = amount;
    }

    public void Remove() => IsDeleted = true;

    public void AssignGoal(Guid goalId)
    {
        if (ProviderEventId is null || !IsExpense || TransferId.HasValue ||
            (IsClassified && GoalId != goalId))
        {
            throw new LedgerRuleException("Chọn khoản chi đồng bộ chưa phân loại.");
        }

        GoalId = goalId;
        IsClassified = true;
    }

    public bool Classify(Guid? purposeId, bool purposeIsActive)
    {
        if (ProviderEventId is null || TransferId.HasValue || GoalId.HasValue || IsExpense != purposeId.HasValue)
        {
            throw new LedgerRuleException("Phân loại không hợp lệ cho giao dịch này.");
        }

        if (IsClassified)
        {
            if (PurposeWalletId != purposeId)
            {
                throw new LedgerRuleException("Giao dịch đã được phân loại.");
            }

            return false;
        }

        if (purposeId.HasValue && !purposeIsActive)
        {
            throw new LedgerRuleException("Chọn ví mục đích đang hoạt động.");
        }

        PurposeWalletId = purposeId;
        IsClassified = true;
        return true;
    }

    public void JoinTransfer(Guid transferId)
    {
        if (TransferId.HasValue || GoalId.HasValue)
        {
            throw new LedgerRuleException("Giao dịch đã thuộc một cặp chuyển nội bộ hoặc đã gắn mục tiêu.");
        }

        TransferId = transferId;
        IsClassified = true;
        PurposeWalletId = null;
    }

    public void RecordManualClassification(Guid? purposeId, Guid? goalId)
    {
        if (ProviderEventId is not null || TransferId.HasValue)
        {
            throw new LedgerRuleException("Chỉ áp dụng với giao dịch thu chi thủ công.");
        }

        if (!HasValidManualTarget(IsExpense, purposeId, goalId))
        {
            throw new LedgerRuleException("Khoản chi chọn đúng một ví mục đích hoặc mục tiêu; khoản thu không chọn cả hai.");
        }

        PurposeWalletId = purposeId;
        GoalId = goalId;
        IsClassified = true;
    }
}

/// <summary>Per-user OAuth 2.0 connection storing encrypted provider tokens and an isolated webhook secret.</summary>
public sealed class BankConnection
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public string Provider { get; set; } = "";
    public string ProtectedAccessToken { get; set; } = "";
    public string? ProtectedRefreshToken { get; set; }
    public DateTimeOffset AccessTokenExpiresAt { get; set; }
    public string WebhookSecret { get; set; } = "";
    public string? RemoteWebhookId { get; set; }
    public DateTimeOffset ConnectedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}
