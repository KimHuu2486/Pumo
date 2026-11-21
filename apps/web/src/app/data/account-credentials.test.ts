/** Purpose: Check password verification, salts and the public password policy. */
import { expect, it } from 'vitest';
import {
  createPasswordVerifier,
  passwordPolicyError,
  verifyPassword,
} from './account-credentials';
it('uses different salts and accepts only the matching password', /** Verify credential behavior. @returns Completion. */ async () => {
  const first = await createPasswordVerifier('GoodSecret!2026');
  const second = await createPasswordVerifier('GoodSecret!2026');
  expect(first.salt).not.toBe(second.salt);
  expect(first.verifier).not.toBe(second.verifier);
  expect(JSON.stringify(first)).not.toContain('GoodSecret');
  expect(await verifyPassword('GoodSecret!2026', first)).toBe(true);
  expect(await verifyPassword('wrong', first)).toBe(false);
  expect(await verifyPassword('GoodSecret!2026', null)).toBe(false);
});
it('requires all password character groups', /** Verify approved policy. @returns No value. */ () => {
  expect(passwordPolicyError('GoodSecret!2026')).toBeNull();
  for (const value of [
    'short',
    'lowercase!123',
    'UPPERCASE!123',
    'NoDigits!!',
    'NoSpecial123',
  ])
    expect(passwordPolicyError(value)).not.toBeNull();
});
