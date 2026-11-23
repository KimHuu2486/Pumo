/** Purpose: Verify direct-link queries and internal-route allowlisting. Input: representative hashes. Output: route parsing assertions. */
import { describe, expect, it } from 'vitest';
import { isRoute, parseHash } from './hash-router';
describe('hash routing', describeRoutes);
/** Exercise direct links without a browser runtime. @returns No value. */
function describeRoutes(): void {
  it(
    'preserves report drill-down filters and Vietnamese note search',
    parseFilters,
  );
  it('recognizes only the declared local destinations', allowlist);
}
/** Keep encoded query content attached to its destination. @returns No value. */
function parseFilters(): void {
  const route = parseHash(
    '#/wallets/transactions?from=2026-11-01&to=2026-11-06&search=%C4%82n+tr%C6%B0a&type=expense',
  );
  expect(route.path).toBe('/wallets/transactions');
  expect(route.query.get('search')).toBe('Ăn trưa');
  expect(route.query.get('type')).toBe('expense');
  expect(parseHash('').path).toBe('');
}
/** Reject external and unimplemented paths. @returns No value. */
function allowlist(): void {
  expect(isRoute('/overview')).toBe(true);
  expect(isRoute('/reports')).toBe(true);
  expect(isRoute('/settings')).toBe(true);
  expect(isRoute('https://example.com')).toBe(false);
  expect(isRoute('//example.com')).toBe(false);
  expect(isRoute('/unknown-route')).toBe(false);
}
