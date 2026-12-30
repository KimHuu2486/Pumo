/** Purpose: Verify which planning commands an edited Pumi budget produces and when it must not be saved. */
import { describe, expect, it, vi } from 'vitest';
import type { ApiPumiPlanDto } from '../../app/adapters/http/pumi-api';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { addCalendarDays, getScenarioDate } from '../../app/domain/dates';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import {
  checkBudget,
  draftFromPlan,
  draftFromVisual,
  fromDaily,
  readAmount,
  toDaily,
} from './pumi-budget-draft';

vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-11T05:00:00Z') });

const ledger = createPhase2Ledger();
const purposes = ledger.purposes.filter(
  /** Keeps purposes that take a budget. @param item Purpose. @returns Keep flag. */ (
    item,
  ) => item.kind === 'expense' && item.active && item.status === 'active',
);
const visual = {
  kind: 'budget',
  title: 'Đã chi so với ngân sách',
  unit: 'vnd',
  items: purposes.map(
    /** Draws one purpose. @param item Purpose. @returns Mark. */ (item) => ({
      label: item.name,
      value: 0,
      walletId: item.id,
    }),
  ),
};
const draft = draftFromVisual(visual, ledger);

/** Builds a proposal for the next period.
 * @param patch Changed fields.
 * @returns Backend proposal.
 */
function plan(patch: Partial<ApiPumiPlanDto> = {}): ApiPumiPlanDto {
  const from = addCalendarDays(ledger.period.end, 1);
  return {
    current: false,
    from,
    until: addCalendarDays(from, 29),
    cadence: 'month',
    days: 30,
    historyPeriods: 3,
    usualIncomeVnd: 0,
    goalsVnd: 0,
    leftVnd: null,
    replacesSaved: false,
    lines: purposes.map(
      /** Proposes one amount. @param item Purpose. @param index Position. @returns Line. */ (
        item,
        index,
      ) => ({
        id: item.id,
        name: item.name,
        currentVnd: 0,
        spentVnd: 0,
        usualVnd: 0,
        proposedVnd: index === 0 ? 900_000 : 0,
      }),
    ),
    ...patch,
  };
}

