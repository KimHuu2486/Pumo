/** Purpose: Exercise recurrence anchoring and finance-free lifecycle boundaries. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextDueDate } from './phase2-recurring';

beforeEach(
  /** Pin the test clock to 2026-11-11 18:00 +07:00 for deterministic recurring lifecycle assertions. @returns No value. */ () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
  },
);

afterEach(
  /** Restore real timers after each recurring test case. @returns No value. */ () => {
    vi.useRealTimers();
  },
);

describe(
  'recurring calendar',
  /** Register anchoring cases. @returns No value. */ () => {
    it(
      'clamps February then returns to the anchored month end',
      /** Verify calendar dates rather than payment dates. @returns No value. */ () => {
        expect(nextDueDate('2026-01-31', 'month', 1, '2026-01-31')).toBe(
          '2026-02-28',
        );
        expect(nextDueDate('2026-02-28', 'month', 1, '2026-01-31')).toBe(
          '2026-03-31',
        );
        expect(nextDueDate('2024-02-29', 'year', 1, '2024-02-29')).toBe(
          '2025-02-28',
        );
        expect(nextDueDate('2026-11-10', 'week', 2)).toBe('2026-11-24');
      },
    );
  },
);

import { createLedger } from '../models/prototype-ledger';
import { createDemoFixture } from '../data/demo-fixture';
import {
  applyRecurring,
  rankOccurrenceCandidates,
  seedPlanning,
  reconcileOccurrenceLinks,
} from './phase2-recurring';
import { applyFinance } from './phase2-finance';
/** Register atomic lifecycle cases. @returns No value. */
describe(
  'recurring lifecycle',
  /** recurring lifecycle. @returns Callback outcome or nothing. */ () => {
    /** Creating expected occurrences and reading notifications never changes financial rows. @returns No value. */
    it(
      'deduplicates due processing and preserves financial data across skip/read',
      /** deduplicates due processing and preserves financial data across skip/read. @returns Callback outcome or nothing. */ () => {
        const original = createLedger(createDemoFixture());
        const ledger = seedPlanning(original);
        expect(ledger.transactions).toEqual(original.transactions);
        expect(
          ledger.occurrences.map(
            /** Read expected day. @param item Occurrence. @returns Day. */ (
              item,
            ) => item.dueDate,
          ),
        ).toEqual(['2026-11-10', '2026-11-11', '2026-11-15']);
        expect(
          applyRecurring(ledger, { type: 'processDueOccurrences' }),
        ).toEqual(ledger);
        const skipped = applyRecurring(ledger, {
          type: 'skipOccurrence',
          occurrenceId: ledger.occurrences[0]!.id,
        });
        const read = applyRecurring(skipped, {
          type: 'markAllNotificationsRead',
        });
        expect(read.transactions).toEqual(original.transactions);
        expect(
          read.notifications.every(
            /** Inspect read flag. @param item Notification. @returns Read flag. */ (
              item,
            ) => item.read,
          ),
        ).toBe(true);
      },
    );
    /** Actual amount, date and source may differ, but link targets cannot differ. @returns No value. */
    it(
      'records and links atomically, unconfirms without deleting, and rejects a duplicate link',
      /** records and links atomically, unconfirms without deleting, and rejects a duplicate link. @returns Callback outcome or nothing. */ () => {
        const ledger = seedPlanning(createLedger(createDemoFixture()));
        const occurrence = ledger.occurrences[0]!;
        const recorded = applyRecurring(ledger, {
          type: 'recordOccurrence',
          occurrenceId: occurrence.id,
          transaction: {
            type: 'recordExpense',
            sourceId: occurrence.sourceId,
            purposeId: occurrence.targetId,
            amount: 10000,
            date: '2026-11-11',
            note: 'Thực tế',
            operationId: 'recurring-save',
          },
        });
        expect(
          applyRecurring(recorded, {
            type: 'recordOccurrence',
            occurrenceId: occurrence.id,
            transaction: {
              type: 'recordExpense',
              sourceId: occurrence.sourceId,
              purposeId: occurrence.targetId,
              amount: 10000,
              date: '2026-11-11',
              note: 'Thực tế',
              operationId: 'recurring-save',
            },
          }),
        ).toBe(recorded);
        const tx = recorded.transactions.at(-1)!;
        expect(recorded.occurrences[0]).toMatchObject({
          status: 'confirmed',
          transactionId: tx.id,
        });
        const unconfirmed = applyRecurring(recorded, {
          type: 'unconfirmOccurrence',
          occurrenceId: occurrence.id,
        });
        expect(unconfirmed.transactions).toEqual(recorded.transactions);
        expect(unconfirmed.occurrences[0]!.status).toBe('pending');
        const updated = applyFinance(recorded, {
          type: 'updateTransaction',
          transactionId: tx.id,
          amount: 12000,
        });
        expect(reconcileOccurrenceLinks(updated).occurrences[0]!.status).toBe(
          'confirmed',
        );
        const deleted = applyFinance(recorded, {
          type: 'deleteTransaction',
          transactionId: tx.id,
        });
        expect(reconcileOccurrenceLinks(deleted).occurrences[0]!.status).toBe(
          'pending',
        );
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyRecurring(ledger, {
              type: 'confirmOccurrence',
              occurrenceId: occurrence.id,
              transactionId: ledger.transactions[0]!.id,
            }),
        ).toThrow();
      },
    );
    /** Resume excludes paused days instead of backfilling them. @returns No value. */
    it(
      'keeps pending due periods when paused and removes only future pending ones',
      /** keeps pending due periods when paused and removes only future pending ones. @returns Callback outcome or nothing. */ () => {
        const ledger = seedPlanning(createLedger(createDemoFixture()));
        const paused = applyRecurring(ledger, {
          type: 'pauseSchedule',
          scheduleId: 'schedule-income',
        });
        expect(
          paused.occurrences.some(
            /** Find removed future occurrence. @param item Occurrence. @returns Match flag. */ (
              item,
            ) => item.scheduleId === 'schedule-income',
          ),
        ).toBe(false);
        const other = applyRecurring(ledger, {
          type: 'deleteSchedule',
          scheduleId: 'schedule-internet',
        });
        expect(other.occurrences[0]!.status).toBe('pending');
      },
    );
    /** Accepted requests consume once and changed retry payload is rejected. @returns No value. */
    it(
      'enforces fifteen daily Pumi requests with idempotent retry',
      /** enforces fifteen daily Pumi requests with idempotent retry. @returns Callback outcome or nothing. */ () => {
        let ledger = createLedger(createDemoFixture());
        for (let i = 0; i < 15; i++)
          ledger = applyRecurring(ledger, {
            type: 'recordPumiUsage',
            requestId: `request${i}`,
            fingerprint: 'sample',
            kind: 'text',
          });
        expect(
          applyRecurring(ledger, {
            type: 'recordPumiUsage',
            requestId: 'request0',
            fingerprint: 'sample',
            kind: 'text',
          }),
        ).toBe(ledger);
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyRecurring(ledger, {
              type: 'recordPumiUsage',
              requestId: 'request0',
              fingerprint: 'other',
              kind: 'text',
            }),
        ).toThrow();
        expect(
          /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
            applyRecurring(ledger, {
              type: 'recordPumiUsage',
              requestId: 'request16',
              fingerprint: 'sample',
              kind: 'text',
            }),
        ).toThrow(/15/);
      },
    );
  },
);

