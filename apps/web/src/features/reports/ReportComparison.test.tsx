/**
 * Purpose: Verify ReportComparison uses server `/api/v1/ledger/report` totals at the 5,000-entry cap, surfaces errors without fake 0 ₫ rows, and keeps client totals below cap.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../app/data/api-client';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import type { LedgerTransaction } from '../../app/models/index';
import {
  WorkspaceContext,
  type WorkspaceContextValue,
} from '../../app/workspace-context';

const fetchLedgerReportMock = vi.fn();

vi.mock(
  '../../app/data/api-client',
  /** Enables apiMode while preserving ApiError and clock helpers. @returns Mock api-client module. */ async () => {
    const actual = await vi.importActual<
      typeof import('../../app/data/api-client')
    >('../../app/data/api-client');
    return {
      ...actual,
      apiMode: true,
    };
  },
);

vi.mock(
  '../../app/adapters/http/ledger-api',
  /** Mocks fetchLedgerReport while preserving LEDGER_RECENT_ENTRIES_CAP. @returns Mock ledger-api module. */ async () => {
    const actual = await vi.importActual<
      typeof import('../../app/adapters/http/ledger-api')
    >('../../app/adapters/http/ledger-api');
    return {
      ...actual,
      fetchLedgerReport:
        /** Forwards report requests to mock spy. @param args Call arguments. @returns Mock report groups. */ (
          ...args: unknown[]
        ) => fetchLedgerReportMock(...args),
    };
  },
);

import { ReportComparison } from './ReportComparison';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** Builds a ledger snapshot containing the requested number of local transactions.
 * @param count Transaction count to generate.
 * @returns LedgerState for testing comparison totals.
 */
function buildLedgerWithCount(count: number) {
  const base = createPhase2Ledger();
  const filler: LedgerTransaction[] = Array.from(
    { length: count },
    /** Generates one synthetic confirmed expense entry. @param _unused Unused slot. @param idx Zero-based index. @returns LedgerTransaction item. */ (
      _unused,
      idx,
    ) => ({
      id: `tx-${idx}`,
      amount: 1_000,
      type: 'expense',
      sourceId: 'source-cash',
      purposeId: 'purpose-food',
      occurredAt: '2026-11-10T09:00:00+07:00',
      note: '',
      sequence: idx + 1,
      origin: 'manual',
      classification: 'confirmed',
      internal: false,
    }),
  );
  return {
    ...base,
    transactions: filler,
  };
}

/** Creates a minimal WorkspaceContextValue stub for component tests.
 * @param clearSession Spy invoked on 401 session invalidation.
 * @returns WorkspaceContextValue stub.
 */
function buildWorkspaceValue(
  clearSession: (rejectedToken?: string) => Promise<void>,
): WorkspaceContextValue {
  return {
    state: null,
    account: null,
    ledger: null,
    token: 'jwt-report-test',
    loading: false,
    error: '',
    errorPhase: '',
    stale: false,
    staleMessage: '',
    pendingRecovery: null,
    migrationRaw: null,
    reload: /** No-op reload stub. @returns Resolved promise. */ async () =>
      undefined,
    refreshAfterWrite:
      /** No-op refresh stub. @returns Resolved promise. */ async () =>
        undefined,
    clearSession,
    upgrade: /** No-op upgrade stub. @returns Resolved promise. */ async () =>
      undefined,
    dispatchAccount:
      /** Rejects unexpected account dispatch. @returns Never resolves. */ async () => {
        throw new Error('Unexpected');
      },
    dispatchFinance:
      /** Rejects unexpected finance dispatch. @returns Never resolves. */ async () => {
        throw new Error('Unexpected');
      },
    dispatchRecurring:
      /** No-op recurring stub. @returns Resolved promise. */ async () =>
        undefined,
    recordQuickExpense:
      /** Rejects unexpected quick expense. @returns Never resolves. */ async () => {
        throw new Error('Unexpected');
      },
    recordQuickAllocation:
      /** Rejects unexpected quick allocation. @returns Never resolves. */ async () => {
        throw new Error('Unexpected');
      },
    reset: /** No-op reset stub. @returns Resolved promise. */ async () =>
      undefined,
  };
}

/** Updates a React-controlled input element value and dispatches an input event.
 * @param input Target HTMLInputElement.
 * @param value Next string value.
 * @returns No value.
 */
