/** Purpose: Verify the shared contract. Input: representative payloads. Output: contract assertions. */
import { test, expect } from 'vitest';
import { healthResponseSchema } from './index.js';
/** Accept only the declared health status. @returns Nothing. */
function verifyContract(): void {
  expect(healthResponseSchema.parse({ status: 'ok' })).toEqual({
    status: 'ok',
  });
  expect(healthResponseSchema.safeParse({ status: 'failed' }).success).toBe(
    false,
  );
  expect(healthResponseSchema.safeParse({}).success).toBe(false);
}
test('validates the health response', verifyContract);