/** Register error notification facts. @returns No value. */
describe(
  'notification facts',
  /** notification facts. @returns Callback outcome or nothing. */ () => {
    /** A repeated integration failure must not multiply notifications or alter known money. @returns No value. */
    it(
      'deduplicates a source synchronization failure',
      /** deduplicates a source synchronization failure. @returns Callback outcome or nothing. */ () => {
        const ledger = createLedger(createDemoFixture());
        const command = {
          type: 'recordSyncError' as const,
          sourceId: ledger.sources[0]!.id,
          message: 'Không nhận được lô mẫu',
          failureId: 'sample-batch',
        };
        const failed = applyRecurring(ledger, command);
        expect(failed.notifications).toHaveLength(1);
        expect(failed.notifications[0]).toMatchObject({
          type: 'sync-error',
          read: false,
        });
        expect(applyRecurring(failed, command)).toBe(failed);
        expect(failed.transactions).toEqual(ledger.transactions);
      },
    );
  },
);

it(
  'allows target-none and purpose-suggested occurrences to confirm with categorized transactions while preserving money',
  /** Verifies target-none and suggested-purpose occurrences accept same-kind categorized transactions. @returns Nothing. */ () => {
    let state = seedPlanning(createLedger(createDemoFixture()));
    const occurrence = state.occurrences.find(
      /** Locate the expected income. @param item Occurrence. @returns Match flag. */ (
        item,
      ) => item.targetType === 'none',
    )!;
    const sourceId = state.sources[0]!.id;
    state = applyFinance(state, {
      type: 'recordIncome',
      sourceId,
      purposeId: state.purposes.find(
        /** Locate an income category. @param item Purpose. @returns Match flag. */ (
          item,
        ) => item.kind === 'income',
      )!.id,
      amount: 12345,
      date: '2026-11-11',
      note: '',
    });
    const categorizedId = state.transactions.at(-1)!.id;
    const before = structuredClone(state);
    const confirmed = applyRecurring(state, {
      type: 'confirmOccurrence',
      occurrenceId: occurrence.id,
      transactionId: categorizedId,
    });
    expect(confirmed.transactions).toEqual(before.transactions);
    expect(confirmed.manualUsage).toEqual(before.manualUsage);
    expect(
      confirmed.occurrences.find(
        /** Find the linked occurrence. @param item Occurrence. @returns Match flag. */ (
          item,
        ) => item.id === occurrence.id,
      ),
    ).toMatchObject({
      status: 'confirmed',
      transactionId: categorizedId,
    });
  },
);

