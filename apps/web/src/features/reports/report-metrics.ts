/** Purpose: Match previous dates and merge report totals across API and local ledgers. */
import type { ApiSpendingGroupDto } from '../../app/adapters/http/ledger-api';
import type { FinancialSnapshot } from '../../app/models/index';
import {
  addCalendarDays,
  startOfCalendarMonth,
  MIN_REPORT_DATE,
} from '../../app/domain/dates';
import {
  DELETED_GOAL_LABEL,
  getVisibleGoal,
} from '../../app/domain/phase2-selectors';
/** Resolve complete server breakdowns for either period. @param groups Aggregate rows. @param state Wallet and goal names. @returns Merged expense categories. */
export function serverParts(
  groups: readonly ApiSpendingGroupDto[],
  state: FinancialSnapshot,
) {
  if (!('goals' in state)) return [];
  const merged = new Map<
    string,
    {
      purposeId: string;
      goalId?: string;
      name: string;
      amount: number;
      color: string;
    }
  >();
  for (const group of groups) {
    if (!group.isExpense) {
      continue;
    }

    const key = group.goalId ?? group.purposeWalletId ?? 'pending';
    let name = 'Chưa phân loại';
    let color = '#7a8695';
    for (const item of state.purposes) {
      if (item.id === key) {
        name = item.status === 'deleted' ? 'Ví đã xóa' : item.name;
        color = item.color;
      }
    }
    if (group.goalId) {
      const goal = getVisibleGoal(state.goals, group.goalId);
      name = goal?.name ?? DELETED_GOAL_LABEL;
      color = goal?.color ?? '#7a8695';
    }
    const existing = merged.get(key) ?? {
      purposeId: group.purposeWalletId ?? key,
      ...(group.goalId ? { goalId: group.goalId } : {}),
      name,
      amount: 0,
      color,
    };
    existing.amount += group.totalVnd;
    merged.set(key, existing);
  }

  return [...merged.values()];
}
export type Part = {
  purposeId: string;
  goalId?: string;
  name: string;
  amount: number;
};
/** Match calendar months or use the preceding equal number of days. @param from First date. @param to Last date. @returns Suggested comparison. */
export function previousRange(from: string, to: string) {
  const end = addCalendarDays(from, -1);
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const start =
    from.endsWith('-01') &&
    from.slice(0, 7) === to.slice(0, 7) &&
    addCalendarDays(to, 1).endsWith('-01')
      ? startOfCalendarMonth(end)
      : addCalendarDays(from, -days);
  return {
    from: start < MIN_REPORT_DATE ? MIN_REPORT_DATE : start,
    to: end < MIN_REPORT_DATE ? MIN_REPORT_DATE : end,
  };
}
/** Include categories absent from either period. @param current Selected groups. @param previous Reference groups. @returns Signed changes sorted by magnitude. */
export function deltas(current: Part[], previous: Part[]) {
  const groups = new Map<
    string,
    { name: string; amount: number; prior: number; now: number }
  >();
  for (const part of previous)
    groups.set(part.goalId ?? part.purposeId, {
      name: part.name,
      amount: -part.amount,
      prior: part.amount,
      now: 0,
    });
  for (const part of current) {
    const key = part.goalId ?? part.purposeId;
    groups.set(key, {
      name: part.name,
      amount: part.amount + (groups.get(key)?.amount ?? 0),
      prior: groups.get(key)?.prior ?? 0,
      now: part.amount,
    });
  }
  return [...groups].sort(
    /** Prioritize large movements. @param a First group. @param b Second group. @returns Magnitude order. */ (
      a,
      b,
    ) => Math.abs(b[1].amount) - Math.abs(a[1].amount),
  );
}
export interface ReportTotals {
  parts?: Part[];
  income: number;
  expense: number;
}

/** Sums server-aggregated report groups into total income and expense VND values.
 * @param groups Server report groups returned by `/api/v1/ledger/report`.
 * @returns Aggregated income and expense totals.
 */
export function sumServerReportGroups(
  groups: readonly ApiSpendingGroupDto[],
): ReportTotals {
  let income = 0;
  let expense = 0;
  for (const group of groups) {
    if (group.isExpense) {
      expense += group.totalVnd;
    } else {
      income += group.totalVnd;
    }
  }
  return { income, expense };
}
