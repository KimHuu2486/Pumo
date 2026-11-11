/** Purpose: Verify calendar validation and inclusive demo date limits. */
import { it, expect } from 'vitest';
import { validateRange } from './dates';
/** Verify invalid ranges throw. @returns Nothing. */
function verifyDates() {
  for (const [from, to] of [
    ['2026-02-31', '2026-03-01'],
    ['2026-11-06', '2026-11-05'],
    ['2026-11-01', '2026-12-01'],
    ['2026-09-30', '2026-11-30'],
    ['1900-01-01', '2026-11-30'],
    ['0001-01-01', '2026-11-30'],
  ]) {
    expect(validateInvalid).toThrow();
    /** Validate invalid date pair. @returns Nothing. */
    function validateInvalid() {
      validateRange(from!, to!);
    }
  }
  expect(validateRange('2026-10-01', '2026-11-30')).toBeUndefined();
}
it(
  'rejects rollover, reversed and dates outside the supported October-November range',
  verifyDates,
);
