/** Purpose: Preserve the actual creation timestamps of both manual transfer legs and linked counterparts. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../data/phase2-fixture';
import { applyFinance } from './phase2-finance';
import { getLedgerSummary } from './phase2-selectors';

beforeEach(
  /** Pin the test clock to 2026-11-11 18:00 +07:00 for execution-day quota checks. @returns No value. */ () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
  },
);

afterEach(
  /** Restore real timers after each transfer timestamp check. @returns No value. */ () => {
    vi.useRealTimers();
  },
);
/** Keep a user-entered nondefault time on both manual legs without changing quota semantics. @returns Nothing. */
function manualTime(): void {
  const state = createPhase2Ledger();
  const command = {
    type: 'transferSources',
    fromSourceId: 'source-cash',
    toSourceId: 'source-bank',
    amount: 40000,
    date: '2026-11-11',
    time: '09:15',
    note: 'Chuyển buổi sáng',
    operationId: 'morning-transfer',
  } as const;
  const saved = applyFinance(state, command);
  expect(
    saved.transactions
      .slice(-2)
      .map(
        /** Read the actual saved timestamp. @param row Transfer leg. @returns ISO timestamp. */ (
          row,
        ) => row.occurredAt,
      ),
  ).toEqual(['2026-11-11T09:15:00+07:00', '2026-11-11T09:15:00+07:00']);
  expect(getLedgerSummary(saved).assets).toBe(getLedgerSummary(state).assets);
  expect(saved.manualUsage['2026-11-11']).toBe(1);
  expect(applyFinance(saved, command)).toEqual(saved);
}
it('stores the entered time on the complete manual transfer pair', manualTime);
/** Copy the exact imported timestamp when creating one manual counterpart. @returns Nothing. */
function linkedTime(): void {
  let state = applyFinance(createPhase2Ledger(), {
    type: 'linkSource',
    id: 'linked-morning',
    name: 'Nguồn buổi sáng',
    linkedAccountId: 'bank-a',
    balance: 500000,
    sourceType: 'bank',
  });
  state.sources.at(-1)!.linkedAt = '2026-11-01T00:00:00+07:00';
  const beforePair = getLedgerSummary(state).assets;
  state = applyFinance(state, {
    type: 'receiveSyncBatch',
    sourceId: 'linked-morning',
    batchId: 'morning-batch',
    version: 1,
    balance: 380000,
    transactions: [
      {
        externalId: 'morning-external',
        type: 'expense',
        amount: 120000,
        occurredAt: '2026-11-11T09:15:27+07:00',
        note: 'Chuyển ra ví tiền mặt',
      },
    ],
  });
  const command = {
    type: 'pairLinkedManual',
    transactionId: state.transactions.at(-1)!.id,
    manualSourceId: 'source-cash',
    operationId: 'morning-pair',
  } as const;
  const saved = applyFinance(state, command);
  expect(saved.transactions.at(-1)?.occurredAt).toBe(
    '2026-11-11T09:15:27+07:00',
  );
  expect(getLedgerSummary(saved).assets).toBe(beforePair);
  expect(saved.manualUsage['2026-11-11']).toBe(1);
  expect(applyFinance(saved, command)).toEqual(saved);
}
it(
  'preserves seconds and time on the linked movement manual counterpart',
  linkedTime,
);
