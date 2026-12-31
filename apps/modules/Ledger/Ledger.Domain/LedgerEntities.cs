// Purpose: Model Dual-Wallet (Source & Purpose) aggregates, LedgerEntry invariants, bank snapshots and domain rules.
using Pumo.BuildingBlocks;

namespace Pumo.Ledger;

/// <summary>Domain exception thrown when a wallet, balance or transaction invariant is violated.</summary>
public sealed class LedgerRuleException(string message) : DomainRuleException(message);

/// <summary>Provider-neutral snapshot of an external bank or e-wallet account.</summary>
public sealed record LinkedAccount(
    string Id,
    string Name,
    long BalanceVnd,
    DateTimeOffset AsOf,
    bool HasAuthoritativeBalance = true);

/// <summary>Provider-neutral balance movement pushed via webhook or polled from an external gateway.</summary>
public sealed record BankMovement(
    string Id,
    string AccountId,
    long AmountVnd,
    bool IsExpense,
    long BalanceAfterVnd,
    DateTimeOffset OccurredAt,
    string? Note,
    bool HasAuthoritativeBalance = true,
    string? SubAccount = null);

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

    /// <summary>Gets the owner-confirmed cutoff whose movements are already included in a delta balance.</summary>
    public DateTimeOffset? DeltaBaselineAt { get; private set; }

    /// <summary>Gets whether delta funds and spending must remain quarantined until explicit owner confirmation.</summary>
    public bool RequiresManualDeltaConfirmation { get; private set; }

    /// <summary>Gets the delta balance frozen when reconciliation started; later incomes never raise confirmed money above it.</summary>
    public long? ConfirmedBaselineVnd { get; private set; }

    /// <summary>Gets expenses imported into history while reconciling but not yet deducted from the delta balance.</summary>
    public long UnappliedExpenseVnd { get; private set; }

    /// <summary>Records a delta movement kept in history without changing the balance, so its expense still limits confirmed money.</summary>
    public void RecordUnappliedMovement(BankMovement movement)
    {
        if (!IsDeltaProvider || !movement.IsExpense ||
            (DeltaBaselineAt is { } baseline && movement.OccurredAt.ToUniversalTime() <= baseline))
        {
            return;
        }

        UnappliedExpenseVnd = (long)Math.Min((decimal)UnappliedExpenseVnd + movement.AmountVnd, MaxBalanceVnd);
    }

    /// <summary>Gets confirmed funds, excluding quarantined delta income and unapplied expenses.</summary>
    public long ConfirmedBalanceVnd => RequiresManualDeltaConfirmation
        ? Math.Max(0, Math.Min(BalanceVnd, ConfirmedBaselineVnd ?? BalanceVnd) - UnappliedExpenseVnd)
        : BalanceVnd;

    private void ClearReconciliationHold()
    {
        RequiresManualDeltaConfirmation = false;
        ConfirmedBaselineVnd = null;
        UnappliedExpenseVnd = 0;
    }

    /// <summary>Archives the wallet and dismisses its active warning while preserving any unconfirmed-money quarantine.</summary>
    public void Archive(DateTimeOffset now)
    {
        ArchivedAt = now;
        AwaitingReconciliation = false;
    }

    public void Delete(DateTimeOffset now)
    {
        DeletedAt = now;
        Name = DeletedWalletName;
        Provider = null;
        ProviderAccountId = null;
        AwaitingReconciliation = false;
        if (BalanceVnd < 0)
        {
            BalanceVnd = 0;
        }
    }

    public const long MaxBalanceVnd = 1_000_000_000_000_000L;

    /// <summary>System label given to deleted source wallets; users cannot choose it as a wallet name.</summary>
    public const string DeletedWalletName = "Ví đã xóa";

    public void Unlink(string accountId, long expectedBalance, DateTimeOffset now)
    {
        if (ArchivedAt.HasValue || DeletedAt.HasValue || Provider is null ||
            !string.Equals(ProviderAccountId, accountId, StringComparison.OrdinalIgnoreCase) || expectedBalance is < 0 or > MaxBalanceVnd)
        {
            throw new LedgerRuleException("Đồng bộ và kiểm tra lại ví trước khi ngắt liên kết.");
        }

        if (IsDeltaProvider && AwaitingReconciliation)
        {
            BalanceVnd = expectedBalance;
        }
        else if (AwaitingReconciliation || BalanceVnd < 0 || BalanceVnd != expectedBalance)
        {
            throw new LedgerRuleException("Đồng bộ và kiểm tra lại ví trước khi ngắt liên kết.");
        }

        Provider = null;
        ProviderAccountId = null;
        LinkedAt = null;
        UnlinkedAt = now;
        AwaitingReconciliation = false;
        ClearReconciliationHold();
        BalanceConfirmedAt = null;
        ExcludeBalanceUntil = null;
    }

    /// <summary>Re-baselines a delta-provider (SePay) wallet with an owner-confirmed balance, clearing reconciliation holds.</summary>
    public void ConfirmDeltaBalance(long confirmedBalanceVnd, DateTimeOffset confirmedAt)
    {
        if (ArchivedAt.HasValue || DeletedAt.HasValue || !IsDeltaProvider)
        {
            throw new LedgerRuleException("Chỉ xác nhận lại số dư cho ví liên kết theo biến động.");
        }

        if (confirmedBalanceVnd is < 0 or > MaxBalanceVnd)
        {
            throw new LedgerRuleException("Số dư xác nhận không hợp lệ.");
        }

        var normalizedConfirmedAt = confirmedAt.ToUniversalTime();
        if (DeltaBaselineAt is { } existing && normalizedConfirmedAt < existing)
        {
            throw new LedgerRuleException("Số dư đã được xác nhận mới hơn. Hãy tải lại ví.");
        }

        SetProviderBalance(confirmedBalanceVnd, normalizedConfirmedAt);
        DeltaBaselineAt = normalizedConfirmedAt;
        AwaitingReconciliation = false;
        ClearReconciliationHold();
        ExcludeBalanceUntil = null;
    }

    public long BalanceVnd { get; private set; }
    public string? Provider { get; private set; }
    public string? ProviderAccountId { get; private set; }
    public DateTimeOffset? BalanceConfirmedAt { get; private set; }
    public DateTimeOffset? LinkedAt { get; private set; }
    public bool AwaitingReconciliation { get; private set; }
    public string SourceType { get; set; } = "cash";
    public string Color { get; set; } = "#00583B";
    public string Icon { get; set; } = "cash";

    private bool IsDeltaProvider => string.Equals(Provider, "sepay", StringComparison.OrdinalIgnoreCase);

    public void ValidateManualBalanceChange(long deltaVnd)
    {
        if (Provider is not null)
        {
            throw new LedgerRuleException("Chọn ví nguồn thủ công của bạn.");
        }

        if ((decimal)BalanceVnd + deltaVnd is < 0 or > MaxBalanceVnd)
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

        if (initialBalanceVnd is < 0 or > MaxBalanceVnd ||
            (initialBalanceVnd ?? account.BalanceVnd) is < 0 or > MaxBalanceVnd)
        {
            throw new LedgerRuleException("Số dư ban đầu không hợp lệ.");
        }

        var effectiveLinkedAt = (linkedAt ?? account.AsOf).ToUniversalTime();
        Provider = provider;
        if (IsDeltaProvider)
        {
            // SePay timestamps have second precision; other providers keep their exact link boundary.
            effectiveLinkedAt = new DateTimeOffset(effectiveLinkedAt.Ticks - effectiveLinkedAt.Ticks % TimeSpan.TicksPerSecond, TimeSpan.Zero);
        }

        ProviderAccountId = account.Id;
        LinkedAt = effectiveLinkedAt;
        SourceType = sourceType;
        AwaitingReconciliation = false;
        ClearReconciliationHold();
        // Provider timestamps have second precision: include the entire first second of a new link.
        DeltaBaselineAt = IsDeltaProvider ? effectiveLinkedAt.AddTicks(-1) : null;

        if (!IsDeltaProvider && account.HasAuthoritativeBalance)
        {
            SetProviderBalance(account.BalanceVnd, account.AsOf);
        }
        else
        {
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
        if (IsDeltaProvider)
        {
            RequiresManualDeltaConfirmation = true;
            // Freeze the last confirmed money once; incomes during reconciliation cannot raise it.
            ConfirmedBaselineVnd ??= Math.Max(0, BalanceVnd);
        }
    }

    public void UpdateBalanceFromMovement(BankMovement movement)
    {
        EnsureLinkedAccount(movement.AccountId);
        var occurredAt = movement.OccurredAt.ToUniversalTime();

        if (IsDeltaProvider)
        {
            ApplyDeltaMovement(movement, occurredAt);
            return;
        }

        if (!movement.HasAuthoritativeBalance)
        {
            if (BalanceConfirmedAt is null || occurredAt > BalanceConfirmedAt)
            {
                RequireReconciliation();
            }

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
        if (IsDeltaProvider)
        {
            // A provider snapshot contains no authoritative SePay balance and cannot confirm money.
            if (DeltaBaselineAt is null)
            {
                RequireReconciliation();
            }
            return;
        }

        if (!account.HasAuthoritativeBalance)
        {
            return;
        }

        if ((BalanceConfirmedAt is null || account.AsOf >= BalanceConfirmedAt) &&
            SetProviderBalance(account.BalanceVnd, account.AsOf))
        {
            AwaitingReconciliation = false;
            ExcludeBalanceUntil = null;
        }
    }

    private void ApplyDeltaMovement(BankMovement movement, DateTimeOffset occurredAt)
    {
        // Legacy rows have no reliable manual cutoff. Record history, then require a new owner baseline.
        if (DeltaBaselineAt is not { } baseline)
        {
            RequireReconciliation();
            RecordUnappliedMovement(movement);
            return;
        }

        if (occurredAt <= baseline)
        {
            return;
        }

        if (RequiresManualDeltaConfirmation || AwaitingReconciliation)
        {
            RecordUnappliedMovement(movement);
            return;
        }

        var delta = movement.IsExpense ? -movement.AmountVnd : movement.AmountVnd;
        if (delta < 0 && BalanceVnd < -delta)
        {
            BalanceVnd = 0;
            BalanceConfirmedAt = null;
            RequireReconciliation();
            return;
        }
        else if (delta > 0 && (decimal)BalanceVnd + delta > MaxBalanceVnd)
        {
            RequireReconciliation();
            return;
        }
        BalanceVnd += delta;

        if (BalanceConfirmedAt is not null && occurredAt > BalanceConfirmedAt)
        {
            BalanceConfirmedAt = occurredAt;
        }
    }

    private void EnsureLinkedAccount(string accountId)
    {
        if (Provider is null || !string.Equals(ProviderAccountId, accountId, StringComparison.OrdinalIgnoreCase))
        {
            throw new LedgerRuleException("Chọn tài khoản đã liên kết.");
        }
    }

    /// <summary>Sets a valid provider balance, keeping reconciliation required when the snapshot is out of bounds.</summary>
    private bool SetProviderBalance(long balanceVnd, DateTimeOffset confirmedAt)
    {
        if (balanceVnd is < 0 or > MaxBalanceVnd)
        {
            RequireReconciliation();
            return false;
        }
        BalanceVnd = balanceVnd;
        BalanceConfirmedAt = confirmedAt.ToUniversalTime();
        return true;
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

    /// <summary>Allows a manual expense to have no target or a single one; income never has a target.</summary>
    public static bool HasValidManualTarget(bool isExpense, Guid? purposeId, Guid? goalId) => isExpense
        ? !purposeId.HasValue || !goalId.HasValue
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

        // Goal-expense edits submit the full form, so a null note clears the previous note.
        Note = note;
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

    public bool Classify(Guid? purposeId, bool purposeIsActive, string? note = null, bool skip = false)
    {
        if (ProviderEventId is null || TransferId.HasValue || GoalId.HasValue)
        {
            throw new LedgerRuleException("Phân loại không hợp lệ cho giao dịch này.");
        }

        if (skip)
        {
            if (purposeId.HasValue)
            {
                throw new LedgerRuleException("Phân loại không hợp lệ cho giao dịch này.");
            }

            if (IsClassified)
            {
                if (PurposeWalletId is not null)
                {
                    throw new LedgerRuleException("Giao dịch đã được phân loại.");
                }

                return false;
            }

            PurposeWalletId = null;
            if (!IsExpense && note is not null)
            {
                Note = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
            }
            IsClassified = true;
            return true;
        }

        if (IsExpense != purposeId.HasValue)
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
        if (!IsExpense && note is not null)
        {
            Note = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
        }
        IsClassified = true;
        return true;
    }

    public void JoinTransfer(Guid transferId)
    {
        if (TransferId.HasValue || GoalId.HasValue)
        {
            throw new LedgerRuleException("Giao dịch đã thuộc một cặp chuyển nội bộ hoặc đã gắn mục tiêu.");
        }

        // FR-2-08: classification of a synced movement is one-way and cannot be rewritten into a transfer.
        if (ProviderEventId is not null && IsClassified)
        {
            throw new LedgerRuleException("Giao dịch đồng bộ đã phân loại không thể ghép thành chuyển nội bộ.");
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
            throw new LedgerRuleException("Khoản chi chỉ chọn một ví mục đích hoặc một mục tiêu; khoản thu không chọn cả hai.");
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

/// <summary>User-owned keyword rule used solely to pre-fill classification suggestions (never auto-commits).</summary>
public sealed class ClassificationRule
{
    public const int MinPatternLength = 3;
    public const int MaxPatternLength = 100;
    public const int MaxRulesPerUser = 100;

    private static readonly HashSet<string> BlockedPatterns = new(StringComparer.Ordinal)
    {
        "QR", "CK", "MB", "VCB", "TCB", "ACB", "BIDV", "TPB", "VIB", "MSB", "VPB", "OCB",
        "GD", "FT", "IBFT", "NAPAS", "VIETQR", "MOMO", "ZALOPAY",
        "CHUYEN TIEN", "CHUYEN KHOAN", "THANH TOAN",
        "CHUYỂN TIỀN", "CHUYỂN KHOẢN", "THANH TOÁN"
    };

    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public string Pattern { get; set; } = "";
    public string NormalizedPattern { get; set; } = "";
    public bool IsExpense { get; set; } = true;
    public Guid PurposeWalletId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }

    private static string CollapseAndNormalize(string raw) =>
        string.Join(' ', (raw ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
            .Normalize(System.Text.NormalizationForm.FormC);

    /// <summary>Trims, collapses whitespace and normalizes a keyword rule pattern for case-insensitive matching.</summary>
    public static string NormalizePattern(string raw) =>
        CollapseAndNormalize(raw).ToUpperInvariant();

    /// <summary>Validates a keyword rule pattern and rejects short, invisible or overly generic banking tokens.</summary>
    public static (string Clean, string Normalized) ValidatePattern(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw) || raw.Any(ch =>
                char.IsControl(ch) ||
                ch == '\0' ||
                System.Globalization.CharUnicodeInfo.GetUnicodeCategory(ch) == System.Globalization.UnicodeCategory.Format))
        {
            throw new LedgerRuleException("Từ khóa gợi ý không hợp lệ.");
        }

        var clean = CollapseAndNormalize(raw);
        if (clean.Length is < MinPatternLength or > MaxPatternLength)
        {
            throw new LedgerRuleException($"Từ khóa gợi ý cần từ {MinPatternLength} đến {MaxPatternLength} ký tự.");
        }

        var normalized = clean.ToUpperInvariant();
        if (BlockedPatterns.Contains(normalized))
        {
            throw new LedgerRuleException("Từ khóa quá chung chung. Hãy nhập tên cửa hàng hoặc nội dung cụ thể hơn.");
        }

        return (clean, normalized);
    }
}
