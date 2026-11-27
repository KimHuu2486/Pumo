// Purpose: Implement Ledger application use cases, cross-module facades, bank synchronization and reporting.
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Notifications;
using Pumo.Recurring;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Ledger;

/// <summary>Application service managing source and purpose wallet lifecycles and quotas.</summary>
public sealed class WalletService(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    IIntegrationEventPublisher events, TimeProvider clock, IWalletBudgetCalendar calendar)
{
    /// <summary>Lists the user's source wallets, including their lifecycle and bank connection state.</summary>
    public Task<List<WalletSummary>> ListWalletsAsync(Guid userId, CancellationToken ct = default) =>
        store.ListSourceWalletsAsync(userId, ct);

    /// <summary>Lists the user's purpose wallets.</summary>
    public Task<List<PurposeSummary>> ListPurposesAsync(Guid userId, CancellationToken ct = default) =>
        store.ListPurposeWalletsAsync(userId, ct);

    /// <summary>Creates a source wallet after validating its balance, name, appearance and wallet quota.</summary>
    public Task<WalletSummary> CreateWalletAsync(
        Guid userId,
        string name,
        long openingBalance,
        CancellationToken ct = default,
        string? sourceType = null,
        string? color = null,
        string? icon = null)
    {
        InputRules.OpeningBalance.ValidateAndThrow(openingBalance);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            await CheckWalletLimitAsync(userId, source: true, token);
            var (displayName, normalizedName) = WalletName(name);
            if (await store.SourceNameExistsAsync(userId, normalizedName, null, token))
            {
                throw new LedgerRuleException("Tên ví nguồn đã tồn tại.");
            }

            var wallet = new SourceWallet
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                Name = displayName,
                NormalizedName = normalizedName,
                SourceType = ValidateSourceType(sourceType ?? "cash")
            };
            wallet.ApplyManualBalanceChange(openingBalance);
            if (color is not null || icon is not null)
            {
                (wallet.Color, wallet.Icon) = Appearance(color ?? wallet.Color, icon ?? wallet.Icon);
            }

