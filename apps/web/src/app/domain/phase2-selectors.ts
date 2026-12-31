/** Purpose: Derive all phase two balances, budgets, goals, quota and report values from ledger records. */
import type {
  LedgerGoal,
  LedgerState,
  LedgerTransaction,
} from '../models/index';
import type { TransactionFilter } from '../models/index';
import { apiMode, businessNow } from '../data/api-client';
import { getScenarioDate } from './dates';

export const DELETED_GOAL_LABEL = 'Mục tiêu đã xóa';

/** Checks whether a goal is visible in planning lists. @param goal Savings goal. @returns Whether the goal is visible. */
export function isVisibleGoal(goal: LedgerGoal): boolean {
  return !goal.deletedAt;
}

/** Finds a goal that can still be shown by name. @param goals Ledger goals. @param id Referenced goal ID. @returns Visible goal, if found. */
export function getVisibleGoal(
  goals: readonly LedgerGoal[],
  id: string,
): LedgerGoal | undefined {
  for (const goal of goals)
    if (goal.id === id && isVisibleGoal(goal)) return goal;
  return undefined;
}
/** Checks whether a transaction belongs in the pending classification queue (excludes permanently deleted source wallets).
 * @param state Ledger or legacy snapshot exposing source wallets.
 * @param tx Transaction with an optional classification.
 * @returns True when pending classification on an active or recoverable archived source wallet.
 */
export function isActionablePendingTransaction(
  state: { sources: readonly { id: string; status?: string }[] },
  tx: { sourceId: string; classification?: string },
): boolean {
  if (tx.classification !== 'pending') return false;
  const source = state.sources.find(
    /** Matches the transaction's source wallet. @param item Source wallet. @returns Match flag. */ (
      item,
    ) => item.id === tx.sourceId,
  );
  return Boolean(source && source.status !== 'deleted');
}
/** Checks whether a transaction is pending classification on an active (non-archived, non-deleted) source wallet.
 * @param state Ledger or legacy snapshot exposing source wallets.
 * @param tx Transaction with an optional classification.
 * @returns True when pending classification on an active source wallet.
 */
export function isActivePendingTransaction(
  state: { sources: readonly { id: string; status?: string }[] },
  tx: { sourceId: string; classification?: string },
): boolean {
  if (tx.classification !== 'pending') return false;
  const source = state.sources.find(
    /** Matches the transaction's source wallet. @param item Source wallet. @returns Match flag. */ (
      item,
    ) => item.id === tx.sourceId,
  );
  return Boolean(source && source.status === 'active');
}
/** Derive source balance with linked snapshots as authority. @param state Ledger. @param id Source ID. @returns Balance. */
export function getLedgerSourceBalance(state: LedgerState, id: string): number {
  for (const source of state.sources)
    if (source.id === id) {
      if (source.mode === 'linked') return source.linkedBalance ?? 0;
      let balance = source.openingBalance;
      for (const tx of state.transactions)
        if (tx.sourceId === id)
          balance += tx.type === 'income' ? tx.amount : -tx.amount;
      return balance;
    }
  throw new Error('Nguồn tiền không tồn tại');
}
/** Derive a purpose budget in its actual period. @param state Ledger. @param purposeId Purpose. @param periodId Period, defaults current. @returns Budget metrics. */
export function getLedgerBudget(
  state: LedgerState,
  purposeId: string,
  periodId = state.period.id,
) {
  let limit = 0;
  let spent = 0;
  const period = state.periods.find(match);
  /** Match requested period. @param item Period. @returns Whether matched. */
  function match(item: LedgerState['period']): boolean {
    return item.id === periodId;
  }
  if (!period) throw new Error('Ngày chưa có kỳ ngân sách');
  for (const item of state.allocations)
    if (item.periodId === periodId && item.purposeId === purposeId)
      limit += item.amount;
  for (const tx of state.transactions)
    if (
      !tx.internal &&
      tx.type === 'expense' &&
      tx.purposeId === purposeId &&
      tx.occurredAt.slice(0, 10) >= period.start &&
      tx.occurredAt.slice(0, 10) <= period.end
    )
      spent += tx.amount;
  if (apiMode && (period.closed || state.hitEntryCap)) {
    const bundle = state.periodBundles?.find(
      /** Matches the server summary to this period. @param item Complete period summary. @returns Whether it matches. */
      (item) => item.periodId === periodId,
    );
    if (bundle) {
      const line = bundle.lines.find(
        /** Matches the purpose budget line. @param item Server budget line. @returns Whether it matches. */
        (item) => item.purposeId === purposeId,
      );
      if (line) {
        spent += line.truncatedSpentVnd;
      }
    }
  }
  const ratio = limit > 0 ? spent / limit : null;
  const status =
    ratio === null
      ? 'unallocated'
      : ratio > 1
        ? 'over'
        : ratio === 1
          ? 'exhausted'
          : ratio >= 0.8
            ? 'near'
            : 'normal';
  return {
    limit,
    spent,
    remaining: Math.max(limit - spent, 0),
    over: Math.max(spent - limit, 0),
    ratio,
    status,
  };
}
/** Check whether a source contributes to assets, including any reconciliation hold.
 * @param source Ledger source wallet.
 * @returns Whether its balance belongs in the asset breakdown.
 */
