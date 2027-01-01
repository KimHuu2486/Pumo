/** Purpose: Calculate spending habits and month boundaries without treating transfers as expenses. */
import type { ExpenseBreakdownSlice } from './ExpenseBreakdown';
import {
  addCalendarDays,
  MIN_REPORT_DATE,
  startOfCalendarMonth,
} from '../../app/domain/dates';
import type { getReport } from '../../app/domain/prototype-selectors';
export type Report = ReturnType<typeof getReport>;
/** Compute the share of recorded income retained. @param income Receipts. @param expense Spending. @returns Localized rate or dash if undefined. */
export function retained(income: number, expense: number) {
  return income
    ? new Intl.NumberFormat('vi-VN', {
        style: 'percent',
        maximumFractionDigits: 1,
      }).format((income - expense) / income)
    : '—';
}
/** Return chronological months ending on the chosen date. @param end Inclusive cutoff. @param count Requested months. @returns Supported intervals. */
export function monthsEnding(end: string, count: number) {
  const spans: { from: string; to: string }[] = [];
  let to = end;
  while (spans.length < count && to >= MIN_REPORT_DATE) {
    const from = startOfCalendarMonth(to);
    spans.unshift({
      from: from < MIN_REPORT_DATE ? MIN_REPORT_DATE : from,
      to,
    });
    to = addCalendarDays(from, -1);
  }
  return spans;
}
/** Aggregate only expense rows already filtered by the ledger. @param rows Range transactions. @param from First date. @param to Last date. @returns Rankings and daily metrics. */
export function spendingStats(
  rows: readonly {
    type: string;
    amount: number;
    occurredAt: string;
    note: string;
  }[],
  from: string,
  to: string,
) {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const active = new Set<string>();
  const weekdays = Array<number>(7).fill(0);
  const notes = new Map<
    string,
    { name: string; count: number; amount: number }
  >();
  const expenses = [];
  let total = 0;
  for (const row of rows) {
    if (row.type !== 'expense') continue;
    const date = row.occurredAt.slice(0, 10);
    active.add(date);
    const day = new Date(date).getUTCDay();
    weekdays[day] = (weekdays[day] ?? 0) + row.amount;
    total += row.amount;
    const name = row.note.trim();
    expenses.push({ name: name || 'Khoản chi', date, amount: row.amount });
    if (!name) continue;
    const key = name.toLocaleLowerCase('vi-VN');
    const group = notes.get(key) ?? { name, count: 0, amount: 0 };
    group.count++;
    group.amount += row.amount;
    notes.set(key, group);
  }
  /** Sort by total amount. @param a First row. @param b Second row. @returns Descending order. */
  function largest(a: { amount: number }, b: { amount: number }) {
    return b.amount - a.amount;
  }
  expenses.sort(largest);
  const repeated = [...notes.values()]
    .filter(
      /** Include repeated notes. @param item Note summary. @returns Whether repeated. */ (
        item,
      ) => item.count > 1,
    )
    .sort(largest);
  const mid = Math.floor(expenses.length / 2);
  const median =
    ((expenses[mid]?.amount ?? 0) +
      (expenses[Math.max(0, expenses.length - 1 - mid)]?.amount ?? 0)) /
    2;
  return {
    total,
    days,
    quiet: days - active.size,
    count: expenses.length,
    average: Math.round(total / days),
    perEntry: expenses.length ? Math.round(total / expenses.length) : 0,
    weekday: [
      'Chủ nhật',
      'Thứ hai',
      'Thứ ba',
      'Thứ tư',
      'Thứ năm',
      'Thứ sáu',
      'Thứ bảy',
    ][weekdays.indexOf(Math.max(...weekdays))],
    expenses: expenses.slice(0, 5),
    repeated,
    threshold: expenses.length >= 5 ? median * 3 : Infinity,
  };
}

/** Maps a breakdown entry to its explicit slice kind and target identifier.
 * @param part Breakdown item from local or server report.
 * @returns Explicit slice descriptor.
 */
export function resolveSlice(
  part: Report['breakdown'][number],
): ExpenseBreakdownSlice {
  if ('goalId' in part && part.goalId) {
    return { kind: 'goal', id: part.goalId };
  }
  if (part.purposeId === 'pending') {
    return { kind: 'unclassified' };
  }
  return { kind: 'purpose', id: part.purposeId };
}
