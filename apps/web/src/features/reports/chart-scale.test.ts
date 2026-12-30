/** Purpose: Verify cashflow chart mode selection and round VND axis tick generation. */
import { describe, expect, test } from 'vitest';
import { chartVariantFor, niceMoneyTicks } from './chart-scale';

describe(
  'chartVariantFor',
  /** Groups chart mode selection cases. @returns Nothing. */ () => {
    const period = { start: '2026-11-01', end: '2026-11-30' };
    const today = '2026-11-11';

    test(
      'returns period when range stays within current period and contains today',
      /** Verifies default current-period range selects period mode. @returns Nothing. */ () => {
        expect(
          chartVariantFor(
            { from: '2026-11-01', to: '2026-11-11' },
            period,
            today,
          ),
        ).toBe('period');
        expect(
          chartVariantFor(
            { from: '2026-11-01', to: '2026-11-30' },
            period,
            today,
          ),
        ).toBe('period');
      },
    );

    test(
      'returns range for past, cross-period and future ranges',
      /** Verifies non-current ranges fall back to range mode without today/limit lines. @returns Nothing. */ () => {
        expect(
          chartVariantFor(
            { from: '2026-10-01', to: '2026-10-31' },
            period,
            today,
          ),
        ).toBe('range');
        expect(
          chartVariantFor(
            { from: '2026-10-20', to: '2026-11-11' },
            period,
            today,
          ),
        ).toBe('range');
        expect(
          chartVariantFor(
            { from: '2026-11-12', to: '2026-11-30' },
            period,
            today,
          ),
        ).toBe('range');
      },
    );
  },
);

describe(
  'niceMoneyTicks',
  /** Groups Y-axis money tick scale cases. @returns Nothing. */ () => {
    test(
      'generates round ticks up to at most six marks',
      /** Verifies 1/2/5 power-of-ten tick generation for sample ceilings and zero. @returns Nothing. */ () => {
        expect(niceMoneyTicks(3_500_000)).toEqual([0, 1e6, 2e6, 3e6, 4e6]);
        expect(niceMoneyTicks(450_000)).toEqual([0, 1e5, 2e5, 3e5, 4e5, 5e5]);
        expect(niceMoneyTicks(0)).toEqual([0, 1e5]);
      },
    );
  },
);