            await store.AddSourceWalletAsync(wallet, token);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return Describe(wallet);
        }, ct: ct);
    }

    /// <summary>Creates a purpose wallet after validating its name, appearance and wallet quota.</summary>
    public Task<PurposeSummary> CreatePurposeAsync(
        Guid userId,
        string name,
        CancellationToken ct = default,
        string? color = null,
        string? icon = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            await CheckWalletLimitAsync(userId, source: false, token);
            var (displayName, normalizedName) = WalletName(name);
            if (await store.PurposeNameExistsAsync(userId, normalizedName, null, token))
            {
                throw new LedgerRuleException("Tên ví mục đích đã tồn tại.");
            }

            var purpose = new PurposeWallet
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                Name = displayName,
                NormalizedName = normalizedName
            };
            if (color is not null || icon is not null)
            {
                (purpose.Color, purpose.Icon) = Appearance(color ?? purpose.Color, icon ?? purpose.Icon);
            }

            await store.AddPurposeWalletAsync(purpose, token);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return Describe(purpose);
        }, ct: ct);

    /// <summary>Updates a source wallet's name, manual source type and appearance.</summary>
    public Task<WalletSummary> UpdateSourceAsync(
        Guid owner,
        Guid id,
        string? name,
        string? type,
        string? color,
        string? icon,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, 0, token);
            var wallet = await store.FindSourceWalletAsync(owner, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví nguồn.");

            if (name is not null)
            {
                var (display, normalized) = WalletName(name);
                if (await store.SourceNameExistsAsync(owner, normalized, id, token))
                {
                    throw new LedgerRuleException("Tên ví nguồn đã tồn tại.");
                }

                (wallet.Name, wallet.NormalizedName) = (display, normalized);
            }

            if (type is not null && wallet.Provider is null)
            {
                wallet.SourceType = ValidateSourceType(type);
            }

            (wallet.Color, wallet.Icon) = Appearance(color ?? wallet.Color, icon ?? wallet.Icon);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(owner));
            return Describe(wallet);
        }, ct: ct);

    /// <summary>Updates a purpose wallet and publishes an event when it is paused.</summary>
    public Task<PurposeSummary> UpdatePurposeAsync(
        Guid owner,
        Guid id,
        string? name,
        bool? active,
        string? color,
        string? icon,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, 0, token);
            var wallet = await store.FindPurposeWalletAsync(owner, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví mục đích.");

            if (name is not null)
            {
                var (display, normalized) = WalletName(name);
                if (await store.PurposeNameExistsAsync(owner, normalized, id, token))
                {
                    throw new LedgerRuleException("Tên ví mục đích đã tồn tại.");
                }

                (wallet.Name, wallet.NormalizedName) = (display, normalized);
            }

            var wasActive = wallet.IsActive;
            wallet.IsActive = active ?? wallet.IsActive;
            (wallet.Color, wallet.Icon) = Appearance(color ?? wallet.Color, icon ?? wallet.Icon);
            await store.SaveChangesAsync(token);
            if (wasActive && !wallet.IsActive)
            {
                events.Publish(new PurposeWalletPausedEvent(owner, wallet.Id));
            }

            events.Publish(new FinancialStateChangedEvent(owner));
            return Describe(wallet);
        }, ct: ct);

    /// <summary>Activates or pauses a purpose wallet and publishes lifecycle events.</summary>
    public Task<PurposeSummary> SetPurposeStatusAsync(Guid userId, Guid id, bool active, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            var purpose = await store.FindPurposeWalletAsync(userId, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví mục đích.");

            var wasActive = purpose.IsActive;
            purpose.IsActive = active;
            await store.SaveChangesAsync(token);
            if (wasActive && !purpose.IsActive)
            {
                events.Publish(new PurposeWalletPausedEvent(userId, purpose.Id));
            }

            events.Publish(new FinancialStateChangedEvent(userId));
            return new PurposeSummary(purpose.Id, purpose.Name, purpose.IsActive, purpose.Color, purpose.Icon);
        }, ct: ct);

    /// <summary>Archives a source wallet with history or permanently deletes an empty unused wallet.</summary>
    public Task<WalletSummary> ArchiveAsync(Guid owner, Guid id, CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, 0, token);
            var wallet = await store.FindLifecycleWalletAsync(owner, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví nguồn.");
            if (wallet.ArchivedAt.HasValue || wallet.DeletedAt.HasValue) return Describe(wallet);
            var now = clock.GetUtcNow();
            var wasIncludedInConfirmedBalance = wallet.ExcludeBalanceUntil is null || wallet.ExcludeBalanceUntil <= now;
            if (wallet.BalanceVnd == 0 && !await store.HasSourceHistoryAsync(owner, id, token))
            {
                wallet.Delete(now);
            }
            else wallet.ArchivedAt = now;
            await store.SaveChangesAsync(token);
            events.Publish(new SourceWalletArchivedEvent(
                owner,
                id,
                wallet.ArchivedAt.HasValue && wasIncludedInConfirmedBalance && wallet.BalanceVnd != 0));
            events.Publish(new FinancialStateChangedEvent(owner));
            return Describe(wallet);
        }, ct: ct);

    /// <summary>Restores an archived wallet within thirty days and requires reconciliation for linked balances.</summary>
    public Task<WalletSummary> RestoreAsync(Guid owner, Guid id, string? name, CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, 0, token);
            var wallet = await store.FindLifecycleWalletAsync(owner, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví nguồn.");
            if (wallet.DeletedAt.HasValue || wallet.ArchivedAt is not { } archived || archived.AddDays(30) <= clock.GetUtcNow())
                throw new LedgerRuleException("Ví không còn trong hạn khôi phục.");
            if (name is not null)
            {
                var (display, normalized) = WalletName(name);
                if (normalized != wallet.NormalizedName &&
                    await store.SourceNameExistsAsync(owner, normalized, id, token))
                    throw new LedgerRuleException("Tên ví đã được dùng. Hãy chọn tên mới.");

                (wallet.Name, wallet.NormalizedName) = (display, normalized);
            }

            wallet.ArchivedAt = null;
            if (wallet.Provider is not null)
            {
                wallet.RequireReconciliation();
                wallet.ExcludeBalanceUntil = await calendar.CurrentPeriodEndAsync(owner, token) ?? DateTimeOffset.MaxValue;
            }
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(owner));
            return Describe(wallet);
        }, ct: ct);

    /// <summary>Unlinks a bank account after verifying its account identifier and confirmed balance.</summary>
    public Task<WalletSummary> UnlinkAsync(Guid owner, Guid id, string accountId, long balance, CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, 0, token);
            var wallet = await store.FindSourceWalletAsync(owner, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví nguồn đang hoạt động.");
            wallet.Unlink(accountId, balance, clock.GetUtcNow());
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(owner));
            return Describe(wallet);
        }, ct: ct);

    internal async Task CheckWalletLimitAsync(Guid userId, bool source, CancellationToken ct)
    {
        var (sourceCount, purposeCount) = await store.CountWalletsAsync(userId, ct);
        if ((source && sourceCount >= 20) || sourceCount + purposeCount >= 100)
        {
            throw new LedgerRuleException("Đã đạt hạn mức ví.");
        }
    }

    internal static (string Display, string Normalized) WalletName(string name)
    {
        InputRules.Name.ValidateAndThrow(name);
        var display = name.Trim().Normalize();
        return (display, display.ToUpperInvariant());
    }

    internal static WalletSummary Describe(SourceWallet wallet) =>
        new(wallet.Id, wallet.Name, wallet.BalanceVnd, wallet.Provider, wallet.AwaitingReconciliation,
            wallet.ProviderAccountId, wallet.SourceType, wallet.Color, wallet.Icon, wallet.BalanceConfirmedAt, wallet.ArchivedAt, wallet.DeletedAt, wallet.ExcludeBalanceUntil);

    internal static PurposeSummary Describe(PurposeWallet wallet) =>
        new(wallet.Id, wallet.Name, wallet.IsActive, wallet.Color, wallet.Icon);

    private static string ValidateSourceType(string type)
    {
        new SourceTypeValidator().ValidateAndThrow(type);
        return type;
    }

    private static (string Color, string Icon) Appearance(string color, string icon)
    {
        new WalletAppearanceInputValidator().ValidateAndThrow(new WalletAppearanceInput(color, icon));
        return (color, icon);
    }
}

