/** Purpose: Derive read-only period projections from ledger report totals in whole VND. */
import { addCalendarDays, parseCalendarDate } from '../../app/domain/dates';

/** Count days from the first budget date through the supplied date.
 * @param start Inclusive start.
 * @param date Inclusive end.
 * @returns Calendar days in Vietnam business dates.
 */
function daysThrough(start: string, date: string): number {
  return (
    Math.round(
      (parseCalendarDate(date) - parseCalendarDate(start)) / 86400000,
    ) + 1
  );
}

/** Compare all external expenses to the combined active budget for the current period.
 * @param period Inclusive period boundaries.
 * @param today Business date.
 * @param limit Combined budget in VND.
 * @param spent External expenses recorded through today.
 * @returns Period pace, or null for historical periods and missing budgets.
 */
export function spendingPace(
  period: { start: string; end: string },
  today: string,
  limit: number,
  spent: number,
) {
  const days = daysThrough(period.start, period.end);
  const elapsed = daysThrough(period.start, today);
  if (limit <= 0 || elapsed < 1 || elapsed > days) return null;
  const remaining = Math.max(0, limit - spent);
  const future = days - elapsed;
  return {
    days,
    elapsed,
    future,
    limit,
    remaining,
    average: spent / elapsed,
    target: Math.round((limit * elapsed) / days),
    daily: future ? Math.floor(remaining / future) : 0,
  };
}

export type Pace = NonNullable<ReturnType<typeof spendingPace>>;

/** Project only unposted future days. Never mutate balances or reserve money.
 * @param pace Current pace.
 * @param today Business date.
 * @param rate Assumed daily outflow, starting tomorrow.
 * @returns Point at which the balance hits zero or the period finishes.
 */
export function projectBalance(pace: Pace, today: string, rate: number) {
  const { remaining, future, elapsed } = pace;
  const duration = rate > 0 ? Math.min(future, remaining / rate) : future;
  const endBalance = Math.max(0, Math.round(remaining - rate * future));
  const early = remaining > 0 && rate * future > remaining;
  return {
    endBalance,
    early,
    day: elapsed + duration,
    date: addCalendarDays(today, Math.ceil(duration)),
  };
}
