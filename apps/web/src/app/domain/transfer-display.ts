/** Purpose: Resolve transfer labels and wallet directions from loaded ledger legs. */
import type { FinancialSnapshot, LedgerTransaction } from '../models/index';

/** Name one transfer leg by its direction. @param type Transaction type. @returns Outgoing or incoming label. */
export function transferLegLabel(type: LedgerTransaction['type']): string {
  return type === 'expense' ? 'Chuyển đi' : 'Nhận chuyển';
}

/** Index complete transfer directions before any row filtering or slicing. @param state Workspace snapshot. @returns Direction text keyed by transfer ID. */
export function getTransferDirections(
  state: FinancialSnapshot,
): Map<string, string> {
  const directions = new Map<string, string>();
  if (!('goals' in state)) return directions;

  const sourceNames = new Map<string, string>();
  for (const source of state.sources) {
    sourceNames.set(
      source.id,
      source.status === 'deleted' ? 'Ví đã xóa' : source.name,
    );
  }

  const legs = new Map<
    string,
    Partial<Record<LedgerTransaction['type'], string>>
  >();
  for (const transaction of state.transactions) {
    if (!transaction.internal || !transaction.transferId) continue;
    const name = sourceNames.get(transaction.sourceId);
    if (!name) continue;
    const pair = legs.get(transaction.transferId) ?? {};
    pair[transaction.type] = name;
    legs.set(transaction.transferId, pair);
  }

  for (const [id, pair] of legs) {
    if (pair.expense && pair.income) {
      directions.set(id, `${pair.expense} → ${pair.income}`);
    }
  }
  return directions;
}
