/** Purpose: Verify route navigation scroll restoration rules across top-level sections, intra-section tabs and browser history. */
import { describe, expect, test } from 'vitest';
import { scrollActionOnNavigate } from './scroll-policy';

describe(
  'scroll-policy',
  /** Groups navigation scroll policy tests. @returns Nothing. */ () => {
    test.each([
      [null, '/overview', false, 'keep'],
      ['/overview', '/wallets/sources', false, 'top'],
      ['/wallets/sources', '/wallets/transactions', false, 'tabs'],
      ['/budgets', '/goals', false, 'top'],
      ['/overview', '/overview', false, 'keep'],
      ['/overview', '/wallets/sources', true, 'keep'],
    ] as const)(
      '%s -> %s (history=%s) => %s',
      /** Asserts the scroll action for each navigation transition tuple. @param prev Previous route path or null on first mount. @param next Next route path. @param hist Whether transition came from browser history popstate. @param expected Expected scroll action. @returns Nothing. */ (
        prev,
        next,
        hist,
        expected,
      ) => {
        expect(scrollActionOnNavigate(prev, next, hist)).toBe(expected);
      },
    );
  },
);
