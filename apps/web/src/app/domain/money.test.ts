/** Purpose: Verify strict full-string VND parsing boundaries. */
import { it, expect } from 'vitest';
import { parseMoney } from './money';
/** Reject malformed and out-of-range values. @returns Nothing. */
function verifyMoney() {
  for (const raw of [
    '0',
    '-1',
    '1.5',
    '1,000',
    '1e3',
    'NaN',
    '12abc',
    '5.00',
    '1.0000',
    ' 100 ',
    '1000000000',
  ]) {
    expect(parseInvalid).toThrow();
    /** Parse the current invalid input. @returns Parsed amount if unexpectedly valid. */
    function parseInvalid() {
      return parseMoney(raw);
    }
  }
  expect(parseMoney('999.999.999')).toBe(999999999);
  expect(parseMoney('1.000.000.000', true)).toBe(1000000000);
  expect(parseMoney('1')).toBe(1);
}
it('enforces complete integer syntax and the maximum amount', verifyMoney);

it(
  'accepts API-mode boundary amounts up to 1_000_000_000_000_000 VND (10^15) and rejects 1_000_000_000_000_001 VND',
  /** Verifies 10^15 VND API ceiling (with and without dot separators) while preserving the 999,999,999 VND Sandbox ceiling. @returns No value. */ () => {
    expect(parseMoney('1.000.000.000.000.000', true)).toBe(
      1_000_000_000_000_000,
    );
    expect(parseMoney('1000000000000000', true)).toBe(1_000_000_000_000_000);
    expect(
      /** Rejects API amount above 10^15 VND. @returns Parsed amount if unexpectedly valid. */ () =>
        parseMoney('1.000.000.000.000.001', true),
    ).toThrow();
    expect(
      /** Rejects Sandbox amount above 999,999,999 VND. @returns Parsed amount if unexpectedly valid. */ () =>
        parseMoney('1.000.000.000', false),
    ).toThrow();
  },
);
