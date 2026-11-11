/** Purpose: Verify monthly fixture balances and inclusive daily ledger reports. */
import { describe, expect, it } from 'vitest';
import { createDemoFixture } from '../data/demo-fixture';
import {
  getReport,
  getDefaultReportRange,
  getSummary,
  getBudget,
  getSourceBalance,
} from './prototype-selectors';
import { parseMoney } from './money';
/** Verify distributed fixture keeps every approved financial total. @returns Nothing. */
function verifyFixture() {
  const state = createDemoFixture();
  expect(getSummary(state)).toEqual({
    assets: 6350000,
    budgetRemaining: 3400000,
    reserved: 3900000,
    unallocated: 2450000,
    shortfall: 0,
  });
  expect(getSourceBalance(state, 'source-bank')).toBe(5000000);
  expect(getSourceBalance(state, 'source-cash')).toBe(500000);
  expect(getSourceBalance(state, 'source-ewallet')).toBe(850000);
  expect(getBudget(state, 'purpose-food').spent).toBe(400000);
  expect(getBudget(state, 'purpose-home').spent).toBe(300000);
  expect(getBudget(state, 'purpose-transport').spent).toBe(100000);
  const report = getReport(state, { from: '2026-11-01', to: '2026-11-30' });
  expect(report.income).toBe(100000);
  expect(report.expense).toBe(800000);
  expect(report.transactions.some(isLate)).toBe(true);
  expect(report.transactions.some(isEarly)).toBe(true);
  expect(parseMoney('50.000')).toBe(50000);
  expect(parseMalformed).toThrow();
  /** Check the final week has real fixture transactions. @param tx Ledger entry. @returns Whether late in November. */
  function isLate(tx: (typeof state.transactions)[number]): boolean {
    return tx.occurredAt >= '2026-11-24';
  }
  /** Check the first week has real fixture transactions. @param tx Ledger entry. @returns Whether early in November. */
  function isEarly(tx: (typeof state.transactions)[number]): boolean {
    return tx.occurredAt < '2026-11-08';
  }
  /** Attempt a malformed amount. @returns Never succeeds. */
  function parseMalformed(): number {
    return parseMoney('5.00');
  }
}
/** Register fixture checks. @returns Nothing. */
function domainSuite() {
  it(
    'preserves approved totals with ledger entries across November',
    verifyFixture,
  );
}
describe('prototype domain', domainSuite);