describe(
  'WEB-BUG-05 occurrence reconciliation rules',
  /** Groups domain tests for target-none confirmation, atomic classify-and-confirm, dropRequiredGoal and candidate ranking. @returns No value. */ () => {
    it(
      'confirms a target-none expense occurrence using a transaction from another purpose wallet',
      /** Verifies target-none expense occurrences accept categorized expenses just like API mode. @returns No value. */ () => {
        const base = seedPlanning(createLedger(createDemoFixture()));
        const transportPurpose = base.purposes.find(
          /** Finds transport expense purpose. @param item Purpose. @returns Match flag. */ (
            item,
          ) => item.id === 'purpose-transport',
        )!;
        const state = {
          ...base,
          occurrences: [
            ...base.occurrences,
            {
              id: 'occ-none-expense',
              scheduleId: 'schedule-none-expense',
              dueDate: '2026-11-11',
              name: 'Chi không gắn đích',
              kind: 'expense' as const,
              amount: 40_000,
              sourceId: 'source-cash',
              targetType: 'none' as const,
              status: 'pending' as const,
            },
          ],
        };
        const transportTx = state.transactions.find(
          /** Finds a confirmed expense in transport purpose. @param tx Transaction. @returns Match flag. */ (
            tx,
          ) => tx.type === 'expense' && tx.purposeId === transportPurpose.id,
        )!;

        const confirmed = applyRecurring(state, {
          type: 'confirmOccurrence',
          occurrenceId: 'occ-none-expense',
          transactionId: transportTx.id,
        });
        expect(
          confirmed.occurrences.find(
            /** Finds confirmed occurrence. @param item Occurrence. @returns Match flag. */ (
              item,
            ) => item.id === 'occ-none-expense',
          ),
        ).toMatchObject({ status: 'confirmed', transactionId: transportTx.id });
      },
    );

    it(
      'atomically classifies and confirms an unclassified synced transaction and rejects paused purpose wallets',
      /** Verifies classifyAndConfirmOccurrence success and atomic rejection when purpose is inactive. @returns No value. */ () => {
        const base = seedPlanning(createLedger(createDemoFixture()));
        const pendingTxId = 'tx-sync-pending-1';
        const pausedPurposeId = 'purpose-paused';
        const state = {
          ...base,
          purposes: [
            ...base.purposes,
            {
              id: pausedPurposeId,
              name: 'Đang tạm ngưng',
              kind: 'expense' as const,
              active: false,
              status: 'archived' as const,
              color: '#666666',
              icon: 'tag',
            },
          ],
          transactions: [
            ...base.transactions,
            {
              id: pendingTxId,
              amount: 150_000,
              type: 'expense' as const,
              sourceId: 'source-bank',
              purposeId: '',
              occurredAt: '2026-11-11T09:00:00+07:00',
              note: 'Thanh toán Internet đồng bộ',
              sequence: 999,
              internal: false,
              origin: 'sync' as const,
              classification: 'pending' as const,
              externalId: 'sepay:999',
            },
          ],
        };
        const internetOcc = state.occurrences.find(
          /** Finds Internet occurrence. @param item Occurrence. @returns Match flag. */ (
            item,
          ) => item.name === 'Internet',
        )!;

        expect(
          /** Rejects paused purpose wallet. @returns Never returns. */ () =>
            applyRecurring(state, {
              type: 'classifyAndConfirmOccurrence',
              occurrenceId: internetOcc.id,
              transactionId: pendingTxId,
              purposeWalletId: pausedPurposeId,
            }),
        ).toThrow('Chọn ví mục đích đang hoạt động.');

        const confirmed = applyRecurring(state, {
          type: 'classifyAndConfirmOccurrence',
          occurrenceId: internetOcc.id,
          transactionId: pendingTxId,
          purposeWalletId: 'purpose-food',
        });
        expect(
          confirmed.transactions.find(
            /** Finds classified transaction. @param tx Transaction. @returns Match flag. */ (
              tx,
            ) => tx.id === pendingTxId,
          ),
        ).toMatchObject({
          purposeId: 'purpose-food',
          classification: 'confirmed',
        });
        expect(
          confirmed.occurrences.find(
            /** Finds confirmed occurrence. @param item Occurrence. @returns Match flag. */ (
              item,
            ) => item.id === internetOcc.id,
          ),
        ).toMatchObject({
          status: 'confirmed',
          transactionId: pendingTxId,
        });
      },
    );

    it(
      'drops a closed required goal on a single pending occurrence without altering the schedule and rejects active goals',
      /** Verifies dropRequiredGoal rules for active vs closed goals. @returns No value. */ () => {
        const base = seedPlanning(createLedger(createDemoFixture()));
        const state = {
          ...base,
          goals: [
            ...base.goals,
            {
              id: 'goal-active',
              name: 'Mục tiêu đang chạy',
              target: 500_000,
              held: 100_000,
              used: 0,
              status: 'active' as const,
              auto: false,
              priority: 1,
              plannedAmount: 0,
              color: '#00583B',
              icon: 'target',
            },
            {
              id: 'goal-closed',
              name: 'Mục tiêu đã đóng',
              target: 500_000,
              held: 0,
              used: 500_000,
              status: 'completed' as const,
              auto: false,
              priority: 2,
              plannedAmount: 0,
              color: '#00583B',
              icon: 'target',
            },
          ],
          schedules: [
            ...base.schedules,
            {
              id: 'sched-closed-goal',
              name: 'Góp mục tiêu đã đóng',
              kind: 'expense' as const,
              amount: 100_000,
              sourceId: 'source-cash',
              targetType: 'goal' as const,
              targetId: 'goal-closed',
              startDate: '2026-11-11',
              nextDueDate: '2026-12-11',
              unit: 'month' as const,
              interval: 1,
              status: 'active' as const,
            },
          ],
          occurrences: [
            ...base.occurrences,
            {
              id: 'occ-active-goal',
              scheduleId: 'sched-active-goal',
              dueDate: '2026-11-11',
              name: 'Kỳ mục tiêu mở',
              kind: 'expense' as const,
              amount: 100_000,
              sourceId: 'source-cash',
              targetType: 'goal' as const,
              targetId: 'goal-active',
              status: 'pending' as const,
            },
            {
              id: 'occ-closed-goal',
              scheduleId: 'sched-closed-goal',
              dueDate: '2026-11-11',
              name: 'Kỳ mục tiêu đóng',
              kind: 'expense' as const,
              amount: 100_000,
              sourceId: 'source-cash',
              targetType: 'goal' as const,
              targetId: 'goal-closed',
              status: 'pending' as const,
            },
          ],
        };

        expect(
          /** Rejects dropping an active goal. @returns Never returns. */ () =>
            applyRecurring(state, {
              type: 'dropRequiredGoal',
              occurrenceId: 'occ-active-goal',
            }),
        ).toThrow('Mục tiêu của kỳ vẫn đang hoạt động.');

        const dropped = applyRecurring(state, {
          type: 'dropRequiredGoal',
          occurrenceId: 'occ-closed-goal',
        });
        expect(
          dropped.occurrences.find(
            /** Finds updated occurrence. @param item Occurrence. @returns Match flag. */ (
              item,
            ) => item.id === 'occ-closed-goal',
          ),
        ).toMatchObject({
          targetType: 'none',
          targetId: undefined,
        });
        expect(
          dropped.schedules.find(
            /** Verifies parent schedule retains original targetId. @param item Schedule. @returns Match flag. */ (
              item,
            ) => item.id === 'sched-closed-goal',
          ),
        ).toMatchObject({
          targetType: 'goal',
          targetId: 'goal-closed',
        });
      },
    );

    it(
      'ranks candidates matching suggestedPurposeId first even when older, then expectedSourceId, then preserves order',
      /** Verifies rankOccurrenceCandidates ordering priority. @returns No value. */ () => {
        const occurrence = {
          id: 'occ-rank',
          scheduleId: 'sched-rank',
          dueDate: '2026-11-11',
          name: 'Internet',
          kind: 'expense' as const,
          amount: 150_000,
          sourceId: 'source-cash',
          targetType: 'purpose' as const,
          targetId: 'purpose-home',
          status: 'pending' as const,
        };
        /** Builds a synthetic confirmed expense candidate for ranking tests.
         * @param id Transaction ID.
         * @param sourceId Source wallet ID.
         * @param purposeId Purpose wallet ID.
         * @param occurredAt ISO timestamp.
         * @param sequence Monotonic sequence number.
         * @returns Candidate transaction object.
         */
        const mkTx = (
          id: string,
          sourceId: string,
          purposeId: string,
          occurredAt: string,
          sequence: number,
        ) => ({
          id,
          amount: 150_000,
          type: 'expense' as const,
          sourceId,
          purposeId,
          occurredAt,
          note: id,
          sequence,
          internal: false,
          origin: 'manual' as const,
          classification: 'confirmed' as const,
        });
        const list = [
          mkTx(
            'newest-other',
            'source-bank',
            'purpose-food',
            '2026-11-11T10:00:00+07:00',
            4,
          ),
          mkTx(
            'match-source',
            'source-cash',
            'purpose-food',
            '2026-11-10T10:00:00+07:00',
            3,
          ),
          mkTx(
            'older-match-purpose',
            'source-bank',
            'purpose-home',
            '2026-11-05T10:00:00+07:00',
            2,
          ),
          mkTx(
            'oldest-match-both',
            'source-cash',
            'purpose-home',
            '2026-11-01T10:00:00+07:00',
            1,
          ),
        ];

        const ranked = rankOccurrenceCandidates(occurrence, list);
        expect(
          ranked.map(
            /** Reads candidate id. @param tx Transaction. @returns Id. */ (
              tx,
            ) => tx.id,
          ),
        ).toEqual([
          'oldest-match-both',
          'older-match-purpose',
          'match-source',
          'newest-other',
        ]);
      },
    );

    it(
      'keeps today occurrence when resuming a same-day schedule and drops future occurrences when unconfirming or reconciling on paused/deleted schedules',
      /** Verifies Issue #151 Sandbox recurring parity fixes. @returns No value. */ () => {
        const base = seedPlanning(createLedger(createDemoFixture()));
        const today = '2026-11-11';
        let state = applyRecurring(base, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-same-day',
            name: 'Cà phê sáng',
            kind: 'expense',
            amount: 35_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: today,
            nextDueDate: today,
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        state = applyRecurring(state, {
          type: 'pauseSchedule',
          scheduleId: 'sched-same-day',
        });
        // Clear existing occurrence while paused to prove resumeSchedule generates today's occurrence
        state = {
          ...state,
          occurrences: state.occurrences.filter(
            /** Removes occurrences for sched-same-day. @param o Occurrence. @returns Keep flag. */ (
              o,
            ) => o.scheduleId !== 'sched-same-day',
          ),
        };
        state = applyRecurring(state, {
          type: 'resumeSchedule',
          scheduleId: 'sched-same-day',
        });
        const resumedSched = state.schedules.find(
          /** Finds resumed schedule. @param s Schedule. @returns Match flag. */ (
            s,
          ) => s.id === 'sched-same-day',
        );
        expect(resumedSched?.nextDueDate).toBe('2026-12-11');
        expect(
          state.occurrences.some(
            /** Checks today occurrence exists. @param o Occurrence. @returns Match flag. */ (
              o,
            ) => o.scheduleId === 'sched-same-day' && o.dueDate === today,
          ),
        ).toBe(true);

        // Future occurrence confirmed before pause -> unconfirm drops future occurrence and pulls nextDueDate back
        const futureDate = '2026-11-14';
        state = applyRecurring(state, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-future-pause',
            name: 'Internet tương lai',
            kind: 'expense',
            amount: 200_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: futureDate,
            nextDueDate: futureDate,
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        const futureOcc = state.occurrences.find(
          /** Finds future occurrence. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.scheduleId === 'sched-future-pause',
        )!;
        state = applyRecurring(state, {
          type: 'recordOccurrence',
          occurrenceId: futureOcc.id,
          transaction: {
            operationId: 'op-future-pause',
            type: 'recordExpense',
            amount: 200_000,
            sourceId: 'source-cash',
            purposeId: 'purpose-food',
            date: today,
            note: 'Trả trước',
          },
        });
        state = applyRecurring(state, {
          type: 'pauseSchedule',
          scheduleId: 'sched-future-pause',
        });
        state = applyRecurring(state, {
          type: 'unconfirmOccurrence',
          occurrenceId: futureOcc.id,
        });
        expect(
          state.occurrences.some(
            /** Checks future occurrence was removed. @param o Occurrence. @returns Match flag. */ (
              o,
            ) => o.id === futureOcc.id,
          ),
        ).toBe(false);
        expect(
          state.schedules.find(
            /** Finds paused schedule. @param s Schedule. @returns Match flag. */ (
              s,
            ) => s.id === 'sched-future-pause',
          )?.nextDueDate,
        ).toBe(futureDate);
      },
    );

    it(
      'resolves due notifications for retained today occurrences when deleted while keeping paused active',
      /** Verifies BUG-NEW-03 in Sandbox recurring state. @returns No value. */ () => {
        const base = seedPlanning(createLedger(createDemoFixture()));
        const today = base.demoNow.slice(0, 10);
        let state = applyRecurring(base, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-pause-today',
            name: 'Tạm dừng hôm nay',
            kind: 'expense',
            amount: 50_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: today,
            nextDueDate: today,
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        state = applyRecurring(state, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-delete-today',
            name: 'Xóa hôm nay',
            kind: 'expense',
            amount: 50_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: today,
            nextDueDate: today,
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        const pauseOcc = state.occurrences.find(
          /** Finds occurrence on paused schedule. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.scheduleId === 'sched-pause-today',
        )!;
        const deleteOcc = state.occurrences.find(
          /** Finds occurrence on deleted schedule. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.scheduleId === 'sched-delete-today',
        )!;

        state = applyRecurring(state, {
          type: 'pauseSchedule',
          scheduleId: 'sched-pause-today',
        });
        state = applyRecurring(state, {
          type: 'deleteSchedule',
          scheduleId: 'sched-delete-today',
        });

        expect(
          state.notifications.find(
            /** Finds notification for paused today occurrence. @param n Notification. @returns Match flag. */ (
              n,
            ) => n.referenceId === pauseOcc.id,
          )?.conditionActive,
        ).toBe(true);
        expect(
          state.notifications.find(
            /** Finds notification for deleted today occurrence. @param n Notification. @returns Match flag. */ (
              n,
            ) => n.referenceId === deleteOcc.id,
          )?.conditionActive,
        ).toBe(false);
      },
    );

    it(
      'Issue #161: editing schedule startDate in Sandbox never duplicates a confirmed or pending cycle',
      /** Verifies Issue #161 in Sandbox recurring state. @returns No value. */ () => {
        const base = seedPlanning(createLedger(createDemoFixture()));
        let state = applyRecurring(base, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-161-confirmed',
            name: 'Lịch đã xác nhận',
            kind: 'expense',
            amount: 100_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: '2026-11-11',
            nextDueDate: '2026-11-11',
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        const confirmedOcc = state.occurrences.find(
          /** Finds today occurrence for confirmed schedule. @param o Occurrence. @returns Match flag. */ (
            o,
          ) =>
            o.scheduleId === 'sched-161-confirmed' &&
            o.dueDate === '2026-11-11',
        )!;
        state = applyRecurring(state, {
          type: 'recordOccurrence',
          occurrenceId: confirmedOcc.id,
          transaction: {
            type: 'recordExpense',
            sourceId: 'source-cash',
            purposeId: 'purpose-food',
            amount: 100_000,
            date: '2026-11-11',
            note: 'Đã trả kỳ hiện tại',
            operationId: 'op-161-confirm',
          },
        });

        state = applyRecurring(state, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-161-confirmed',
            name: 'Lịch đã xác nhận',
            kind: 'expense',
            amount: 100_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: '2026-11-12',
            nextDueDate: '2026-11-12',
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        expect(
          state.occurrences.filter(
            /** Filters pending occurrences for confirmed schedule. @param o Occurrence. @returns Match flag. */ (
              o,
            ) =>
              o.scheduleId === 'sched-161-confirmed' && o.status === 'pending',
          ),
        ).toHaveLength(0);
        expect(
          state.schedules.find(
            /** Finds confirmed schedule. @param s Schedule. @returns Match flag. */ (
              s,
            ) => s.id === 'sched-161-confirmed',
          )?.nextDueDate,
        ).toBe('2026-12-12');

        state = applyRecurring(state, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-161-confirmed',
            name: 'Lịch đã xác nhận',
            kind: 'expense',
            amount: 100_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: '2026-11-10',
            nextDueDate: '2026-11-10',
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        expect(
          state.occurrences.filter(
            /** Filters pending occurrences for confirmed schedule. @param o Occurrence. @returns Match flag. */ (
              o,
            ) =>
              o.scheduleId === 'sched-161-confirmed' && o.status === 'pending',
          ),
        ).toHaveLength(0);
        expect(
          state.schedules.find(
            /** Finds confirmed schedule. @param s Schedule. @returns Match flag. */ (
              s,
            ) => s.id === 'sched-161-confirmed',
          )?.nextDueDate,
        ).toBe('2026-12-10');

        state = applyRecurring(state, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-161-pending',
            name: 'Lịch đang chờ',
            kind: 'expense',
            amount: 100_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: '2026-11-11',
            nextDueDate: '2026-11-11',
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        state = applyRecurring(state, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-161-pending',
            name: 'Lịch đang chờ',
            kind: 'expense',
            amount: 100_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: '2026-11-12',
            nextDueDate: '2026-11-12',
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        state = applyRecurring(state, {
          type: 'saveSchedule',
          schedule: {
            id: 'sched-161-pending',
            name: 'Lịch đang chờ',
            kind: 'expense',
            amount: 100_000,
            sourceId: 'source-cash',
            targetType: 'purpose',
            targetId: 'purpose-food',
            startDate: '2026-11-13',
            nextDueDate: '2026-11-13',
            status: 'active',
            unit: 'month',
            interval: 1,
          },
        });
        const pendingOccs = state.occurrences.filter(
          /** Filters pending occurrences for pending schedule. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.scheduleId === 'sched-161-pending' && o.status === 'pending',
        );
        expect(pendingOccs).toHaveLength(1);
        expect(pendingOccs[0]!.dueDate).toBe('2026-11-11');
        expect(
          state.schedules.find(
            /** Finds pending schedule. @param s Schedule. @returns Match flag. */ (
              s,
            ) => s.id === 'sched-161-pending',
          )?.nextDueDate,
        ).toBe('2026-12-13');
      },
    );
  },
);
