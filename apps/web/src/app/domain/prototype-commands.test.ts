/** Purpose: Verify arbitrary valid amounts and pure command behavior. */
import { it, expect } from 'vitest';
import { createDemoFixture } from '../data/demo-fixture';
import { applyAllocation, applyExpense } from './prototype-commands';
import {
  getSummary,
  getBudget,
  getSourceBalance,
  getReport,
} from './prototype-selectors';
/** Verify second approved scenario and source isolation. @returns Nothing. */
function verifyAlternative() {
  const fixture = createDemoFixture();
  const allocated = applyAllocation(fixture, {
    operationId: 'a',
    expectedRevision: 0,
    amount: 300000,
    purposeId: 'purpose-food',
  });
  const saved = applyExpense(allocated, {
    operationId: 'e',
    expectedRevision: 1,
    amount: 75000,
    purposeId: 'purpose-food',
    sourceId: 'source-cash',
    date: '2026-11-11',
    note: ' Khác ',
  });
  expect(fixture.revision).toBe(0);
  expect(allocated.allocations.at(-1)?.kind).toBe('supplement');
  expect(fixture.allocations[0]?.kind).toBe('initial');
  expect(getBudget(saved, 'purpose-food')).toMatchObject({
    limit: 1500000,
    spent: 835000,
    remaining: 665000,
  });
  expect(getSummary(saved)).toEqual({
    assets: 3880000,
    budgetRemaining: 1780000,
    reserved: 2280000,
    unallocated: 1600000,
    shortfall: 0,
  });
  expect(getSourceBalance(saved, 'source-cash')).toBe(845000);
  expect(
    getReport(saved, { from: '2026-11-01', to: '2026-11-11' }),
  ).toMatchObject({ income: 2450000, expense: 2020000, net: 430000 });
  const other = applyExpense(fixture, {
    operationId: 'b',
    expectedRevision: 0,
    amount: 2000000,
    purposeId: 'purpose-transport',
    sourceId: 'source-bank',
    date: '2026-11-11',
    note: '',
  });
  expect(getBudget(other, 'purpose-transport').over).toBe(1535000);
  expect(getSourceBalance(other, 'source-cash')).toBe(920000);
  expect(getSourceBalance(other, 'source-bank')).toBe(820000);
}
it(
  'computes the second approved scenario and allows overspending a budget with sufficient source funds',
  verifyAlternative,
);

/** Verify successful allocations advance old clocks while failed and repeated commands preserve them. @returns Nothing. */
function verifyLegacyAllocationClock() {
  const fixture = createDemoFixture();
  const legacy = {
    ...fixture,
    fixtureId: 'pumo-november-2026' as const,
    demoNow: '2026-11-06T18:00:00+07:00' as const,
    transactions: [],
  };
  legacy.sources[1]!.openingBalance = 5750000;
  const original = JSON.stringify(legacy);
  const command = {
    operationId: 'clock-allocation',
    expectedRevision: 0,
    amount: 1,
    purposeId: 'purpose-food',
  };
  const saved = applyAllocation(legacy, command);
  expect(saved.demoNow).toBe('2026-11-11T18:00:00+07:00');
  expect(saved.allocations.at(-1)?.createdAt).toBe('2026-11-11T18:00:00+07:00');
  expect(JSON.stringify(legacy)).toBe(original);
  expect(applyAllocation(saved, command)).toEqual(saved);
}
it(
  'advances the six-November clock only in a new allocation snapshot',
  verifyLegacyAllocationClock,
);
