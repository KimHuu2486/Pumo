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

/** Reject later scenario dates and describe the actual selectable boundary. @returns Nothing. */
function verifyScenarioMaximum(): void {
  for (const [from, to] of [
    ['2026-11-12', '2026-11-12'],
    ['2026-11-01', '2026-11-30'],
  ]) {
    expect(validate).toThrow('01/10/2026–11/11/2026');
    /** Validate submitted dates against the active scenario boundary. @returns Nothing; throws for unsupported dates. */
    function validate(): void {
      validateRange(from!, to!, '2026-11-11');
    }
  }
  expect(validateLastScenarioDay).not.toThrow();
  /** Validate the inclusive final scenario date. @returns Nothing. */
  function validateLastScenarioDay(): void {
    validateRange('2026-11-11', '2026-11-11', '2026-11-11');
  }
}
it(
  'rejects dates beyond a contextual maximum and displays that maximum',
  verifyScenarioMaximum,
);

/** Retain month-end historical access and the global 61-day bound. @returns Nothing. */
function verifyHistoricalMaximum(): void {
  expect(validateLegacyRange).not.toThrow();
  expect(validateDefaultRange).not.toThrow();
  expect(validateExcessiveMaximum).toThrow('01/10/2026–30/11/2026');
  /** Validate the supported history range under a historical clock. @returns Nothing. */
  function validateLegacyRange(): void {
    validateRange('2026-10-01', '2026-11-30', '2026-11-30');
  }
  /** Validate the unchanged default history window. @returns Nothing. */
  function validateDefaultRange(): void {
    validateRange('2026-10-01', '2026-11-30');
  }
  /** Reject a date beyond November despite a later contextual boundary. @returns Nothing; throws for unsupported dates. */
  function validateExcessiveMaximum(): void {
    validateRange('2026-11-01', '2026-12-01', '2026-12-31');
  }
}
it(
  'preserves legacy and default month-end ranges without exceeding the global window',
  verifyHistoricalMaximum,
);
