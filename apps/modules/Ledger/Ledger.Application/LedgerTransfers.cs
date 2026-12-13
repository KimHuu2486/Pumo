// Purpose: Implement internal fund transfers, bank transfer pairing and manual counterpart creation.
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Recurring;

namespace Pumo.Ledger;

/// <summary>Application service managing internal fund transfers across manual and linked source wallets.</summary>
public sealed class LedgerTransfers(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    LedgerService ledger,
    IRecurringQueryFacade recurringQueries,
    TimeProvider clock,
    IIntegrationEventPublisher events)
{
    private static readonly ManualTransferInputValidator ManualTransferValidator = new();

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
        ManualTransferValidator.ValidateAndThrow(
            new ManualTransferInput(requestId, fromId, toId, amount, occurredAt, note));
        OccurredAtRules.EnsureValid(occurredAt, clock.GetUtcNow());

        occurredAt = new DateTimeOffset(occurredAt.UtcTicks - occurredAt.UtcTicks % 10, TimeSpan.Zero);
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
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

    /// <summary>Soft-deletes both legs of a manual transfer and reverses their balances atomically.</summary>
    public Task DeleteManualTransferAsync(Guid userId, Guid transferId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            const string ineligible = "Chỉ xóa được khoản chuyển nội bộ giữa hai ví thủ công đang sử dụng.";
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var legs = await store.FindTransferLegsIncludingDeletedAsync(userId, transferId, token);
            if (legs.Count == 0)
            {
                throw new LedgerRuleException("Không tìm thấy khoản chuyển nội bộ.");
            }

            var active = legs.Where(x => !x.IsDeleted).ToList();
            if (active.Count == 0)
            {
                return;
            }

            if (active.Count != 2 || active.Any(x => x.ProviderEventId is not null || x.GoalId.HasValue))
            {
                throw new LedgerRuleException(ineligible);
            }

            var outgoing = active.Find(x => x.IsExpense);
            var incoming = active.Find(x => !x.IsExpense);
            if (outgoing is null || incoming is null || outgoing.AmountVnd != incoming.AmountVnd ||
                outgoing.SourceWalletId == incoming.SourceWalletId)
            {
                throw new LedgerRuleException(ineligible);
            }

            var wallets = await store.FindManualWalletsByIdsAsync(userId, [outgoing.SourceWalletId, incoming.SourceWalletId], token);
            if (!wallets.TryGetValue(outgoing.SourceWalletId, out var from) ||
                !wallets.TryGetValue(incoming.SourceWalletId, out var to) ||
                await recurringQueries.HasLinkedOccurrenceAsync(userId, outgoing.Id, token) ||
                await recurringQueries.HasLinkedOccurrenceAsync(userId, incoming.Id, token))
            {
                throw new LedgerRuleException(ineligible);
            }

            from.ValidateManualBalanceChange(outgoing.AmountVnd);
            to.ValidateManualBalanceChange(-incoming.AmountVnd);
            from.ApplyManualBalanceChange(outgoing.AmountVnd);
            to.ApplyManualBalanceChange(-incoming.AmountVnd);
            foreach (var leg in active)
            {
                leg.Remove();
                events.Publish(new LedgerEntryRemovedEvent(userId, leg.Id));
            }

            await store.SaveChangesAsync(token);
            events.Publish(new FinancialStateChangedEvent(userId));
        }, ct: ct);

    /// <summary>Pairs eligible matching bank transactions as an internal transfer.</summary>
    public Task<Guid> PairTransferAsync(Guid userId, Guid outgoingId, Guid incomingId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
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

            // FR-2-07: manual entries recorded before a wallet was linked are read-only history.
            foreach (var manualLeg in new[] { outgoing, incoming }.Where(x => x.ProviderEventId is null))
            {
                var manualWallet = await store.FindSourceWalletAsync(userId, manualLeg.SourceWalletId, token);
                if (manualWallet is null || manualWallet.Provider is not null)
                {
                    throw new LedgerRuleException("Giao dịch thủ công của ví đã liên kết ngân hàng chỉ được xem.");
                }
            }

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
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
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
            if (manual is null || manual.Provider is not null || manualWalletId == linked.SourceWalletId)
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
