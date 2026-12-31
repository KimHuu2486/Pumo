/** Purpose: Reconcile Overview budget pace with out-of-budget, pending, goal and unallocated expenses without double counting. */
import {
  getBudget,
  type getReport,
} from '../../app/domain/prototype-selectors';
import { isActivePendingTransaction } from '../../app/domain/phase2-selectors';
import type {
  FinancialSnapshot as PrototypeState,
  LedgerTransaction,
} from '../../app/models/index';

export interface PurposeBudgetRow {
  purpose: PrototypeState['purposes'][number];
  budget: ReturnType<typeof getBudget>;
}

export interface ReconciledBucket {
  count: number;
  total: number;
  transactions: LedgerTransaction[];
}

export interface OverviewBudgetReconciliation {
  budgetedPurposes: PurposeBudgetRow[];
  unbudgetedPurposes: PurposeBudgetRow[];
  budgetLimit: number;
  budgetSpent: number;
  unbudgetedTotal: number;
  pending: ReconciledBucket;
  unclassified: ReconciledBucket;
  goal: ReconciledBucket;
  archived: { count: number; total: number };
  otherDelta: number;
  nonBudgetTotal: number;
  totalAccounted: number;
  hasOutOfBudget: boolean;
  budgetIntervals: ReturnType<typeof getReport>['intervals'];
}

/** Return an empty transaction bucket for reconciliation grouping.
 * @returns Zeroed bucket.
 */
function emptyBucket(): ReconciledBucket {
  return { count: 0, total: 0, transactions: [] };
}

/** Determine whether a purpose is an active expense purpose wallet.
 * @param purpose Candidate purpose record.
 * @returns True when active expense purpose.
 */
function isActiveExpensePurpose(
  purpose: PrototypeState['purposes'][number],
): boolean {
  return (
    purpose.kind === 'expense' &&
    purpose.active &&
    (!('status' in purpose) || purpose.status === 'active')
  );
}

/** Reconcile active budgeted purposes against every external expense inside the current period.
 * @param state Active financial snapshot.
 * @param report Daily report for the selected range.
 * @param totalPeriodExpense Authoritative external expense total for the selected range.
 * @returns Non-overlapping budget and out-of-budget totals plus daily budgeted intervals.
 */
export function reconcileOverviewBudgets(
  state: PrototypeState,
  report: ReturnType<typeof getReport>,
  totalPeriodExpense: number,
): OverviewBudgetReconciliation {
  const activePurposes = state.purposes.filter(isActiveExpensePurpose);
  const budgetedPurposes: PurposeBudgetRow[] = [];
  const unbudgetedPurposes: PurposeBudgetRow[] = [];
  const budgetedIds = new Set<string>();
  const activeIds = new Set<string>();
  let budgetLimit = 0;
  let budgetSpent = 0;
  let unbudgetedTotal = 0;

  for (const purpose of activePurposes) {
    activeIds.add(purpose.id);
    const budget = getBudget(state, purpose.id);
    if (budget.limit > 0) {
      budgetedPurposes.push({ purpose, budget });
      budgetedIds.add(purpose.id);
      budgetLimit += budget.limit;
      budgetSpent += budget.spent;
    } else {
      unbudgetedPurposes.push({ purpose, budget });
      unbudgetedTotal += budget.spent;
    }
  }

  const pending = emptyBucket();
  const unclassified = emptyBucket();
  const goal = emptyBucket();
  const archived = { count: 0, total: 0 };
  const dailyBudgetExpense = new Map<string, number>();

  const periodStart = state.period.start.slice(0, 10);
  const periodEnd = state.period.end.slice(0, 10);

  if ('transactions' in state) {
    for (const tx of state.transactions as LedgerTransaction[]) {
      if (tx.internal || tx.type !== 'expense') continue;
      const day = tx.occurredAt.slice(0, 10);
      if (day < periodStart || day > periodEnd) continue;

      if (tx.purposeId && budgetedIds.has(tx.purposeId)) {
        dailyBudgetExpense.set(
          day,
          (dailyBudgetExpense.get(day) ?? 0) + tx.amount,
        );
        continue;
      }
      if (tx.purposeId && activeIds.has(tx.purposeId)) {
        continue;
      }
      if (isActivePendingTransaction(state, tx)) {
        pending.count += 1;
        pending.total += tx.amount;
        pending.transactions.push(tx);
      } else if (tx.classification === 'pending') {
        // Pending on an archived source is read-only, so it is not an unclassified action item.
        archived.count += 1;
        archived.total += tx.amount;
      } else if (tx.goalId) {
        goal.count += 1;
        goal.total += tx.amount;
        goal.transactions.push(tx);
      } else if (!tx.purposeId) {
        unclassified.count += 1;
        unclassified.total += tx.amount;
        unclassified.transactions.push(tx);
      } else {
        archived.count += 1;
        archived.total += tx.amount;
      }
    }
  }

  /** Sort transactions newest first for the classification modal.
   * @param a First transaction.
   * @param b Second transaction.
   * @returns Comparator value.
   */
  const sortNewest = (a: LedgerTransaction, b: LedgerTransaction): number =>
    b.occurredAt.localeCompare(a.occurredAt);
  pending.transactions.sort(sortNewest);
  unclassified.transactions.sort(sortNewest);
  goal.transactions.sort(sortNewest);

  const knownNonBudget =
    unbudgetedTotal +
    pending.total +
    unclassified.total +
    goal.total +
    archived.total;
  const otherDelta = Math.max(
    0,
    totalPeriodExpense - (budgetSpent + knownNonBudget),
  );
  const nonBudgetTotal = knownNonBudget + otherDelta;

  let cumulative = 0;
  const budgetIntervals = report.intervals.map(
    /** Build daily cumulative expense restricted to budgeted purposes. @param item Report interval. @returns Budget-scoped interval. */ (
      item,
    ) => {
      const expense = dailyBudgetExpense.get(item.from.slice(0, 10)) ?? 0;
      cumulative += expense;
      return {
        ...item,
        expense,
        cumulativeExpense: cumulative,
      };
    },
  );

  return {
    budgetedPurposes,
    unbudgetedPurposes,
    budgetLimit,
    budgetSpent,
    unbudgetedTotal,
    pending,
    unclassified,
    goal,
    archived,
    otherDelta,
    nonBudgetTotal,
    totalAccounted: budgetSpent + nonBudgetTotal,
    hasOutOfBudget:
      nonBudgetTotal > 0 ||
      pending.count > 0 ||
      unclassified.count > 0 ||
      unbudgetedPurposes.some(
        /** Check whether an unbudgeted wallet has spending. @param row Budget row. @returns True when spent > 0. */ (
          row,
        ) => row.budget.spent > 0,
      ),
    budgetIntervals,
  };
}
