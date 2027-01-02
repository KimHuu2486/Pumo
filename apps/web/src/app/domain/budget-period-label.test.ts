/** Purpose: Verify compact labels for full, partial and cross-year periods. */
import { expect, it } from 'vitest';
import { formatBudgetPeriod } from './dates';

it.each([
  ['2027-01-01', '2027-01-31', 'Tháng 1/2027'],
  ['2028-02-01', '2028-02-29', 'Tháng 2/2028'],
  ['2028-02-01', '2028-02-28', '01/02 – 28/02/2028'],
  ['2027-01-25', '2027-02-24', '25/01 – 24/02/2027'],
  ['2026-12-25', '2027-01-24', '25/12/2026 – 24/01/2027'],
  ['2027-01-01', '2027-01-01', '01/01/2027'],
])(
  'labels %s through %s',
  /** Check the displayed inclusive range. @param start First day. @param end Last day. @param expected Expected label. @returns Nothing. */ (
    start,
    end,
    expected,
  ) => {
    expect(formatBudgetPeriod({ start, end })).toBe(expected);
  },
);