export function countsTowardsAssets(
  source: LedgerState['sources'][number],
): boolean {
  return (
    source.active &&
    source.status === 'active' &&
    (!source.excludeBalanceUntil ||
      Date.parse(source.excludeBalanceUntil) <= Date.parse(businessNow()))
  );
}
/** Derive finance totals without hidden per-screen copies. @param state Ledger. @returns Assets, reservations, available money and deficit. */
export function getLedgerSummary(state: LedgerState) {
  let assets = 0;
  let budgetRemaining = 0;
  let goalHeld = state.legacyReservedGoalAmount;
  for (const source of state.sources)
    if (countsTowardsAssets(source))
      assets += getLedgerSourceBalance(state, source.id);
  for (const purpose of state.purposes)
    if (purpose.kind === 'expense')
      budgetRemaining += getLedgerBudget(state, purpose.id).remaining;
  for (const goal of state.goals) goalHeld += goal.held;
  const reserved = budgetRemaining + goalHeld;
  return {
    assets,
    budgetRemaining,
    goalHeld,
    reserved,
    unallocated: Math.max(assets - reserved, 0),
    shortfall: Math.max(reserved - assets, 0),
  };
}
export type AllocationItemId =
  `purpose:${string}` | `goal:${string}` | 'other-reserved' | 'unallocated';
export interface AllocationSegment {
  id: AllocationItemId;
  label: string;
  color: string | null;
  value: number;
  limit?: number;
  spent?: number;
  parts?: { label: string; value: number }[];
}
/** Decompose total assets into allocation strip segments matching getLedgerSummary. @param state Ledger snapshot. @returns Ordered segments and summary totals. */
export function getAllocationSegments(state: LedgerState): {
  segments: AllocationSegment[];
  reserved: number;
  unallocated: number;
  shortfall: number;
  reservedShare: number;
} {
  const summary = getLedgerSummary(state);
  const segments: AllocationSegment[] = [];
  const otherParts: { label: string; value: number }[] = [];
  for (const purpose of state.purposes) {
    if (purpose.kind !== 'expense') continue;
    const budget = getLedgerBudget(state, purpose.id);
    if (purpose.active && purpose.status === 'active') {
      segments.push({
        id: `purpose:${purpose.id}`,
        label: purpose.name,
        color: purpose.color,
        value: budget.remaining,
        limit: budget.limit,
        spent: budget.spent,
      });
    } else if (budget.remaining > 0) {
      otherParts.push({
        label: purpose.status === 'deleted' ? 'Ví đã xóa' : purpose.name,
        value: budget.remaining,
      });
    }
  }
  for (const goal of state.goals) {
    if (goal.status === 'active') {
      segments.push({
        id: `goal:${goal.id}`,
        label: goal.name,
        color: goal.color,
        value: goal.held,
      });
    } else if (goal.held > 0) {
      otherParts.push({ label: goal.name, value: goal.held });
    }
  }
  if (state.legacyReservedGoalAmount > 0) {
    otherParts.push({
      label: 'Mục tiêu cũ',
      value: state.legacyReservedGoalAmount,
    });
  }
  if (otherParts.length > 0) {
    let otherTotal = 0;
    for (const part of otherParts) otherTotal += part.value;
    segments.push({
      id: 'other-reserved',
      label: 'Khoản giữ khác',
      color: null,
      value: otherTotal,
      parts: otherParts,
    });
  }
  if (summary.unallocated > 0) {
    segments.push({
      id: 'unallocated',
      label: 'Chưa phân bổ',
      color: null,
      value: summary.unallocated,
    });
  }
  const denominator = summary.reserved + summary.unallocated;
  const reservedShare = denominator > 0 ? summary.reserved / denominator : 0;
  return {
    segments,
    reserved: summary.reserved,
    unallocated: summary.unallocated,
    shortfall: summary.shortfall,
    reservedShare,
  };
}
/** Filter ledger rows while preserving transfer history. @param state Ledger. @param filter Inclusive filters. @returns Newest rows first. */
export function filterLedgerTransactions(
  state: LedgerState,
  filter: TransactionFilter & {
    goalId?: string;
    pending?: boolean;
    internal?: boolean;
  },
) {
  return state.transactions.filter(include).sort(order);
  /** Check all filters. @param tx Row. @returns Whether included. */
  function include(tx: LedgerTransaction): boolean {
    return matchesLedgerTransaction(tx, filter, tx.occurredAt.slice(0, 10));
  }
  /** Sort descending chronology with stable tie break. @param a First row. @param b Second row. @returns Order. */
  function order(a: LedgerTransaction, b: LedgerTransaction): number {
    return b.occurredAt.localeCompare(a.occurredAt) || b.sequence - a.sequence;
  }
}

