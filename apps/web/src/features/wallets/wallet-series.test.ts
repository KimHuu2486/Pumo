/** Purpose: Verify source daily balance series and day-grouped transaction net calculations. */
import { describe, expect, test } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import {
  getSourceDailyBalances,
  groupTransactionsByDay,
} from './wallet-series';

describe(
  'wallet-series helpers',
  /** Groups wallet sparkline series and daily grouping tests. @returns Nothing. */ () => {
    test(
      'getSourceDailyBalances tracks Cash wallet balances through Nov 11 demo',
      /** Verifies 11-day Cash balance progression including opening, Nov 5 tutoring income and Nov 11 final balance. @returns Nothing. */ () => {
        const state = createPhase2Ledger();
        const series = getSourceDailyBalances(
          state,
          'source-cash',
          { start: '2026-11-01', end: '2026-11-30' },
          '2026-11-11',
        );
        expect(series).toHaveLength(11);
        expect(series[0]).toBe(465_000);
        expect(series[4]).toBe(1_180_000);
        expect(series[series.length - 1]).toBe(920_000);
      },
    );

    test(
      'groupTransactionsByDay computes daily net excluding internal transfers',
      /** Verifies Nov 10 daily net equals 335,000 VND and internal transfers do not distort net. @returns Nothing. */ () => {
        const state = createPhase2Ledger();
        const sorted = [...state.transactions].sort(
          /** Sort newest transactions first. @param a First row. @param b Second row. @returns Comparator value. */ (
            a,
            b,
          ) =>
            b.occurredAt.localeCompare(a.occurredAt) || b.sequence - a.sequence,
        );
        const groups = groupTransactionsByDay(sorted);
        const nov10 = groups.find(
          /** Locate Nov 10 group. @param g Day group. @returns Match flag. */ (
            g,
          ) => g.date === '2026-11-10',
        );
        expect(nov10).toBeDefined();
        expect(nov10!.net).toBe(335_000);
      },
    );
  },
);
