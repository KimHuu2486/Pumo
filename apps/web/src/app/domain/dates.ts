/** Purpose: Validate calendar ranges and format local dates without UTC shifts. */
import { dateSchema, PROTOTYPE_DEMO_NOW } from '@pumo/shared';
export const MIN_REPORT_DATE = '2026-10-01';
/** Format local date without UTC conversion. @param date Date or timestamp. @returns Display date. */
export function formatDate(date: string): string {
  return date.slice(0, 10).split('-').reverse().join('/');
}
/** Validate a report range. @param from First date. @param to Last date. @returns Nothing, throwing on invalid range. */
export function validateRange(from: string, to: string): void {
  if (
    !dateSchema.safeParse(from).success ||
    !dateSchema.safeParse(to).success ||
    from > to ||
    from < MIN_REPORT_DATE ||
    to > PROTOTYPE_DEMO_NOW.slice(0, 10)
  )
    throw new Error(
      'Khoảng ngày phải hợp lệ và nằm trong 01/10/2026–30/11/2026',
    );
}
