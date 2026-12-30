/** Purpose: Compare allowlisted local ledger values without retaining snapshots, credentials or raw request bodies. */
import {
  getLedgerSummary,
  getLedgerSourceBalance,
  getLedgerBudget,
} from '../app/domain/phase2-selectors';
import type { LedgerState } from '../app/models';

type Value = number | string | boolean | undefined;
export interface Change {
  table: string;
  row: string;
  field: string;
  before: Value;
  after: Value;
  money: boolean;
}
const numeric = new Set([
  'amount',
  'target',
  'held',
  'used',
  'openingBalance',
  'plannedAmount',
  'linkedBalance',
]);
/** Calculate display-only changes between two snapshots for the same owner. @param previous Prior ledger. @param next Committed ledger. @returns Modified fields. */
export function ledgerDiff(
  previous: LedgerState | null,
  next: LedgerState | null,
): Change[] {
  if (
    !previous ||
    !next ||
    previous.profile.id !== next.profile.id ||
    previous === next
  )
    return [];
  const changes: Change[] = [];
  /** Preserve only changed values. @param table Sandbox collection. @param row Record. @param field Column. @param before Original value. @param after New value. @param money Integer currency. @returns Nothing. */
  function add(
    table: string,
    row: string,
    field: string,
    before: Value,
    after: Value,
    money = false,
  ) {
    if (before !== after)
      changes.push({ table, row, field, before, after, money });
  }
  const a = getLedgerSummary(previous),
    b = getLedgerSummary(next);
  for (const key of [
    'assets',
    'unallocated',
    'budgetRemaining',
    'goalHeld',
    'shortfall',
  ] as const)
    add('Tổng quan', '', key, a[key], b[key], true);
  add(
    'Tổng quan',
    '',
    'transactions',
    previous.transactions.length,
    next.transactions.length,
  );
  add('Tổng quan', '', 'revision', previous.revision, next.revision);
  /** Compare selected columns by stable ID, including additions and deletions. @param table Collection. @param left Before. @param right After. @param keys Allowed fields. @returns Nothing. */
  function compare<T extends { id: string }>(
    table: string,
    left: T[],
    right: T[],
    keys: (keyof T)[],
  ) {
    const old = new Map<string, T>(),
      fresh = new Map<string, T>();
    for (const item of left) old.set(item.id, item);
    for (const item of right) fresh.set(item.id, item);
    for (const id of new Set([...old.keys(), ...fresh.keys()])) {
      const prev = old.get(id),
        current = fresh.get(id);
      if (prev === current) continue;
      for (const key of keys) {
        const x: unknown = prev?.[key],
          y: unknown = current?.[key];
        if (
          (x == null ||
            typeof x === 'number' ||
            typeof x === 'boolean' ||
            typeof x === 'string') &&
          (y == null ||
            typeof y === 'number' ||
            typeof y === 'boolean' ||
            typeof y === 'string')
        )
          add(
            table,
            id,
            String(key),
            x ?? undefined,
            y ?? undefined,
            numeric.has(String(key)),
          );
      }
    }
  }
  for (const wallet of next.sources) {
    const old = previous.sources.find(
      /** Match wallet. @returns Same ID. */ ({ id }) => id === wallet.id,
    );
    add(
      'Ví nguồn',
      wallet.name,
      'balanceVnd',
      old ? getLedgerSourceBalance(previous, wallet.id) : undefined,
      getLedgerSourceBalance(next, wallet.id),
      true,
    );
  }
  for (const wallet of next.purposes) {
    if (wallet.kind !== 'expense') continue;
    const from = getLedgerBudget(previous, wallet.id),
      to = getLedgerBudget(next, wallet.id);
    for (const field of ['limit', 'spent', 'remaining'] as const)
      add('Ngân sách', wallet.name, field, from[field], to[field], true);
  }
  compare('Giao dịch', previous.transactions, next.transactions, [
    'amount',
    'type',
    'sourceId',
    'purposeId',
    'goalId',
    'occurredAt',
    'classification',
    'transferId',
    'note',
  ]);
  compare('Ví nguồn', previous.sources, next.sources, [
    'name',
    'active',
    'openingBalance',
    'status',
    'sourceType',
    'color',
    'icon',
    'linkedBalance',
  ]);
  compare('Ví mục đích', previous.purposes, next.purposes, [
    'name',
    'active',
    'status',
    'color',
    'icon',
  ]);
  compare('Phân bổ', previous.allocations, next.allocations, [
    'purposeId',
    'goalId',
    'amount',
    'kind',
    'periodId',
  ]);
  compare('Mục tiêu', previous.goals, next.goals, [
    'name',
    'target',
    'held',
    'used',
    'status',
    'deletedAt',
    'color',
    'icon',
  ]);
  compare('Lịch định kỳ', previous.schedules, next.schedules, [
    'name',
    'amount',
    'status',
    'nextDueDate',
    'unit',
    'interval',
  ]);
  compare('Kỳ đến hạn', previous.occurrences, next.occurrences, [
    'amount',
    'status',
    'transactionId',
    'dueDate',
  ]);
  compare('Thông báo', previous.notifications, next.notifications, [
    'type',
    'read',
    'conditionActive',
  ]);
  compare('Kỳ ngân sách', previous.periods, next.periods, [
    'start',
    'end',
    'processed',
  ]);
  return changes;
}
