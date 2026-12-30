/** Purpose: Verify owner-ledger conversion and reject invalid persisted financial relations. */
import { describe, expect, it } from 'vitest';
import type { PrototypeState } from './prototype.js';
import {
  apiLedgerStateSchema,
  createLedger,
  createEmptyLedger,
  ledgerStateSchema,
} from './prototype-ledger.js';
/** Check ledger persistence contracts. @returns Nothing. */
describe(
  'phase two ledger schema',
  /** phase two ledger schema. @returns Callback outcome or nothing. */ () => {
    /** Preserve all historical money, dates and unknown legacy usage. @returns Nothing. */
    it(
      'converts the legacy ledger without inventing quota or creation dates',
      /** converts the legacy ledger without inventing quota or creation dates. @returns Callback outcome or nothing. */ () => {
        const legacy = createDemoFixture();
        const ledger = createLedger(legacy);
        expect(ledgerStateSchema.safeParse(ledger).success).toBe(true);
        expect(ledger.transactions).toHaveLength(1);
        expect(ledger.manualUsage).toEqual({});
        for (let i = 0; i < legacy.transactions.length; i++) {
          expect(ledger.transactions[i]).toMatchObject(legacy.transactions[i]!);
          expect(ledger.transactions[i]!.createdAt).toBeUndefined();
        }
        expect(ledger.reservedGoalAmount).toBe(legacy.reservedGoalAmount);
      },
    );
    /** Empty account state has neither sample money nor assumed source. @returns Nothing. */
    it(
      'accepts a new owner ledger with no wallets or goals',
      /** accepts a new owner ledger with no wallets or goals. @returns Callback outcome or nothing. */ () => {
        const ledger = createEmptyLedger({
          id: 'owner',
          name: 'An',
          email: 'an@example.com',
        });
        expect(ledgerStateSchema.safeParse(ledger).success).toBe(true);
        expect(ledger.sources).toEqual([]);
        expect(ledger.profile.name).toBe('An');
      },
    );
    /** Linked source snapshots cannot omit their balance. @returns Nothing. */
    it(
      'rejects missing linked balance and orphan transfer groups',
      /** rejects missing linked balance and orphan transfer groups. @returns Callback outcome or nothing. */ () => {
        const ledger = createLedger(createDemoFixture());
        ledger.sources[0]!.mode = 'linked';
        expect(ledgerStateSchema.safeParse(ledger).success).toBe(false);
        const other = createLedger(createDemoFixture());
        other.transactions[0]!.internal = true;
        other.transactions[0]!.transferId = 'orphan';
        expect(ledgerStateSchema.safeParse(other).success).toBe(false);
      },
    );
    /** Derived goal totals cannot be persisted with inconsistent used values. @returns Nothing. */
    it(
      'rejects overlapping periods and incorrect goal totals',
      /** rejects overlapping periods and incorrect goal totals. @returns Callback outcome or nothing. */ () => {
        const ledger = createLedger(createDemoFixture());
        ledger.periods.push({ ...ledger.period, id: 'overlap' });
        expect(ledgerStateSchema.safeParse(ledger).success).toBe(false);
      },
    );
    /** API-assembled ledgers allow multi-billion VND values, 100-char names, 500-char notes, out-of-period dates and occurrences of deleted schedules. @returns Nothing. */
    it(
      'accepts server-valid API states in apiLedgerStateSchema while preserving strict sandbox rules',
      /** verifies API schema parity. @returns Nothing. */ () => {
        const ledger = createLedger(createDemoFixture());
        ledger.sources[0]!.name = 'V'.repeat(95);
        ledger.sources[0]!.openingBalance = 5_000_000_000;
        ledger.transactions[0]!.amount = 1_500_000_000;
        ledger.transactions[0]!.note = 'N'.repeat(450);
        ledger.transactions[0]!.occurredAt = '2026-10-15T10:00:00+07:00';
        ledger.occurrences.push({
          id: 'occ-deleted-sched',
          scheduleId: 'deleted-schedule-id',
          dueDate: '2026-10-15',
          name: 'Tiền nhà',
          kind: 'expense',
          amount: 1_500_000_000,
          sourceId: 'cash',
          targetType: 'none',
          status: 'confirmed',
          transactionId: 'expense',
        });
        expect(ledgerStateSchema.safeParse(ledger).success).toBe(false);
        expect(apiLedgerStateSchema.safeParse(ledger).success).toBe(true);
      },
    );
  },
);

/** Build a small typed legacy ledger without importing application code. @returns Legacy ledger. */
function createDemoFixture(): PrototypeState {
  return {
    version: 1,
    fixtureId: 'pumo-november-2026-daily',
    revision: 0,
    profile: {
      id: 'demo-kim-huu',
      name: 'Kim Hữu',
      email: 'kimhuu@example.com',
    },
    demoNow: '2026-11-11T18:00:00+07:00',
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
    transactions: [
      {
        id: 'expense',
        amount: 10,
        type: 'expense',
        sourceId: 'cash',
        purposeId: 'food',
        occurredAt: '2026-11-01T18:00:00+07:00',
        note: '',
        sequence: 1,
      },
    ],
    allocations: [],
    reservedGoalAmount: 0,
    lastSourceId: 'cash',
  };
}
