/** Purpose: Verify O(1) planning previews match applyFinance outputs and Vietnamese validation errors across all planning commands. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoFixture } from '../../app/data/demo-fixture';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import { getLedgerSummary } from '../../app/domain/phase2-selectors';
import type { LedgerState } from '../../app/models/index';
import { createLedger } from '../../app/models/prototype-ledger';
import {
  buildEditablePlan,
  buildPlanningCommand,
  previewPlanningCommand,
} from './planning-preview';

/** Asserts that O(1) preview matches `getLedgerSummary(applyFinance(ledger, command))` exactly.
 * @param ledger Committed ledger state.
 * @param command Planning command to compare.
 * @returns Preview result.
 */
function expectExactPreviewParity(
  ledger: LedgerState,
  command: FinanceCommand,
) {
  const beforeSummary = getLedgerSummary(ledger);
  const expectedSummary = getLedgerSummary(applyFinance(ledger, command));
  const result = previewPlanningCommand(ledger, beforeSummary, command, false);
  expect(result.error).toBe('');
  expect(result.summary).toEqual(expectedSummary);
  return result;
}

describe('planning-preview O(1) calculations', /** Verifies parity between planning-preview and applyFinance. @returns No value. */ () => {
  beforeEach(
    /** Pins deterministic business clock before each test. @returns No value. */ () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
    },
  );

  afterEach(
    /** Restores real timers after each test. @returns No value. */ () => {
      vi.useRealTimers();
    },
  );

  it('matches applyFinance for budget allocation, reclaim, transfer and over-budget edge cases', /** Verifies exact summary deltas for budget operations. @returns No value. */ () => {
    let ledger = createLedger(createDemoFixture());
    const [firstPurpose, secondPurpose] = ledger.purposes.filter(
      /** Selects expense purposes. @param p Purpose wallet. @returns Keep flag. */ (
        p,
      ) => p.kind === 'expense',
    );
    expect(firstPurpose).toBeDefined();
    expect(secondPurpose).toBeDefined();

    // Allocate
    expectExactPreviewParity(ledger, {
      type: 'allocateBudget',
      purposeId: firstPurpose!.id,
      amount: 100_000,
    });

    // Reclaim
    expectExactPreviewParity(ledger, {
      type: 'reclaimAllocation',
      purposeId: firstPurpose!.id,
      amount: 50_000,
    });

    // Transfer between two expense purposes
    expectExactPreviewParity(ledger, {
      type: 'transferAllocation',
      fromPurposeId: firstPurpose!.id,
      toPurposeId: secondPurpose!.id,
      amount: 50_000,
    });

    // Over-budget allocation edge case: push firstPurpose over its limit, then allocate
    ledger = applyFinance(ledger, {
      type: 'recordExpense',
      sourceId: ledger.sources[0]!.id,
      purposeId: firstPurpose!.id,
      amount: 900_000,
      date: '2026-11-11',
      time: '12:00',
      note: 'Chi vượt hạn mức',
    });
    expectExactPreviewParity(ledger, {
      type: 'allocateBudget',
      purposeId: firstPurpose!.id,
      amount: 100_000,
    });
    expectExactPreviewParity(ledger, {
      type: 'transferAllocation',
      fromPurposeId: secondPurpose!.id,
      toPurposeId: firstPurpose!.id,
      amount: 50_000,
    });
  });

  it('matches applyFinance for goal creation, edit, fund, withdraw, complete, cancel and legacy conversion', /** Verifies exact summary deltas across goal lifecycle operations. @returns No value. */ () => {
    let ledger = createLedger(createDemoFixture());
    if (ledger.legacyReservedGoalAmount > 0) {
      expectExactPreviewParity(ledger, {
        type: 'convertLegacyReserve',
        id: 'goal-legacy-1',
        name: 'Quỹ dự phòng cũ',
        target: ledger.legacyReservedGoalAmount + 500_000,
      });
    }

    const createCmd: FinanceCommand = {
      type: 'createGoal',
      id: 'goal-trip',
      name: 'Du lịch Đà Lạt',
      target: 1_000_000,
      color: '#00583b',
      icon: 'target',
    };
    expectExactPreviewParity(ledger, createCmd);
    ledger = applyFinance(ledger, createCmd);

    expectExactPreviewParity(ledger, {
      type: 'updateGoal',
      goalId: 'goal-trip',
      name: 'Đà Lạt 2027',
      target: 1_200_000,
      color: '#1b6d50',
      icon: 'travel',
    });

    const fundCmd: FinanceCommand = {
      type: 'fundGoal',
      goalId: 'goal-trip',
      amount: 200_000,
    };
    expectExactPreviewParity(ledger, fundCmd);
    ledger = applyFinance(ledger, fundCmd);

    expectExactPreviewParity(ledger, {
      type: 'withdrawGoal',
      goalId: 'goal-trip',
      amount: 50_000,
    });
    expectExactPreviewParity(ledger, {
      type: 'completeGoal',
      goalId: 'goal-trip',
    });
    expectExactPreviewParity(ledger, {
      type: 'cancelGoal',
      goalId: 'goal-trip',
    });
  });

  it('matches applyFinance for rebalanceBudget, saveBudgetPlan and processDuePeriods rollover', /** Verifies shortfall rebalancing and multi-period rollover grant preview. @returns No value. */ () => {
    let ledger = createPhase2Ledger();
    const purposes = ledger.purposes.filter(
      /** Keeps active expense purposes. @param p Purpose wallet. @returns Keep flag. */ (
        p,
      ) => p.kind === 'expense' && p.active,
    );

    const plan = {
      cadence: 'month' as const,
      effectiveFrom: '2026-12-01',
      items: buildEditablePlan(ledger).map(
        /** Enables automatic grant for the first two targets. @param item Plan item. @param index Priority index. @returns Updated plan item. */ (
          item,
          index,
        ) => ({
          ...item,
          auto: index < 2,
          amount: index === 0 ? 300_000 : 200_000,
        }),
      ),
    };
    expectExactPreviewParity(ledger, { type: 'saveBudgetPlan', plan });
    ledger = applyFinance(ledger, { type: 'saveBudgetPlan', plan });

    // Advance into December to trigger due-period rollover and automatic grants.
    vi.setSystemTime(new Date('2026-12-02T10:00:00+07:00'));
    const rolloverPreview = expectExactPreviewParity(ledger, {
      type: 'processDuePeriods',
    });
    expect(rolloverPreview.periodPreview?.period.id).toBe('2026-12');
    expect(rolloverPreview.periodPreview?.grants).toHaveLength(2);

    // Create a shortfall scenario via unbudgeted expense and check rebalance preview.
    vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
    let shortfallLedger = createPhase2Ledger();
    shortfallLedger = applyFinance(shortfallLedger, {
      type: 'createPurpose',
      id: 'pur-unbudgeted',
      name: 'Phát sinh đột xuất',
      kind: 'expense',
    });
    shortfallLedger = applyFinance(shortfallLedger, {
      type: 'allocateBudget',
      purposeId: purposes[0]!.id,
      amount: getLedgerSummary(shortfallLedger).unallocated,
    });
    shortfallLedger = applyFinance(shortfallLedger, {
      type: 'recordExpense',
      sourceId: shortfallLedger.sources[0]!.id,
      purposeId: 'pur-unbudgeted',
      amount: 150_000,
      date: '2026-11-11',
      time: '12:00',
      note: 'Chi gây thiếu hụt',
    });
    expect(getLedgerSummary(shortfallLedger).shortfall).toBeGreaterThan(0);
    expectExactPreviewParity(shortfallLedger, { type: 'rebalanceBudget' });
  });

  it('surfaces exact Vietnamese validation errors and suppresses them in API mode', /** Verifies validation errors and API-mode behavior. @returns No value. */ () => {
    const ledger = createLedger(createDemoFixture());
    const summary = getLedgerSummary(ledger);
    const expensePurpose = ledger.purposes.find(
      /** Selects first expense purpose. @param p Purpose wallet. @returns Match flag. */ (
        p,
      ) => p.kind === 'expense',
    )!;

    const sameTarget = previewPlanningCommand(
      ledger,
      summary,
      {
        type: 'transferAllocation',
        fromPurposeId: expensePurpose.id,
        toPurposeId: expensePurpose.id,
        amount: 10_000,
      },
      false,
    );
    expect(sameTarget.summary).toBeNull();
    expect(sameTarget.error).toBe('Chọn hai mục đích khác nhau');

    const apiSuppressed = previewPlanningCommand(
      ledger,
      summary,
      {
        type: 'transferAllocation',
        fromPurposeId: expensePurpose.id,
        toPurposeId: expensePurpose.id,
        amount: 10_000,
      },
      true,
    );
    expect(apiSuppressed.summary).toBeNull();
    expect(apiSuppressed.error).toBe('');

    const cmd = buildPlanningCommand(
      'allocate',
      '',
      {
        name: '',
        amount: '50.000',
        target: expensePurpose.id,
        source: '',
        date: '2026-12-01',
        cadence: 'month',
        color: '#00583b',
        icon: 'target',
      },
      [],
      'op-1',
    );
    expect(cmd).toEqual({
      type: 'allocateBudget',
      purposeId: expensePurpose.id,
      amount: 50_000,
      operationId: 'op-1',
    });
  });
});