describe(
  'edited Pumi budget',
  /** Groups command checks. @returns Nothing. */ () => {
    it(
      'has nothing to save before an amount changes',
      /** Checks the starting state. @returns Nothing. */ () => {
        const check = checkBudget(draft, ledger, draft.amounts);
        expect(check.commands).toEqual([]);
        expect(check.problem).toBeUndefined();
        const summary = getLedgerSummary(ledger);
        expect(check.left).toBe(summary.unallocated - summary.shortfall);
      },
    );

    it(
      'takes money back before giving it, and the ledger ends at the typed amounts',
      /** Applies the commands to the real rules. @returns Nothing. */ () => {
        const donor = purposes.find(
          /** Finds money to move. @param item Purpose. @returns Match flag. */ (
            item,
          ) => getLedgerBudget(ledger, item.id).remaining >= 20_000,
        )!;
        const target = purposes.find(
          /** Finds another purpose. @param item Purpose. @returns Match flag. */ (
            item,
          ) => item.id !== donor.id,
        )!;
        const amounts = {
          ...draft.amounts,
          [donor.id]: draft.amounts[donor.id]! - 20_000,
          [target.id]: draft.amounts[target.id]! + 10_000,
        };
        const check = checkBudget(draft, ledger, amounts);
        expect(
          check.commands.map(
            /** Reads the kind. @param item Command. @returns Kind. */ (item) =>
              item.type,
          ),
        ).toEqual(['reclaimAllocation', 'allocateBudget']);
        const after = check.commands.reduce(
          /** Applies one command. @param state Ledger. @param command Command. @returns Ledger. */ (
            state,
            command: FinanceCommand,
          ) => applyFinance(state, command),
          ledger,
        );
        expect(getLedgerBudget(after, donor.id).limit).toBe(amounts[donor.id]);
        expect(getLedgerBudget(after, target.id).limit).toBe(
          amounts[target.id],
        );
        const summary = getLedgerSummary(after);
        expect(check.left).toBe(summary.unallocated - summary.shortfall);
      },
    );

    it(
      'blocks amounts above the free money or below what is spent',
      /** Checks both limits. @returns Nothing. */ () => {
        const [first] = purposes;
        const high = checkBudget(draft, ledger, {
          ...draft.amounts,
          [first!.id]: 900_000_000_000,
        });
        expect(high.problem).toContain('còn thiếu');
        expect(high.commands).toEqual([]);
        const spent = purposes.find(
          /** Finds a purpose with spending. @param item Purpose. @returns Match flag. */ (
            item,
          ) => {
            const budget = getLedgerBudget(ledger, item.id);
            return Math.min(budget.spent, budget.limit) > 0;
          },
        )!;
        const low = checkBudget(draft, ledger, {
          ...draft.amounts,
          [spent.id]: 0,
        });
        expect(low.commands).toEqual([]);
        expect(
          low.rows.find(
            /** Finds the wrong row. @param row Row. @returns Match flag. */ (
              row,
            ) => row.id === spent.id,
          )!.error,
        ).toContain('Đã chi');
      },
    );

    it(
      'refuses a period that is over',
      /** Checks a proposal from an older period. @returns Nothing. */ () => {
        const old = { ...draft, from: '2020-01-01', until: '2020-01-31' };
        expect(checkBudget(old, ledger, draft.amounts).problem).toBeDefined();
        const past = draftFromPlan(
          plan({ from: addCalendarDays(getScenarioDate(), -1) }),
        );
        expect(checkBudget(past, ledger, past.amounts).commands).toEqual([]);
      },
    );

    it(
      'keeps goals and other targets when saving the next plan',
      /** Checks the merged plan. @returns Nothing. */ () => {
        const goal = {
          targetId: 'goal-x',
          targetType: 'goal' as const,
          amount: 5,
          priority: 4,
          auto: true,
        };
        const manual = {
          targetId: purposes[1]!.id,
          targetType: 'purpose' as const,
          amount: 7,
          priority: 1,
          auto: false,
        };
        const state = {
          ...ledger,
          budgetPlan: {
            cadence: 'month' as const,
            effectiveFrom: '2020-01-01',
            items: [manual, goal],
          },
        };
        const next = draftFromPlan(plan());
        const [command, ...rest] = checkBudget(next, state, {
          ...next.amounts,
          [manual.targetId]: 80_000,
        }).commands;
        expect(rest).toEqual([]);
        expect(command).toEqual({
          type: 'saveBudgetPlan',
          plan: {
            cadence: 'month',
            effectiveFrom: next.from,
            items: [
              { ...manual, amount: 80_000 },
              goal,
              {
                targetId: purposes[0]!.id,
                targetType: 'purpose',
                amount: 900_000,
                priority: 5,
                auto: true,
              },
            ],
          },
        });
        if (command?.type !== 'saveBudgetPlan') throw new Error('Sai lệnh');
        const saved = { ...state, budgetPlan: command.plan };
        expect(
          checkBudget(next, saved, {
            ...next.amounts,
            [manual.targetId]: 80_000,
          }).commands,
        ).toEqual([]);
      },
    );

    it(
      'converts daily amounts and reads typed text',
      /** Checks the helpers. @returns Nothing. */ () => {
        expect(fromDaily(50_000, 10, 1_000)).toBe(501_000);
        expect(toDaily(501_000, 10, 1_000)).toBe(50_000);
        expect(toDaily(5, 0, 0)).toBe(0);
        expect(toDaily(5, 3, 10)).toBe(0);
        expect(readAmount('1.250.000')).toBe(1_250_000);
        expect(readAmount('')).toBe(0);
        expect(readAmount('.k')).toBe(0);
        expect(readAmount('50k')).toBe(50_000);
        expect(readAmount('1,5tr')).toBe(1_500_000);
      },
    );
  },
);
