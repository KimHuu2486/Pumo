// Purpose: Implement source and purpose wallet lifecycle, quota and balance metadata use cases.
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Notifications;
using Pumo.Shared.Validation;

namespace Pumo.Ledger;

/// <summary>Application service managing source and purpose wallet lifecycles and quotas.</summary>
public sealed class WalletService(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    IIntegrationEventPublisher events,
    TimeProvider clock,
    IWalletBudgetCalendar calendar,
    INotificationPublisher? notices = null,
    IEnumerable<IPurposeWalletUsageChecker>? purposeUsageCheckers = null)
{
    private static readonly SourceTypeValidator SourceTypeValidator = new();
    private static readonly WalletAppearanceInputValidator AppearanceValidator = new();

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
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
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
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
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

    /// <summary>Updates a source wallet's name, manual source type, appearance and optional owner-confirmed delta balance.</summary>
    public Task<WalletSummary> UpdateSourceAsync(
        Guid owner,
        Guid id,
        string? name,
        string? type,
        string? color,
        string? icon,
        CancellationToken ct = default,
        long? confirmedBalanceVnd = null)
    {
        if (confirmedBalanceVnd.HasValue)
        {
            InputRules.OpeningBalance.ValidateAndThrow(confirmedBalanceVnd.Value);
        }

        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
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

            if (confirmedBalanceVnd.HasValue)
            {
                wallet.ConfirmDeltaBalance(confirmedBalanceVnd.Value, clock.GetUtcNow());
            }

            (wallet.Color, wallet.Icon) = Appearance(color ?? wallet.Color, icon ?? wallet.Icon);
            await store.SaveChangesAsync(token);
            if (confirmedBalanceVnd.HasValue && !wallet.AwaitingReconciliation && notices is not null)
            {
                await notices.ResolveAsync(owner, "source", wallet.Id, token);
            }

            events.Publish(new FinancialStateChangedEvent(owner));
            return Describe(wallet);
        }, ct: ct);
    }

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
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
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

    /// <summary>Archives a source wallet with history or permanently deletes an empty unused wallet.</summary>
    public Task<WalletSummary> ArchiveAsync(Guid owner, Guid id, CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
            var wallet = await store.FindLifecycleWalletAsync(owner, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví nguồn.");
            if (wallet.ArchivedAt.HasValue || wallet.DeletedAt.HasValue) return Describe(wallet);
            var now = clock.GetUtcNow();
            var wasIncludedInConfirmedBalance = wallet.ExcludeBalanceUntil is null || wallet.ExcludeBalanceUntil <= now;
            if (wallet.BalanceVnd == 0 && !await store.HasSourceHistoryAsync(owner, id, token))
            {
                wallet.Delete(now);
            }
            else wallet.Archive(now);
            await store.SaveChangesAsync(token);
            if (notices is not null)
            {
                await notices.ResolveAsync(owner, "source", wallet.Id, token);
            }
            events.Publish(new SourceWalletArchivedEvent(
                owner,
                id,
                wallet.ArchivedAt.HasValue && wasIncludedInConfirmedBalance && wallet.ConfirmedBalanceVnd > 0));
            events.Publish(new FinancialStateChangedEvent(owner));
            return Describe(wallet);
        }, ct: ct);

    /// <summary>Restores an archived wallet within thirty days and requires reconciliation for linked balances.</summary>
    public Task<WalletSummary> RestoreAsync(Guid owner, Guid id, string? name, CancellationToken ct, bool publishReconciliationNotice = true) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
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
            if (publishReconciliationNotice && wallet.AwaitingReconciliation && notices is not null)
            {
                await ReconciliationNotifications.PublishAsync(notices, wallet, clock, token);
            }
            events.Publish(new FinancialStateChangedEvent(owner));
            return Describe(wallet);
        }, ct: ct);

    /// <summary>Permanently marks an archived source wallet as deleted, releasing its name and provider link while preserving transaction history.</summary>
    public Task DeleteArchivedAsync(Guid owner, Guid id, CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
            var wallet = await store.FindLifecycleWalletAsync(owner, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví nguồn.");
            if (wallet.DeletedAt.HasValue) return;
            if (!wallet.ArchivedAt.HasValue)
            {
                throw new LedgerRuleException("Chỉ có thể xóa vĩnh viễn ví nguồn đang nằm trong Lưu trữ.");
            }

            wallet.Delete(clock.GetUtcNow());
            await store.SaveChangesAsync(token);
            if (notices is not null)
            {
                await notices.ResolveAsync(owner, "source", id, token);
            }

            events.Publish(new FinancialStateChangedEvent(owner));
        }, ct: ct);

    /// <summary>Hard-deletes a purpose wallet only when no transactions, budgets or schedules reference it.</summary>
    public Task DeleteUnusedPurposeAsync(Guid owner, Guid id, CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
            var wallet = await store.FindPurposeWalletAsync(owner, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví mục đích.");
            if (await store.HasAnyEntriesForPurposeAsync(owner, id, token))
            {
                throw new LedgerRuleException("Ví mục đích đã có giao dịch lịch sử, chỉ có thể tạm ngưng.");
            }

            foreach (var checker in purposeUsageCheckers ?? [])
            {
                if (await checker.HasReferencesAsync(owner, id, token))
                {
                    throw new LedgerRuleException("Ví mục đích đang được dùng trong ngân sách hoặc lịch định kỳ, chỉ có thể tạm ngưng.");
                }
            }

            store.RemovePurposeWallet(wallet);
            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(owner));
        }, ct: ct);

    /// <summary>Unlinks a bank account after verifying its account identifier and confirmed balance.</summary>
    public Task<WalletSummary> UnlinkAsync(Guid owner, Guid id, string accountId, long balance, CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
            var wallet = await store.FindSourceWalletAsync(owner, id, token)
                ?? throw new LedgerRuleException("Không tìm thấy ví nguồn đang hoạt động.");
            wallet.Unlink(accountId, balance, clock.GetUtcNow());
            await store.SaveChangesAsync(token);
            if (notices is not null)
            {
                await notices.ResolveAsync(owner, "source", wallet.Id, token);
            }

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
        var normalized = display.ToUpperInvariant();
        if (normalized == SourceWallet.DeletedWalletName.Normalize().ToUpperInvariant())
        {
            throw new LedgerRuleException("Tên ví trùng nhãn hệ thống, vui lòng chọn tên khác.");
        }

        return (display, normalized);
    }

    internal static WalletSummary Describe(SourceWallet wallet) =>
        new(wallet.Id, wallet.Name, wallet.BalanceVnd, wallet.Provider, wallet.AwaitingReconciliation,
            wallet.ProviderAccountId, wallet.SourceType, wallet.Color, wallet.Icon, wallet.BalanceConfirmedAt, wallet.ArchivedAt, wallet.DeletedAt, wallet.ExcludeBalanceUntil, wallet.ConfirmedBalanceVnd);

    internal static PurposeSummary Describe(PurposeWallet wallet) =>
        new(wallet.Id, wallet.Name, wallet.IsActive, wallet.Color, wallet.Icon);

    private static string ValidateSourceType(string type)
    {
        SourceTypeValidator.ValidateAndThrow(type);
        return type;
    }

    private static (string Color, string Icon) Appearance(string color, string icon)
    {
        AppearanceValidator.ValidateAndThrow(new WalletAppearanceInput(color, icon));
        return (color, icon);
    }
}
