/** Purpose: Validate calendar ranges and format local dates without UTC shifts. */
import {
  dateSchema,
  PROTOTYPE_DEMO_NOW,
  type FinancialSnapshot as PrototypeState,
} from '../models/index';
import { apiMode, screenDate } from '../data/api-client';
export const MIN_REPORT_DATE = apiMode ? '1900-01-01' : '2026-10-01';
export const MAX_REPORT_DATE = '2026-11-30';
/** Select the canonical day for new operations and default views. @returns Scenario date. */
export function getScenarioDate(): string {
  return screenDate(PROTOTYPE_DEMO_NOW.slice(0, 10));
}
/** Keep historical month-end records reachable in report and history pickers. @param state Persisted snapshot. @returns Latest selectable date. */
export function getLatestReportDate(state: PrototypeState): string {
  const storedDate = state.demoNow.slice(0, 10);
  const scenarioDate = getScenarioDate();
  return storedDate > scenarioDate ? storedDate : scenarioDate;
}
/** Format local date without UTC conversion. @param date Date or timestamp. @returns Display date. */
export function formatDate(date: string): string {
  return date.slice(0, 10).split('-').reverse().join('/');
}
/** Shift an ISO calendar date by whole days without local timezone drift. @param date Base date in YYYY-MM-DD format. @param days Number of days to add (positive or negative). @returns Shifted date in YYYY-MM-DD format. */
export function addCalendarDays(date: string, days: number): string {
  const shifted = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}
/** Return the Monday starting the calendar week that contains the given date. @param date Reference date in YYYY-MM-DD format. @returns Monday of that week in YYYY-MM-DD format. */
export function startOfCalendarWeek(date: string): string {
  const parsed = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  const offset = (parsed.getUTCDay() + 6) % 7;
  return addCalendarDays(date, -offset);
}
/** Return the first day of the calendar month that contains the given date. @param date Reference date in YYYY-MM-DD format. @returns First day of the month in YYYY-MM-DD format. */
export function startOfCalendarMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}
/** Validate a report range within global and contextual boundaries. @param from First date. @param to Last date. @param maximum Latest date permitted by the active view; defaults to the global November boundary. @returns Nothing, throwing on invalid range. */
export function validateRange(
  from: string,
  to: string,
  maximum: string = apiMode ? getScenarioDate() : MAX_REPORT_DATE,
): void {
  const lastDate =
    apiMode || maximum < MAX_REPORT_DATE ? maximum : MAX_REPORT_DATE;
  if (
    !dateSchema.safeParse(from).success ||
    !dateSchema.safeParse(to).success ||
    from > to ||
    from < MIN_REPORT_DATE ||
    to > lastDate
  )
    throw new Error(
      `Khoảng ngày phải hợp lệ và nằm trong ${formatDate(MIN_REPORT_DATE)}–${formatDate(lastDate)}`,
    );
}
