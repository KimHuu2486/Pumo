/** Purpose: Verify sandbox date, time, quota, reports, recurring and Pumi logic stay synchronized with Vietnam (UTC+7) time. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { businessNow, screenDate } from '../data/api-client';
import { createDemoFixture } from '../data/demo-fixture';
import { createPhase2Ledger } from '../data/phase2-fixture';
import { LocalPhase2Repository } from '../data/phase2-repository';
import { createTestScenario } from '../data/phase2-test-fixtures';
import { catchUpLinkedSources } from '../data/simulated-integrations';
import { createLedger } from '../models/prototype-ledger';
import {
  getLatestReportDate,
  getScenarioDate,
  startOfCalendarMonth,
  startOfCalendarWeek,
  validateRange,
} from './dates';
import { applyFinance } from './phase2-finance';
import {
  comparePumi,
  prepareReceiptDraft,
  prepareTextDraft,
} from './phase2-pumi';
import { applyRecurring, seedPlanning } from './phase2-recurring';
import {
  getLedgerReport,
  getManualUsage,
  getWalletRestoreDaysRemaining,
} from './phase2-selectors';
import { getDefaultReportRange } from './prototype-selectors';

/** Pins the system clock to an exact ISO instant for deterministic UTC+7 assertions.
 * @param iso Exact instant with timezone offset or Z suffix.
 * @returns No value.
 */
function setClock(iso: string): void {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
}

