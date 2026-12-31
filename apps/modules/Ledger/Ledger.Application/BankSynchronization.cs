// Purpose: Manage bank account linking, batch-deduplicated movement sync, reconciliation and provider webhook ingestion.
using System.Text.Json;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Notifications;
using Pumo.Shared;
using Pumo.Shared.Validation;

namespace Pumo.Ledger;

/// <summary>Application service managing bank account linking, webhook ingestion and balance reconciliation.</summary>
public sealed class BankSynchronization(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    WalletService wallets,
    TimeProvider clock,
    INotificationPublisher notices,
    IIntegrationEventPublisher events)
{
    private const string XePayProvider = "xepay";
    private static readonly JsonSerializerOptions WebJsonOptions = new(JsonSerializerDefaults.Web);
    private static readonly BankMovementInputValidator MovementValidator = new();

    /// <summary>Returns the subset of candidate provider account identifiers already linked to any wallet.</summary>
    public Task<HashSet<string>> FindLinkedAccountIdsAsync(
        string provider,
        IReadOnlyCollection<string> accountIds,
        CancellationToken ct = default) =>
        accountIds.Count == 0
            ? Task.FromResult(new HashSet<string>(StringComparer.Ordinal))
            : store.FindLinkedAccountIdsAsync(provider, accountIds, ct);

    /// <summary>Returns the provider account linked to the user's wallet.</summary>
    public async Task<string> GetLinkedAccountIdAsync(Guid userId, Guid walletId, string provider, CancellationToken ct = default) =>
        await store.FindLinkedAccountIdAsync(userId, walletId, provider, ct)
        ?? throw new LedgerRuleException("Chọn ví đã liên kết.");

    /// <summary>Marks a linked wallet for reconciliation and publishes a deduplicated sync warning.</summary>
    public Task NotifySyncFailureAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var wallet = await store.FindSourceWalletAsync(userId, walletId, token);
            if (wallet is null || wallet.Provider is null)
            {
                throw new LedgerRuleException("Chọn ví đã liên kết.");
            }

            wallet.RequireReconciliation();
            await store.SaveChangesAsync(token);
            await ReconciliationNotifications.PublishAsync(notices, wallet, clock, token);
        }, ct: ct);

    /// <summary>Restores an archived wallet and attempts best-effort bank reconciliation when it is linked.</summary>
    public async Task<WalletSummary> RestoreAndSyncAsync(
        Guid owner,
        Guid walletId,
        string? name,
        SePayConnectionService sePayConnections,
        IBankGateway? defaultGateway,
        CancellationToken ct = default)
    {
        var wallet = await wallets.RestoreAsync(owner, walletId, name, ct, publishReconciliationNotice: false);
        if (wallet.ProviderAccountId is not null && wallet.Provider is not null)
        {
            IBankGateway? gateway = string.Equals(wallet.Provider, SePayConnectionService.Provider, StringComparison.OrdinalIgnoreCase)
                ? (sePayConnections.IsConfigured ? sePayConnections.CreateUserGateway(owner) : null)
                : defaultGateway;
            try
            {
                if (gateway is null)
                {
                    throw new HttpRequestException("Cổng ngân hàng chưa được cấu hình.");
                }

                wallet = await SynchronizeAsync(owner, walletId, wallet.Provider, gateway, ct);
            }
            catch (Exception error) when (error is HttpRequestException or LedgerRuleException or JsonException or ValidationException ||
                                          (error is OperationCanceledException && !ct.IsCancellationRequested))
            {
                await NotifySyncFailureAsync(owner, walletId, ct);
                wallet = (await wallets.ListWalletsAsync(owner, ct)).Single(x => x.Id == walletId);
            }
        }

        return wallet;
    }

    /// <summary>Lists unlinked XePay accounts visible to the caller.</summary>
    public async Task<BankAccountSummary[]> ListAvailableXePayAccountsAsync(
        Guid ownerId,
        IBankGateway gateway,
        CancellationToken ct = default)
    {
        var accounts = await gateway.ListAccountsAsync(ct);
        var visible = accounts.Where(account => IsXePayAccountVisible(account.Id, ownerId)).ToArray();
        if (visible.Length == 0)
        {
            return [];
        }

        var accountIds = visible.Select(account => account.Id).Distinct(StringComparer.Ordinal).ToArray();
        var linked = await FindLinkedAccountIdsAsync(XePayProvider, accountIds, ct);
        return visible
            .Where(account => !linked.Contains(account.Id))
            .Select(ToAccountSummary)
            .ToArray();
    }

    /// <summary>Opens a development simulator account in XePay and projects it for HTTP responses.</summary>
    public static async Task<BankAccountSummary> OpenXePayAccountAsync(
        Guid ownerId,
        IBankSimulatorGateway simulator,
        string institution,
        string name,
        long openingBalanceVnd,
        CancellationToken ct = default) =>
        ToAccountSummary(await simulator.OpenAccountAsync(ownerId, institution, name, openingBalanceVnd, ct));

    /// <summary>Validates XePay visibility and expected provider balance, then links the account.</summary>
    public async Task<WalletSummary> LinkXePayAccountAsync(
        Guid ownerId,
        IBankGateway gateway,
        string accountId,
        Guid? existingWalletId,
        string? name,
        long? expectedManualBalanceVnd,
        long? expectedProviderBalanceVnd,
        CancellationToken ct = default)
    {
        if (!IsXePayAccountVisible(accountId, ownerId))
        {
            throw new LedgerRuleException("Không tìm thấy tài khoản XePay có thể liên kết.");
        }

        var account = await gateway.ReadAccountAsync(accountId, ct);
        if (expectedProviderBalanceVnd is long expected && account.BalanceVnd != expected)
        {
            throw new LedgerRuleException("Số dư XePay đã thay đổi. Mở lại liên kết để xác nhận số dư mới.");
        }

        return await LinkAsync(ownerId, XePayProvider, account, ct, existingWalletId, name, expectedManualBalanceVnd);
    }

    /// <summary>Deserializes and applies an HMAC-verified XePay webhook JSON payload.</summary>
    public async Task<bool> ApplyXePayWebhookJsonAsync(string json, CancellationToken ct = default)
    {
        BankMovement? movement;
        try
        {
            movement = JsonSerializer.Deserialize<BankMovement>(json, WebJsonOptions);
        }
        catch (JsonException)
        {
            return false;
        }

        if (movement is null)
        {
            return false;
        }

        await ApplyMovementAsync(XePayProvider, movement, ct);
        return true;
    }

    /// <summary>Lists unlinked SePay accounts belonging to the caller's connected SePay profile.</summary>
    public async Task<BankAccountSummary[]> ListAvailableSePayAccountsAsync(
        Guid ownerId,
        SePayConnectionService connections,
        CancellationToken ct = default)
    {
        var gateway = connections.CreateUserGateway(ownerId);
        var accounts = await gateway.ListAccountsAsync(ct);
        if (accounts.Count == 0)
        {
            return [];
        }

        var accountIds = accounts.Select(account => account.Id).Distinct(StringComparer.Ordinal).ToArray();
        var linked = await FindLinkedAccountIdsAsync(SePayConnectionService.Provider, accountIds, ct);
        return accounts
            .Where(account => !linked.Contains(account.Id))
            .Select(ToAccountSummary)
            .ToArray();
    }

    /// <summary>Validates initial balance requirements and links a SePay bank account.</summary>
    public async Task<WalletSummary> LinkSePayAccountAsync(
        Guid ownerId,
        SePayConnectionService connections,
        string accountId,
        Guid? existingWalletId,
        string? name,
        long? expectedManualBalanceVnd,
        long? initialBalanceVnd,
        CancellationToken ct = default)
    {
        if (initialBalanceVnd.HasValue)
        {
            InputRules.OpeningBalance.ValidateAndThrow(initialBalanceVnd.Value);
        }
        if (existingWalletId is null && initialBalanceVnd is null)
        {
            throw new LedgerRuleException("Nhập số dư ban đầu hợp lệ khi liên kết tài khoản SePay.");
        }

        var gateway = connections.CreateUserGateway(ownerId);
        var account = await gateway.ReadAccountAsync(accountId, ct);
        return await LinkAsync(
            ownerId,
            SePayConnectionService.Provider,
            account,
            ct,
            existingWalletId,
            name,
            expectedManualBalanceVnd,
            initialBalanceVnd,
            requireBankConnection: true);
    }

    /// <summary>Explicitly heals a missing SePay webhook registration and runs best-effort backfill on linked wallets.</summary>
    public async Task<SePayConnectionStatus> HealSePayConnectionAsync(
        Guid ownerId,
        SePayConnectionService connections,
        string? effectiveWebhookBaseUrl,
        bool xePayEnabled,
        CancellationToken ct = default)
    {
        using var budgetCts = new CancellationTokenSource(TimeSpan.FromSeconds(5), clock);
        using var healCts = CancellationTokenSource.CreateLinkedTokenSource(ct, budgetCts.Token);
        try
        {
            await connections.EnsureWebhookRegisteredAsync(ownerId, effectiveWebhookBaseUrl, healCts.Token);
            if (connections.IsConfigured && (await connections.GetStatusAsync(ownerId, xePayEnabled, healCts.Token)).Connected)
            {
                var userWallets = await wallets.ListWalletsAsync(ownerId, healCts.Token);
                var gateway = connections.CreateUserGateway(ownerId);
                foreach (var wallet in userWallets.Where(w =>
                             w.ArchivedAt is null &&
                             w.DeletedAt is null &&
                             string.Equals(w.Provider, SePayConnectionService.Provider, StringComparison.OrdinalIgnoreCase)))
                {
                    try
                    {
                        await SynchronizeAsync(ownerId, wallet.Id, SePayConnectionService.Provider, gateway, healCts.Token);
                    }
                    catch (Exception error) when (error is HttpRequestException or LedgerRuleException or JsonException or ValidationException ||
                                                  (error is OperationCanceledException && !ct.IsCancellationRequested && !healCts.IsCancellationRequested))
                    {
                        await NotifySyncFailureAsync(ownerId, wallet.Id, ct);
                    }
                }
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            // Keep POST /heal bounded when upstream SePay exceeds the 5-second budget.
        }

        return await connections.GetStatusAsync(ownerId, xePayEnabled, ct);
    }

    /// <summary>Parses and applies an authenticated SePay webhook payload for the owning account.</summary>
    public async Task<bool> ApplySePayWebhookAsync(Guid userId, JsonElement root, CancellationToken ct = default)
    {
        if (!SePayWebhookParser.TryParseWebhookMovement(root, out var movement, out var subAccount))
        {
            return false;
        }

        // Choose exactly one destination under the same lock as the owner-wide event check.
        MovementValidator.ValidateAndThrow(movement);
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var nonDeletedLinked = await store.ListNonDeletedLinkedWalletsAsync(userId, SePayConnectionService.Provider, token);
            SourceWallet? target = null;
            if (!string.IsNullOrWhiteSpace(subAccount))
            {
                target = nonDeletedLinked.FirstOrDefault(w => string.Equals(w.ProviderAccountId, subAccount, StringComparison.OrdinalIgnoreCase));
                if (target is { ArchivedAt: not null })
                {
                    return;
                }
            }
            target ??= nonDeletedLinked.FirstOrDefault(w =>
                w.ArchivedAt is null && string.Equals(w.ProviderAccountId, movement.AccountId, StringComparison.OrdinalIgnoreCase));
            if (target is null || movement.OccurredAt.ToUniversalTime() < target.LinkedAt ||
                await store.OwnerProviderMovementExistsAsync(userId, SePayConnectionService.Provider, movement.Id, token))
                return;

            await store.AddEntryAsync(new LedgerEntry(movement.AmountVnd, movement.OccurredAt.ToUniversalTime(), movement.Note)
            {
                Id = Guid.NewGuid(), UserId = userId, SourceWalletId = target.Id,
                IsExpense = movement.IsExpense, CreatedAt = clock.GetUtcNow(), ProviderEventId = movement.Id
            }, token);
            target.UpdateBalanceFromMovement(movement with { AccountId = target.ProviderAccountId! });
            await store.SaveChangesAsync(token);
            if (target.AwaitingReconciliation)
                await ReconciliationNotifications.PublishAsync(notices, target, clock, token);
            events.Publish(new FinancialStateChangedEvent(userId));
        }, ct: ct);

        return true;
    }

    /// <summary>Links a provider account to a new or existing manual wallet under account and owner locks.</summary>
    public Task<WalletSummary> LinkAsync(
        Guid userId,
        string provider,
        LinkedAccount account,
        CancellationToken ct = default,
        Guid? existingWalletId = null,
        string? displayName = null,
        long? expectedBalance = null,
        long? initialBalanceVnd = null,
        bool requireBankConnection = false) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            await unitOfWork.AcquireKeyLockAsync($"{provider}:{account.Id}", AdvisoryLockNamespaces.ProviderAccount, token);
            if (requireBankConnection && await store.FindBankConnectionAsync(userId, provider, token) is null)
            {
                throw new LedgerRuleException("Bạn chưa kết nối tài khoản SePay. Hãy bấm Kết nối SePay trước.");
            }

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

    /// <summary>Imports bank movements using one batch deduplication lookup and reconciles the linked wallet.</summary>
    public async Task<WalletSummary> SynchronizeAsync(
        Guid owner,
        Guid walletId,
        string provider,
        IBankGateway gateway,
        CancellationToken ct,
        long? confirmedBalanceVnd = null)
    {
        if (confirmedBalanceVnd.HasValue)
        {
            InputRules.OpeningBalance.ValidateAndThrow(confirmedBalanceVnd.Value);
        }

        var started = clock.GetUtcNow();
        var id = await GetLinkedAccountIdAsync(owner, walletId, provider, ct);
        var snapshot = await gateway.ReadAccountAsync(id, ct);
        var movementPage = await gateway.ListMovementPageAsync(id, ct);
        var orderedMovements = movementPage.Movements
            .Where(x => string.Equals(x.AccountId, id, StringComparison.OrdinalIgnoreCase))
            .Select(x => x with { AccountId = id })
            .OrderBy(x => x.OccurredAt)
            .ThenBy(x => x.IsExpense)
            .ToArray();
        foreach (var movement in orderedMovements)
        {
            MovementValidator.ValidateAndThrow(movement);
        }

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
            var wallet = await store.FindSourceWalletAsync(owner, walletId, token);
            if (wallet?.Provider != provider ||
                !string.Equals(wallet.ProviderAccountId, id, StringComparison.OrdinalIgnoreCase) || wallet.LinkedAt > started ||
                !string.Equals(snapshot.Id, id, StringComparison.OrdinalIgnoreCase))
            {
                throw new LedgerRuleException("Liên kết đã thay đổi. Hãy tải lại ví.");
            }

            if (confirmedBalanceVnd.HasValue && wallet.DeltaBaselineAt is { } existingBaseline && started < existingBaseline)
            {
                throw new LedgerRuleException("Số dư đã được xác nhận mới hơn. Hãy tải lại ví.");
            }

            var linkedSePayAccountIds = provider == SePayConnectionService.Provider
                ? (await store.ListNonDeletedLinkedWalletsAsync(owner, provider, token))
                    .Select(w => w.ProviderAccountId!)
                    .ToHashSet(StringComparer.OrdinalIgnoreCase)
                : new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var candidateMovements = orderedMovements
                .Where(m => string.IsNullOrWhiteSpace(m.SubAccount) ||
                    string.Equals(m.SubAccount, wallet.ProviderAccountId, StringComparison.OrdinalIgnoreCase) ||
                    !linkedSePayAccountIds.Contains(m.SubAccount))
                .Where(m => provider == SePayConnectionService.Provider
                    ? m.OccurredAt.ToUniversalTime() >= wallet.LinkedAt
                    : m.OccurredAt.ToUniversalTime() > wallet.LinkedAt)
                .ToArray();
            var candidateIds = candidateMovements
                .Select(m => m.Id)
                .Distinct(StringComparer.Ordinal)
                .ToArray();
            var existingEventIds = candidateIds.Length == 0
                ? new HashSet<string>(StringComparer.Ordinal)
                : await store.FindExistingProviderEventIdsAsync(wallet.Id, candidateIds, token);
            var ownerEventIds = provider == SePayConnectionService.Provider && candidateIds.Length > 0
                ? await store.FindExistingOwnerProviderEventIdsAsync(owner, provider, candidateIds, token)
                : new HashSet<string>(StringComparer.Ordinal);

            var truncatedHistoryGap = movementPage.IsTruncated &&
                                      orderedMovements.Length > 0 &&
                                      orderedMovements[0].OccurredAt.ToUniversalTime() > (wallet.DeltaBaselineAt ?? wallet.LinkedAt) &&
                                      !existingEventIds.Contains(orderedMovements[0].Id);

            var now = clock.GetUtcNow();
            var movementsAfterConfirmation = new List<BankMovement>();
            if (confirmedBalanceVnd.HasValue)
            {
                // A webhook may have committed while HTTP polling was in flight, even outside the fetched page.
                var storedEntries = await store.ListStoredProviderEntriesAfterAsync(owner, wallet.Id, started, token);
                movementsAfterConfirmation.AddRange(storedEntries.Select(entry => new BankMovement(
                    entry.ProviderEventId!, id, entry.AmountVnd, entry.IsExpense, 0, entry.OccurredAt, entry.Note,
                    HasAuthoritativeBalance: false)));
                wallet.ConfirmDeltaBalance(confirmedBalanceVnd.Value, started);
            }
            var seenEventIds = new HashSet<string>(existingEventIds, StringComparer.Ordinal);
            var newEntries = new List<LedgerEntry>();
            foreach (var movement in candidateMovements)
            {
                if (!seenEventIds.Add(movement.Id))
                {
                    continue;
                }
                if (ownerEventIds.Contains(movement.Id))
                    continue;

                newEntries.Add(new LedgerEntry(movement.AmountVnd, movement.OccurredAt.ToUniversalTime(), movement.Note)
                {
                    Id = Guid.NewGuid(),
                    UserId = wallet.UserId,
                    SourceWalletId = wallet.Id,
                    IsExpense = movement.IsExpense,
                    CreatedAt = now,
                    ProviderEventId = movement.Id
                });
                if (confirmedBalanceVnd.HasValue)
                {
                    if (movement.OccurredAt.ToUniversalTime() > started)
                        movementsAfterConfirmation.Add(movement);
                }
                else if (!truncatedHistoryGap)
                {
                    wallet.UpdateBalanceFromMovement(movement);
                }
                else
                {
                    // Imported for history only; the expense still reduces confirmed money until the owner re-confirms.
                    wallet.RecordUnappliedMovement(movement);
                }
            }

            foreach (var movement in movementsAfterConfirmation
                         .DistinctBy(m => m.Id, StringComparer.Ordinal)
                         .OrderBy(m => m.OccurredAt)
                         .ThenBy(m => m.IsExpense))
            {
                wallet.UpdateBalanceFromMovement(movement);
            }

            if (newEntries.Count > 0)
            {
                await store.AddEntriesAsync(newEntries, token);
            }

            if (!confirmedBalanceVnd.HasValue && truncatedHistoryGap)
            {
                wallet.RequireReconciliation();
            }
            else if (!confirmedBalanceVnd.HasValue)
            {
                wallet.ReconcileBalance(snapshot);
            }

            await store.SaveChangesAsync(token);
            if (wallet.AwaitingReconciliation)
            {
                await ReconciliationNotifications.PublishAsync(notices, wallet, clock, token);
            }
            else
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
        MovementValidator.ValidateAndThrow(movement);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            var owner = await store.FindOwnerByLinkedAccountAsync(provider, movement.AccountId, token);
            if (owner is null || (expectedOwnerId.HasValue && owner.Value != expectedOwnerId.Value))
            {
                return;
            }

            await unitOfWork.AcquireOwnerLockAsync(owner.Value, AdvisoryLockNamespaces.Owner, token);
            var wallet = await store.FindLinkedWalletByAccountAsync(provider, movement.AccountId, token);
            if (wallet is null)
            {
                return;
            }

            var occurredAt = movement.OccurredAt.ToUniversalTime();
            if ((provider == SePayConnectionService.Provider ? occurredAt < wallet.LinkedAt : occurredAt <= wallet.LinkedAt) ||
                (provider == SePayConnectionService.Provider && await store.OwnerProviderMovementExistsAsync(owner.Value, provider, movement.Id, token)) ||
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
            if (wallet.AwaitingReconciliation)
            {
                await ReconciliationNotifications.PublishAsync(notices, wallet, clock, token);
            }
            events.Publish(new FinancialStateChangedEvent(wallet.UserId));
        }, ct: ct);
    }

    /// <summary>Reconciles a linked wallet and resolves synchronization warnings when its balance is healthy.</summary>
    public Task<WalletSummary> ReconcileAsync(Guid userId, string provider, LinkedAccount account, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var wallet = await store.FindLinkedWalletByAccountAsync(provider, account.Id, token);
            if (wallet is null || wallet.UserId != userId)
            {
                throw new LedgerRuleException("Chọn tài khoản đã liên kết.");
            }

            wallet.ReconcileBalance(account);
            await store.SaveChangesAsync(token);
            if (wallet.AwaitingReconciliation)
            {
                await ReconciliationNotifications.PublishAsync(notices, wallet, clock, token);
            }
            else
            {
                await notices.ResolveAsync(userId, "source", wallet.Id, token);
            }

            events.Publish(new FinancialStateChangedEvent(userId));
            return WalletService.Describe(wallet);
        }, ct: ct);

    private static BankAccountSummary ToAccountSummary(LinkedAccount account) =>
        new(account.Id, account.Name, account.BalanceVnd, account.AsOf, account.HasAuthoritativeBalance);

    private static bool IsXePayAccountVisible(string? id, Guid ownerId)
    {
        var parts = id?.Split('-');
        return parts is { Length: 1 or 2 } ||
               (parts is { Length: 3 } && parts[1] == ownerId.ToString("N"));
    }
}