function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  );
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Triggers submit on the comparison form inside the mounted container.
 * @param container Root DOM host element.
 * @param bounds Optional comparison from/to dates to fill before submitting.
 * @returns Promise settling after React effects flush.
 */
async function submitComparison(
  container: HTMLElement,
  bounds?: { from: string; to: string },
): Promise<void> {
  const form = container.querySelector('form');
  expect(form).not.toBeNull();
  if (bounds) {
    const fromInput =
      container.querySelector<HTMLInputElement>('#compare-from');
    const toInput = container.querySelector<HTMLInputElement>('#compare-to');
    expect(fromInput).not.toBeNull();
    expect(toInput).not.toBeNull();
    await act(
      /** Sets comparison date inputs before submission. @returns No value. */ () => {
        setInputValue(fromInput!, bounds.from);
        setInputValue(toInput!, bounds.to);
      },
    );
  }
  await act(
    /** Dispatches form submit and flushes promises. @returns Promise settling after microtasks. */ async () => {
      form!.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    },
  );
}

describe(
  'ReportComparison',
  /** Groups component tests for capped server comparison and fallback handling. @returns No value. */ () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(
      /** Mounts a fresh DOM container and resets spies before each test. @returns No value. */ () => {
        fetchLedgerReportMock.mockReset();
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
      },
    );

    afterEach(
      /** Unmounts the React root and cleans up DOM container after each test. @returns No value. */ () => {
        act(
          /** Unmounts rendered tree. @returns No value. */ () => {
            root.unmount();
          },
        );
        container.remove();
      },
    );

    it(
      'uses server /api/v1/ledger/report totals for current and comparison periods when client transactions hit LEDGER_RECENT_ENTRIES_CAP',
      /** Verifies server totals override truncated client totals at 5,000 rows. @returns Promise settling after assertions. */ async () => {
        const clearSession = vi.fn(
          /** Resolves clearSession spy. @returns Resolved promise. */ async () =>
            undefined,
        );
        const ledger = buildLedgerWithCount(5000);
        fetchLedgerReportMock.mockResolvedValue([
          {
            purposeWalletId: null,
            goalId: null,
            isExpense: false,
            totalVnd: 7_000_000,
          },
          {
            purposeWalletId: 'purpose-food',
            goalId: null,
            isExpense: true,
            totalVnd: 3_000_000,
          },
        ]);

        await act(
          /** Renders ReportComparison with pre-fetched server currentTotals. @returns No value. */ () => {
            root.render(
              <WorkspaceContext value={buildWorkspaceValue(clearSession)}>
                <ReportComparison
                  state={ledger}
                  from="2026-11-01"
                  to="2026-11-11"
                  currentTotals={{ income: 9_000_000, expense: 4_000_000 }}
                />
              </WorkspaceContext>,
            );
          },
        );

        await submitComparison(container, {
          from: '2026-10-01',
          to: '2026-10-31',
        });

        expect(fetchLedgerReportMock).toHaveBeenCalledTimes(1);
        expect(fetchLedgerReportMock).toHaveBeenCalledWith(
          'jwt-report-test',
          '2026-10-01',
          '2026-11-01',
        );
        const summary = container.querySelector('.phase2-summary');
        expect(summary?.textContent).toContain('9.000.000');
        expect(summary?.textContent).toContain('4.000.000');
        expect(summary?.textContent).toContain('7.000.000');
        expect(summary?.textContent).toContain('3.000.000');
      },
    );

    it(
      'shows an error instead of 0 ₫ when the comparison report request fails',
      /** Verifies network error surfaces role=alert and suppresses fake 0 ₫ comparison rows. @returns Promise settling after assertions. */ async () => {
        const clearSession = vi.fn(
          /** Resolves clearSession spy. @returns Resolved promise. */ async () =>
            undefined,
        );
        const ledger = buildLedgerWithCount(5000);
        fetchLedgerReportMock.mockRejectedValue(
          new Error('Không thể kết nối máy chủ.'),
        );

        await act(
          /** Renders capped ReportComparison. @returns No value. */ () => {
            root.render(
              <WorkspaceContext value={buildWorkspaceValue(clearSession)}>
                <ReportComparison
                  state={ledger}
                  from="2026-11-01"
                  to="2026-11-11"
                  currentTotals={{ income: 9_000_000, expense: 4_000_000 }}
                />
              </WorkspaceContext>,
            );
          },
        );

        await submitComparison(container);

        const alert = container.querySelector('[role="alert"]');
        expect(alert?.textContent).toContain('Không thể kết nối máy chủ.');
        act(
          /** Open the reference date fields. @returns Nothing. */ () =>
            container
              .querySelector<HTMLButtonElement>('.compare-tools button')!
              .click(),
        );
        act(
          /** Leave the failed request unchanged. @returns Nothing. */ () =>
            container
              .querySelector<HTMLButtonElement>(
                '.comparison-actions .text-button',
              )!
              .click(),
        );
        expect(
          container.querySelector('[role="alert"]')?.textContent,
        ).toContain('Không thể kết nối máy chủ.');
        expect(container.textContent).not.toContain('Đang tổng hợp');
        expect(fetchLedgerReportMock).toHaveBeenCalledTimes(1);
        expect(container.querySelector('.phase2-summary')).toBeNull();
      },
    );

    it(
      'fetches server totals when the snapshot flags the cap with fewer than 5,000 rows',
      /** Verifies the cap flag overrides a short local list. @returns Promise settling after assertions. */ async () => {
        const ledger = buildLedgerWithCount(10);

        ledger.hitEntryCap = true;
        fetchLedgerReportMock.mockResolvedValue([]);

        await act(
          /** Render the flagged snapshot. @returns No value. */ () => {
            root.render(
              <WorkspaceContext value={buildWorkspaceValue(vi.fn())}>
                <ReportComparison
                  state={ledger}
                  from="2026-11-01"
                  to="2026-11-11"
                />
              </WorkspaceContext>,
            );
          },
        );

        await submitComparison(container);
        expect(fetchLedgerReportMock).toHaveBeenCalledTimes(2);
      },
    );

    it(
      'keeps client-side totals below the cap',
      /** Verifies ledgers below 5,000 rows compute locally without calling fetchLedgerReport. @returns Promise settling after assertions. */ async () => {
        const clearSession = vi.fn(
          /** Resolves clearSession spy. @returns Resolved promise. */ async () =>
            undefined,
        );
        const ledger = buildLedgerWithCount(10);
        ledger.transactions.push({
          ...ledger.transactions[0]!,
          id: 'prior',
          sequence: 11,
          occurredAt: '2026-10-30T09:00:00+07:00',
          amount: 8000,
        });

        await act(
          /** Renders uncapped ReportComparison. @returns No value. */ () => {
            root.render(
              <WorkspaceContext value={buildWorkspaceValue(clearSession)}>
                <ReportComparison
                  state={ledger}
                  from="2026-11-01"
                  to="2026-11-11"
                />
              </WorkspaceContext>,
            );
          },
        );

        await submitComparison(container);

        expect(fetchLedgerReportMock).not.toHaveBeenCalled();
        const summary = container.querySelector('.phase2-summary');
        expect(summary?.textContent).toContain('10.000');
        expect(summary?.textContent).toContain('8.000');
        expect(summary?.textContent).toContain('+2.000');
        await submitComparison(container, {
          from: '2026-10-01',
          to: '2026-10-15',
        });
        expect(
          container.querySelector('.compare-empty')?.textContent,
        ).toContain('chưa có giao dịch');
        expect(container.querySelector('.compare-change')).toBeNull();
      },
    );

    it(
      'clears the session when the server comparison request returns 401',
      /** Verifies 401 triggers clearSession without leaving fake totals. @returns Promise settling after assertions. */ async () => {
        const clearSession = vi.fn(
          /** Resolves clearSession spy. @returns Resolved promise. */ async () =>
            undefined,
        );
        const ledger = buildLedgerWithCount(5000);
        fetchLedgerReportMock.mockRejectedValue(
          new ApiError(401, 'Unauthorized'),
        );

        await act(
          /** Renders capped ReportComparison for 401 check. @returns No value. */ () => {
            root.render(
              <WorkspaceContext value={buildWorkspaceValue(clearSession)}>
                <ReportComparison
                  state={ledger}
                  from="2026-11-01"
                  to="2026-11-11"
                  currentTotals={{ income: 9_000_000, expense: 4_000_000 }}
                />
              </WorkspaceContext>,
            );
          },
        );

        await submitComparison(container);
        expect(clearSession).toHaveBeenCalledTimes(1);
        expect(clearSession).toHaveBeenCalledWith('jwt-report-test');
        expect(container.querySelector('.phase2-summary')).toBeNull();
      },
    );
  },
);
