/** Purpose: Test projections at calendar boundaries, before and after budget exhaustion. */
import { expect, it } from 'vitest';
import { projectBalance, spendingPace } from './spending-pace';

const month = { start: '2026-11-01', end: '2026-11-30' };
it(
  'projects from tomorrow using all elapsed days, including zero spend days',
  /** Checks the demo amounts and a no-write simulation. @returns Nothing. */ () => {
    const pace = spendingPace(month, '2026-11-11', 3500000, 1945000)!;
    expect(pace).toMatchObject({
      elapsed: 11,
      future: 19,
      remaining: 1555000,
      daily: 81842,
      target: 1283333,
    });
    expect(projectBalance(pace, '2026-11-11', pace.average)).toMatchObject({
      date: '2026-11-20',
      early: true,
      endBalance: 0,
    });
    expect(projectBalance(pace, '2026-11-11', pace.daily)).toMatchObject({
      date: '2026-11-30',
      early: false,
      endBalance: 2,
    });
    expect(projectBalance(pace, '2026-11-11', 0).endBalance).toBe(1555000);
  },
);
it(
  'rolls a week across years and handles the last day',
  /** Checks inclusive day counts and zero remaining days. @returns Nothing. */ () => {
    const week = { start: '2026-12-28', end: '2027-01-03' };
    const first = spendingPace(week, week.start, 700000, 0)!;
    expect(first).toMatchObject({ elapsed: 1, future: 6, average: 0 });
    expect(projectBalance(first, week.start, first.average).date).toBe(
      week.end,
    );
    expect(spendingPace(week, week.end, 700000, 720000)).toMatchObject({
      future: 0,
      daily: 0,
      remaining: 0,
    });
  },
);
it(
  'avoids forecasts outside the period or without a budget',
  /** Guards unsupported scenarios. @returns Nothing. */ () => {
    expect(spendingPace(month, '2026-11-02', 0, 200)).toBeNull();
    expect(spendingPace(month, '2026-12-01', 5000, 200)).toBeNull();
    expect(spendingPace(month, '2026-10-31', 5000, 200)).toBeNull();
  },
);