/** Matches ledger filters against an entry and its business day. @param tx Ledger entry. @param filter Requested filters. @param day Business date. @returns Whether included. */
function matchesLedgerTransaction(
  tx: LedgerTransaction,
  filter: TransactionFilter & { pending?: boolean; internal?: boolean },
  day: string,
): boolean {
  return (
    day >= filter.from &&
    day <= filter.to &&
    (!filter.sourceId || tx.sourceId === filter.sourceId) &&
    (!filter.purposeId ||
      (filter.purposeId === 'pending'
        ? tx.classification === 'pending'
        : filter.purposeId === 'unassigned'
          ? tx.type === 'expense' && !tx.purposeId && !tx.goalId
          : tx.purposeId === filter.purposeId ||
            tx.goalId === filter.purposeId)) &&
    (!filter.goalId || tx.goalId === filter.goalId) &&
    (!filter.type ||
      (filter.type === 'transfer'
        ? tx.internal
        : !tx.internal && tx.type === filter.type)) &&
    (!filter.classification || tx.classification === filter.classification) &&
    (filter.pending === undefined ||
      (tx.classification === 'pending') === filter.pending) &&
    (filter.internal === undefined || tx.internal === filter.internal) &&
    (!filter.search ||
      tx.note
        .toLocaleLowerCase('vi')
        .includes(filter.search.trim().toLocaleLowerCase('vi')))
  );
}
/** Calculate reports, including pending and goal spending but excluding whole transfers. @param state Ledger. @param filter Inclusive date filters. @returns Totals, daily prefix sums and complete expense grouping. */
export function getLedgerReport(state: LedgerState, filter: TransactionFilter) {
  if (
    filter.from > filter.to ||
    !Number.isFinite(Date.parse(filter.from)) ||
    !Number.isFinite(Date.parse(filter.to))
  )
    throw new Error('Khoảng ngày không hợp lệ');
  const transactions: LedgerTransaction[] = [];
  const daily = new Map<string, { income: number; expense: number }>();
  const targets = new Map<string, { name: string; color: string }>();
  for (const purpose of state.purposes) {
    targets.set(purpose.id, {
      name: purpose.status === 'deleted' ? 'Ví đã xóa' : purpose.name,
      color: purpose.color,
    });
  }
  for (const goal of state.goals)
    if (isVisibleGoal(goal)) targets.set(goal.id, goal);
  let income = 0;
  let expense = 0;
  const groups = new Map<
    string,
    {
      purposeId: string;
      goalId?: string;
      name: string;
      amount: number;
      color: string;
    }
  >();
  for (const tx of state.transactions) {
    const day = tx.occurredAt.slice(0, 10);
    if (tx.internal || !matchesLedgerTransaction(tx, filter, day)) continue;
    transactions.push(tx);
    const amounts = daily.get(day) ?? { income: 0, expense: 0 };
    daily.set(day, amounts);
    if (tx.type === 'income') {
      income += tx.amount;
      amounts.income += tx.amount;
      continue;
    }
    expense += tx.amount;
    amounts.expense += tx.amount;
    const key = tx.goalId ?? (tx.purposeId || 'pending');
    const { name, color } = targets.get(key) ?? {
      name: tx.goalId ? DELETED_GOAL_LABEL : 'Chưa phân loại',
      color: '#7a8695',
    };
    const group = groups.get(key) ?? {
      purposeId: tx.purposeId || key,
      ...(tx.goalId ? { goalId: tx.goalId } : {}),
      name,
      amount: 0,
      color,
    };
    group.amount += tx.amount;
    groups.set(key, group);
  }
  const intervals = [];
  let cumulativeIncome = 0;
  let cumulativeExpense = 0;
  const toMs = Date.parse(filter.to);
  for (let time = Date.parse(filter.from); time <= toMs; time += 86_400_000) {
    const day = new Date(time).toISOString().slice(0, 10);
    const amounts = daily.get(day);
    const dailyIncome = amounts?.income ?? 0;
    const dailyExpense = amounts?.expense ?? 0;
    cumulativeIncome += dailyIncome;
    cumulativeExpense += dailyExpense;
    intervals.push({
      from: day,
      to: day,
      label: `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`,
      income: dailyIncome,
      expense: dailyExpense,
      cumulativeIncome,
      cumulativeExpense,
    });
  }
  return {
    income,
    expense,
    net: income - expense,
    transactions,
    breakdown: [...groups.values()],
    intervals,
  };
}
/** Read known post-upgrade manual usage without deriving unknown legacy creation times. @param state Ledger. @param day Execution date. @returns Known successful operations. */
export function getManualUsage(
  state: LedgerState,
  day = getScenarioDate(),
): number {
  return state.manualUsage[day] ?? 0;
}
/** Compute remaining whole days to restore an archived wallet against the active UTC+7 clock. @param _state Ledger snapshot retained for existing callers. @param wallet Archived source or purpose wallet. @returns Non-negative days left before expiration. */
export function getWalletRestoreDaysRemaining(
  _state: LedgerState,
  wallet: Pick<
    LedgerState['sources'][number] | LedgerState['purposes'][number],
    'status' | 'expiresAt'
  >,
): number {
  if (wallet.status !== 'archived' || !wallet.expiresAt) return 0;
  const now = businessNow();
  return Math.max(
    0,
    Math.ceil((Date.parse(wallet.expiresAt) - Date.parse(now)) / 86400000),
  );
}
