/** Purpose: Verify budget pace ratio, thousand-rounded expected spend and prioritized budget status chips. */
import { describe, expect, test } from 'vitest';
import { budgetChip, getPaceRatio, paceAmount } from './budget-pace';

describe(
  'budget pace helpers',
  /** Groups budget pace calculation and chip priority tests. @returns Nothing. */ () => {
    test(
      'getPaceRatio computes inclusive elapsed day ratio or null outside period',
      /** Verifies inclusive UTC+7 day math for mid-period, final day and out-of-range dates. @returns Nothing. */ () => {
        expect(
          getPaceRatio(
            { start: '2026-11-01', end: '2026-11-30' },
            '2026-11-11',
          ),
        ).toBeCloseTo(11 / 30);
        expect(
          getPaceRatio(
            { start: '2026-11-01', end: '2026-11-30' },
            '2026-12-01',
          ),
        ).toBeNull();
        expect(
          getPaceRatio(
            { start: '2026-11-01', end: '2026-11-30' },
            '2026-10-31',
          ),
        ).toBeNull();
        expect(
          getPaceRatio(
            { start: '2026-02-01', end: '2026-02-28' },
            '2026-02-28',
          ),
        ).toBe(1);
      },
    );

    test(
      'paceAmount rounds expected spend to the nearest thousand VND',
      /** Verifies rounding of limit times pace ratio to 1,000 VND increments. @returns Nothing. */ () => {
        expect(paceAmount(800_000, 11 / 30)).toBe(293_000);
      },
    );

    test(
      'budgetChip applies priority rules without an on-pace chip',
      /** Verifies 100%, 80%, >120%-of-pace priority order and null fallback. @returns Nothing. */ () => {
        expect(budgetChip(1_200_000, 1_200_000, 0.5)).toEqual({
          tone: 'bad',
          label: 'Đã dùng hết',
        });
        expect(budgetChip(1_000_000, 1_200_000, 0.5)).toEqual({
          tone: 'warn',
          label: 'Gần hết',
        });
        expect(budgetChip(760_000, 1_200_000, 11 / 30)).toEqual({
          tone: 'warn',
          label: 'Chi nhanh hơn dự kiến',
        });
        expect(budgetChip(335_000, 800_000, 11 / 30)).toBeNull();
        expect(budgetChip(760_000, 1_200_000, null)).toBeNull();
      },
    );
  },
);
