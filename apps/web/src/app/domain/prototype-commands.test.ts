/** Purpose: Verify arbitrary valid amounts and pure command behavior. */
import { it, expect } from 'vitest';
import { createDemoFixture } from '../data/demo-fixture';
import { applyAllocation, applyExpense } from './prototype-commands';
import { getSummary, getBudget, getSourceBalance } from './prototype-selectors';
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
    date: '2026-11-06',
    note: ' Khác ',
  });
  expect(fixture.revision).toBe(0);
  expect(allocated.allocations.at(-1)?.kind).toBe('supplement');
  expect(fixture.allocations[0]?.kind).toBe('initial');
  expect(getBudget(saved, 'purpose-food').remaining).toBe(825000);
  expect(getSummary(saved)).toEqual({
    assets: 6275000,
    budgetRemaining: 3625000,
    reserved: 4125000,
    unallocated: 2150000,
    shortfall: 0,
  });
  const other = applyExpense(fixture, {
    operationId: 'b',
    expectedRevision: 0,
    amount: 2000000,
    purposeId: 'purpose-transport',
    sourceId: 'source-bank',
    date: '2026-11-06',
    note: '',
  });
  expect(getBudget(other, 'purpose-transport').over).toBe(900000);
  expect(getSourceBalance(other, 'source-cash')).toBe(500000);
  expect(getSourceBalance(other, 'source-bank')).toBe(3000000);
}
it(
  'computes the second approved scenario and allows overspending a budget with sufficient source funds',
  verifyAlternative,
);