/// <summary>Application service managing ledger transactions and implementing Ledger cross-module facades.</summary>
public sealed class LedgerService(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    TimeProvider clock,
    IIntegrationEventPublisher events) : ILedgerQueryFacade, ILedgerCommandFacade
{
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

    /// <summary>Lists users who own source wallets.</summary>
    public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) =>
        store.ListWalletOwnersAsync(ct);

    /// <summary>Counts the user's unclassified ledger entries.</summary>
    public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) =>
        store.CountUnclassifiedEntriesAsync(userId, ct);

    /// <summary>Checks whether the user owns an active purpose wallet.</summary>
    public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) =>
        store.IsPurposeActiveAsync(userId, purposeId, ct);

    /// <summary>Checks whether the user has a manual source wallet.</summary>
    public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) =>
        store.HasManualWalletAsync(userId, ct);

    /// <summary>Checks whether the user owns the specified active source wallet.</summary>
    public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
        store.OwnsSourceWalletAsync(userId, walletId, ct);

    /// <summary>Returns a ledger entry owned by the specified user.</summary>
    public async Task<EntrySummary> GetEntryAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        Describe(await store.FindEntryAsync(userId, id, ct)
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
        new ReportRangeInputValidator().ValidateAndThrow(new ReportRangeInput(startOn, endOnExclusive));
        var (fromUtc, untilUtc) = ToUtcWindow(startOn, endOnExclusive);
        return await store.AggregateScopedReportAsync(userId, fromUtc, untilUtc, sourceWalletId, purposeWalletId, ct);
    }

    /// <summary>Lists the user's ledger entries with bounded pagination.</summary>
    public Task<List<EntrySummary>> ListEntriesAsync(Guid userId, int limit, CancellationToken ct = default, int offset = 0) =>
        store.ListEntriesAsync(userId, Math.Clamp(limit, 1, 200), Math.Max(0, offset), ct);

    /// <summary>Assigns an active purpose wallet to an eligible ledger entry.</summary>
    public Task<EntrySummary> ClassifyAsync(Guid userId, Guid entryId, Guid? purposeId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            var entry = await store.FindEntryAsync(userId, entryId, token)
                ?? throw new LedgerRuleException("Không tìm thấy giao dịch.");

            if (!await store.OwnsSourceWalletAsync(userId, entry.SourceWalletId, token))
                throw new LedgerRuleException("Giao dịch thuộc ví đã lưu trữ.");
            var purposeIsActive = purposeId is Guid id && await store.IsPurposeActiveAsync(userId, id, token);
            if (!entry.Classify(purposeId, purposeIsActive))
            {
                return Describe(entry);
            }

            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return Describe(entry);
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
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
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
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            var entry = await store.FindEntryAsync(userId, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy giao dịch.");
            var wallet = await store.FindSourceWalletAsync(userId, entry.SourceWalletId, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví nguồn.");

            entry.EnsureManualChangeAllowed(wallet.Provider is null);

            if (!remove)
            {
                new ManualEditInputValidator().ValidateAndThrow(new ManualEditInput(amount, occurredAt, note));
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
    public async Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand cmd, CancellationToken ct = default)
    {
        new ManualEntryInputValidator().ValidateAndThrow(new ManualEntryInput(
            cmd.RequestId, cmd.AmountVnd, cmd.OccurredAt, cmd.Note, cmd.IsExpense, cmd.PurposeWalletId, cmd.GoalId));

        var occurredAt = new DateTimeOffset(cmd.OccurredAt.UtcTicks - cmd.OccurredAt.UtcTicks % 10, TimeSpan.Zero);
        var previous = await store.FindEntryIncludingDeletedByRequestAsync(cmd.UserId, cmd.RequestId, ct);
        if (previous is not null)
        {
            if (previous.IsDeleted || previous.SourceWalletId != cmd.SourceWalletId || previous.PurposeWalletId != cmd.PurposeWalletId ||
                previous.IsExpense != cmd.IsExpense || previous.AmountVnd != cmd.AmountVnd ||
                previous.OccurredAt != occurredAt || previous.Note != cmd.Note || previous.GoalId != cmd.GoalId || previous.TransferId.HasValue)
            {
                throw new LedgerRuleException("Mã yêu cầu đã được dùng với dữ liệu khác.");
            }

            return Describe(previous);
        }

        var wallet = await store.FindSourceWalletAsync(cmd.UserId, cmd.SourceWalletId, ct);
        if (wallet is null || wallet.Provider is not null)
        {
            throw new LedgerRuleException("Chọn ví nguồn thủ công của bạn.");
        }

        if (cmd.PurposeWalletId is Guid purposeId && !await store.IsPurposeActiveAsync(cmd.UserId, purposeId, ct))
        {
            throw new LedgerRuleException("Chọn ví mục đích đang hoạt động của bạn.");
        }

        var balanceDelta = cmd.IsExpense ? -cmd.AmountVnd : cmd.AmountVnd;
        wallet.ValidateManualBalanceChange(balanceDelta);

        var now = clock.GetUtcNow();
        await CheckManualQuotaAsync(cmd.UserId, now, 1, ct);

        var entry = new LedgerEntry(cmd.AmountVnd, occurredAt.ToUniversalTime(), cmd.Note)
        {
            Id = Guid.NewGuid(),
            UserId = cmd.UserId,
            SourceWalletId = cmd.SourceWalletId,
            IsExpense = cmd.IsExpense,
            CreatedAt = now,
            RequestId = cmd.RequestId
        };
        entry.RecordManualClassification(cmd.PurposeWalletId, cmd.GoalId);
        wallet.ApplyManualBalanceChange(balanceDelta);
        await store.AddEntryAsync(entry, ct);
        await store.SaveChangesAsync(ct);
        events.Publish(new FinancialStateChangedEvent(cmd.UserId));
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
        var offset = BusinessCalendar.Offset;
        var dayStart = new DateTimeOffset(now.ToOffset(offset).Date, offset).ToUniversalTime();
        var dayEnd = dayStart.AddDays(1);
        if (await store.CountManualEntriesCreatedInRangeAsync(userId, dayStart, dayEnd, ct) > 200 - requested)
        {
            throw new LedgerRuleException("Đã đạt hạn mức 200 giao dịch thủ công mỗi ngày.");
        }
    }

    internal static (DateTimeOffset FromUtc, DateTimeOffset UntilUtc) ToUtcWindow(DateOnly startOn, DateOnly endOnExclusive)
    {
        var offset = BusinessCalendar.Offset;
        var from = new DateTimeOffset(startOn.ToDateTime(TimeOnly.MinValue), offset).ToUniversalTime();
        var until = new DateTimeOffset(endOnExclusive.ToDateTime(TimeOnly.MinValue), offset).ToUniversalTime();
        return (from, until);
    }

    internal static EntrySummary Describe(LedgerEntry entry) =>
        new(entry.Id, entry.SourceWalletId, entry.PurposeWalletId, entry.AmountVnd, entry.IsExpense,
            entry.OccurredAt, entry.Note, entry.ProviderEventId, entry.IsClassified, entry.TransferId, entry.GoalId);
}

/// <summary>Application service managing internal fund transfers across manual and linked source wallets.</summary>
public sealed class LedgerTransfers(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    LedgerService ledger,
    IRecurringQueryFacade recurringQueries,
    TimeProvider clock,
    IIntegrationEventPublisher events)
{
    /// <summary>Transfers money between manual wallets with two ledger entries and request idempotency.</summary>
    public Task<Guid> TransferManualAsync(
        Guid userId,
        Guid requestId,
        Guid fromId,
        Guid toId,
        long amount,
        DateTimeOffset occurredAt,
        string? note,
        CancellationToken ct = default)
    {
        new ManualTransferInputValidator().ValidateAndThrow(
            new ManualTransferInput(requestId, fromId, toId, amount, occurredAt, note));

        occurredAt = new DateTimeOffset(occurredAt.UtcTicks - occurredAt.UtcTicks % 10, TimeSpan.Zero);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            var previous = await store.FindEntryIncludingDeletedByRequestAsync(userId, requestId, token);
            if (previous is not null)
            {
                if (previous.IsDeleted || previous.TransferId is not Guid oldId || previous.SourceWalletId != fromId ||
                    previous.AmountVnd != amount || previous.OccurredAt != occurredAt || previous.Note != note ||
                    !await store.TransferIncomingLegExistsAsync(userId, oldId, toId, token))
                {
                    throw new LedgerRuleException("Mã yêu cầu đã được dùng với dữ liệu khác.");
                }

                return oldId;
            }

            var wallets = await store.FindManualWalletsByIdsAsync(userId, [fromId, toId], token);
            if (!wallets.TryGetValue(fromId, out var from) || !wallets.TryGetValue(toId, out var to))
            {
                throw new LedgerRuleException("Chọn hai ví nguồn thủ công của bạn.");
            }

            from.ValidateManualBalanceChange(-amount);
            to.ValidateManualBalanceChange(amount);

            var now = clock.GetUtcNow();
            await ledger.CheckManualQuotaAsync(userId, now, 2, token);

            var transferId = Guid.NewGuid();
            from.ApplyManualBalanceChange(-amount);
            to.ApplyManualBalanceChange(amount);

            var outgoing = new LedgerEntry(amount, occurredAt, note)
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                SourceWalletId = fromId,
                IsExpense = true,
                CreatedAt = now,
                RequestId = requestId
            };
            var incoming = new LedgerEntry(amount, occurredAt, note)
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                SourceWalletId = toId,
                CreatedAt = now
            };
            outgoing.JoinTransfer(transferId);
            incoming.JoinTransfer(transferId);
            await store.AddEntriesAsync([outgoing, incoming], token);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return transferId;
        }, ct: ct);
    }

    /// <summary>Pairs eligible matching bank transactions as an internal transfer.</summary>
    public Task<Guid> PairTransferAsync(Guid userId, Guid outgoingId, Guid incomingId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            if (await recurringQueries.HasLinkedOccurrenceAsync(userId, outgoingId, token) ||
                await recurringQueries.HasLinkedOccurrenceAsync(userId, incomingId, token))
            {
                throw new LedgerRuleException("Hủy xác nhận kỳ trước khi ghép giao dịch nội bộ.");
            }

            var entries = await store.FindEntriesByIdsAsync(userId, [outgoingId, incomingId], token);
            var outgoing = entries.SingleOrDefault(x => x.Id == outgoingId && x.IsExpense);
            var incoming = entries.SingleOrDefault(x => x.Id == incomingId && !x.IsExpense);
            if (outgoing is null || incoming is null || outgoing.SourceWalletId == incoming.SourceWalletId ||
                outgoing.AmountVnd != incoming.AmountVnd)
            {
                throw new LedgerRuleException("Chọn hai giao dịch ngược chiều, cùng số tiền và khác ví nguồn.");
            }

            if (outgoing.TransferId is Guid previous && incoming.TransferId == previous)
            {
                return previous;
            }

            if (outgoing.TransferId.HasValue || incoming.TransferId.HasValue || outgoing.GoalId.HasValue || incoming.GoalId.HasValue ||
                (outgoing.ProviderEventId is null && incoming.ProviderEventId is null))
            {
                throw new LedgerRuleException("Cặp phải có ít nhất một giao dịch đồng bộ và chưa thuộc cặp khác.");
            }

            if (!await store.OwnsSourceWalletAsync(userId, outgoing.SourceWalletId, token) ||
                !await store.OwnsSourceWalletAsync(userId, incoming.SourceWalletId, token))
                throw new LedgerRuleException("Giao dịch thuộc ví đã lưu trữ.");
            var transferId = Guid.NewGuid();
            outgoing.JoinTransfer(transferId);
            incoming.JoinTransfer(transferId);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return transferId;
        }, ct: ct);

    /// <summary>Creates an idempotent manual counterpart for an imported bank transaction.</summary>
    public Task<Guid> CreateManualCounterpartAsync(Guid userId, Guid linkedEntryId, Guid manualWalletId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            if (await recurringQueries.HasLinkedOccurrenceAsync(userId, linkedEntryId, token))
            {
                throw new LedgerRuleException("Hủy xác nhận kỳ trước khi tạo giao dịch đối ứng.");
            }

            var linked = await store.FindEntryAsync(userId, linkedEntryId, token)
                ?? throw new LedgerRuleException("Không tìm thấy giao dịch đồng bộ.");
            if (linked.ProviderEventId is null || linked.GoalId.HasValue || !await store.OwnsSourceWalletAsync(userId, linked.SourceWalletId, token))
            {
                throw new LedgerRuleException("Chọn giao dịch đồng bộ chưa gắn mục tiêu.");
            }

            if (linked.TransferId is Guid previous)
            {
                if (await store.ManualTransferCounterpartExistsAsync(userId, previous, linkedEntryId, manualWalletId, token))
                {
                    return previous;
                }

                throw new LedgerRuleException("Giao dịch đã thuộc một cặp chuyển nội bộ.");
            }

            var manual = await store.FindSourceWalletAsync(userId, manualWalletId, token);
            if (manual is null || manual.Provider is not null)
            {
                throw new LedgerRuleException("Chọn ví nguồn thủ công.");
            }

            var delta = linked.IsExpense ? linked.AmountVnd : -linked.AmountVnd;
            manual.ValidateManualBalanceChange(delta);

            var now = clock.GetUtcNow();
            await ledger.CheckManualQuotaAsync(userId, now, 1, token);

            var id = Guid.NewGuid();
            linked.JoinTransfer(id);
            manual.ApplyManualBalanceChange(delta);
            var counterpart = new LedgerEntry(linked.AmountVnd, linked.OccurredAt, null)
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                SourceWalletId = manualWalletId,
                IsExpense = !linked.IsExpense,
                CreatedAt = now
            };
            counterpart.JoinTransfer(id);
            await store.AddEntryAsync(counterpart, token);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return id;
        }, ct: ct);
}

