/** Purpose: Verify direct-link queries and internal-route allowlisting. Input: representative hashes. Output: route parsing assertions. */
import { describe, expect, it, vi } from 'vitest';
import {
  getRouteGroup,
  isRoute,
  isSameRouteGroup,
  parseHash,
} from './hash-router';
import { shouldSkipViewTransition } from './use-hash-route';
describe('hash routing', describeRoutes);
/** Exercise direct links without a browser runtime. @returns No value. */
function describeRoutes(): void {
  it(
    'preserves report drill-down filters and Vietnamese note search',
    parseFilters,
  );
  it('recognizes only the declared local destinations', allowlist);
  it(
    'groups tabbed workspace sub-routes and skips intra-group view transitions',
    routeGroupingAndTransitions,
  );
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
/** Verify route grouping and View Transition bypass rules for intra-section sub-tabs. @returns No value. */
function routeGroupingAndTransitions(): void {
  expect(getRouteGroup('/wallets/sources')).toBe('wallets');
  expect(getRouteGroup('/wallets/purposes')).toBe('wallets');
  expect(getRouteGroup('/wallets/transactions')).toBe('wallets');
  expect(getRouteGroup('/wallets/pending')).toBe('wallets');
  expect(getRouteGroup('/wallets/archived')).toBe('wallets');
  expect(getRouteGroup('/budgets')).toBe('planning');
  expect(getRouteGroup('/goals')).toBe('planning');
  expect(getRouteGroup('/budgets/history')).toBe('planning');
  expect(getRouteGroup('/recurring')).toBe('recurring');
  expect(getRouteGroup('/recurring/history')).toBe('recurring');
  expect(getRouteGroup('/overview')).toBeNull();
  expect(getRouteGroup('/reports')).toBeNull();

  expect(isSameRouteGroup('/wallets/sources', '/wallets/transactions')).toBe(
    true,
  );
  expect(isSameRouteGroup('/budgets', '/goals')).toBe(true);
  expect(isSameRouteGroup('/goals', '/budgets/history')).toBe(true);
  expect(isSameRouteGroup('/recurring', '/recurring/history')).toBe(true);
  expect(isSameRouteGroup('/wallets/sources', '/budgets')).toBe(false);
  expect(isSameRouteGroup('/overview', '/wallets/sources')).toBe(false);
  expect(isSameRouteGroup('/overview', '/overview')).toBe(false);

  expect(
    shouldSkipViewTransition('/wallets/sources', '/wallets/purposes'),
  ).toBe(true);
  expect(shouldSkipViewTransition('/budgets', '/goals')).toBe(true);
  expect(shouldSkipViewTransition('/goals', '/budgets/history')).toBe(true);
  expect(shouldSkipViewTransition('/recurring', '/recurring/history')).toBe(
    true,
  );
  expect(shouldSkipViewTransition('/overview', '/login')).toBe(true);
  expect(shouldSkipViewTransition('/overview', '/mod/users')).toBe(true);
  expect(shouldSkipViewTransition('/overview', '/wallets/sources')).toBe(false);
  expect(
    shouldSkipViewTransition(
      '/notifications',
      '/recurring',
      new URLSearchParams({ occurrenceId: '1' }),
    ),
  ).toBe(true);
  expect(shouldSkipViewTransition('/notifications', '/wallets/pending')).toBe(
    true,
  );
  expect(
    shouldSkipViewTransition(
      '/overview',
      '/recurring',
      new URLSearchParams({ occurrenceId: '1' }),
    ),
  ).toBe(true);
  expect(shouldSkipViewTransition('/overview', '/recurring')).toBe(false);
  expect(
    shouldSkipViewTransition(
      '/pumi',
      '/budgets',
      new URLSearchParams({ action: 'allocate' }),
    ),
  ).toBe(true);
  const transaction = new URLSearchParams({ transactionId: 'tx-1' });
  expect(
    shouldSkipViewTransition(
      '/goals',
      '/wallets/manage',
      new URLSearchParams({ action: 'expense', goalId: 'g-1' }),
    ),
  ).toBe(true);
  for (const path of ['/wallets/manage', '/wallets/pending']) {
    expect(shouldSkipViewTransition('/overview', path, transaction)).toBe(true);
    expect(shouldSkipViewTransition('/overview', path)).toBe(false);
  }
  expect(
    shouldSkipViewTransition(
      '/overview',
      '/wallets/manage',
      new URLSearchParams({ sourceId: 'source-1' }),
    ),
  ).toBe(false);
  expect(shouldSkipViewTransition('/wallets/sources', '/budgets')).toBe(false);
  expect(shouldSkipViewTransition('/budgets', '/reports')).toBe(false);
}

it(
  'avoids WebKit snapshots only for navigation involving recurring screens or reports',
  checkWebKitRoutes,
);
/** Verify the fallback without disabling unrelated page animations. @returns Nothing. */
function checkWebKitRoutes(): void {
  const supports = vi.fn().mockReturnValue(true);
  vi.stubGlobal('CSS', { supports });
  try {
    for (const path of ['/reports', '/recurring', '/recurring/history']) {
      expect(shouldSkipViewTransition('/wallets/transactions', path)).toBe(
        true,
      );
      expect(shouldSkipViewTransition(path, '/overview')).toBe(true);
    }
    expect(supports).toHaveBeenCalledWith('-webkit-nbsp-mode', 'space');
    expect(shouldSkipViewTransition('/overview', '/budgets')).toBe(false);
    expect(shouldSkipViewTransition('/reports', '/reports')).toBe(true);
    supports.mockReturnValue(false);
    expect(shouldSkipViewTransition('/overview', '/reports')).toBe(false);
    expect(shouldSkipViewTransition('/overview', '/recurring')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
}
