/** Purpose: Reject malformed command values and unsupported persisted versions. */
import { describe, expect, it } from 'vitest';
import {
  dateSchema,
  expenseInputSchema,
  prototypeStateSchema,
} from './prototype.js';
/** Verify contract boundaries. @returns Nothing. */
function verifySchema() {
  expect(dateSchema.safeParse('2026-02-31').success).toBe(false);
  expect(dateSchema.safeParse('2026-99-99').success).toBe(false);
  expect(prototypeStateSchema.safeParse({ version: 2 }).success).toBe(false);
  const command = {
    operationId: 'test',
    expectedRevision: 0,
    amount: 1,
    sourceId: 'source-cash',
    purposeId: 'purpose-food',
    date: '2026-11-06',
    note: '',
  };
  expect(expenseInputSchema.safeParse(command).success).toBe(true);
  expect(
    expenseInputSchema.safeParse({ ...command, amount: 1.5 }).success,
  ).toBe(false);
}
/** Register validation tests. @returns Nothing. */
function suite() {
  it(
    'rejects rollover dates, decimal amounts and unknown versions',
    verifySchema,
  );
}
describe('prototype schema', suite);

/** Verify stored clocks accept known historical scenarios without accepting arbitrary times. @returns Nothing. */
function verifyCurrentClock() {
  const state = {
    version: 1,
    fixtureId: 'pumo-november-2026',
    revision: 0,
    profile: {
      id: 'demo-kim-huu',
      name: 'Kim Hữu',
      email: 'kimhuu@example.com',
    },
    demoNow: '2026-11-30T18:00:00+07:00',
    period: { id: '2026-11', start: '2026-11-01', end: '2026-11-30' },
    sources: [
      {
        id: 'cash',
        name: 'Cash',
        openingBalance: 100,
        active: true,
        kind: 'manual',
      },
    ],
    purposes: [
      {
        id: 'food',
        name: 'Food',
        kind: 'expense',
        active: true,
        color: '#000',
      },
    ],
    transactions: [],
    allocations: [],
    reservedGoalAmount: 0,
    lastSourceId: 'cash',
  };
  expect(prototypeStateSchema.safeParse(state).success).toBe(true);
  for (const demoNow of [
    '2026-11-29T18:00:00+07:00',
    '2026-11-30T19:00:00+07:00',
  ])
    expect(prototypeStateSchema.safeParse({ ...state, demoNow }).success).toBe(
      false,
    );
}
it(
  'rejects unsupported clock dates and times in the public state schema',
  verifyCurrentClock,
);

/** Verify historical clocks preserve their own upper bound and the new fixture cannot inherit them. @returns Nothing. */
function verifyHistoricalClocks() {
  const base = {
    version: 1,
    fixtureId: 'pumo-november-2026',
    revision: 0,
    profile: {
      id: 'demo-kim-huu',
      name: 'Kim Hữu',
      email: 'kimhuu@example.com',
    },
    demoNow: '2026-11-06T18:00:00+07:00',
    period: { id: '2026-11', start: '2026-11-01', end: '2026-11-30' },
    sources: [
      {
        id: 'cash',
        name: 'Cash',
        openingBalance: 100,
        active: true,
        kind: 'manual',
      },
    ],
    purposes: [
      {
        id: 'food',
        name: 'Food',
        kind: 'expense',
        active: true,
        color: '#000',
      },
    ],
    transactions: [],
    allocations: [],
    reservedGoalAmount: 0,
    lastSourceId: 'cash',
  };
  for (const demoNow of [
    '2026-11-06T18:00:00+07:00',
    '2026-11-11T18:00:00+07:00',
    '2026-11-30T18:00:00+07:00',
  ])
    expect(prototypeStateSchema.safeParse({ ...base, demoNow }).success).toBe(
      true,
    );
  expect(
    prototypeStateSchema.safeParse({
      ...base,
      fixtureId: 'pumo-november-2026-daily',
    }).success,
  ).toBe(false);
  expect(
    prototypeStateSchema.safeParse({
      ...base,
      fixtureId: 'pumo-november-2026-daily',
      demoNow: '2026-11-11T18:00:00+07:00',
    }).success,
  ).toBe(true);
  const transactions = [
    {
      id: 'future',
      amount: 1,
      type: 'expense',
      sourceId: 'cash',
      purposeId: 'food',
      occurredAt: '2026-11-07T09:00:00+07:00',
      note: '',
      sequence: 1,
    },
  ];
  expect(
    prototypeStateSchema.safeParse({ ...base, transactions }).success,
  ).toBe(false);
  expect(
    prototypeStateSchema.safeParse({
      ...base,
      demoNow: '2026-11-30T18:00:00+07:00',
      transactions,
    }).success,
  ).toBe(true);
}
it(
  'validates old snapshots against their own clocks and restricts fresh fixtures to November eleven',
  verifyHistoricalClocks,
);