/// <summary>Application service managing bank account linking, webhook ingestion and balance reconciliation.</summary>
public sealed class BankSynchronization(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    WalletService wallets,
    TimeProvider clock,
    INotificationPublisher notices,
    IIntegrationEventPublisher events)
{
    private const int ProviderAccountLockNamespace = 13;

    /// <summary>Lists linked account identifiers for the specified provider.</summary>
    public Task<HashSet<string>> LinkedAccountIdsAsync(string provider, CancellationToken ct = default) =>
        store.ListLinkedAccountIdsAsync(provider, ct);

    /// <summary>Returns the provider account linked to the user's wallet.</summary>
    public async Task<string> GetLinkedAccountIdAsync(Guid userId, Guid walletId, string provider, CancellationToken ct = default) =>
        await store.FindLinkedAccountIdAsync(userId, walletId, provider, ct)
        ?? throw new LedgerRuleException("Chọn ví đã liên kết.");

    /// <summary>Marks a linked wallet for reconciliation and publishes a deduplicated sync warning.</summary>
    public Task NotifySyncFailureAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            var wallet = await store.FindSourceWalletAsync(userId, walletId, token);
            if (wallet is null || wallet.Provider is null)
            {
                throw new LedgerRuleException("Chọn ví đã liên kết.");
            }

            wallet.RequireReconciliation();
            await store.SaveChangesAsync(token);
            await notices.PublishAsync(new NotificationRequest(
                userId,
                NotificationKinds.SyncError,
                $"sync:{walletId}:{BusinessCalendar.Today(clock):yyyy-MM-dd}",
                "Đồng bộ ngân hàng cần kiểm tra",
                $"Chưa đồng bộ được ví {wallet.Name}. Số dư đang hiển thị là lần xác nhận gần nhất.",
                "source",
                walletId), token);
        }, ct: ct);

    /// <summary>Links a provider account to a new or existing manual wallet under account and owner locks.</summary>
    public Task<WalletSummary> LinkAsync(
        Guid userId,
        string provider,
        LinkedAccount account,
        CancellationToken ct = default,
        Guid? existingWalletId = null,
        string? displayName = null,
        long? expectedBalance = null,
        long? initialBalanceVnd = null) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            await unitOfWork.AcquireKeyLockAsync($"{provider}:{account.Id}", ProviderAccountLockNamespace, token);

            SourceWallet? existing = null;
            if (existingWalletId is Guid id)
            {
                existing = await store.FindSourceWalletAsync(userId, id, token);
                if (existing is null || existing.Provider is not null)
                {
                    throw new LedgerRuleException("Chọn ví nguồn thủ công của bạn.");
                }

                if (expectedBalance != existing.BalanceVnd)
                {
                    throw new LedgerRuleException("Số dư ví thủ công đã thay đổi. Tải lại trước khi liên kết.");
                }
            }
            else
            {
                await wallets.CheckWalletLimitAsync(userId, source: true, token);
            }

            var (name, normalized) = WalletService.WalletName(displayName ?? existing?.Name ?? account.Name);
            if (await store.LinkedAccountOrNameExistsAsync(provider, account.Id, userId, normalized, existingWalletId, token))
            {
                throw new LedgerRuleException("Tài khoản hoặc tên ví đã được liên kết.");
            }

            var wallet = existing ?? new SourceWallet { Id = Guid.NewGuid(), UserId = userId };
            wallet.Name = name;
            wallet.NormalizedName = normalized;
            var sourceType = account.Id.Split('-', 2)[0] is "nono" or "zolapay" or "shopipay" ? "ewallet" : "bank";
            var effectiveInitialBalance = account.HasAuthoritativeBalance
                ? (long?)null
                : initialBalanceVnd ?? existing?.BalanceVnd;
            wallet.Link(provider, account, sourceType, clock.GetUtcNow(), effectiveInitialBalance);
            if (existing is null)
            {
                wallet.Icon = wallet.SourceType;
                await store.AddSourceWalletAsync(wallet, token);
            }

            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
            return WalletService.Describe(wallet);
        }, ct: ct);

    /// <summary>Imports bank movements and reconciles the linked wallet against a provider snapshot.</summary>
    public async Task<WalletSummary> SynchronizeAsync(Guid owner, Guid walletId, string provider, IBankGateway gateway, CancellationToken ct)
    {
        var started = clock.GetUtcNow();
        var id = await GetLinkedAccountIdAsync(owner, walletId, provider, ct);
        var snapshot = await gateway.ReadAccountAsync(id, ct);
        var movements = await gateway.ListMovementsAsync(id, ct);
        var orderedMovements = movements
            .Where(x => x.AccountId == id)
            .OrderBy(x => x.OccurredAt)
            .ToArray();
        var validator = new BankMovementInputValidator();
        foreach (var movement in orderedMovements)
        {
            validator.ValidateAndThrow(movement);
        }

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, 0, token);
            var wallet = await store.FindSourceWalletAsync(owner, walletId, token);
            if (wallet?.Provider != provider || wallet.ProviderAccountId != id || wallet.LinkedAt > started || snapshot.Id != id)
            {
                throw new LedgerRuleException("Liên kết đã thay đổi. Hãy tải lại ví.");
            }

            var now = clock.GetUtcNow();
            var seenEventIds = new HashSet<string>(StringComparer.Ordinal);
            var newEntries = new List<LedgerEntry>();
            foreach (var movement in orderedMovements)
            {
                var occurredAt = movement.OccurredAt.ToUniversalTime();
                if (occurredAt <= wallet.LinkedAt ||
                    !seenEventIds.Add(movement.Id) ||
                    await store.ProviderMovementExistsAsync(wallet.Id, movement.Id, token))
                {
                    continue;
                }

                newEntries.Add(new LedgerEntry(movement.AmountVnd, occurredAt, movement.Note)
                {
                    Id = Guid.NewGuid(),
                    UserId = wallet.UserId,
                    SourceWalletId = wallet.Id,
                    IsExpense = movement.IsExpense,
                    CreatedAt = now,
                    ProviderEventId = movement.Id
                });
                wallet.UpdateBalanceFromMovement(movement);
            }

            if (newEntries.Count > 0)
            {
                await store.AddEntriesAsync(newEntries, token);
            }

            wallet.ReconcileBalance(snapshot);
            await store.SaveChangesAsync(token);
            if (!wallet.AwaitingReconciliation)
            {
                await notices.ResolveAsync(owner, "source", wallet.Id, token);
            }

            events.Publish(new FinancialStateChangedEvent(owner));
            return WalletService.Describe(wallet);
        }, ct: ct);
    }

    /// <summary>Imports a new bank movement once, enforcing the link boundary and optional owner isolation.</summary>
    public Task ApplyMovementAsync(string provider, BankMovement movement, CancellationToken ct = default, Guid? expectedOwnerId = null)
    {
        new BankMovementInputValidator().ValidateAndThrow(movement);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            var owner = await store.FindOwnerByLinkedAccountAsync(provider, movement.AccountId, token);
            if (owner is null || (expectedOwnerId.HasValue && owner.Value != expectedOwnerId.Value))
            {
                return;
            }

            await unitOfWork.AcquireOwnerLockAsync(owner.Value, 0, token);
            var wallet = await store.FindLinkedWalletByAccountAsync(provider, movement.AccountId, token);
            if (wallet is null)
            {
                return;
            }

            var occurredAt = movement.OccurredAt.ToUniversalTime();
            if (occurredAt <= wallet.LinkedAt ||
                await store.ProviderMovementExistsAsync(wallet.Id, movement.Id, token))
            {
                return;
            }

            await store.AddEntryAsync(new LedgerEntry(movement.AmountVnd, occurredAt, movement.Note)
            {
                Id = Guid.NewGuid(),
                UserId = wallet.UserId,
                SourceWalletId = wallet.Id,
                IsExpense = movement.IsExpense,
                CreatedAt = clock.GetUtcNow(),
                ProviderEventId = movement.Id
            }, token);

            wallet.UpdateBalanceFromMovement(movement);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(wallet.UserId));
        }, ct: ct);
    }

    /// <summary>Reconciles a linked wallet and resolves synchronization warnings when its balance is healthy.</summary>
    public Task<WalletSummary> ReconcileAsync(Guid userId, string provider, LinkedAccount account, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            var wallet = await store.FindLinkedWalletByAccountAsync(provider, account.Id, token);
            if (wallet is null || wallet.UserId != userId)
            {
                throw new LedgerRuleException("Chọn tài khoản đã liên kết.");
            }

            wallet.ReconcileBalance(account);
            await store.SaveChangesAsync(token);
            if (!wallet.AwaitingReconciliation)
            {
                await notices.ResolveAsync(userId, "source", wallet.Id, token);
            }

            events.Publish(new FinancialStateChangedEvent(userId));
            return WalletService.Describe(wallet);
        }, ct: ct);
}

/// <summary>Application query service computing date-bounded cashflow breakdowns.</summary>
public sealed class LedgerReports(ILedgerStore store)
{
    /// <summary>Returns spending groups for a validated business date range.</summary>
    public Task<List<SpendingGroup>> ReportAsync(Guid userId, DateOnly start, DateOnly end, CancellationToken ct = default)
    {
        new ReportRangeInputValidator().ValidateAndThrow(new ReportRangeInput(start, end));
        var (fromUtc, untilUtc) = LedgerService.ToUtcWindow(start, end);
        return store.AggregateReportAsync(userId, fromUtc, untilUtc, ct);
    }
}