describe(
  'sandbox Vietnam UTC+7 clock synchronization',
  /** Verifies live UTC+7 clock behavior across sandbox modules. @returns No value. */ () => {
    afterEach(
      /** Restores real timers and env stubs after each test case. @returns No value. */ () => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
      },
    );

    it(
      'resolves UTC+7 date and time accurately across midnight and month rollover',
      /** Confirms UTC+7 boundary transitions match Vietnam local date. @returns No value. */ () => {
        setClock('2026-11-22T16:59:59Z');
        expect(businessNow().slice(0, 16)).toBe('2026-11-22T23:59');
        expect(screenDate('2026-11-11')).toBe('2026-11-22');
        expect(getScenarioDate()).toBe('2026-11-22');

        setClock('2026-11-22T17:00:00Z');
        expect(businessNow().slice(0, 16)).toBe('2026-11-23T00:00');
        expect(screenDate('2026-11-11')).toBe('2026-11-23');
        expect(getScenarioDate()).toBe('2026-11-23');

        setClock('2026-11-30T17:00:00Z');
        expect(businessNow().slice(0, 16)).toBe('2026-12-01T00:00');
        expect(screenDate('2026-11-11')).toBe('2026-12-01');
        expect(getScenarioDate()).toBe('2026-12-01');
      },
    );

    it(
      'records transactions on a post-11/11 date near midnight, charges that day quota, rejects future time and preserves 11/11 fixture rows',
      /** Confirms transaction validation, quota and fixture preservation after 11/11. @returns No value. */ () => {
        setClock('2026-11-22T17:51:00Z'); // 2026-11-23 00:51 +07:00
        const initial = createPhase2Ledger();
        const fixtureNov11 = initial.transactions.filter(
          /** Picks fixture rows on 2026-11-11. @param tx Ledger transaction. @returns Match flag. */ (
            tx,
          ) => tx.occurredAt.startsWith('2026-11-11'),
        );

        const saved = applyFinance(initial, {
          type: 'recordExpense',
          operationId: 'post-demo-expense',
          sourceId: 'source-cash',
          purposeId: 'purpose-food',
          amount: 45000,
          date: '2026-11-23',
          note: 'Ăn khuya',
        });

        const latest = saved.transactions.at(-1)!;
        expect(latest.occurredAt).toBe('2026-11-23T00:51:00+07:00');
        expect(latest.createdAt?.slice(0, 16)).toBe('2026-11-23T00:51');
        expect(saved.manualUsage['2026-11-23']).toBe(1);
        expect(getManualUsage(saved)).toBe(1);
        expect(saved.manualUsage['2026-11-11']).toBeUndefined();
        expect(
          saved.transactions.filter(
            /** Picks preserved fixture rows on 2026-11-11. @param tx Ledger transaction. @returns Match flag. */ (
              tx,
            ) => tx.occurredAt.startsWith('2026-11-11'),
          ),
        ).toEqual(fixtureNov11);

        expect(
          /** Rejects a time one minute in the future on the current day. @returns No value. */ () =>
            applyFinance(saved, {
              type: 'recordExpense',
              sourceId: 'source-cash',
              purposeId: 'purpose-food',
              amount: 10000,
              date: '2026-11-23',
              time: '00:52',
              note: 'Tương lai',
            }),
        ).toThrow(/Giờ giao dịch không được sau hiện tại/);

        expect(
          /** Rejects a future calendar date. @returns No value. */ () =>
            applyFinance(saved, {
              type: 'recordExpense',
              sourceId: 'source-cash',
              purposeId: 'purpose-food',
              amount: 10000,
              date: '2026-11-24',
              note: 'Ngày mai',
            }),
        ).toThrow(/Ngày giao dịch không hợp lệ/);
      },
    );

    it(
      'unlocks post-30/11 report and filter bounds and rolls budget periods using existing period rules',
      /** Confirms month rollover after 30/11 without breaking historical November data. @returns No value. */ () => {
        setClock('2026-12-05T02:15:00Z'); // 2026-12-05 09:15 +07:00
        const initial = createPhase2Ledger();

        expect(getLatestReportDate(initial)).toBe('2026-12-05');
        expect(
          /** Allows selecting ranges extending past 30/11 up to current UTC+7 day. @returns No value. */ () =>
            validateRange(
              '2026-11-01',
              '2026-12-05',
              getLatestReportDate(initial),
            ),
        ).not.toThrow();
        expect(
          /** Rejects future dates past 05/12/2026. @returns No value. */ () =>
            validateRange(
              '2026-12-01',
              '2026-12-06',
              getLatestReportDate(initial),
            ),
        ).toThrow('01/10/2026–05/12/2026');

        const today = getScenarioDate();
        expect(startOfCalendarWeek(today)).toBe('2026-11-30');
        expect(startOfCalendarMonth(today)).toBe('2026-12-01');

        const rolled = applyFinance(initial, { type: 'processDuePeriods' });
        expect(rolled.period).toMatchObject({
          id: '2026-12',
          start: '2026-12-01',
          end: '2026-12-31',
          processed: true,
        });
        expect(rolled.periods[0]).toMatchObject({
          id: '2026-11',
          closed: true,
        });
        expect(getDefaultReportRange(rolled)).toEqual({
          from: '2026-12-01',
          to: '2026-12-05',
        });

        const recorded = applyFinance(rolled, {
          type: 'recordExpense',
          sourceId: 'source-cash',
          purposeId: 'purpose-food',
          amount: 60000,
          date: '2026-12-05',
          note: 'Cà phê tháng 12',
        });
        expect(recorded.manualUsage['2026-12-05']).toBe(1);
        expect(
          getLedgerReport(recorded, { from: '2026-12-01', to: '2026-12-05' })
            .expense,
        ).toBe(60000);
        expect(
          getLedgerReport(recorded, { from: '2026-11-01', to: '2026-11-30' })
            .expense,
        ).toBe(1945000);
      },
    );

    it(
      'synchronizes Pumi drafts, daily usage quota and comparison bounds with UTC+7 date',
      /** Confirms Pumi uses live UTC+7 date across drafts, quota and range comparisons. @returns No value. */ () => {
        setClock('2026-12-05T02:15:00Z');
        const ledger = applyFinance(createPhase2Ledger(), {
          type: 'processDuePeriods',
        });

        const draftResult = prepareTextDraft(
          ledger,
          'hôm nay chi 50.000 tiền mặt ăn trưa',
        );
        expect(draftResult).toMatchObject({
          kind: 'draft',
          draft: { date: '2026-12-05', amount: 50000 },
        });

        const withUsage = applyRecurring(ledger, {
          type: 'recordPumiUsage',
          requestId: 'pumi-dec-5',
          kind: 'text',
          fingerprint: 'lunch',
        });
        expect(withUsage.pumiUsage.at(-1)?.date).toBe('2026-12-05');
        expect(
          /** Rejects usage tagged with stale 11/11 date when clock is 05/12. @returns No value. */ () =>
            applyRecurring(ledger, {
              type: 'recordPumiUsage',
              requestId: 'pumi-stale',
              kind: 'text',
              fingerprint: 'stale',
              date: '2026-11-11',
            }),
        ).toThrow();

        expect(
          comparePumi(
            ledger,
            { from: '2026-11-01', to: '2026-11-30' },
            { from: '2026-12-01', to: '2026-12-05' },
          ),
        ).toContain('Kỳ đầu');
        expect(
          /** Rejects comparison range extending beyond current UTC+7 day. @returns No value. */ () =>
            comparePumi(
              ledger,
              { from: '2026-11-01', to: '2026-11-30' },
              { from: '2026-12-01', to: '2026-12-06' },
            ),
        ).toThrow();
      },
    );

    it(
      'keeps fixture seeding deterministic while processing recurring occurrences and linked catch-up against live UTC+7 date',
      /** Confirms separation between fixture seed dates and live recurring/sync execution. @returns No value. */ () => {
        setClock('2026-12-05T02:15:00Z');
        const seeded = seedPlanning(createLedger(createDemoFixture()));
        expect(
          seeded.occurrences.map(
            /** Extracts due dates from fixture seed. @param item Occurrence. @returns Due date string. */ (
              item,
            ) => item.dueDate,
          ),
        ).toEqual(['2026-11-10', '2026-11-11', '2026-11-15']);

        const processed = applyRecurring(seeded, {
          type: 'processDueOccurrences',
        });
        expect(
          processed.occurrences.some(
            /** Finds December occurrence inside the 7-day horizon from 05/12. @param item Occurrence. @returns Match flag. */ (
              item,
            ) => item.dueDate === '2026-12-10',
          ),
        ).toBe(true);
        expect(
          processed.notifications.some(
            /** Checks notification createdOn uses current UTC+7 day. @param item Notification. @returns Match flag. */ (
              item,
            ) => item.createdOn === '2026-12-05',
          ),
        ).toBe(true);

        const rolled = applyFinance(seeded, { type: 'processDuePeriods' });
        const linked = applyFinance(rolled, {
          type: 'linkSource',
          id: 'linked-dec',
          name: 'Ngân hàng mới',
          linkedAccountId: 'bank-a',
          balance: 500000,
          sourceType: 'bank',
        });
        const caughtUp = catchUpLinkedSources(linked);
        expect(
          caughtUp.transactions.some(
            /** Checks simulated sync movement succeeded on current UTC+7 date. @param tx Transaction. @returns Match flag. */ (
              tx,
            ) =>
              tx.sourceId === 'linked-dec' &&
              tx.occurredAt.startsWith('2026-12-05'),
          ),
        ).toBe(true);
      },
    );

    it(
      'enforces live UTC+7 limits when editing transactions, seeding quota scenarios and preparing receipt drafts',
      /** Confirms edit validation, quota fixture date and receipt draft dates match UTC+7. @returns No value. */ () => {
        setClock('2026-11-22T17:51:00Z'); // 2026-11-23 00:51 +07:00
        const initial = createPhase2Ledger();
        const recorded = applyFinance(initial, {
          type: 'recordExpense',
          sourceId: 'source-cash',
          purposeId: 'purpose-food',
          amount: 30000,
          date: '2026-11-23',
          time: '00:40',
          note: 'Mua nước',
        });
        const txId = recorded.transactions.at(-1)!.id;

        expect(
          /** Rejects moving an existing transaction to a future time on the current day. @returns No value. */ () =>
            applyFinance(recorded, {
              type: 'updateTransaction',
              transactionId: txId,
              date: '2026-11-23',
              time: '00:52',
            }),
        ).toThrow(/Giờ giao dịch không được sau hiện tại/);

        const edited = applyFinance(recorded, {
          type: 'updateTransaction',
          transactionId: txId,
          date: '2026-11-23',
          time: '00:50',
        });
        expect(edited.transactions.at(-1)?.occurredAt).toBe(
          '2026-11-23T00:50:00+07:00',
        );

        setClock('2026-12-05T02:15:00Z');
        const quotaLedger = createTestScenario('quota', initial.profile);
        expect(quotaLedger.manualUsage['2026-12-05']).toBe(199);
        expect(getManualUsage(quotaLedger)).toBe(199);
        expect(prepareReceiptDraft(quotaLedger, 'meal')).toMatchObject({
          kind: 'draft',
          draft: { date: '2026-12-05' },
        });
        expect(prepareReceiptDraft(quotaLedger, 'book')).toMatchObject({
          kind: 'draft',
          draft: { date: '2026-12-04' },
        });
      },
    );

    it(
      'rolls due budget periods via existing rules when recording a new-month transaction without re-logging in',
      /** Confirms active sessions crossing into a new month roll periods cleanly while preserving historical data. @returns Promise resolved after assertions. */ async () => {
        const entries = new Map<string, string>();
        const repository = new LocalPhase2Repository({
          /** Read one stored key. @param key Storage key. @returns Raw serialized value. */
          getItem(key: string): string | null {
            return entries.get(key) ?? null;
          },
          /** Write one stored key. @param key Storage key. @param value Raw serialized value. @returns No value. */
          setItem(key: string, value: string): void {
            entries.set(key, value);
          },
          /** Remove one stored key. @param key Storage key. @returns No value. */
          removeItem(key: string): void {
            entries.delete(key);
          },
        });

        setClock('2026-11-30T16:55:00Z'); // 2026-11-30 23:55 +07:00
        await repository.load();
        const login = await repository.account({
          type: 'account.login',
          email: 'kimhuu@example.com',
          password: 'PumoDemo!2026',
          portal: 'user',
        });
        const token = login.result.session!.token;

        const planned = await repository.finance(
          {
            type: 'saveBudgetPlan',
            plan: {
              cadence: 'month',
              effectiveFrom: '2026-12-01',
              items: [
                {
                  targetId: 'purpose-food',
                  targetType: 'purpose',
                  amount: 1000000,
                  priority: 0,
                  auto: true,
                },
              ],
            },
          },
          token,
        );
        const beforeLedger = planned.ledgers['demo-kim-huu']!;
        const novTransactions = structuredClone(beforeLedger.transactions);
        const novAllocations = structuredClone(beforeLedger.allocations);
        expect(beforeLedger.period.id).toBe('2026-11');

        // Cross midnight UTC+7 into 2026-12-01 00:05 +07:00 without logging in again.
        setClock('2026-11-30T17:05:00Z');

        await expect(
          repository.finance(
            {
              type: 'recordExpense',
              sourceId: 'source-cash',
              purposeId: 'purpose-food',
              amount: 99000000,
              date: '2026-12-01',
              note: 'Vượt số dư',
            },
            token,
          ),
        ).rejects.toThrow(/Số dư nguồn tiền không đủ/);
        const afterFailed = (await repository.load()).state!.ledgers[
          'demo-kim-huu'
        ]!;
        expect(afterFailed.period.id).toBe('2026-11');
        expect(afterFailed.periods).toHaveLength(1);

        await expect(
          repository.finance(
            {
              type: 'recordExpense',
              sourceId: 'source-cash',
              purposeId: 'purpose-food',
              amount: 10000,
              date: '2026-10-15',
              note: 'Trước kỳ đầu tiên',
            },
            token,
          ),
        ).rejects.toThrow(/Ngày chưa có kỳ ngân sách/);

        const savedState = await repository.finance(
          {
            type: 'recordExpense',
            operationId: 'dec-1-no-relogin',
            sourceId: 'source-cash',
            purposeId: 'purpose-food',
            amount: 40000,
            date: '2026-12-01',
            note: 'Sáng đầu tháng 12',
          },
          token,
        );
        const ledger = savedState.ledgers['demo-kim-huu']!;
        expect(ledger.period).toMatchObject({
          id: '2026-12',
          start: '2026-12-01',
          end: '2026-12-31',
          processed: true,
        });
        expect(ledger.periods[0]).toMatchObject({
          id: '2026-11',
          closed: true,
        });
        expect(ledger.transactions.slice(0, novTransactions.length)).toEqual(
          novTransactions,
        );
        expect(ledger.allocations.slice(0, novAllocations.length)).toEqual(
          novAllocations,
        );
        const decAllocations = ledger.allocations.filter(
          /** Picks December automatic allocations. @param item Allocation row. @returns Match flag. */ (
            item,
          ) => item.periodId === '2026-12',
        );
        expect(decAllocations).toHaveLength(1);
        expect(decAllocations[0]).toMatchObject({
          purposeId: 'purpose-food',
          kind: 'auto',
          amount: 1000000,
          planned: 1000000,
          actual: 1000000,
          missing: 0,
        });
        expect(applyFinance(ledger, { type: 'processDuePeriods' })).toBe(
          ledger,
        );
        expect(ledger.transactions.at(-1)).toMatchObject({
          amount: 40000,
          occurredAt: '2026-12-01T00:05:00+07:00',
          note: 'Sáng đầu tháng 12',
        });
        expect(ledger.manualUsage['2026-12-01']).toBe(1);
        expect(ledger.manualUsage['2026-11-11']).toBeUndefined();
      },
    );

    it(
      'computes remaining restore days for archived wallets from the current UTC+7 clock rather than demoNow',
      /** Confirms newly archived wallets display 30 remaining days and count down accurately to expiry. @returns No value. */ () => {
        setClock('2026-11-22T18:25:00Z'); // 2026-11-23 01:25 +07:00
        const initial = createPhase2Ledger();
        const archived = applyFinance(initial, {
          type: 'archiveWallet',
          walletId: 'source-ewallet',
        });
        const wallet = archived.sources.find(
          /** Locates archived e-wallet source. @param item Source wallet. @returns Match flag. */ (
            item,
          ) => item.id === 'source-ewallet',
        )!;

        expect(wallet.status).toBe('archived');
        expect(getWalletRestoreDaysRemaining(archived, wallet)).toBe(30);

        setClock('2026-11-22T18:26:00Z'); // 1 minute later
        expect(getWalletRestoreDaysRemaining(archived, wallet)).toBe(30);

        setClock('2026-11-23T18:26:00Z'); // 1 day + 1 minute later
        expect(getWalletRestoreDaysRemaining(archived, wallet)).toBe(29);

        setClock('2026-12-22T18:25:00Z'); // exact expiry (30 days later)
        expect(getWalletRestoreDaysRemaining(archived, wallet)).toBe(0);
        expect(
          /** Rejects restoring once the live clock reaches expiresAt. @returns No value. */ () =>
            applyFinance(archived, {
              type: 'restoreWallet',
              walletId: 'source-ewallet',
            }),
        ).toThrow(/Ví không còn trong hạn khôi phục/);
      },
    );

    it(
      'clamps getDefaultReportRange when the device clock lags behind the active period start',
      /** Prevents month-rollover crashes when scenarioDate < period.start. @returns No value. */ () => {
        setClock('2026-12-31T16:59:55Z'); // 2026-12-31 23:59:55 +07:00
        const ledger = createPhase2Ledger();
        ledger.period = {
          id: '2027-01',
          start: '2027-01-01',
          end: '2027-01-31',
          processed: false,
        };

        const range = getDefaultReportRange(ledger);
        expect(range).toEqual({ from: '2027-01-01', to: '2027-01-01' });
        expect(
          /** Computes a report safely for the clamped single-day range. @returns Report object. */ () =>
            getLedgerReport(ledger, range),
        ).not.toThrow();
      },
    );

    it(
      'pins empty ledger initialization to the Lab fixture day on Telegram sign-in',
      /** Confirms new Sandbox accounts in Lab mode do not crash Overview with from > to. @returns Completion. */ async () => {
        vi.stubEnv('VITE_LAB_MODE', 'true');
        setClock('2026-12-31T06:00:00Z');
        const store = new Map<string, string>();
        const memoryStorage = {
          /** Reads a key from in-memory storage. @param key Storage key. @returns Stored value or null. */ getItem:
            (key: string): string | null => store.get(key) ?? null,
          /** Writes a key to in-memory storage. @param key Storage key. @param value Serialized payload. @returns No value. */ setItem:
            (key: string, value: string): void => {
              store.set(key, value);
            },
          /** Deletes a key from in-memory storage. @param key Storage key. @returns No value. */ removeItem:
            (key: string): void => {
              store.delete(key);
            },
        };
        const repository = new LocalPhase2Repository(memoryStorage, Date.now);
        await repository.load();
        const { state, result } = await repository.account({
          type: 'account.telegram',
          outcome: 'confirm',
          firstName: 'Lab',
          lastName: 'User',
        });

        const ledger = state.ledgers[result.account!.id]!;
        expect(ledger.period.start).toBe('2026-11-01');
        expect(ledger.period.end).toBe('2026-11-30');
        const range = getDefaultReportRange(ledger);
        expect(range).toEqual({ from: '2026-11-01', to: '2026-11-11' });
        expect(
          /** Computes a report safely for the Lab default range. @returns Report object. */ () =>
            getLedgerReport(ledger, range),
        ).not.toThrow();
      },
    );
  },
);
