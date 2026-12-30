/** Purpose: Verify atomic finance commands, preserved fixture totals and lifecycle rules. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoFixture } from '../data/demo-fixture';
import { createPhase2Ledger } from '../data/phase2-fixture';
import { createLedger } from '../models/prototype-ledger';
import { nextPaletteColor } from './palette';
import { applyFinance } from './phase2-finance';
import {
  getLedgerBudget,
  getLedgerSummary,
  getLedgerReport,
  getLedgerSourceBalance,
  getVisibleGoal,
} from './phase2-selectors';

beforeEach(
  /** Pin the test clock to 2026-11-11 18:00 +07:00 for deterministic fixture assertions. @returns No value. */ () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
  },
);

afterEach(
  /** Restore real timers after each finance test case. @returns No value. */ () => {
    vi.useRealTimers();
  },
);
/** Run finance contract checks. @returns Nothing. */
describe(
  'phase two finance',
  /** phase two finance. @returns Callback outcome or nothing. */ () => {
    it(
      'deletes only cancelled goals and retains their transactions and allocation history',
      /** Verifies deletion rules, idempotency and historical reporting. @returns No value. */ () => {
        let ledger = createPhase2Ledger();
        const goalId = ledger.goals[0]!.id;
        const command = { type: 'deleteGoal', goalId } as const;
        expect(
          /** Attempts to delete an active goal. @returns Ledger if accepted. */ () =>
            applyFinance(ledger, command),
        ).toThrow('Chỉ xóa được mục tiêu đã hủy.');
        const completed = applyFinance(ledger, {
          type: 'completeGoal',
          goalId,
        });
        expect(
          /** Attempts to delete a completed goal. @returns Ledger if accepted. */ () =>
            applyFinance(completed, command),
        ).toThrow('Chỉ xóa được mục tiêu đã hủy.');
        ledger = applyFinance(ledger, {
          type: 'recordExpense',
          sourceId: ledger.sources[0]!.id,
          goalId,
          amount: 100_000,
          date: '2026-11-11',
          note: 'Chi cho mục tiêu',
        });
        const cancelled = applyFinance(ledger, { type: 'cancelGoal', goalId });
        const corrupt = structuredClone(cancelled);
        corrupt.goals[0]!.held = 1;
        expect(
          /** Attempts to delete a cancelled goal that still holds money. @returns Ledger if accepted. */ () =>
            applyFinance(corrupt, command),
        ).toThrow('Không thể xóa mục tiêu còn tiền đang dành.');
        const deleted = applyFinance(cancelled, command);
        expect(deleted.goals[0]).toMatchObject({
          status: 'cancelled',
          held: 0,
          deletedAt: expect.any(String),
        });
        expect(getVisibleGoal(deleted.goals, goalId)).toBeUndefined();
        expect(applyFinance(deleted, command)).toBe(deleted);
        expect(getLedgerSummary(deleted)).toEqual(getLedgerSummary(cancelled));
        expect(deleted.transactions).toEqual(cancelled.transactions);
        expect(deleted.allocations).toEqual(cancelled.allocations);
        expect(
          getLedgerReport(deleted, { from: '2026-11-11', to: '2026-11-11' })
            .breakdown,
        ).toContainEqual(
          expect.objectContaining({
            goalId,
            name: 'Mục tiêu đã xóa',
            amount: 100_000,
          }),
        );
      },
    );

    /** Preserve money across paired transfers and retry after deletion. @returns Nothing. */
    it(
      'counts a manual transfer once and never recreates a deleted retry',
      /** counts a manual transfer once and never recreates a deleted retry. @returns Callback outcome or nothing. */ () => {
        const initial = createLedger(createDemoFixture());
        const fromSourceId = initial.sources[0]!.id;
        const toSourceId = initial.sources[1]!.id;
        const command = {
          type: 'transferSources' as const,
          operationId: 'pair',
          fromSourceId,
          toSourceId,
          amount: 100000,
          date: '2026-11-11',
          note: '',
        };
        const transferred = applyFinance(initial, command);
        expect(getLedgerSummary(transferred).assets).toBe(
          getLedgerSummary(initial).assets,
        );
        expect(
          getLedgerReport(transferred, { from: '2026-11-01', to: '2026-11-11' })
            .expense,
        ).toBe(1945000);
        expect(transferred.manualUsage['2026-11-11']).toBe(1);
        const leg = transferred.transactions.at(-1)!;
        expect(
          /** Attempts deletion through the ordinary transaction command. @returns Unreachable ledger. */ () =>
            applyFinance(transferred, {
              type: 'deleteTransaction',
              transactionId: leg.id,
            }),
        ).toThrow('không sửa hoặc xóa được');
        expect(
          /** Attempts editing an otherwise eligible manual transfer. @returns Unreachable ledger. */ () =>
            applyFinance(transferred, {
              type: 'updateTransaction',
              transactionId: leg.id,
              amount: 50_000,
            }),
        ).toThrow('không sửa hoặc xóa được');
        const deletion = {
          type: 'deleteTransferSources' as const,
          transferId: leg.transferId!,
        };
        const deleted = applyFinance(transferred, deletion);
        expect(deleted.transactions).toEqual(initial.transactions);
        expect(getLedgerSourceBalance(deleted, fromSourceId)).toBe(
          getLedgerSourceBalance(initial, fromSourceId),
        );
        expect(getLedgerSourceBalance(deleted, toSourceId)).toBe(
          getLedgerSourceBalance(initial, toSourceId),
        );
        expect(applyFinance(deleted, deletion)).toBe(deleted);
        expect(applyFinance(deleted, command)).toEqual(deleted);
        expect(deleted.manualUsage['2026-11-11']).toBe(1);
      },
    );
    it(
      'records an expense without a target, then assigns and clears its purpose',
      /** Verifies #186 keeps untargeted expenses confirmed and outside every purpose. @returns No value. */ () => {
        const initial = createLedger(createDemoFixture());
        const sourceId = initial.sources[0]!.id;
        const purposeId = initial.purposes.find(
          /** Finds an active expense purpose. @param purpose Purpose wallet. @returns Match flag. */ (
            purpose,
          ) => purpose.kind === 'expense' && purpose.active,
        )!.id;
        const recorded = applyFinance(initial, {
          type: 'recordExpense',
          operationId: 'untargeted-expense',
          sourceId,
          amount: 30_000,
          date: '2026-11-11',
          note: 'Mua nhanh',
        });
        const created = recorded.transactions.at(-1)!;
        expect(created).toMatchObject({
          purposeId: '',
          classification: 'confirmed',
        });
        expect(created.goalId).toBeUndefined();
        expect(getLedgerSourceBalance(recorded, sourceId)).toBe(
          getLedgerSourceBalance(initial, sourceId) - 30_000,
        );
        const assigned = applyFinance(recorded, {
          type: 'updateTransaction',
          transactionId: created.id,
          purposeId,
        });
        expect(assigned.transactions.at(-1)!.purposeId).toBe(purposeId);
        const cleared = applyFinance(assigned, {
          type: 'updateTransaction',
          transactionId: created.id,
          purposeId: '',
          goalId: '',
        });
        expect(cleared.transactions.at(-1)!).toMatchObject({
          purposeId: '',
          classification: 'confirmed',
        });
      },
    );
    /** BUG-12 (#118): closed goals keep their manual expenses read-only, like the .NET API (U211 4d). @returns Nothing. */
    it(
      'locks manual goal expenses as read-only once the linked goal is completed or cancelled',
      /** Verifies closed-goal expenses cannot be edited or deleted and nothing changes. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        const sourceId = ledger.sources[0]!.id;
        const before = getLedgerSourceBalance(ledger, sourceId);
        ledger = applyFinance(ledger, {
          type: 'createGoal',
          id: 'goal',
          name: 'Laptop',
          target: 1000000,
        });
        ledger = applyFinance(ledger, {
          type: 'fundGoal',
          goalId: 'goal',
          amount: 50000,
        });
        ledger = applyFinance(ledger, {
          type: 'recordExpense',
          operationId: 'goal-expense',
          sourceId,
          goalId: 'goal',
          amount: 80000,
          date: '2026-11-11',
          note: '',
        });
        expect(ledger.goals[0]!.used).toBe(80000);
        expect(ledger.transactions.at(-1)!.reservedPortion).toBe(50000);
        ledger = applyFinance(ledger, { type: 'completeGoal', goalId: 'goal' });
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, {
              type: 'updateTransaction',
              transactionId: ledger.transactions.at(-1)!.id,
              amount: 70000,
            }),
        ).toThrow();
        const closedSummary = getLedgerSummary(ledger);
        const closedQuota = structuredClone(ledger.manualUsage);
        const transactionId = ledger.transactions.at(-1)!.id;
        expect(
          /** Attempts a note-only edit on a closed-goal expense. @returns Result of the operation. */ () =>
            applyFinance(ledger, {
              type: 'updateTransaction',
              transactionId,
              note: 'Ghi chú mới',
            }),
        ).toThrow();
        expect(
          /** Attempts to delete a closed-goal expense. @returns Result of the operation. */ () =>
            applyFinance(ledger, { type: 'deleteTransaction', transactionId }),
        ).toThrow();
        expect(getLedgerSummary(ledger)).toEqual(closedSummary);
        expect(ledger.manualUsage).toEqual(closedQuota);
        expect(ledger.goals[0]).toMatchObject({
          status: 'completed',
          used: 80000,
        });
        expect(getLedgerSourceBalance(ledger, sourceId)).toBe(before - 80000);
      },
    );
    /** Use imported balances as authority and classify without moving assets. @returns Nothing. */
    it(
      'deduplicates linked batches and pairs internal entries without changing linked balances',
      /** deduplicates linked batches and pairs internal entries without changing linked balances. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        ledger = applyFinance(ledger, {
          type: 'linkSource',
          id: 'linked',
          name: 'Mẫu',
          linkedAccountId: 'bank-a',
          balance: 500000,
        });
        ledger = applyFinance(ledger, {
          type: 'receiveSyncBatch',
          sourceId: 'linked',
          batchId: 'b1',
          balance: 380000,
          version: 1,
          transactions: [
            {
              externalId: 'external',
              type: 'expense',
              amount: 120000,
              occurredAt: '2026-11-11T18:00:00+07:00',
              note: '',
            },
          ],
        });
        expect(getLedgerSourceBalance(ledger, 'linked')).toBe(380000);
        const pending = ledger.transactions.at(-1)!;
        const before = getLedgerSummary(ledger).assets;
        ledger = applyFinance(ledger, {
          type: 'classifyTransaction',
          transactionId: pending.id,
          purposeId: 'purpose-home',
        });
        expect(getLedgerSummary(ledger).assets).toBe(before);
        expect(ledger.transactions.at(-1)!.classification).toBe('confirmed');
      },
    );
  },
);
/** Exercise execution dates, budget priority, whole-pair rules and readonly history. @returns Nothing. */
describe(
  'finance edge cases',
  /** finance edge cases. @returns Callback outcome or nothing. */ () => {
    /** A historical occurred date does not move current-day usage; rejected operations consume nothing. @returns Nothing. */
    it(
      'uses execution-day quota and preserves it after deletion, retries and failures',
      /** uses execution-day quota and preserves it after deletion, retries and failures. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        const sourceId = ledger.sources[0]!.id;
        const command = {
          type: 'recordIncome' as const,
          operationId: 'income',
          sourceId,
          amount: 100,
          date: '2026-11-01',
          note: '',
        };
        ledger = applyFinance(ledger, command);
        expect(ledger.manualUsage).toEqual({ '2026-11-11': 1 });
        expect(applyFinance(ledger, command)).toBe(ledger);
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, { ...command, amount: 101 }),
        ).toThrow();
        ledger = applyFinance(ledger, {
          type: 'deleteTransaction',
          transactionId: ledger.transactions.at(-1)!.id,
        });
        expect(applyFinance(ledger, command)).toBe(ledger);
        expect(ledger.manualUsage['2026-11-11']).toBe(1);
        ledger.manualUsage['2026-11-11'] = 200;
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, { ...command, operationId: 'over-cap' }),
        ).toThrow();
        expect(ledger.transactions).toHaveLength(24);
      },
    );
    /** Allocation changes use actual budget remaining and leave assets untouched. @returns Nothing. */
    it(
      'transfers and reclaims budget without creating income or expense',
      /** transfers and reclaims budget without creating income or expense. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        const before = getLedgerSummary(ledger).assets;
        ledger = applyFinance(ledger, {
          type: 'allocateBudget',
          purposeId: 'purpose-food',
          amount: 200000,
        });
        ledger = applyFinance(ledger, {
          type: 'recordExpense',
          sourceId: ledger.sources[0]!.id,
          purposeId: 'purpose-food',
          amount: 50000,
          date: '2026-11-11',
          note: '',
        });
        expect(getLedgerSummary(ledger)).toMatchObject({
          assets: 3905000,
          budgetRemaining: 1705000,
          reserved: 2205000,
          unallocated: 1700000,
        });
        ledger = applyFinance(ledger, {
          type: 'transferAllocation',
          fromPurposeId: 'purpose-food',
          toPurposeId: 'purpose-home',
          amount: 100000,
        });
        ledger = applyFinance(ledger, {
          type: 'reclaimAllocation',
          purposeId: 'purpose-home',
          amount: 50000,
        });
        expect(getLedgerSummary(ledger).assets).toBe(before - 50000);
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, {
              type: 'reclaimAllocation',
              purposeId: 'purpose-food',
              amount: 999999999,
            }),
        ).toThrow();
      },
    );
    it(
      'reclaims remaining open-period budget and disables auto plan when pausing an active purpose wallet',
      /** Verifies that the app reclaims remaining open-period budget and disables auto plan when pausing an active purpose wallet. @returns No value. */ () => {
        let ledger = createPhase2Ledger();
        ledger = applyFinance(ledger, {
          type: 'saveBudgetPlan',
          plan: {
            cadence: 'month',
            effectiveFrom: '2026-12-01',
            items: [
              {
                targetId: 'purpose-food',
                targetType: 'purpose',
                amount: 1500000,
                priority: 0,
                auto: true,
              },
            ],
          },
        });
        const beforeSummary = getLedgerSummary(ledger);
        const beforeFood = getLedgerBudget(ledger, 'purpose-food');
        expect(beforeFood.remaining).toBeGreaterThan(0);

        ledger = applyFinance(ledger, {
          type: 'updatePurpose',
          operationId: 'pause-food',
          purposeId: 'purpose-food',
          active: false,
        });

        const afterSummary = getLedgerSummary(ledger);
        const afterFood = getLedgerBudget(ledger, 'purpose-food');
        expect(afterFood.remaining).toBe(0);
        expect(afterSummary.assets).toBe(beforeSummary.assets);
        expect(afterSummary.unallocated).toBe(
          beforeSummary.unallocated + beforeFood.remaining,
        );
        expect(
          ledger.purposes.find(
            /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
              item,
            ) => item.id === 'purpose-food',
          )?.active,
        ).toBe(false);
        expect(
          ledger.budgetPlan?.items.find(
            /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
              item,
            ) => item.targetId === 'purpose-food',
          )?.auto,
        ).toBe(false);
      },
    );
    it(
      'enforces goal target floor at accumulated funds and persists goal color and icon',
      /** Verifies that the app enforces goal target floor at accumulated funds and persists goal color and icon. @returns No value. */ () => {
        let ledger = createPhase2Ledger();
        ledger = applyFinance(ledger, {
          type: 'createGoal',
          id: 'goal-trip',
          name: 'Du lịch',
          target: 2000000,
          color: '#D92D20',
          icon: 'travel',
        });
        ledger = applyFinance(ledger, {
          type: 'fundGoal',
          goalId: 'goal-trip',
          amount: 500000,
        });
        expect(
          /** Runs the callback for the current operation. @returns Result of the operation. */ () =>
            applyFinance(ledger, {
              type: 'updateGoal',
              goalId: 'goal-trip',
              target: 400000,
            }),
        ).toThrow(/thấp hơn/);

        ledger = applyFinance(ledger, {
          type: 'updateGoal',
          goalId: 'goal-trip',
          target: 500000,
          color: '#0B57D0',
          icon: 'shopping',
        });
        expect(
          ledger.goals.find(
            /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
              item,
            ) => item.id === 'goal-trip',
          ),
        ).toMatchObject({
          target: 500000,
          color: '#0B57D0',
          icon: 'shopping',
        });
      },
    );
    /** Mixed transfers recover the complete pair's assets, linked pairs only alter reporting. @returns Nothing. */
    it(
      'completes mixed and linked pairs without double-counting balances or quota',
      /** completes mixed and linked pairs without double-counting balances or quota. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        for (const id of ['a', 'b'])
          ledger = applyFinance(ledger, {
            type: 'linkSource',
            id,
            name: id,
            linkedAccountId: id,
            balance: id === 'a' ? 500000 : 300000,
          });
        const assets = getLedgerSummary(ledger).assets;
        const sourceId = ledger.sources[0]!.id;
        ledger = applyFinance(ledger, {
          type: 'receiveSyncBatch',
          sourceId: 'a',
          batchId: 'a1',
          version: 1,
          balance: 400000,
          transactions: [
            {
              externalId: 'a-out',
              type: 'expense',
              amount: 100000,
              occurredAt: ledger.demoNow,
              note: '',
            },
          ],
        });
        ledger = applyFinance(ledger, {
          type: 'pairLinkedManual',
          transactionId: ledger.transactions.at(-1)!.id,
          manualSourceId: sourceId,
        });
        expect(getLedgerSummary(ledger).assets).toBe(assets);
        expect(ledger.manualUsage['2026-11-11']).toBe(1);
        ledger = applyFinance(ledger, {
          type: 'receiveSyncBatch',
          sourceId: 'a',
          batchId: 'a2',
          version: 2,
          balance: 350000,
          transactions: [
            {
              externalId: 'a-pair',
              type: 'expense',
              amount: 50000,
              occurredAt: ledger.demoNow,
              note: '',
            },
          ],
        });
        const transactionId = ledger.transactions.at(-1)!.id;
        ledger = applyFinance(ledger, {
          type: 'receiveSyncBatch',
          sourceId: 'b',
          batchId: 'b1',
          version: 1,
          balance: 350000,
          transactions: [
            {
              externalId: 'b-pair',
              type: 'income',
              amount: 50000,
              occurredAt: ledger.demoNow,
              note: '',
            },
          ],
        });
        const counterpartId = ledger.transactions.at(-1)!.id;
        const count = ledger.transactions.length;
        ledger = applyFinance(ledger, {
          type: 'pairLinkedTransactions',
          transactionId,
          counterpartId,
        });
        expect(getLedgerSummary(ledger).assets).toBe(assets);
        expect(ledger.transactions).toHaveLength(count);
        expect(
          getLedgerReport(ledger, { from: '2026-11-01', to: '2026-11-11' }),
        ).toMatchObject({ income: 2450000, expense: 1945000 });
        expect(ledger.manualUsage['2026-11-11']).toBe(1);
        expect(
          applyFinance(ledger, {
            type: 'pairLinkedTransactions',
            transactionId,
            counterpartId,
          }),
        ).toBe(ledger);
      },
    );
    /** Expenses beyond held amounts restore only the reserved part. @returns Nothing. */
    it(
      'restores the exact reserved portion when an active goal expense changes or is deleted',
      /** restores the exact reserved portion when an active goal expense changes or is deleted. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        ledger = applyFinance(ledger, {
          type: 'createGoal',
          id: 'g',
          name: 'Goal',
          target: 1000000,
        });
        ledger = applyFinance(ledger, {
          type: 'fundGoal',
          goalId: 'g',
          amount: 50000,
        });
        ledger = applyFinance(ledger, {
          type: 'recordExpense',
          sourceId: ledger.sources[0]!.id,
          goalId: 'g',
          amount: 80000,
          date: '2026-11-11',
          note: '',
        });
        const transactionId = ledger.transactions.at(-1)!.id;
        ledger = applyFinance(ledger, {
          type: 'updateTransaction',
          transactionId,
          amount: 30000,
        });
        expect(ledger.goals[0]).toMatchObject({ held: 20000, used: 30000 });
        ledger = applyFinance(ledger, {
          type: 'deleteTransaction',
          transactionId,
        });
        expect(ledger.goals[0]).toMatchObject({ held: 50000, used: 0 });
      },
    );
    /** Low priority reservations are reclaimed first and restoring a source does not auto refill. @returns Nothing. */
    it(
      'archives and restores a source while preserving historical spend',
      /** archives and restores a source while preserving historical spend. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        const sourceId = ledger.sources[1]!.id;
        ledger = applyFinance(ledger, {
          type: 'archiveWallet',
          walletId: sourceId,
        });
        const archived = getLedgerSummary(ledger);
        expect(archived.shortfall).toBe(0);
        const reserved = archived.reserved;
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, {
              type: 'recordIncome',
              sourceId,
              amount: 100,
              date: '2026-11-11',
              note: '',
            }),
        ).toThrow();
        ledger = applyFinance(ledger, {
          type: 'restoreWallet',
          walletId: sourceId,
          name: 'V'.repeat(100),
        });
        expect(
          ledger.sources.find(
            /** Matches the restored wallet. @param source Candidate source. @returns Whether the ID matches. */
            (source) => source.id === sourceId,
          )?.name,
        ).toHaveLength(100);
        expect(getLedgerSummary(ledger).reserved).toBe(reserved);
        expect(ledger.transactions).toHaveLength(24);
      },
    );
    /** Starting a due period is idempotent, uses priorities and does not rerun after income. @returns Nothing. */
    it(
      'allocates auto priorities once and caps goal funding at missing',
      /** allocates auto priorities once and caps goal funding at missing. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        ledger.allocations = [];
        ledger.transactions = [];
        ledger.reservedGoalAmount = 0;
        ledger.legacyReservedGoalAmount = 0;
        ledger.period.processed = false;
        ledger.periods[0]!.processed = false;
        ledger = applyFinance(ledger, {
          type: 'createGoal',
          id: 'g',
          name: 'Goal',
          target: 100000,
        });
        ledger = applyFinance(ledger, {
          type: 'saveBudgetPlan',
          plan: {
            cadence: 'month',
            effectiveFrom: '2026-11-01',
            items: [
              {
                targetId: 'g',
                targetType: 'goal',
                amount: 500000,
                priority: 0,
                auto: true,
              },
              {
                targetId: 'purpose-food',
                targetType: 'purpose',
                amount: 999999999,
                priority: 1,
                auto: true,
              },
            ],
          },
        });
        ledger = applyFinance(ledger, { type: 'processDuePeriods' });
        expect(ledger.goals[0]!.held).toBe(100000);
        expect(getLedgerSummary(ledger).unallocated).toBe(0);
        expect(applyFinance(ledger, { type: 'processDuePeriods' })).toBe(
          ledger,
        );
        ledger = applyFinance(ledger, {
          type: 'recordIncome',
          sourceId: ledger.sources[0]!.id,
          amount: 100,
          date: '2026-11-11',
          note: '',
        });
        expect(getLedgerSummary(ledger).unallocated).toBe(100);
        expect(applyFinance(ledger, { type: 'processDuePeriods' })).toBe(
          ledger,
        );
      },
    );
    /** Before-link movements are excluded by explicit validation. @returns Nothing. */
    it(
      'rejects prelink imports and keeps the candidate unchanged',
      /** rejects prelink imports and keeps the candidate unchanged. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        ledger = applyFinance(ledger, {
          type: 'linkSource',
          id: 'bank',
          name: 'Bank',
          linkedAccountId: 'bank',
          balance: 500000,
        });
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, {
              type: 'receiveSyncBatch',
              sourceId: 'bank',
              batchId: 'old',
              version: 1,
              balance: 400000,
              transactions: [
                {
                  externalId: 'old',
                  type: 'expense',
                  amount: 100000,
                  occurredAt: '2026-11-10T18:00:00+07:00',
                  note: '',
                },
              ],
            }),
        ).toThrow();
        expect(getLedgerSourceBalance(ledger, 'bank')).toBe(500000);
      },
    );
    /** All side effects of an invalid paired operation must stay private. @returns Nothing. */
    it(
      'rejects pair deletion when reversing would make the receiving wallet negative',
      /** Verifies an invalid reversal has no effect on either wallet or the ledger. @returns Nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        const fromSourceId = ledger.sources[0]!.id;
        ledger = applyFinance(ledger, {
          type: 'createSource',
          id: 'empty',
          name: 'Empty',
          openingBalance: 0,
        });
        ledger = applyFinance(ledger, {
          type: 'transferSources',
          fromSourceId,
          toSourceId: 'empty',
          amount: 100000,
          date: '2026-11-11',
          note: '',
        });
        const transferId = ledger.transactions.at(-1)!.transferId!;
        ledger = applyFinance(ledger, {
          type: 'recordExpense',
          sourceId: 'empty',
          purposeId: 'purpose-food',
          amount: 100000,
          date: '2026-11-11',
          note: '',
        });
        const before = structuredClone(ledger);
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, {
              type: 'deleteTransferSources',
              transferId,
            }),
        ).toThrow('Số dư sau giao dịch không hợp lệ.');
        expect(ledger).toEqual(before);
      },
    );
  },
);
/** Cover migration receipts and canonical scenario time. @returns Nothing. */
describe(
  'finance migration and time',
  /** finance migration and time. @returns Callback outcome or nothing. */ () => {
    /** Recognize old entity operation IDs before allocating quota, including after deletion. @returns Nothing. */
    it(
      'replays legacy expense/allocation IDs without duplicating upgraded records',
      /** replays legacy expense/allocation IDs without duplicating upgraded records. @returns Callback outcome or nothing. */ () => {
        const legacy = createDemoFixture();
        const original = legacy.transactions[0]!;
        original.operationId = 'legacy-expense';
        legacy.allocations[0]!.operationId = 'legacy-allocation';
        legacy.allocations[0]!.kind = 'supplement';
        let ledger = createLedger(legacy);
        const command = {
          type:
            original.type === 'expense'
              ? ('recordExpense' as const)
              : ('recordIncome' as const),
          operationId: 'legacy-expense',
          amount: original.amount,
          sourceId: original.sourceId,
          purposeId: original.purposeId,
          date: original.occurredAt.slice(0, 10),
          time: original.occurredAt.slice(11, 16),
          note: original.note,
        };
        expect(applyFinance(ledger, command)).toBe(ledger);
        expect(ledger.manualUsage).toEqual({});
        expect(
          applyFinance(ledger, {
            type: 'allocateBudget',
            operationId: 'legacy-allocation',
            purposeId: legacy.allocations[0]!.purposeId,
            amount: legacy.allocations[0]!.amount,
          }),
        ).toBe(ledger);
        ledger = applyFinance(ledger, {
          type: 'deleteTransaction',
          transactionId: original.id,
        });
        expect(applyFinance(ledger, command)).toBe(ledger);
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, { ...command, amount: original.amount + 1 }),
        ).toThrow();
      },
    );
    /** Preserve legacy snapshots but execute new work at the canonical scenario clock. @returns Nothing. */
    it(
      'validates explicit time and uses the scenario execution day after a month-end migration',
      /** validates explicit time and uses the scenario execution day after a month-end migration. @returns Callback outcome or nothing. */ () => {
        const legacy = createDemoFixture();
        legacy.fixtureId = 'pumo-november-2026';
        legacy.demoNow = '2026-11-30T18:00:00+07:00';
        let ledger = createLedger(legacy);
        const sourceId = ledger.sources[0]!.id;
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, {
              type: 'recordIncome',
              sourceId,
              amount: 1,
              date: '2026-11-11',
              time: '18:01',
              note: '',
            }),
        ).toThrow();
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyFinance(ledger, {
              type: 'recordIncome',
              sourceId,
              amount: 1,
              date: '2026-11-12',
              time: '12:00',
              note: '',
            }),
        ).toThrow();
        ledger = applyFinance(ledger, {
          type: 'recordIncome',
          sourceId,
          amount: 1,
          date: '2026-11-11',
          time: '17:30',
          note: '',
        });
        expect(ledger.transactions.at(-1)!.occurredAt).toBe(
          '2026-11-11T17:30:00+07:00',
        );
        expect(ledger.manualUsage).toEqual({ '2026-11-11': 1 });
        expect(ledger.demoNow).toBe(legacy.demoNow);
      },
    );
    /** Move unknown legacy reserves into a user-named goal without changing the total held. @returns Nothing. */
    it(
      'converts the retained legacy reserve into a configured goal atomically',
      /** converts the retained legacy reserve into a configured goal atomically. @returns Callback outcome or nothing. */ () => {
        const ledger = createLedger(createDemoFixture());
        const before = getLedgerSummary(ledger);
        const converted = applyFinance(ledger, {
          type: 'convertLegacyReserve',
          id: 'legacy-goal',
          name: 'Tiết kiệm',
          target: 1000000,
        });
        expect(converted.legacyReservedGoalAmount).toBe(0);
        expect(converted.goals[0]!.held).toBe(ledger.legacyReservedGoalAmount);
        expect(getLedgerSummary(converted)).toEqual(before);
      },
    );
  },
);
/** Ensure notes and dates cannot silently move goal reservations. @returns Nothing. */
describe(
  'goal expense metadata changes',
  /** goal expense metadata changes. @returns Callback outcome or nothing. */ () => {
    /** Reusing current held money for a note-only edit would incorrectly increase its reserved portion. @returns Nothing. */
    it(
      'preserves reservedPortion when editing only note after more funding',
      /** preserves reservedPortion when editing only note after more funding. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        ledger = applyFinance(ledger, {
          type: 'createGoal',
          id: 'g-note',
          name: 'Goal',
          target: 1000000,
        });
        ledger = applyFinance(ledger, {
          type: 'fundGoal',
          goalId: 'g-note',
          amount: 50000,
        });
        ledger = applyFinance(ledger, {
          type: 'recordExpense',
          sourceId: ledger.sources[0]!.id,
          goalId: 'g-note',
          amount: 80000,
          date: '2026-11-11',
          note: '',
        });
        const transactionId = ledger.transactions.at(-1)!.id;
        ledger = applyFinance(ledger, {
          type: 'fundGoal',
          goalId: 'g-note',
          amount: 100000,
        });
        const before = getLedgerSummary(ledger);
        ledger = applyFinance(ledger, {
          type: 'updateTransaction',
          transactionId,
          note: 'Ghi chú mới',
        });
        expect(ledger.transactions.at(-1)!.reservedPortion).toBe(50000);
        expect(getLedgerSummary(ledger)).toEqual(before);
      },
    );
  },
);

/** Enforce the separate source cap even below the combined wallet cap. @returns Nothing. */
function sourceCapRegression(): void {
  let state = createLedger(createDemoFixture());
  for (let index = state.sources.length; index < 20; index += 1)
    state = applyFinance(state, {
      type: 'createSource',
      id: `cap-${index}`,
      name: `Nguồn ${index}`,
      openingBalance: 0,
    });
  expect(
    /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
      applyFinance(state, {
        type: 'createSource',
        id: 'cap-over',
        name: 'Nguồn vượt',
        openingBalance: 0,
      }),
  ).toThrow();
}
it(
  'refuses a twenty-first source independently from the combined cap',
  sourceCapRegression,
);

/** Enforce the 100 combined wallet ceiling across active, archived and paused wallets. @returns Nothing. */
function combinedHundredWalletCapRegression(): void {
  let state = createLedger(createDemoFixture());
  const firstSourceId = state.sources[0]!.id;
  state = applyFinance(state, {
    type: 'archiveWallet',
    walletId: firstSourceId,
  });
  while (state.sources.length + state.purposes.length < 100) {
    const nextIndex = state.sources.length + state.purposes.length;
    state = applyFinance(state, {
      type: 'createPurpose',
      id: `purpose-cap-${nextIndex}`,
      name: `Mục đích ${nextIndex}`,
      kind: 'expense',
    });
  }
  expect(state.sources.length + state.purposes.length).toBe(100);
  expect(
    /** Attempt to create the 101st wallet past the combined cap. @returns Rejected result. */ () =>
      applyFinance(state, {
        type: 'createPurpose',
        id: 'purpose-cap-101',
        name: 'Mục đích 101',
        kind: 'expense',
      }),
  ).toThrow(/100 ví/);
}
it(
  'enforces the 100 combined wallet ceiling including archived source wallets',
  combinedHundredWalletCapRegression,
);

it(
  'rejects deletion of a manual pair after a source wallet is archived',
  /** Verifies both transfer legs are kept when an affected wallet is archived. @returns Nothing. */ () => {
    const initial = createLedger(createDemoFixture());
    const fromSourceId = initial.sources[0]!.id;
    const toSourceId = initial.sources[1]!.id;
    let state = applyFinance(initial, {
      type: 'transferSources',
      operationId: 'whole-pair',
      fromSourceId,
      toSourceId,
      amount: 100000,
      date: '2026-11-11',
      note: '',
    });
    const transferId = state.transactions.at(-1)!.transferId!;
    state = applyFinance(state, {
      type: 'archiveWallet',
      walletId: fromSourceId,
    });
    expect(
      /** Attempts to delete the archived pair. @returns Unreachable ledger. */ () =>
        applyFinance(state, { type: 'deleteTransferSources', transferId }),
    ).toThrow(
      'Chỉ xóa được khoản chuyển nội bộ giữa hai ví thủ công đang sử dụng.',
    );
    expect(
      state.transactions.filter(
        /** Finds both preserved legs. @param entry Ledger entry. @returns Whether the leg belongs to the transfer. */
        (entry) => entry.transferId === transferId,
      ),
    ).toHaveLength(2);
  },
);

it(
  'preserves every checkpoint in the approved continuous phase two finance example',
  /** Follow the original fixture through all continuation operations. @returns Nothing. */ () => {
    let state = createPhase2Ledger();
    const original = structuredClone(state.transactions);
    expect(original).toHaveLength(24);
    /** Compare one published counter-table checkpoint. @param assets Total source assets. @param cash Cash source balance. @param budgetRemaining Remaining purpose reservations. @param goalHeld Goal reservations. @param unallocated Free money. @param income Period income. @param expense Period expense. @returns Nothing. */
    function checkpoint(
      assets: number,
      cash: number,
      budgetRemaining: number,
      goalHeld: number,
      unallocated: number,
      income: number,
      expense: number,
    ): void {
      expect(getLedgerSummary(state)).toMatchObject({
        assets,
        budgetRemaining,
        goalHeld,
        unallocated,
      });
      expect(getLedgerSourceBalance(state, 'source-cash')).toBe(cash);
      expect(
        getLedgerReport(state, { from: '2026-11-01', to: '2026-11-11' }),
      ).toMatchObject({ income, expense });
    }
    checkpoint(3955000, 920000, 1555000, 500000, 1900000, 2450000, 1945000);
    state = applyFinance(state, {
      type: 'allocateBudget',
      purposeId: 'purpose-food',
      amount: 200000,
    });
    state = applyFinance(state, {
      type: 'recordExpense',
      sourceId: 'source-cash',
      purposeId: 'purpose-food',
      amount: 50000,
      date: '2026-11-11',
      note: 'Bảng đối chứng',
    });
    const expenseId = state.transactions.at(-1)!.id;
    checkpoint(3905000, 870000, 1705000, 500000, 1700000, 2450000, 1995000);
    state = applyFinance(state, {
      type: 'recordIncome',
      sourceId: 'source-cash',
      amount: 300000,
      date: '2026-11-11',
      note: '',
    });
    checkpoint(4205000, 1170000, 1705000, 500000, 2000000, 2750000, 1995000);
    state = applyFinance(state, {
      type: 'transferSources',
      fromSourceId: 'source-cash',
      toSourceId: 'source-ewallet',
      amount: 100000,
      date: '2026-11-11',
      note: '',
    });
    checkpoint(4205000, 1070000, 1705000, 500000, 2000000, 2750000, 1995000);
    state = applyFinance(state, {
      type: 'updateTransaction',
      transactionId: expenseId,
      amount: 60000,
    });
    checkpoint(4195000, 1060000, 1695000, 500000, 2000000, 2750000, 2005000);
    state = applyFinance(state, {
      type: 'deleteTransaction',
      transactionId: expenseId,
    });
    checkpoint(4255000, 1120000, 1755000, 500000, 2000000, 2750000, 1945000);
    state = applyFinance(state, {
      type: 'transferAllocation',
      fromPurposeId: 'purpose-home',
      toPurposeId: 'purpose-food',
      amount: 100000,
    });
    state = applyFinance(state, {
      type: 'reclaimAllocation',
      purposeId: 'purpose-food',
      amount: 50000,
    });
    checkpoint(4255000, 1120000, 1705000, 500000, 2050000, 2750000, 1945000);
    state = applyFinance(state, {
      type: 'fundGoal',
      goalId: 'goal-reserve',
      amount: 100000,
    });
    state = applyFinance(state, {
      type: 'withdrawGoal',
      goalId: 'goal-reserve',
      amount: 50000,
    });
    checkpoint(4255000, 1120000, 1705000, 550000, 2000000, 2750000, 1945000);
    state = applyFinance(state, {
      type: 'recordExpense',
      sourceId: 'source-cash',
      goalId: 'goal-reserve',
      amount: 80000,
      date: '2026-11-11',
      note: '',
    });
    checkpoint(4175000, 1040000, 1705000, 470000, 2000000, 2750000, 2025000);
    state = applyFinance(state, {
      type: 'completeGoal',
      goalId: 'goal-reserve',
    });
    checkpoint(4175000, 1040000, 1705000, 0, 2470000, 2750000, 2025000);
    expect(getLedgerSourceBalance(state, 'source-bank')).toBe(2820000);
    expect(getLedgerSourceBalance(state, 'source-ewallet')).toBe(315000);
    expect(getLedgerBudget(state, 'purpose-food')).toMatchObject({
      limit: 1450000,
      spent: 760000,
      remaining: 690000,
    });
    expect(getLedgerBudget(state, 'purpose-home')).toMatchObject({
      limit: 1400000,
      spent: 850000,
      remaining: 550000,
    });
    expect(getLedgerBudget(state, 'purpose-transport')).toMatchObject({
      limit: 800000,
      spent: 335000,
      remaining: 465000,
    });
    expect(state.goals[0]).toMatchObject({
      used: 80000,
      held: 0,
      status: 'completed',
      auto: false,
    });
    expect(state.transactions.slice(0, 24)).toEqual(original);
  },
);

it(
  'unlink preserves the confirmed balance, totals and imported rows',
  /** Verifies that the app unlink preserves the confirmed balance, totals and imported rows. @returns No value. */ () => {
    const linked = applyFinance(createPhase2Ledger(), {
      type: 'linkSource',
      id: 'linked-test',
      name: 'Ngân hàng',
      linkedAccountId: 'bank-a',
      balance: 500000,
    });
    const state = applyFinance(linked, {
      type: 'receiveSyncBatch',
      sourceId: 'linked-test',
      batchId: 'b1',
      balance: 380000,
      version: 1,
      transactions: [
        {
          externalId: 'm1',
          type: 'expense',
          amount: 120000,
          occurredAt: linked.demoNow,
          note: '',
        },
      ],
    });
    const wallet = state.sources.find(
      /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
        item,
      ) => item.mode === 'linked',
    )!;
    const balance = getLedgerSourceBalance(state, wallet.id);
    const command = {
      type: 'unlinkSource' as const,
      walletId: wallet.id,
      accountId: wallet.linkedAccountId!,
      balance,
    };
    expect(
      /** Runs the callback for the current operation. @returns Result of the operation. */ () =>
        applyFinance(state, { ...command, balance: balance + 1 }),
    ).toThrow();
    const result = applyFinance(state, command);
    expect(
      result.sources.find(
        /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
          item,
        ) => item.id === wallet.id,
      )?.mode,
    ).toBe('manual');
    expect(getLedgerSourceBalance(result, wallet.id)).toBe(balance);
    expect(getLedgerSummary(result)).toEqual(getLedgerSummary(state));
    expect(result.transactions).toEqual(state.transactions);
  },
);

// BUG-17 (#118), TC-079: existing CHG-08 appearance regression coverage.
it(
  'allows editing overspent goal appearance when targetVnd is unchanged and aligns 500/100/10^15 limits',
  /** Verifies BUG-17 / CHG-08 (#118): an unchanged target never blocks appearance edits of an overspent goal. @returns No value. */ () => {
    let ledger = createLedger(createDemoFixture());
    ledger = applyFinance(ledger, {
      type: 'createGoal',
      id: 'goal-overspent',
      name: 'Tai nghe',
      target: 100000,
    });
    ledger = applyFinance(ledger, {
      type: 'recordExpense',
      sourceId: ledger.sources[0]!.id,
      goalId: 'goal-overspent',
      amount: 150000,
      date: '2026-11-11',
      note: '',
    });
    /**
     * Finds the overspent goal in a ledger state.
     * @param state Ledger state to search.
     * @returns The overspent goal.
     */
    function goal(state: typeof ledger) {
      return state.goals.find(
        /**
         * Matches the overspent goal.
         * @param item Goal to check.
         * @returns Whether the goal is the overspent one.
         */
        (item) => item.id === 'goal-overspent',
      )!;
    }
    expect(goal(ledger).used).toBeGreaterThan(goal(ledger).target);

    const edited = applyFinance(ledger, {
      type: 'updateGoal',
      goalId: 'goal-overspent',
      name: 'Tai nghe mới',
      target: 100000,
      color: '#0B57D0',
    });
    expect(goal(edited)).toMatchObject({
      name: 'Tai nghe mới',
      target: 100000,
      color: '#0B57D0',
    });
    // Lowering the target below what was already used is still rejected.
    expect(
      /** Attempts to lower the target below the used amount. @returns Result of the operation. */ () =>
        applyFinance(ledger, {
          type: 'updateGoal',
          goalId: 'goal-overspent',
          target: 90000,
        }),
    ).toThrow();
  },
);

it(
  'renders confirmedBalanceVnd input and enables SePay unlink while awaitingReconciliation is true',
  /** Verifies BUG-07 (#118) domain rules behind the SePay reconciliation form and unlink button. @returns No value. */ () => {
    const linked = applyFinance(createPhase2Ledger(), {
      type: 'linkSource',
      id: 'sepay-reconcile',
      name: 'SePay',
      linkedAccountId: 'sepay-a',
      balance: 500000,
      provider: 'sepay',
    });
    const awaiting = structuredClone(linked);
    const source = awaiting.sources.find(
      /** Matches the linked SePay wallet. @param item Source wallet. @returns Whether the record matches. */ (
        item,
      ) => item.linkedAccountId === 'sepay-a',
    )!;
    source.awaitingReconciliation = true;

    const confirmed = applyFinance(awaiting, {
      type: 'updateSource',
      sourceId: source.id,
      confirmedBalanceVnd: 420000,
    });
    const after = confirmed.sources.find(
      /** Matches the reconciled wallet. @param item Source wallet. @returns Whether the record matches. */ (
        item,
      ) => item.id === source.id,
    )!;
    expect(after.awaitingReconciliation).toBe(false);
    expect(getLedgerSourceBalance(confirmed, source.id)).toBe(420000);

    // The owner may also unlink while reconciling, carrying the bank balance into the manual wallet.
    const unlinked = applyFinance(awaiting, {
      type: 'unlinkSource',
      walletId: source.id,
      accountId: 'sepay-a',
      balance: 410000,
    });
    expect(
      unlinked.sources.find(
        /** Matches the unlinked wallet. @param item Source wallet. @returns Whether the record matches. */ (
          item,
        ) => item.id === source.id,
      )?.mode,
    ).toBe('manual');
    expect(getLedgerSourceBalance(unlinked, source.id)).toBe(410000);

    // Authoritative providers keep the old rule: sync successfully before unlinking.
    const xepay = structuredClone(awaiting);
    xepay.sources.find(
      /** Matches the wallet to switch provider. @param item Source wallet. @returns Whether the record matches. */ (
        item,
      ) => item.id === source.id,
    )!.provider = 'xepay';
    expect(
      /** Attempts to unlink an XePay wallet awaiting reconciliation. @returns Result of the operation. */ () =>
        applyFinance(xepay, {
          type: 'unlinkSource',
          walletId: source.id,
          accountId: 'sepay-a',
          balance: 410000,
        }),
    ).toThrow();
    expect(
      /** Attempts to confirm a balance on a non-SePay wallet. @returns Result of the operation. */ () =>
        applyFinance(xepay, {
          type: 'updateSource',
          sourceId: source.id,
          confirmedBalanceVnd: 1,
        }),
    ).toThrow();
  },
);

it(
  'assigns next unused data palette color when creating purpose or goal without explicit color',
  /** Verifies default wallet color uses nextPaletteColor instead of legacy #24a57f. @returns Nothing. */ () => {
    const initial = createPhase2Ledger();
    const used = [
      ...initial.purposes
        .filter(
          /** Filter active purposes. @param p Purpose wallet. @returns Active flag. */ (
            p,
          ) => p.active && p.status === 'active',
        )
        .map(
          /** Extract purpose color. @param p Purpose wallet. @returns Color hex. */ (
            p,
          ) => p.color,
        ),
      ...initial.goals
        .filter(
          /** Filter active goals. @param g Goal. @returns Active flag. */ (
            g,
          ) => g.status === 'active',
        )
        .map(
          /** Extract goal color. @param g Goal. @returns Color hex. */ (g) =>
            g.color,
        ),
    ];
    const expectedColor = nextPaletteColor(used);
    const next = applyFinance(initial, {
      type: 'createPurpose',
      id: 'purpose-palette-test',
      name: 'Giải trí',
      kind: 'expense',
    });
    const created = next.purposes.find(
      /** Locate created purpose. @param p Purpose wallet. @returns Match flag. */ (
        p,
      ) => p.id === 'purpose-palette-test',
    )!;
    expect(created.color).toBe(expectedColor);
    expect(created.color).not.toBe('#24a57f');
  },
);

it(
  'retains existing paused purpose rules in saveBudgetPlan while rejecting newly added paused or deleted purposes and closed goals',
  /** Verifies R2-WEB-03a (#136) plan-saving rules for paused, deleted and closed targets. @returns Nothing. */ () => {
    let state = createLedger(createDemoFixture());
    state = applyFinance(state, {
      type: 'createPurpose',
      id: 'purpose-paused-new',
      name: 'Tạm ngưng mới',
      kind: 'expense',
    });
    state = applyFinance(state, {
      type: 'createPurpose',
      id: 'purpose-deleted-old',
      name: 'Đã xóa',
      kind: 'expense',
    });
    state = applyFinance(state, {
      type: 'createGoal',
      id: 'goal-closed-plan',
      name: 'Mục tiêu đóng',
      target: 500000,
    });
    const initialPlan = {
      cadence: 'month' as const,
      effectiveFrom: '2026-12-01',
      items: [
        {
          targetId: 'purpose-food',
          targetType: 'purpose' as const,
          amount: 300000,
          priority: 0,
          auto: true,
        },
        {
          targetId: 'purpose-deleted-old',
          targetType: 'purpose' as const,
          amount: 100000,
          priority: 1,
          auto: false,
        },
      ],
    };
    state = applyFinance(state, { type: 'saveBudgetPlan', plan: initialPlan });
    state = applyFinance(state, {
      type: 'updatePurpose',
      purposeId: 'purpose-food',
      active: false,
    });
    state = applyFinance(state, {
      type: 'updatePurpose',
      purposeId: 'purpose-paused-new',
      active: false,
    });
    state = applyFinance(state, {
      type: 'archiveWallet',
      walletId: 'purpose-deleted-old',
    });
    state = applyFinance(state, {
      type: 'cancelGoal',
      goalId: 'goal-closed-plan',
    });

    // Saving an edited plan that retains the previously included paused purpose succeeds.
    const updated = applyFinance(state, {
      type: 'saveBudgetPlan',
      plan: {
        cadence: 'month',
        effectiveFrom: '2026-12-01',
        items: [
          {
            targetId: 'purpose-food',
            targetType: 'purpose',
            amount: 300000,
            priority: 0,
            auto: false,
          },
        ],
      },
    });
    expect(updated.budgetPlan?.items).toHaveLength(1);
    expect(updated.budgetPlan?.items[0]?.targetId).toBe('purpose-food');

    // Adding a newly paused purpose not already in the plan must fail.
    expect(
      /** Attempts to add a paused purpose that is not in the existing plan. @returns Rejected result. */ () =>
        applyFinance(updated, {
          type: 'saveBudgetPlan',
          plan: {
            cadence: 'month',
            effectiveFrom: '2026-12-01',
            items: [
              {
                targetId: 'purpose-food',
                targetType: 'purpose',
                amount: 300000,
                priority: 0,
                auto: false,
              },
              {
                targetId: 'purpose-paused-new',
                targetType: 'purpose',
                amount: 50000,
                priority: 1,
                auto: false,
              },
            ],
          },
        }),
    ).toThrow('Mục đích không phù hợp');

    // Retaining a deleted purpose must still fail.
    expect(
      /** Attempts to retain an immediately deleted purpose in the plan. @returns Rejected result. */ () =>
        applyFinance(state, {
          type: 'saveBudgetPlan',
          plan: {
            cadence: 'month',
            effectiveFrom: '2026-12-01',
            items: [
              {
                targetId: 'purpose-deleted-old',
                targetType: 'purpose',
                amount: 100000,
                priority: 0,
                auto: false,
              },
            ],
          },
        }),
    ).toThrow('Mục đích không phù hợp');

    // Adding a closed goal must still fail.
    expect(
      /** Attempts to save a closed goal into the plan. @returns Rejected result. */ () =>
        applyFinance(updated, {
          type: 'saveBudgetPlan',
          plan: {
            cadence: 'month',
            effectiveFrom: '2026-12-01',
            items: [
              {
                targetId: 'goal-closed-plan',
                targetType: 'goal',
                amount: 100000,
                priority: 0,
                auto: false,
              },
            ],
          },
        }),
    ).toThrow('Mục tiêu đã đóng');
  },
);

describe(
  'issue #146 B3 and B5 sandbox finance rules',
  /** Groups unit tests for B3 manual over-funding and B5 lifecycle/allocation parity. @returns No value. */ () => {
    it(
      'allows manual fundGoal above target when unallocated funds suffice and rejects exceeding unallocated (B3)',
      /** Verifies FR-3-06 manual over-funding while preserving unallocated balance guard. @returns No value. */ () => {
        let state = createLedger(createDemoFixture());
        state = applyFinance(state, {
          type: 'createGoal',
          id: 'goal-overfund',
          name: 'Quỹ vượt mốc',
          target: 300_000,
        });
        const availableBefore = getLedgerSummary(state).unallocated;
        expect(availableBefore).toBeGreaterThan(500_000);

        // Manual deposit exceeding target (500k > 300k target) succeeds while available funds suffice.
        state = applyFinance(state, {
          type: 'fundGoal',
          goalId: 'goal-overfund',
          amount: 500_000,
        });
        const goal = state.goals.find(
          /** Matches over-funded goal. @param item Goal record. @returns Match flag. */ (
            item,
          ) => item.id === 'goal-overfund',
        )!;
        expect(goal.held).toBe(500_000);
        expect(getLedgerSummary(state).unallocated).toBe(
          availableBefore - 500_000,
        );

        // Depositing more than remaining unallocated money still fails.
        const remainingUnallocated = getLedgerSummary(state).unallocated;
        expect(
          /** Attempts to fund more than available unallocated funds. @returns Rejected result. */ () =>
            applyFinance(state, {
              type: 'fundGoal',
              goalId: 'goal-overfund',
              amount: remainingUnallocated + 1,
            }),
        ).toThrow();
      },
    );

    it(
      'clears goal targets on schedules and future pending occurrences when completing or cancelling a goal (B5.3)',
      /** Verifies completeGoal and cancelGoal clear schedule targets and future pending occurrence targets while preserving due/overdue pending ones. @returns No value. */ () => {
        for (const closeType of ['completeGoal', 'cancelGoal'] as const) {
          let state = createLedger(createDemoFixture());
          state = applyFinance(state, {
            type: 'createGoal',
            id: 'goal-close-rec',
            name: 'Mục tiêu định kỳ',
            target: 400_000,
          });
          state = {
            ...state,
            schedules: [
              {
                id: 'sched-goal-1',
                name: 'Mua sắm mục tiêu',
                kind: 'expense',
                amount: 100_000,
                sourceId: state.sources[0]!.id,
                targetType: 'goal',
                targetId: 'goal-close-rec',
                startDate: '2026-11-05',
                nextDueDate: '2026-11-20',
                unit: 'month',
                interval: 1,
                status: 'active',
              },
            ],
            occurrences: [
              {
                id: 'occ-overdue',
                scheduleId: 'sched-goal-1',
                dueDate: '2026-11-05',
                name: 'Mua sắm mục tiêu',
                kind: 'expense',
                amount: 100_000,
                sourceId: state.sources[0]!.id,
                targetType: 'goal',
                targetId: 'goal-close-rec',
                status: 'pending',
              },
              {
                id: 'occ-future',
                scheduleId: 'sched-goal-1',
                dueDate: '2026-11-20',
                name: 'Mua sắm mục tiêu',
                kind: 'expense',
                amount: 100_000,
                sourceId: state.sources[0]!.id,
                targetType: 'goal',
                targetId: 'goal-close-rec',
                status: 'pending',
              },
            ],
          };

          const closed = applyFinance(state, {
            type: closeType,
            goalId: 'goal-close-rec',
          });
          expect(closed.schedules[0]?.targetType).toBe('none');
          expect(closed.schedules[0]?.targetId).toBeUndefined();
          const futureOcc = closed.occurrences.find(
            /** Finds future pending occurrence. @param o Occurrence. @returns Match flag. */ (
              o,
            ) => o.id === 'occ-future',
          );
          expect(futureOcc?.targetType).toBe('none');
          expect(futureOcc?.targetId).toBeUndefined();
          expect(
            closed.occurrences.find(
              /** Finds overdue pending occurrence. @param o Occurrence. @returns Match flag. */ (
                o,
              ) => o.id === 'occ-overdue',
            ),
          ).toMatchObject({
            targetType: 'goal',
            targetId: 'goal-close-rec',
          });
        }
      },
    );

    it(
      'clears sourceId on both overdue and future pending occurrences when archiving a source wallet (B5.4)',
      /** Verifies archiveWallet clears sourceId regardless of occurrence dueDate. @returns No value. */ () => {
        let state = createLedger(createDemoFixture());
        const sourceId = state.sources[0]!.id;
        state = {
          ...state,
          schedules: [
            {
              id: 'sched-src-1',
              name: 'Tiền mạng',
              kind: 'expense',
              amount: 50_000,
              sourceId,
              targetType: 'none',
              startDate: '2026-11-01',
              nextDueDate: '2026-12-01',
              unit: 'month',
              interval: 1,
              status: 'active',
            },
          ],
          occurrences: [
            {
              id: 'occ-src-overdue',
              scheduleId: 'sched-src-1',
              dueDate: '2026-11-01',
              name: 'Tiền mạng',
              kind: 'expense',
              amount: 50_000,
              sourceId,
              targetType: 'none',
              status: 'pending',
            },
            {
              id: 'occ-src-future',
              scheduleId: 'sched-src-1',
              dueDate: '2026-11-25',
              name: 'Tiền mạng',
              kind: 'expense',
              amount: 50_000,
              sourceId,
              targetType: 'none',
              status: 'pending',
            },
          ],
        };

        const archived = applyFinance(state, {
          type: 'archiveWallet',
          walletId: sourceId,
        });
        expect(archived.occurrences[0]?.sourceId).toBe('');
        expect(archived.occurrences[1]?.sourceId).toBe('');
      },
    );

    it(
      'includes uncoveredSpent and stops lower-priority automatic grants after a shortfall in allocatePeriod (B5.5)',
      /** Verifies allocatePeriod matches BudgetPlanProcessor uncoveredSpent and exhausted-cascade semantics. @returns No value. */ () => {
        let state = createLedger(createDemoFixture());
        // Clear existing allocations and transactions so we control exact balances and early-period spending.
        const foodId = state.purposes[0]!.id;
        const secondPurposeId = state.purposes[1]!.id;
        const cashId = state.sources[0]!.id;
        state = {
          ...state,
          sources: [
            {
              ...state.sources[0]!,
              id: cashId,
              openingBalance: 1_000_000,
            },
          ],
          transactions: [
            {
              id: 'tx-early-dec',
              amount: 300_000,
              type: 'expense',
              sourceId: cashId,
              purposeId: foodId,
              occurredAt: '2026-12-01T08:00:00+07:00',
              note: 'Chi sớm đầu kỳ',
              sequence: 1,
              internal: false,
              origin: 'manual',
              classification: 'confirmed',
            },
          ],
          allocations: [],
          goals: [],
          legacyReservedGoalAmount: 0,
          reservedGoalAmount: 0,
          budgetPlan: {
            cadence: 'month',
            effectiveFrom: '2026-12-01',
            items: [
              {
                targetId: foodId,
                targetType: 'purpose',
                amount: 1_200_000,
                priority: 0,
                auto: true,
              },
              {
                targetId: secondPurposeId,
                targetType: 'purpose',
                amount: 200_000,
                priority: 1,
                auto: true,
              },
            ],
          },
        };

        // Assets = 1,000,000 - 300,000 = 700,000; uncoveredSpent for foodId = 300,000.
        // Fundable for foodId = 700,000 + 300,000 = 1,000,000 (< 1,200,000 planned) -> granted = 1,000,000, exhausted = true!
        // Lower priority secondPurposeId receives 0 (stopped by exhausted).
        const nowSpy = vi
          .spyOn(Date, 'now')
          .mockReturnValue(Date.parse('2026-12-02T10:00:00+07:00'));
        let processed: ReturnType<typeof applyFinance>;
        try {
          processed = applyFinance(
            { ...state, demoNow: '2026-12-02T10:00:00+07:00' },
            { type: 'processDuePeriods' },
          );
        } finally {
          nowSpy.mockRestore();
        }
        const decPeriod = processed.period;
        const decAuto = processed.allocations.filter(
          /** Selects automatic grants in December period. @param item Allocation row. @returns Match flag. */ (
            item,
          ) => item.periodId === decPeriod.id && item.kind === 'auto',
        );
        expect(
          decAuto.find(
            /** Matches food purpose auto grant. @param item Allocation row. @returns Match flag. */ (
              item,
            ) => item.purposeId === foodId,
          ),
        ).toMatchObject({
          planned: 1_200_000,
          actual: 1_000_000,
          missing: 200_000,
        });
        expect(
          decAuto.find(
            /** Matches lower-priority purpose auto grant. @param item Allocation row. @returns Match flag. */ (
              item,
            ) => item.purposeId === secondPurposeId,
          ),
        ).toMatchObject({
          planned: 200_000,
          actual: 0,
          missing: 200_000,
        });
      },
    );

    it(
      'sets awaitingReconciliation and excludeBalanceUntil when restoring a linked wallet (B5.6)',
      /** Verifies restoreWallet marks linked wallets awaitingReconciliation matching .NET WalletService. @returns No value. */ () => {
        let state = createLedger(createDemoFixture());
        state = applyFinance(state, {
          type: 'linkSource',
          id: 'src-linked-restore',
          name: 'Ví liên kết',
          linkedAccountId: 'ext-restore-1',
          balance: 200_000,
          provider: 'sepay',
        });
        state = applyFinance(state, {
          type: 'archiveWallet',
          walletId: 'src-linked-restore',
        });
        const restored = applyFinance(state, {
          type: 'restoreWallet',
          walletId: 'src-linked-restore',
        });
        const wallet = restored.sources.find(
          /** Matches restored linked source. @param item Source wallet. @returns Match flag. */ (
            item,
          ) => item.id === 'src-linked-restore',
        )!;
        expect(wallet.status).toBe('active');
        expect(wallet.awaitingReconciliation).toBe(true);
        expect(wallet.excludeBalanceUntil).toBeTruthy();
      },
    );
  },
);

it(
  'accepts API note 500, name 100 and initial linked balance 10^15 but rejects each next value',
  /** Protects BUG-17 API-mode boundaries without changing sandbox limits. @returns Completion of boundary assertions. */ async () => {
    vi.resetModules();
    vi.doMock(
      '../data/api-client',
      /** Enables the API validation contract. @returns API client exports with API mode enabled. */ async () => {
        const actual =
          await vi.importActual<typeof import('../data/api-client')>(
            '../data/api-client',
          );
        return { ...actual, apiMode: true };
      },
    );
    try {
      const { applyFinance: apiFinance } = await import('./phase2-finance');
      const { parseInitialLinkBalance } =
        await import('../../features/wallets/wallet-helpers');
      const base = createPhase2Ledger();
      const named = apiFinance(base, {
        type: 'createSource',
        id: 'boundary-wallet',
        name: 'N'.repeat(100),
        openingBalance: 0,
        sourceType: 'cash',
      });
      expect(named.sources.at(-1)?.name).toHaveLength(100);
      expect(
        /** Rejects an overlong name. @returns Candidate ledger. */ () =>
          apiFinance(base, {
            type: 'createSource',
            id: 'too-long',
            name: 'N'.repeat(101),
            openingBalance: 0,
            sourceType: 'cash',
          }),
      ).toThrow();
      const noted = apiFinance(base, {
        type: 'recordIncome',
        sourceId: base.sources[0]!.id,
        amount: 1,
        date: '2026-11-11',
        note: 'N'.repeat(500),
      });
      expect(noted.transactions.at(-1)?.note).toHaveLength(500);
      expect(
        /** Rejects an overlong note. @returns Candidate ledger. */ () =>
          apiFinance(base, {
            type: 'recordIncome',
            sourceId: base.sources[0]!.id,
            amount: 1,
            date: '2026-11-11',
            note: 'N'.repeat(501),
          }),
      ).toThrow();
      expect(parseInitialLinkBalance('1.000.000.000.000.000')).toBe(10 ** 15);
      expect(parseInitialLinkBalance('1000000000000001')).toBeNull();
      expect(parseInitialLinkBalance('0')).toBe(0);
      expect(parseInitialLinkBalance('-1')).toBeNull();
      expect(parseInitialLinkBalance('1.5')).toBeNull();
      const linked = apiFinance(base, {
        type: 'linkSource',
        id: 'boundary-bank',
        name: 'Bank',
        linkedAccountId: 'boundary-account',
        balance: 10 ** 15,
        provider: 'sepay',
      });
      expect(getLedgerSourceBalance(linked, 'boundary-bank')).toBe(10 ** 15);
      // Initial link balance ceiling is enforced by parseInitialLinkBalance at the form boundary.
    } finally {
      vi.doUnmock('../data/api-client');
      vi.resetModules();
    }
  },
);
