/** Purpose: Return one deterministic local banking catch-up batch without network access or a backend simulator. */
import type { LedgerState } from '../models/index';
import { businessNow } from './api-client';
import { applyFinance } from '../domain/phase2-finance';
import { applyRecurring } from '../domain/phase2-recurring';
/** Receive the documented sample batch once for each supported active linked source. @param ledger Current owner ledger. @param onlySource Optional source restored in this operation. @returns Candidate with accepted batches or explicit sync error notifications. */
export function catchUpLinkedSources(
  ledger: LedgerState,
  onlySource?: string,
): LedgerState {
  let candidate = ledger;
  const balances: Record<string, number> = {
    'bank-a': 500000,
    'bank-b': 300000,
    ewallet: 250000,
  };
  for (const source of ledger.sources) {
    if (
      source.mode !== 'linked' ||
      !source.active ||
      (onlySource && source.id !== onlySource) ||
      !source.linkedAccountId
    )
      continue;
    const external = source.linkedAccountId;
    const balance = balances[external];
    const batchId = `mock-${external}-20261111-v1`;
    if (
      balance === undefined ||
      source.syncBatchIds.includes(batchId) ||
      (source.syncVersion ?? 0) >= 1
    )
      continue;
    try {
      candidate = applyFinance(candidate, {
        type: 'receiveSyncBatch',
        sourceId: source.id,
        batchId,
        version: 1,
        balance: Math.max(balance - 120000, 0),
        transactions: [
          {
            externalId: `mock-${external}-expense-20261111`,
            type: 'expense',
            amount: 120000,
            occurredAt: businessNow(),
            note: 'Chi tiêu sau liên kết',
          },
        ],
      });
    } catch {
      candidate = applyRecurring(candidate, {
        type: 'recordSyncError',
        sourceId: source.id,
        message:
          'Chưa thể lấy bổ sung biến động. Số dư đã biết được giữ nguyên.',
        failureId: batchId,
      });
    }
  }
  return candidate;
}