/** Verify the report cutoff filters existing records rather than modifying their dates or the financial clock. @returns Nothing. */
function verifyScenarioCutoff(): void {
  const state = createDemoFixture();
  const original = JSON.stringify(state);
  const range = getDefaultReportRange(state);
  expect(range).toEqual({ from: '2026-11-01', to: '2026-11-11' });
  const report = getReport(state, range);
  expect(report.intervals).toHaveLength(11);
  expect(report.income).toBe(0);
  expect(report.expense).toBe(400000);
  expect(report.net).toBe(-400000);
  expect(report.transactions).toHaveLength(4);
  expect(report.intervals[10]).toMatchObject({
    from: '2026-11-11',
    income: 0,
    expense: 0,
  });
  const later = getReport(state, { from: '2026-11-12', to: '2026-11-30' });
  expect(later.intervals).toHaveLength(19);
  expect(later.income).toBe(100000);
  expect(later.expense).toBe(400000);
  expect(JSON.stringify(state)).toBe(original);
}
it(
  'defaults reports to eleven scenario days without mutating the ledger',
  verifyScenarioCutoff,
);
/** Verify daily intervals cover the complete range with zero-filled dates. @returns Nothing. */
function verifyReports() {
  const state = createDemoFixture();
  const report = getReport(state, { from: '2026-11-01', to: '2026-11-30' });
  expect(report.intervals).toHaveLength(30);
  expect(report.intervals[0]).toEqual({
    label: '01/11/2026',
    from: '2026-11-01',
    to: '2026-11-01',
    income: 0,
    expense: 0,
  });
  expect(report.intervals[29]).toMatchObject({
    from: '2026-11-30',
    to: '2026-11-30',
  });
  let income = 0;
  let expense = 0;
  for (const [index, interval] of report.intervals.entries()) {
    const expected = `2026-11-${String(index + 1).padStart(2, '0')}`;
    expect(interval.from).toBe(expected);
    expect(interval.to).toBe(expected);
    income += interval.income;
    expense += interval.expense;
  }
  expect(income).toBe(100000);
  expect(expense).toBe(800000);
  const short = getReport(state, { from: '2026-11-01', to: '2026-11-06' });
  expect(short.intervals).toHaveLength(6);
  const empty = getReport(state, { from: '2026-10-01', to: '2026-10-31' });
  expect(empty.expense).toBe(0);
  expect(empty.intervals).toHaveLength(31);
  for (const interval of empty.intervals)
    expect([interval.income, interval.expense]).toEqual([0, 0]);
  expect(getBudget({ ...state, allocations: [] }, 'purpose-food').ratio).toBe(
    null,
  );
}
it(
  'reports one inclusive interval per day without grouping or omitted zeros',
  verifyReports,
);
/** Verify custom filters, local dates and month boundaries remain additive. @returns Nothing. */
function verifyFilteredDays() {
  const state = createDemoFixture();
  state.transactions = [
    {
      id: 'local-edge',
      amount: 7,
      type: 'expense',
      sourceId: 'source-cash',
      purposeId: 'purpose-food',
      occurredAt: '2026-11-01T00:05:00+07:00',
      note: '',
      sequence: 1,
    },
    {
      id: 'month-end',
      amount: 11,
      type: 'income',
      sourceId: 'source-cash',
      purposeId: 'purpose-income',
      occurredAt: '2026-11-30T18:00:00+07:00',
      note: '',
      sequence: 2,
    },
  ];
  const custom = getReport(state, {
    from: '2026-10-31',
    to: '2026-11-02',
    type: 'expense',
    sourceId: 'source-cash',
  });
  expect(custom.intervals).toEqual([
    {
      label: '31/10/2026',
      from: '2026-10-31',
      to: '2026-10-31',
      income: 0,
      expense: 0,
    },
    {
      label: '01/11/2026',
      from: '2026-11-01',
      to: '2026-11-01',
      income: 0,
      expense: 7,
    },
    {
      label: '02/11/2026',
      from: '2026-11-02',
      to: '2026-11-02',
      income: 0,
      expense: 0,
    },
  ]);
  expect(
    getReport(state, { from: '2026-11-30', to: '2026-11-30' }).intervals,
  ).toEqual([
    {
      label: '30/11/2026',
      from: '2026-11-30',
      to: '2026-11-30',
      income: 11,
      expense: 0,
    },
  ]);
}
it(
  'uses local ledger dates and preserves custom and single-day filters',
  verifyFilteredDays,
);

/** Verify unsupported ranges fail before ledger access or daily interval allocation. @returns Nothing. */
function verifyBoundedReportRange() {
  const inaccessibleLedger = {
    ...createDemoFixture(),
    /** Reject access before validating a report range. @returns Never succeeds. */
    get transactions(): ReturnType<typeof createDemoFixture>['transactions'] {
      throw new Error('Ledger accessed before range validation');
    },
  };
  for (const from of ['1900-01-01', '0001-01-01']) {
    expect(invalidRange).toThrow('Khoảng ngày');
    /** Request an unsupported range without allowing ledger traversal. @returns Never succeeds. */
    function invalidRange() {
      return getReport(inaccessibleLedger, { from, to: '2026-11-30' });
    }
  }
  const supported = getReport(createDemoFixture(), {
    from: '2026-10-01',
    to: '2026-11-30',
  });
  expect(supported.intervals).toHaveLength(61);
  expect(supported.intervals[0]).toMatchObject({
    from: '2026-10-01',
    to: '2026-10-01',
    income: 0,
    expense: 0,
  });
  expect(supported.intervals[60]).toMatchObject({
    from: '2026-11-30',
    to: '2026-11-30',
  });
  expect(supported.income).toBe(100000);
  expect(supported.expense).toBe(800000);
}
it(
  'bounds report work to the supported 61 days before accessing the ledger',
  verifyBoundedReportRange,
);
