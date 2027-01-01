/** Purpose: Check calendar boundaries, negative net income and note grouping. */
import { expect, it } from 'vitest';
import { monthsEnding, retained, spendingStats } from './report-analysis';
it(
  'keeps partial January and the preceding calendar year',
  /** Verify the annual boundary. @returns Nothing. */ () => {
    expect(monthsEnding('2027-01-08', 3)).toEqual([
      { from: '2026-11-01', to: '2026-11-30' },
      { from: '2026-12-01', to: '2026-12-31' },
      { from: '2027-01-01', to: '2027-01-08' },
    ]);
    expect(monthsEnding('2028-03-03', 2)[0]?.to).toBe('2028-02-29');
    expect(retained(0, 20)).toBe('—');
    expect(retained(100, 130)).toBe('-30%');
  },
);
it(
  'excludes income and blank notes from recurring groups and counts days once',
  /** Verify daily statistics. @returns Nothing. */ () => {
    const row = {
      type: 'expense',
      amount: 20000,
      occurredAt: '2026-11-02T03:00:00+07:00',
      note: 'Bữa sáng',
    };
    const stats = spendingStats(
      [
        row,
        { ...row, note: ' BỮA SÁNG ', amount: 30000 },
        { ...row, note: '' },
        { ...row, note: '' },
        { ...row, type: 'income' },
      ],
      '2026-11-01',
      '2026-11-03',
    );
    expect(stats.quiet).toBe(2);
    expect(stats.total).toBe(90000);
    expect(stats.average).toBe(30000);
    expect(stats.repeated).toEqual([
      { name: 'Bữa sáng', count: 2, amount: 50000 },
    ]);
  },
);
