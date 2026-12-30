/** Purpose: Verify opt-in period scenarios against the approved financial examples. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from './phase2-fixture';
import { createTestScenario } from './phase2-test-fixtures';
import { applyFinance } from '../domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerReport,
  getLedgerSummary,
} from '../domain/phase2-selectors';

beforeEach(
  /** Pin the test clock to the fixture baseline day for deterministic rollover checks. @returns No value. */ () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
  },
);

afterEach(
  /** Restore real timers after each scenario check. @returns No value. */ () => {
    vi.useRealTimers();
  },
);

it(
  'allocates the first period once and retains missing amounts after later income',
  /** Verify priority shortfalls and immutable history. @returns Nothing. */ () => {
    const initial = createTestScenario(
      'first-period',
      createPhase2Ledger().profile,
    );
    const processed = applyFinance(initial, { type: 'processDuePeriods' });
    expect(
      processed.allocations.map(
        /** Read auto allocation facts. @param row Allocation. @returns Financial tuple. */ (
          row,
        ) => [row.planned, row.actual, row.missing],
      ),
    ).toEqual([
      [700000, 700000, 0],
      [600000, 300000, 300000],
      [200000, 0, 200000],
    ]);
    expect(getLedgerSummary(processed)).toMatchObject({
      assets: 1000000,
      budgetRemaining: 1000000,
      unallocated: 0,
    });
    expect(applyFinance(processed, { type: 'processDuePeriods' })).toBe(
      processed,
    );
    const income = applyFinance(processed, {
      type: 'recordIncome',
      sourceId: 'source-cash',
      amount: 200000,
      date: '2026-11-11',
      note: '',
    });
    const replay = applyFinance(income, { type: 'processDuePeriods' });
    expect(replay.allocations).toEqual(processed.allocations);
    expect(getLedgerSummary(replay).unallocated).toBe(200000);
  },
);

it(
  'rolls over only purpose balances and classifies old pending spend without touching the new period',
  /** Verify rollover and late classification against fixed expected numbers. @returns Nothing. */ () => {
    const initial = createTestScenario(
      'rollover',
      createPhase2Ledger().profile,
    );
    expect(getLedgerSummary(initial)).toMatchObject({
      assets: 2000000,
      budgetRemaining: 600000,
      goalHeld: 200000,
      unallocated: 1200000,
    });
    const processed = applyFinance(initial, { type: 'processDuePeriods' });
    expect(processed.period).toMatchObject({
      start: '2026-11-11',
      end: '2026-11-17',
      processed: true,
    });
    expect(processed.periods[0]).toMatchObject({ closed: true });
    expect(getLedgerSummary(processed)).toMatchObject({
      assets: 2000000,
      budgetRemaining: 1000000,
      goalHeld: 400000,
      unallocated: 600000,
    });
    const classified = applyFinance(processed, {
      type: 'classifyTransaction',
      transactionId: 'rollover-pending',
      purposeId: 'purpose-home',
    });
    expect(
      getLedgerBudget(classified, 'purpose-home', initial.period.id).spent,
    ).toBe(200000);
    expect(
      getLedgerReport(classified, { from: '2026-11-04', to: '2026-11-10' })
        .expense,
    ).toBe(300000);
    expect(classified.allocations).toEqual(processed.allocations);
    expect(classified.goals).toEqual(processed.goals);
    expect(getLedgerSummary(classified)).toEqual(getLedgerSummary(processed));
  },
);
