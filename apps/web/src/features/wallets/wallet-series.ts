/** Purpose: Derive per-source daily balance sparkline series and day-grouped transaction summaries. */
import type { LedgerState, LedgerTransaction } from '../../app/models/index';

/** Parse YYYY-MM-DD as UTC midnight milliseconds for timezone-safe day iteration.
 * @param iso Calendar date string YYYY-MM-DD.
 * @returns Epoch milliseconds.
 */
function parseIsoDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1);
}

/** Format UTC midnight epoch milliseconds back to YYYY-MM-DD.
 * @param ms Epoch milliseconds.
 * @returns Calendar date string.
 */
function formatIsoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Derive daily ending balance for one source wallet from period.start through min(today, period.end).
 * @param state Ledger snapshot.
 * @param sourceId Target source wallet identifier.
 * @param period Active budget period bounds.
 * @param today Active business calendar date.
 * @returns Ordered array of daily balances (including internal transfers in and out).
 */
export function getSourceDailyBalances(
  state: LedgerState,
  sourceId: string,
  period: { start: string; end: string },
  today: string,
): number[] {
  const source = state.sources.find(
    /** Match target source wallet. @param item Source wallet. @returns Match flag. */ (
      item,
    ) => item.id === sourceId,
  );
  if (!source) return [];
  const startDay = period.start.slice(0, 10);
  const clampedEnd =
    today.slice(0, 10) < period.end.slice(0, 10)
      ? today.slice(0, 10)
      : period.end.slice(0, 10);
  if (clampedEnd < startDay) return [];

  const dailyDeltas = new Map<string, number>();
  let beforeStartDelta = 0;
  for (const tx of state.transactions) {
    if (tx.sourceId !== sourceId) continue;
    const day = tx.occurredAt.slice(0, 10);
    const delta = tx.type === 'income' ? tx.amount : -tx.amount;
    if (day < startDay) {
      beforeStartDelta += delta;
    } else if (day <= clampedEnd) {
      dailyDeltas.set(day, (dailyDeltas.get(day) ?? 0) + delta);
    }
  }

  const startMs = parseIsoDay(startDay);
  const endMs = parseIsoDay(clampedEnd);
  const result: number[] = [];
  let running = source.openingBalance + beforeStartDelta;
  for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
    const day = formatIsoDay(ms);
    running += dailyDeltas.get(day) ?? 0;
    result.push(running);
  }

  if (source.mode === 'linked' && source.linkedBalance !== undefined) {
    const last = result[result.length - 1] ?? 0;
    const offset = source.linkedBalance - last;
    return result.map(
      /** Align linked wallet series to authoritative linked balance snapshot. @param v Computed balance. @returns Adjusted balance. */ (
        v,
      ) => v + offset,
    );
  }

  return result;
}

/** Group ordered transactions by calendar day and compute each day's external net cashflow.
 * @param rows Ordered transaction list.
 * @returns Day buckets preserving input order with net excluding internal transfers.
 */
export function groupTransactionsByDay(
  rows: readonly LedgerTransaction[],
): { date: string; net: number; rows: LedgerTransaction[] }[] {
  const groups: { date: string; net: number; rows: LedgerTransaction[] }[] = [];
  for (const tx of rows) {
    const date = tx.occurredAt.slice(0, 10);
    let bucket = groups[groups.length - 1];
    if (!bucket || bucket.date !== date) {
      bucket = { date, net: 0, rows: [] };
      groups.push(bucket);
    }
    bucket.rows.push(tx);
    if (!tx.internal) {
      bucket.net += tx.type === 'income' ? tx.amount : -tx.amount;
    }
  }
  return groups;
}
