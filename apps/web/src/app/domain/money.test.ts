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
