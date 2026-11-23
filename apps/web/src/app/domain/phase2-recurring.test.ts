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

describe('recurring calendar', /** Register anchoring cases. @returns No value. */ () => {
  it('clamps February then returns to the anchored month end', /** Verify calendar dates rather than payment dates. @returns No value. */ () => {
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
  });
});

import { createLedger } from '../models/prototype-ledger';
import { createDemoFixture } from '../data/demo-fixture';
import {
  applyRecurring,
  seedPlanning,
  reconcileOccurrenceLinks,
} from './phase2-recurring';
import { applyFinance } from './phase2-finance';
/** Register atomic lifecycle cases. @returns No value. */
describe('recurring lifecycle', /** recurring lifecycle. @returns Callback outcome or nothing. */ () => {
  /** Creating expected occurrences and reading notifications never changes financial rows. @returns No value. */
  it('deduplicates due processing and preserves financial data across skip/read', /** deduplicates due processing and preserves financial data across skip/read. @returns Callback outcome or nothing. */ () => {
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
    expect(applyRecurring(ledger, { type: 'processDueOccurrences' })).toEqual(
      ledger,
    );
    const skipped = applyRecurring(ledger, {
      type: 'skipOccurrence',
      occurrenceId: ledger.occurrences[0]!.id,
    });
    const read = applyRecurring(skipped, { type: 'markAllNotificationsRead' });
    expect(read.transactions).toEqual(original.transactions);
    expect(
      read.notifications.every(
        /** Inspect read flag. @param item Notification. @returns Read flag. */ (
          item,
        ) => item.read,
      ),
    ).toBe(true);
  });
  /** Actual amount, date and source may differ, but link targets cannot differ. @returns No value. */
  it('records and links atomically, unconfirms without deleting, and rejects a duplicate link', /** records and links atomically, unconfirms without deleting, and rejects a duplicate link. @returns Callback outcome or nothing. */ () => {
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
  });
  /** Resume excludes paused days instead of backfilling them. @returns No value. */
  it('keeps pending due periods when paused and removes only future pending ones', /** keeps pending due periods when paused and removes only future pending ones. @returns Callback outcome or nothing. */ () => {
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
  });
  /** Accepted requests consume once and changed retry payload is rejected. @returns No value. */
  it('enforces fifteen daily Pumi requests with idempotent retry', /** enforces fifteen daily Pumi requests with idempotent retry. @returns Callback outcome or nothing. */ () => {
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
  });
});

/** Register error notification facts. @returns No value. */
describe('notification facts', /** notification facts. @returns Callback outcome or nothing. */ () => {
  /** A repeated integration failure must not multiply notifications or alter known money. @returns No value. */
  it('deduplicates a source synchronization failure', /** deduplicates a source synchronization failure. @returns Callback outcome or nothing. */ () => {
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
  });
});

it('requires an uncategorized actual income for a target-none occurrence', /** Reject categorized income and preserve money when linking an uncategorized actual. @returns Nothing. */ () => {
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
  expect(
    /** Attempt the incompatible link. @returns No successful result. */ () =>
      applyRecurring(state, {
        type: 'confirmOccurrence',
        occurrenceId: occurrence.id,
        transactionId: categorizedId,
      }),
  ).toThrow();
  state = applyFinance(state, {
    type: 'recordIncome',
    sourceId,
    amount: 54321,
    date: '2026-11-11',
    note: '',
  });
  const before = structuredClone(state);
  const confirmed = applyRecurring(state, {
    type: 'confirmOccurrence',
    occurrenceId: occurrence.id,
    transactionId: state.transactions.at(-1)!.id,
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
    transactionId: state.transactions.at(-1)!.id,
  });
});
