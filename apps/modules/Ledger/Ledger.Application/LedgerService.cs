// Purpose: Implement ledger transaction recording, editing, classification and cross-module Ledger facades.
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Ledger;

/// <summary>Application service managing ledger transactions and implementing Ledger cross-module facades.</summary>
public sealed class LedgerService(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    TimeProvider clock,
    IIntegrationEventPublisher events) : ILedgerQueryFacade, ILedgerCommandFacade
{
    private static readonly ReportRangeInputValidator ReportRangeValidator = new();
    private static readonly ManualEditInputValidator ManualEditValidator = new();
    private static readonly ManualEntryInputValidator ManualEntryValidator = new();

    /// <summary>Resumes counting unreconciled wallet balances from the specified period start.</summary>
    public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) =>
        store.ResumeUnreconciledBalancesFromAsync(owner, start, ct);

    /// <summary>Returns the user's confirmed balance across source wallets.</summary>
    public Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) =>
        store.SumConfirmedBalanceAsync(userId, ct);

    /// <summary>Returns purpose spending within the specified business date range.</summary>
    public Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default)
    {
        var (fromUtc, untilUtc) = ToUtcWindow(startOn, endOnExclusive);
        return store.SumPurposeSpendingAsync(userId, fromUtc, untilUtc, ct);
    }

    /// <summary>Returns the balance, purpose spending and purpose names for a budget period.</summary>
    public async Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default)
    {
        var (fromUtc, untilUtc) = ToUtcWindow(startOn, endOnExclusive);
        var balance = await store.SumConfirmedBalanceAsync(userId, ct);
        var spending = await store.SumPurposeSpendingAsync(userId, fromUtc, untilUtc, ct);
        var names = await store.GetPurposeNamesAsync(userId, ct);
        return new LedgerPeriodSnapshot(balance, spending, names);
    }

    /// <summary>Lists users who own source wallets with unclassified bank movements.</summary>
    public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) =>
        store.ListWalletOwnersAsync(ct);

    /// <summary>Counts the user's unclassified ledger entries.</summary>
    public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) =>
        store.CountUnclassifiedEntriesAsync(userId, ct);

    /// <summary>Checks whether the user owns an active purpose wallet.</summary>
    public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) =>
        store.IsPurposeActiveAsync(userId, purposeId, ct);

    /// <summary>Lists owned goal expense entries in the interval for cross-module top-up evaluation.</summary>
    public Task<IReadOnlyList<Guid>> ListGoalExpenseEntryIdsAsync(Guid userId, Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, CancellationToken ct = default) =>
        store.ListGoalExpenseEntryIdsAsync(userId, goalId, fromInclusive, untilExclusive, ct);

    /// <summary>Checks whether the user has a manual source wallet.</summary>
    public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) =>
        store.HasManualWalletAsync(userId, ct);

    /// <summary>Checks whether the user owns the specified active source wallet.</summary>
    public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
        store.OwnsSourceWalletAsync(userId, walletId, ct);

    /// <summary>Returns a ledger entry owned by the specified user.</summary>
    public async Task<EntrySummary> GetEntryAsync(Guid userId, Guid entryId, CancellationToken ct = default) =>
        Describe(await store.FindEntryAsync(userId, entryId, ct)
            ?? throw new LedgerRuleException("Không tìm thấy giao dịch."));

    /// <summary>Lists source wallets for cross-module queries.</summary>
    public async Task<IReadOnlyList<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct = default) =>
        await store.ListSourceWalletsAsync(userId, ct);

    /// <summary>Lists purpose wallets for cross-module queries.</summary>
    public async Task<IReadOnlyList<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct = default) =>
        await store.ListPurposeWalletsAsync(userId, ct);

    /// <summary>Returns spending groups filtered by business dates and optional wallet identifiers.</summary>
    public async Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(
        Guid userId,
        DateOnly startOn,
        DateOnly endOnExclusive,
        Guid? sourceWalletId = null,
        Guid? purposeWalletId = null,
        CancellationToken ct = default)
    {
        ReportRangeValidator.ValidateAndThrow(new ReportRangeInput(startOn, endOnExclusive));
        var (fromUtc, untilUtc) = ToUtcWindow(startOn, endOnExclusive);
        return await store.AggregateScopedReportAsync(userId, fromUtc, untilUtc, sourceWalletId, purposeWalletId, ct);
    }

    /// <summary>Returns daily totals for business dates, never single entries.</summary>
    public async Task<IReadOnlyList<DailySpending>> GetDailySpendingAsync(
        Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default)
    {
        ReportRangeValidator.ValidateAndThrow(new ReportRangeInput(startOn, endOnExclusive));
        var (fromUtc, untilUtc) = ToUtcWindow(startOn, endOnExclusive);
        return await store.AggregateDailyAsync(userId, fromUtc, untilUtc, ct);
    }

    /// <summary>Searches non-transfer entries by business date range and optional filters.</summary>
    public async Task<IReadOnlyList<EntrySummary>> SearchEntriesAsync(
        Guid userId,
        DateOnly startOn,
        DateOnly endOnExclusive,
        string? keyword = null,
        Guid? sourceWalletId = null,
        Guid? purposeWalletId = null,
        bool? isExpense = null,
        long? minAmountVnd = null,
        long? maxAmountVnd = null,
        int limit = 20,
        CancellationToken ct = default,
        bool? isClassified = null)
    {
        ReportRangeValidator.ValidateAndThrow(new ReportRangeInput(startOn, endOnExclusive));
        var (fromUtc, untilUtc) = ToUtcWindow(startOn, endOnExclusive);
        var trimmed = string.IsNullOrWhiteSpace(keyword) ? null : keyword.Trim();
        return await store.SearchEntriesAsync(
            userId, fromUtc, untilUtc, trimmed, sourceWalletId, purposeWalletId,
            isExpense, minAmountVnd, maxAmountVnd, Math.Clamp(limit, 1, 20), ct, isClassified);
    }

    /// <summary>Lists the user's ledger entries with bounded pagination.</summary>
    public Task<List<EntrySummary>> ListEntriesAsync(Guid userId, int limit, CancellationToken ct = default, int offset = 0, bool? isClassified = null) =>
        store.ListEntriesAsync(userId, Math.Clamp(limit, 1, 200), Math.Max(0, offset), ct, isClassified);

    /// <summary>Assigns an active purpose wallet (or skips) for an eligible synced ledger entry and optionally saves a suggest-only keyword rule.</summary>
    public Task<EntrySummary> ClassifyAsync(
        Guid userId,
        Guid entryId,
        Guid? purposeId,
        CancellationToken ct = default,
        string? note = null,
        bool skip = false,
        string? rememberPattern = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            return await ClassifyInTransactionAsync(userId, entryId, purposeId, token, note, skip, rememberPattern);
        }, ct: ct);

    /// <summary>Atomically classifies or skips up to 100 pending synced ledger entries in one owner-locked transaction.</summary>
    public Task<BatchClassifyResult> BatchClassifyAsync(
        Guid userId,
        IReadOnlyList<BatchClassifyItem> items,
        CancellationToken ct = default)
    {
        if (items is null || items.Count is < 1 or > 100 || items.Any(x => x is null))
        {
            throw new LedgerRuleException("Chọn từ 1 đến 100 giao dịch hợp lệ để phân loại.");
        }

        var seen = new HashSet<Guid>();
        foreach (var item in items)
        {
            if (!seen.Add(item.EntryId))
            {
                throw new LedgerRuleException("Danh sách giao dịch có mục bị trùng.");
            }
        }

        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var ownedSources = new Dictionary<Guid, bool>();
            var activePurposes = new Dictionary<Guid, bool>();
            var entries = new List<EntrySummary>(items.Count);
            var classifiedCount = 0;
            var skippedCount = 0;
            var anyEntryChanged = false;
            foreach (var item in items)
            {
                var (summary, changed, _) = await ClassifyEntryWithoutSaveAsync(
                    userId,
                    item.EntryId,
                    item.PurposeWalletId,
                    item.Note,
                    item.Skip,
                    rememberPattern: null,
                    ownedSources,
                    activePurposes,
                    token);
                entries.Add(summary);
                if (changed)
                {
                    anyEntryChanged = true;
                    if (item.Skip) skippedCount++;
                    else classifiedCount++;
                }
            }

            if (anyEntryChanged)
            {
                await store.SaveChangesAsync(token);
                events.Publish(new FinancialStateChangedEvent(userId));
            }

            return new BatchClassifyResult(classifiedCount, skippedCount, entries);
        }, ct: ct);
    }

    /// <summary>Lists the user's saved suggest-only keyword classification rules.</summary>
    public Task<List<ClassificationRuleSummary>> ListClassificationRulesAsync(Guid userId, CancellationToken ct = default) =>
        store.ListClassificationRulesAsync(userId, ct);

    /// <summary>Creates or updates a suggest-only keyword classification rule for an active expense purpose wallet.</summary>
    public Task<ClassificationRuleSummary> UpsertClassificationRuleAsync(
        Guid userId,
        string pattern,
        bool isExpense,
        Guid purposeWalletId,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var rule = await UpsertRuleInTransactionAsync(userId, pattern, isExpense, purposeWalletId, token);
            await store.SaveChangesAsync(token);
            return new ClassificationRuleSummary(rule.Id, rule.Pattern, rule.IsExpense, rule.PurposeWalletId, rule.CreatedAt);
        }, ct: ct);

    /// <summary>Deletes a saved classification rule owned by the user (idempotent).</summary>
    public Task DeleteClassificationRuleAsync(Guid userId, Guid ruleId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var rule = await store.FindClassificationRuleByIdAsync(userId, ruleId, token);
            if (rule is null) return;
            store.RemoveClassificationRule(rule);
            await store.SaveChangesAsync(token);
        }, ct: ct);

    /// <summary>Records a manual entry within an owner-locked transaction.</summary>
    public Task<EntrySummary> RecordAsync(
        Guid userId,
        Guid requestId,
        Guid walletId,
        Guid? purposeId,
        bool isExpense,
        long amount,
        DateTimeOffset occurredAt,
        string? note,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            return await RecordManualEntryInTransactionAsync(new RecordManualEntryCommand(
                userId, requestId, walletId, purposeId, isExpense, amount, occurredAt, note), token);
        }, ct: ct);

    /// <summary>Edits, moves or removes a manual entry and updates the affected wallet balances.</summary>
    public Task<EntrySummary> ChangeManualAsync(
        Guid userId,
        Guid id,
        long? amount,
        DateTimeOffset? occurredAt,
        Guid? purposeId,
        string? note,
        bool remove,
        CancellationToken ct = default,
        Guid? sourceWalletId = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var entry = await store.FindEntryAsync(userId, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy giao dịch.");
            var wallet = await store.FindSourceWalletAsync(userId, entry.SourceWalletId, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví nguồn.");

            entry.EnsureManualChangeAllowed(wallet.Provider is null);

            if (!remove)
            {
                ManualEditValidator.ValidateAndThrow(new ManualEditInput(amount, occurredAt, note));
                OccurredAtRules.EnsureValid(occurredAt!.Value, clock.GetUtcNow());
                entry.CheckManualEditTarget(purposeId);
                if (purposeId is Guid purpose && purpose != entry.PurposeWalletId && !await store.IsPurposeActiveAsync(userId, purpose, token))
                {
                    throw new LedgerRuleException("Chọn ví mục đích đang hoạt động.");
                }
            }

            if (!remove && sourceWalletId is Guid targetWalletId && targetWalletId != entry.SourceWalletId)
            {
                var destinationWallet = await store.FindSourceWalletAsync(userId, targetWalletId, token);
                if (destinationWallet is null || destinationWallet.Provider is not null)
                {
                    throw new LedgerRuleException("Chọn ví nguồn thủ công của bạn.");
                }

                var revertOld = entry.IsExpense ? entry.AmountVnd : -entry.AmountVnd;
                var applyNew = entry.IsExpense ? -amount!.Value : amount!.Value;
                wallet.ValidateManualBalanceChange(revertOld);
                destinationWallet.ValidateManualBalanceChange(applyNew);
                wallet.ApplyManualBalanceChange(revertOld);
                destinationWallet.ApplyManualBalanceChange(applyNew);
                entry.ReviseManual(amount!.Value, occurredAt!.Value, purposeId, note, targetWalletId);
            }
            else
            {
                var delta = (remove ? 0 : amount!.Value) - entry.AmountVnd;
                var balanceDelta = entry.IsExpense ? -delta : delta;
                wallet.ApplyManualBalanceChange(balanceDelta);
                if (remove)
                {
                    entry.Remove();
                    events.Publish(new LedgerEntryRemovedEvent(userId, id));
                }
                else
                {
                    entry.ReviseManual(amount!.Value, occurredAt!.Value, purposeId, note);
                }
            }

            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return Describe(entry);
        }, ct: ct);

    /// <summary>Records a validated manual entry with quota checks and request idempotency in the current transaction.</summary>
    public async Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand command, CancellationToken ct = default)
    {
        ManualEntryValidator.ValidateAndThrow(new ManualEntryInput(
            command.RequestId, command.AmountVnd, command.OccurredAt, command.Note, command.IsExpense, command.PurposeWalletId, command.GoalId));
        OccurredAtRules.EnsureValid(command.OccurredAt, clock.GetUtcNow());

        var occurredAt = new DateTimeOffset(command.OccurredAt.UtcTicks - command.OccurredAt.UtcTicks % 10, TimeSpan.Zero);
        var previous = await store.FindEntryIncludingDeletedByRequestAsync(command.UserId, command.RequestId, ct);
        if (previous is not null)
        {
            if (previous.IsDeleted || previous.SourceWalletId != command.SourceWalletId || previous.PurposeWalletId != command.PurposeWalletId ||
                previous.IsExpense != command.IsExpense || previous.AmountVnd != command.AmountVnd ||
                previous.OccurredAt != occurredAt || previous.Note != command.Note || previous.GoalId != command.GoalId || previous.TransferId.HasValue)
            {
                throw new LedgerRuleException("Mã yêu cầu đã được dùng với dữ liệu khác.");
            }

            return Describe(previous);
        }

        var wallet = await store.FindSourceWalletAsync(command.UserId, command.SourceWalletId, ct);
        if (wallet is null || wallet.Provider is not null)
        {
            throw new LedgerRuleException("Chọn ví nguồn thủ công của bạn.");
        }

        if (command.PurposeWalletId is Guid purposeId && !await store.IsPurposeActiveAsync(command.UserId, purposeId, ct))
        {
            throw new LedgerRuleException("Chọn ví mục đích đang hoạt động của bạn.");
        }

        var balanceDelta = command.IsExpense ? -command.AmountVnd : command.AmountVnd;
        wallet.ValidateManualBalanceChange(balanceDelta);

        var now = clock.GetUtcNow();
        await CheckManualQuotaAsync(command.UserId, now, 1, ct);

        var entry = new LedgerEntry(command.AmountVnd, occurredAt.ToUniversalTime(), command.Note)
        {
            Id = Guid.NewGuid(),
            UserId = command.UserId,
            SourceWalletId = command.SourceWalletId,
            IsExpense = command.IsExpense,
            CreatedAt = now,
            RequestId = command.RequestId
        };
        entry.RecordManualClassification(command.PurposeWalletId, command.GoalId);
        wallet.ApplyManualBalanceChange(balanceDelta);
        await store.AddEntryAsync(entry, ct);
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(command.UserId));
        return Describe(entry);
    }

    /// <summary>Assigns an eligible ledger entry to a goal in the current transaction.</summary>
    public async Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default)
    {
        var entry = await store.FindEntryAsync(userId, entryId, ct)
            ?? throw new LedgerRuleException("Không tìm thấy giao dịch.");
        if (!await store.OwnsSourceWalletAsync(userId, entry.SourceWalletId, ct))
            throw new LedgerRuleException("Giao dịch thuộc ví đã lưu trữ.");
        entry.AssignGoal(goalId);
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(userId));
        return Describe(entry);
    }

    /// <summary>Classifies an eligible synced ledger entry in the current transaction (interface implementation).</summary>
    public Task<EntrySummary> ClassifyInTransactionAsync(
        Guid userId,
        Guid entryId,
        Guid? purposeId,
        CancellationToken ct = default,
        string? note = null) =>
        ClassifyInTransactionAsync(userId, entryId, purposeId, ct, note, skip: false, rememberPattern: null);

    /// <summary>Classifies or skips an eligible synced ledger entry in the current transaction and optionally remembers a suggest-only rule.</summary>
    public async Task<EntrySummary> ClassifyInTransactionAsync(
        Guid userId,
        Guid entryId,
        Guid? purposeId,
        CancellationToken ct,
        string? note,
        bool skip,
        string? rememberPattern = null)
    {
        var (summary, changed, savedRule) = await ClassifyEntryWithoutSaveAsync(
            userId,
            entryId,
            purposeId,
            note,
            skip,
            rememberPattern,
            ownedSources: null,
            activePurposes: null,
            ct);
        if (!changed && !savedRule)
        {
            return summary;
        }

        await store.SaveChangesAsync(ct);
        if (changed)
        {
            events.Publish(new FinancialStateChangedEvent(userId));
        }

        return summary;
    }

    private async Task<(EntrySummary Summary, bool EntryChanged, bool RuleSaved)> ClassifyEntryWithoutSaveAsync(
        Guid userId,
        Guid entryId,
        Guid? purposeId,
        string? note,
        bool skip,
        string? rememberPattern,
        Dictionary<Guid, bool>? ownedSources,
        Dictionary<Guid, bool>? activePurposes,
        CancellationToken ct)
    {
        var entry = await store.FindEntryAsync(userId, entryId, ct)
            ?? throw new LedgerRuleException("Không tìm thấy giao dịch.");
        bool ownsSource;
        if (ownedSources is not null && ownedSources.TryGetValue(entry.SourceWalletId, out var cachedOwned))
        {
            ownsSource = cachedOwned;
        }
        else
        {
            ownsSource = await store.OwnsSourceWalletAsync(userId, entry.SourceWalletId, ct);
            if (ownedSources is not null) ownedSources[entry.SourceWalletId] = ownsSource;
        }

        if (!ownsSource)
            throw new LedgerRuleException("Giao dịch thuộc ví đã lưu trữ.");

        var purposeIsActive = false;
        if (!skip && purposeId is Guid id)
        {
            if (activePurposes is not null && activePurposes.TryGetValue(id, out var cachedActive))
            {
                purposeIsActive = cachedActive;
            }
            else
            {
                purposeIsActive = await store.IsPurposeActiveAsync(userId, id, ct);
                if (activePurposes is not null) activePurposes[id] = purposeIsActive;
            }
        }

        if (note?.Length > 500)
            throw new LedgerRuleException("Ghi chú tối đa 500 ký tự.");
        if (note is not null && note.Contains('\0'))
            throw new LedgerRuleException("Ghi chú chứa ký tự không hợp lệ.");

        var hasRemember = !string.IsNullOrWhiteSpace(rememberPattern);
        if (hasRemember && (skip || !entry.IsExpense || purposeId is null))
        {
            throw new LedgerRuleException("Quy tắc gợi ý chỉ áp dụng khi phân loại khoản chi.");
        }

        var changed = entry.Classify(purposeId, purposeIsActive, note, skip);
        var savedRule = false;
        if (hasRemember && purposeId is Guid targetPurpose)
        {
            await UpsertRuleInTransactionAsync(userId, rememberPattern!, isExpense: true, targetPurpose, ct);
            savedRule = true;
        }

        return (Describe(entry), changed, savedRule);
    }

    private async Task<ClassificationRule> UpsertRuleInTransactionAsync(
        Guid userId,
        string pattern,
        bool isExpense,
        Guid purposeWalletId,
        CancellationToken ct)
    {
        if (!isExpense)
        {
            throw new LedgerRuleException("Quy tắc gợi ý hiện chỉ áp dụng cho khoản chi.");
        }

        var (clean, normalized) = ClassificationRule.ValidatePattern(pattern);
        if (!await store.IsPurposeActiveAsync(userId, purposeWalletId, ct))
        {
            throw new LedgerRuleException("Chọn ví mục đích đang hoạt động.");
        }

        var existing = await store.FindClassificationRuleByPatternAsync(userId, normalized, isExpense: true, ct);
        if (existing is not null)
        {
            existing.Pattern = clean;
            existing.PurposeWalletId = purposeWalletId;
            return existing;
        }

        if (await store.CountClassificationRulesAsync(userId, ct) >= ClassificationRule.MaxRulesPerUser)
        {
            throw new LedgerRuleException($"Tối đa {ClassificationRule.MaxRulesPerUser} quy tắc gợi ý.");
        }

        var rule = new ClassificationRule
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Pattern = clean,
            NormalizedPattern = normalized,
            IsExpense = true,
            PurposeWalletId = purposeWalletId,
            CreatedAt = clock.GetUtcNow()
        };
        await store.AddClassificationRuleAsync(rule, ct);
        return rule;
    }

    /// <summary>Edits, moves or removes a manual goal expense in the current transaction.</summary>
    public async Task AdjustManualGoalExpenseInTransactionAsync(
        Guid userId,
        Guid entryId,
        Guid goalId,
        long amountVnd,
        bool remove,
        CancellationToken ct = default,
        Guid? sourceWalletId = null,
        DateTimeOffset? occurredAt = null,
        string? note = null)
    {
        if (!remove)
        {
            InputRules.PositiveAmount.ValidateAndThrow(amountVnd);
            if (note is not null && note.Contains('\0'))
            {
                throw new LedgerRuleException("Ghi chú chứa ký tự không hợp lệ.");
            }

            if (note is { Length: > 500 })
            {
                throw new LedgerRuleException("Ghi chú tối đa 500 ký tự.");
            }

            if (occurredAt is DateTimeOffset when)
            {
                OccurredAtRules.EnsureValid(when, clock.GetUtcNow());
            }
        }

        var entry = await store.FindEntryAsync(userId, entryId, ct);
        if (entry is null || entry.GoalId != goalId)
        {
            throw new LedgerRuleException("Không tìm thấy khoản chi mục tiêu.");
        }

        var wallet = await store.FindSourceWalletAsync(userId, entry.SourceWalletId, ct)
            ?? throw new LedgerRuleException("Không tìm thấy ví nguồn.");
        entry.EnsureGoalAmountChangeAllowed(wallet.Provider is null);

        if (!remove && sourceWalletId is Guid targetWalletId && targetWalletId != entry.SourceWalletId)
        {
            var destinationWallet = await store.FindSourceWalletAsync(userId, targetWalletId, ct);
            if (destinationWallet is null || destinationWallet.Provider is not null)
            {
                throw new LedgerRuleException("Chọn ví nguồn thủ công của bạn.");
            }

            wallet.ValidateManualBalanceChange(entry.AmountVnd);
            destinationWallet.ValidateManualBalanceChange(-amountVnd);
            wallet.ApplyManualBalanceChange(entry.AmountVnd);
            destinationWallet.ApplyManualBalanceChange(-amountVnd);
            entry.ReviseGoalAmount(amountVnd, targetWalletId, occurredAt, note);
        }
        else
        {
            var difference = (remove ? 0 : amountVnd) - entry.AmountVnd;
            wallet.ApplyManualBalanceChange(-difference);
            if (remove)
            {
                entry.Remove();
                events.Publish(new LedgerEntryRemovedEvent(userId, entryId));
            }
            else
            {
                entry.ReviseGoalAmount(amountVnd, null, occurredAt, note);
            }
        }

        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(userId));
    }

    internal async Task CheckManualQuotaAsync(Guid userId, DateTimeOffset now, int requested, CancellationToken ct)
    {
        var dayStart = BusinessCalendar.StartOfDayUtc(BusinessCalendar.ToBusinessDate(now));
        var dayEnd = dayStart.AddDays(1);
        if (await store.CountManualEntriesCreatedInRangeAsync(userId, dayStart, dayEnd, ct) > 200 - requested)
        {
            throw new LedgerRuleException("Đã đạt hạn mức 200 giao dịch thủ công mỗi ngày.");
        }
    }

    internal static (DateTimeOffset FromUtc, DateTimeOffset UntilUtc) ToUtcWindow(DateOnly startOn, DateOnly endOnExclusive) =>
        (BusinessCalendar.StartOfDayUtc(startOn), BusinessCalendar.StartOfDayUtc(endOnExclusive));

    internal static EntrySummary Describe(LedgerEntry entry) =>
        new(entry.Id, entry.SourceWalletId, entry.PurposeWalletId, entry.AmountVnd, entry.IsExpense,
            entry.OccurredAt, entry.Note, entry.ProviderEventId, entry.IsClassified, entry.TransferId, entry.GoalId);
}
