/** Purpose: Verify monthly fixture balances and inclusive daily ledger reports. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoFixture } from '../data/demo-fixture';
import {
  getScenarioDate,
  getLatestReportDate,
  getReport,
  getDefaultReportRange,
  getSummary,
  getBudget,
  getSourceBalance,
} from './prototype-selectors';
import { parseMoney } from './money';

beforeEach(
  /** Pin the test clock to 2026-11-11 18:00 +07:00 for canonical eleven-day fixture assertions. @returns No value. */ () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
  },
);

afterEach(
  /** Restore real timers after each selector test case. @returns No value. */ () => {
    vi.useRealTimers();
  },
);
/** Verify real daily ledger entries derive every approved balance and budget. @returns Nothing. */
function verifyFixture() {
  const state = createDemoFixture();
  expect(state.fixtureId).toBe('pumo-november-2026-daily');
  expect(state.demoNow).toBe('2026-11-11T18:00:00+07:00');
  expect(state.transactions).toHaveLength(24);
  expect(getSummary(state)).toEqual({
    assets: 3955000,
    budgetRemaining: 1555000,
    reserved: 2055000,
    unallocated: 1900000,
    shortfall: 0,
  });
  expect(getSourceBalance(state, 'source-bank')).toBe(2820000);
  expect(getSourceBalance(state, 'source-cash')).toBe(920000);
  expect(getSourceBalance(state, 'source-ewallet')).toBe(215000);
  expect(getBudget(state, 'purpose-food')).toMatchObject({
    limit: 1200000,
    spent: 760000,
    remaining: 440000,
  });
  expect(getBudget(state, 'purpose-home')).toMatchObject({
    limit: 1500000,
    spent: 850000,
    remaining: 650000,
  });
  expect(getBudget(state, 'purpose-transport')).toMatchObject({
    limit: 800000,
    spent: 335000,
    remaining: 465000,
  });
  const report = getReport(state, getDefaultReportRange(state));
  expect(report).toMatchObject({
    income: 2450000,
    expense: 1945000,
    net: 505000,
  });
  expect(report.intervals).toHaveLength(11);
  const expected = [
    [1200000, 50000],
    [0, 580000],
    [0, 190000],
    [0, 190000],
    [800000, 0],
    [0, 290000],
    [0, 120000],
    [0, 175000],
    [0, 0],
    [450000, 115000],
    [0, 235000],
  ];
  let incomeCount = 0;
  let expenseCount = 0;
  const balances = new Map<string, number>();
  for (const source of state.sources)
    balances.set(source.id, source.openingBalance);
  let previous = '';
  for (const [index, tx] of state.transactions.entries()) {
    expect(tx.sequence).toBe(index + 1);
    expect(tx.occurredAt >= previous).toBe(true);
    expect(tx.occurredAt <= state.demoNow).toBe(true);
    previous = tx.occurredAt;
    if (tx.type === 'income') incomeCount += 1;
    else expenseCount += 1;
    const balance =
      balances.get(tx.sourceId)! +
      (tx.type === 'income' ? tx.amount : -tx.amount);
    expect(balance).toBeGreaterThanOrEqual(0);
    balances.set(tx.sourceId, balance);
  }
  expect([incomeCount, expenseCount]).toEqual([3, 21]);
  for (const [index, interval] of report.intervals.entries())
    expect([interval.income, interval.expense]).toEqual(expected[index]);
  expect(parseMoney('50.000')).toBe(50000);
  expect(parseMalformed).toThrow();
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

/** Verify report defaults remain scenario based for old clocks without mutating snapshots. @returns Nothing. */
function verifyScenarioCutoff(): void {
  for (const demoNow of [
    '2026-11-06T18:00:00+07:00',
    '2026-11-11T18:00:00+07:00',
    '2026-11-30T18:00:00+07:00',
  ] as const) {
    const state = {
      ...createDemoFixture(),
      fixtureId: 'pumo-november-2026' as const,
      demoNow,
    };
    const original = JSON.stringify(state);
    expect(getScenarioDate()).toBe('2026-11-11');
    expect(getLatestReportDate(state)).toBe(
      demoNow.startsWith('2026-11-30') ? '2026-11-30' : '2026-11-11',
    );
    expect(getDefaultReportRange(state)).toEqual({
      from: '2026-11-01',
      to: '2026-11-11',
    });
    expect(JSON.stringify(state)).toBe(original);
  }
}
it(
  'defaults legacy clocks to eleven scenario days without mutating the ledger',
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
    income: 1200000,
    expense: 50000,
    cumulativeIncome: 1200000,
    cumulativeExpense: 50000,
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
  expect(income).toBe(2450000);
  expect(expense).toBe(1945000);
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
      cumulativeIncome: 0,
      cumulativeExpense: 0,
    },
    {
      label: '01/11/2026',
      from: '2026-11-01',
      to: '2026-11-01',
      income: 0,
      expense: 7,
      cumulativeIncome: 0,
      cumulativeExpense: 7,
    },
    {
      label: '02/11/2026',
      from: '2026-11-02',
      to: '2026-11-02',
      income: 0,
      expense: 0,
      cumulativeIncome: 0,
      cumulativeExpense: 7,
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
      cumulativeIncome: 11,
      cumulativeExpense: 0,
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
  expect(supported.income).toBe(2450000);
  expect(supported.expense).toBe(1945000);
}
it(
  'bounds report work to the supported 61 days before accessing the ledger',
  verifyBoundedReportRange,
);

/** Verify cumulative series restart in each selected range while retaining daily totals and immutable financial state. @returns Nothing. */
function verifyCumulativeReport(): void {
  const state = createDemoFixture();
  const original = JSON.stringify(state);
  const beforeSummary = getSummary(state);
  const report = getReport(state, getDefaultReportRange(state));
  expect(report.intervals[6]).toMatchObject({
    from: '2026-11-07',
    income: 0,
    expense: 120000,
    cumulativeIncome: 2000000,
    cumulativeExpense: 1420000,
  });
  expect(report.intervals[8]).toMatchObject({
    from: '2026-11-09',
    income: 0,
    expense: 0,
    cumulativeIncome: 2000000,
    cumulativeExpense: 1595000,
  });
  expect(report.intervals[8]?.cumulativeIncome).toBe(
    report.intervals[7]?.cumulativeIncome,
  );
  expect(report.intervals[8]?.cumulativeExpense).toBe(
    report.intervals[7]?.cumulativeExpense,
  );
  expect(report.intervals.at(-1)).toMatchObject({
    cumulativeIncome: report.income,
    cumulativeExpense: report.expense,
  });
  expect([report.income, report.expense]).toEqual([2450000, 1945000]);
  const subrange = getReport(state, {
    from: '2026-11-07',
    to: '2026-11-10',
  });
  expect(subrange.intervals[0]).toMatchObject({
    income: 0,
    expense: 120000,
    cumulativeIncome: 0,
    cumulativeExpense: 120000,
  });
  expect(subrange.intervals.at(-1)).toMatchObject({
    cumulativeIncome: 450000,
    cumulativeExpense: 410000,
  });
  expect([subrange.income, subrange.expense]).toEqual([450000, 410000]);
  const empty = getReport(state, {
    from: '2026-10-01',
    to: '2026-10-03',
  });
  for (const interval of empty.intervals)
    expect(interval).toMatchObject({
      income: 0,
      expense: 0,
      cumulativeIncome: 0,
      cumulativeExpense: 0,
    });
  expect(JSON.stringify(state)).toBe(original);
  expect(state.transactions).toHaveLength(24);
  expect(getSummary(state)).toEqual(beforeSummary);
}
it(
  'accumulates within the selected range and keeps zero days flat without changing the ledger',
  verifyCumulativeReport,
);
