/** Purpose: Pin the clock to 01:30 UTC+7, when the UTC calendar date is still the previous day, and keep every business-date helper on the Vietnamese date. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { businessNow } from '../../data/api-client';
import { getScenarioDate } from '../../domain/dates';
import { getDefaultReportRange } from '../../domain/prototype-selectors';
import type { LocalAccount, PrototypeState } from '../../models/index';
import { resolveOccurredAt } from './ledger-api';
import { loadAssembledLedger } from './workspace-assembler';

/** 2026-11-24 01:30 UTC+7, still 2026-11-23 in UTC. */
const EARLY_MORNING_UTC = '2026-11-23T18:30:00Z';
/** 2026-12-01 01:30 UTC+7, still 2026-11-30 in UTC. */
const MONTH_ROLLOVER_UTC = '2026-11-30T18:30:00Z';

const ACCOUNT: LocalAccount = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'clock@example.com',
  name: 'Clock',
  role: 'user',
  status: 'active',
  password: null,
  google: false,
  sessionGeneration: 0,
  currency: 'VND',
  locale: 'vi',
};

/** Pins the system clock to an exact instant.
 * @param iso Exact instant with a Z suffix or an offset.
 * @returns No value.
 */
function setClock(iso: string): void {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
}

/** Stubs the backend so every list endpoint is empty.
 * @returns No value.
 */
function stubEmptyBackend(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      /** Answers every request with an empty list or object. @param input Requested URL. @returns Promise of a JSON response. */ async (
        input: RequestInfo | URL,
      ) => {
        const body = String(input).includes('/budget-plan') ? {} : [];
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    ),
  );
}

describe(
  'business date helpers at 01:30 UTC+7 (UTC date is the previous day)',
  /** Groups early-morning boundary tests. @returns No value. */ () => {
    afterEach(
      /** Restores real timers and globals after each case. @returns No value. */ () => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      },
    );

    it(
      'businessNow and getScenarioDate report the Vietnamese date, never the previous UTC day',
      /** Verifies the shared clock helpers. @returns No value. */ () => {
        setClock(EARLY_MORNING_UTC);
        expect(new Date().toISOString().slice(0, 10)).toBe('2026-11-23');
        expect(businessNow()).toBe('2026-11-24T01:30:00.000+07:00');
        expect(getScenarioDate()).toBe('2026-11-24');
      },
    );

    it(
      'resolveOccurredAt stamps today with the current local time and past days at noon',
      /** Verifies the default transaction timestamp. @returns No value. */ () => {
        setClock(EARLY_MORNING_UTC);
        expect(resolveOccurredAt('2026-11-24')).toBe(
          '2026-11-24T01:30:00+07:00',
        );
        expect(resolveOccurredAt('2026-11-23')).toBe(
          '2026-11-23T12:00:00+07:00',
        );
        expect(resolveOccurredAt('2026-11-24', '08:15')).toBe(
          '2026-11-24T08:15:00+07:00',
        );
      },
    );

    it(
      'getDefaultReportRange ends on the Vietnamese date inside the open period',
      /** Verifies the default report window. @returns No value. */ () => {
        const state = {
          period: { start: '2026-11-01', end: '2026-11-30' },
        } as unknown as PrototypeState;

        setClock(EARLY_MORNING_UTC);
        expect(getDefaultReportRange(state)).toEqual({
          from: '2026-11-01',
          to: '2026-11-24',
        });

        setClock(MONTH_ROLLOVER_UTC);
        expect(getScenarioDate()).toBe('2026-12-01');
        expect(getDefaultReportRange(state)).toEqual({
          from: '2026-11-01',
          to: '2026-11-30',
        });
      },
    );

    it(
      'loadAssembledLedger anchors the ledger and its period on the Vietnamese date',
      /** Verifies the assembled snapshot clock. @returns No value. */ async () => {
        stubEmptyBackend();

        setClock(EARLY_MORNING_UTC);
        const sameMonth = await loadAssembledLedger('token', ACCOUNT);
        expect(sameMonth.demoNow.slice(0, 10)).toBe('2026-11-24');
        expect(sameMonth.period.start).toBe('2026-11-01');
        expect(sameMonth.period.end).toBe('2026-11-30');

        setClock(MONTH_ROLLOVER_UTC);
        const nextMonth = await loadAssembledLedger('token', ACCOUNT);
        expect(nextMonth.demoNow.slice(0, 10)).toBe('2026-12-01');
        expect(nextMonth.period.start).toBe('2026-12-01');
        expect(nextMonth.period.end).toBe('2026-12-31');
      },
    );
  },
);
