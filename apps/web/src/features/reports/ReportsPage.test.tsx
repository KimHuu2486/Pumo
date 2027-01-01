/**
 * Purpose: Verify ReportsPage prevents rendering stale KPI/donut totals across date range switches and getLedgerBudget reads server BudgetSummary in API mode.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSpendingGroupDto } from '../../app/adapters/http/ledger-api';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import type { LedgerState, LedgerTransaction } from '../../app/models/index';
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
  /** Redirects fetchLedgerReport to a controllable spy. @returns Mock ledger-api module. */ async () => {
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

import { getLedgerBudget } from '../../app/domain/phase2-selectors';
import { OverviewPage } from '../overview/OverviewPage';
import { ReportsPage } from './ReportsPage';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** Builds a ledger snapshot that hits the 5,000-entry pagination cap.
 * @returns Capped LedgerState fixture.
 */
function buildCappedLedger(): LedgerState {
  const base = createPhase2Ledger();
  const filler: LedgerTransaction[] = Array.from(
    { length: 5000 },
    /** Builds one filler transaction. @param _unused Unused slot. @param idx Entry index. @returns Ledger transaction. */ (
      _unused,
      idx,
    ) => ({
      id: `cap-${idx}`,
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
    hitEntryCap: true,
    transactions: filler,
  };
}

/** Creates a minimal WorkspaceContextValue stub for ReportsPage tests.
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
    token: 'jwt-reports-page',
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

describe(
  'ReportsPage and API getLedgerBudget (B2)',
  /** Groups tests for B2 report range race safety and API budget summary selection. @returns No value. */ () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(
      /** Creates an isolated DOM mount container before each test. @returns No value. */ () => {
        vi.clearAllMocks();
        document.documentElement.dataset.reducedMotion = 'true';
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
      },
    );

    afterEach(
      /** Unmounts React root and cleans up DOM container after each test. @returns No value. */ () => {
        act(
          /** Unmounts rendered ReportsPage tree. @returns No value. */ () => {
            root.unmount();
          },
        );
        container.remove();
        delete document.documentElement.dataset.reducedMotion;
      },
    );

    it(
      'keeps daily totals when grouping by week or month and links to source wallets',
      /** Verify mode changes on the November fixture. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        act(
          /** Mount the report. @returns Nothing. */ () => {
            root.render(
              <ReportsPage
                state={ledger}
                query={new URLSearchParams('from=2026-11-01&to=2026-11-11')}
                phase2
              />,
            );
          },
        );
        const modes = container.querySelectorAll<HTMLButtonElement>(
          '.report-flow-head button',
        );
        act(
          /** Group by calendar week. @returns Nothing. */ () =>
            modes[1]!.click(),
        );
        expect(
          container.querySelectorAll('.interval-plot button'),
        ).toHaveLength(3);
        act(/** Group by month. @returns Nothing. */ () => modes[2]!.click());
        expect(
          container.querySelectorAll('.interval-plot button'),
        ).toHaveLength(1);
        expect(
          container.querySelector('.interval-readout')?.textContent,
        ).toContain('1.945.000');
        act(
          /** Switch to source wallets. @returns Nothing. */ () =>
            container
              .querySelector<HTMLButtonElement>(
                '.report-sources button:last-child',
              )!
              .click(),
        );
        expect(
          container.querySelector('[data-slice-kind="source"]')?.textContent,
        ).toContain('1.330.000');
        expect(
          container.querySelector('#compare-to')?.getAttribute('value'),
        ).toBe('2026-10-31');
      },
    );

    it(
      'suppresses partial figures until a failed aggregate succeeds on retry',
      /** Exercise network recovery. @returns Settled UI assertions. */ async () => {
        const ledger = buildCappedLedger();
        fetchLedgerReportMock
          .mockRejectedValueOnce(new Error('offline'))
          .mockResolvedValueOnce([
            {
              isExpense: true,
              totalVnd: 9876000,
              purposeWalletId: 'purpose-food',
              goalId: null,
            },
          ]);
        await act(
          /** Mount the capped report. @returns React updates. */ async () => {
            root.render(
              <WorkspaceContext value={buildWorkspaceValue(vi.fn())}>
                <ReportsPage
                  state={ledger}
                  query={new URLSearchParams('from=2026-11-01&to=2026-11-11')}
                  phase2
                />
              </WorkspaceContext>,
            );
          },
        );
        expect(
          container.querySelector(
            '.report-summary,.report-insights,.phase2-comparison',
          ),
        ).toBeNull();
        await act(
          /** Retry the failed request. @returns React updates. */ async () => {
            container
              .querySelector<HTMLButtonElement>('[role=alert] button')!
              .click();
          },
        );
        expect(
          container.querySelector('.report-summary')?.textContent,
        ).toContain('9.876.000');
      },
    );
    it(
      'replaces both charts on range changes',
      /** Exercise sibling chart reconciliation. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        for (const end of ['11', '09', '08']) {
          act(
            /** Render next dates. @returns Nothing. */ () =>
              root.render(
                <ReportsPage
                  state={ledger}
                  query={
                    new URLSearchParams('from=2026-11-01&to=2026-11-' + end)
                  }
                  phase2
                />,
              ),
          );
          expect(container.querySelectorAll('.cashflow-panel')).toHaveLength(1);
          expect(container.querySelectorAll('.composition-card')).toHaveLength(
            1,
          );
          expect(
            container.querySelectorAll('.interval-plot button'),
          ).toHaveLength(Number(end));
        }
      },
    );
    it(
      'R2-WEB-04 bounds chart rows across a century-long report',
      /** Verifies a wide chart does not mount thousands of hidden rows. @returns No value. */ () => {
        const ledger = createPhase2Ledger();
        act(
          /** Renders a report with a wide date range. @returns No value. */ () => {
            root.render(
              <ReportsPage
                state={ledger}
                query={new URLSearchParams('from=1900-01-01&to=2026-11-23')}
                phase2
              />,
            );
          },
        );
        const details =
          container.querySelector<HTMLDetailsElement>('.cashflow-data')!;
        expect(details.querySelectorAll('tbody tr')).toHaveLength(0);
        act(
          /** Expands the numerical chart data. @returns No value. */ () => {
            details.open = true;
            details.dispatchEvent(new Event('toggle'));
          },
        );
        expect(details.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
        expect(details.querySelectorAll('tbody tr').length).toBeLessThan(370);
      },
    );

    it(
      'R2-WEB-04 requests full Overview totals for a capped snapshot',
      /** Verifies Overview uses Ledger report totals for its selected range. @returns Promise settling after assertions. */ async () => {
        fetchLedgerReportMock.mockResolvedValue([
          {
            isExpense: false,
            totalVnd: 12_345_000,
            purposeWalletId: null,
            goalId: null,
          },
        ]);
        const workspace = buildWorkspaceValue(vi.fn());
        await act(
          /** Renders Overview with an API session and a truncated ledger. @returns Promise settling after render. */ async () => {
            root.render(
              <WorkspaceContext.Provider value={workspace}>
                <OverviewPage
                  state={buildCappedLedger()}
                  query={new URLSearchParams('from=2026-11-01&to=2026-11-23')}
                  onAllocate={vi.fn()}
                  onExpense={vi.fn()}
                />
              </WorkspaceContext.Provider>,
            );
          },
        );
        expect(fetchLedgerReportMock).toHaveBeenCalledWith(
          'jwt-reports-page',
          '2026-11-01',
          '2026-11-24',
        );
        expect(container.textContent).toContain('12.345.000');
      },
    );

    it(
      'does not render previous-range KPI or donut totals while a newly selected date range is still loading',
      /** Verifies B2: switching from/to hides stale serverGroups and ignores late responses from the previous range. @returns Promise settling after assertions. */ async () => {
        const ledger = buildCappedLedger();
        const clearSession = vi.fn(
          /** Resolves clearSession spy. @returns Resolved promise. */ async () =>
            undefined,
        );

        let resolveRange2!: (groups: ApiSpendingGroupDto[]) => void;
        fetchLedgerReportMock
          .mockResolvedValueOnce([
            {
              purposeWalletId: null,
              goalId: null,
              isExpense: false,
              totalVnd: 9_876_000,
            },
            {
              purposeWalletId: 'purpose-food',
              goalId: null,
              isExpense: true,
              totalVnd: 4_321_000,
            },
          ])
          .mockImplementationOnce(
            /** Returns a deferred promise for the second date range. @returns Pending report groups promise. */ () =>
              new Promise<ApiSpendingGroupDto[]>(
                /** Captures resolver for the second date range. @param resolve Promise resolver. @returns No value. */ (
                  resolve,
                ) => {
                  resolveRange2 = resolve;
                },
              ),
          );

        await act(
          /** Renders initial date range and waits for its server totals to resolve. @returns Promise settling after render. */ async () => {
            root.render(
              <WorkspaceContext value={buildWorkspaceValue(clearSession)}>
                <ReportsPage
                  state={ledger}
                  query={new URLSearchParams('from=2026-11-01&to=2026-11-11')}
                  phase2
                />
              </WorkspaceContext>,
            );
            await Promise.resolve();
            await Promise.resolve();
          },
        );

        expect(container.textContent).toContain('9.876.000');
        expect(container.textContent).toContain('4.321.000');

        // Switch to a second date range while its server request is still pending.
        await act(
          /** Re-renders ReportsPage with a new date range while request 2 is still in flight. @returns Promise settling after render. */ async () => {
            root.render(
              <WorkspaceContext value={buildWorkspaceValue(clearSession)}>
                <ReportsPage
                  state={ledger}
                  query={new URLSearchParams('from=2026-11-05&to=2026-11-10')}
                  phase2
                />
              </WorkspaceContext>,
            );
            await Promise.resolve();
          },
        );

        expect(container.textContent).toContain('Đang tải báo cáo');
        expect(container.textContent).not.toContain('9.876.000');
        expect(container.textContent).not.toContain('4.321.000');
        expect(container.querySelector('.report-charts')).toBeNull();

        // Resolve the second range request and confirm new KPI/donut totals render.
        await act(
          /** Resolves the pending second-range request and flushes React updates. @returns Promise settling after render. */ async () => {
            resolveRange2([
              {
                purposeWalletId: null,
                goalId: null,
                isExpense: false,
                totalVnd: 1_234_000,
              },
              {
                purposeWalletId: 'purpose-food',
                goalId: null,
                isExpense: true,
                totalVnd: 654_000,
              },
            ]);
            await Promise.resolve();
            await Promise.resolve();
          },
        );

        expect(container.textContent).toContain('1.234.000');
        expect(container.textContent).toContain('654.000');
        expect(container.textContent).not.toContain('9.876.000');
      },
    );

    it(
      'adds truncatedSpentVnd from server periodBundles in API mode for closed periods and capped ledgers',
      /** Verifies B2/Item 3 getLedgerBudget adds truncatedSpentVnd to loaded spending when apiMode is enabled and period is closed or hitEntryCap is true. @returns No value. */ () => {
        const base = createPhase2Ledger();
        const baseFoodSpent = getLedgerBudget(base, 'purpose-food').spent;
        const closedState: LedgerState = {
          ...base,
          hitEntryCap: false,
          periods: [
            ...base.periods,
            {
              id: 'period-closed',
              start: '2026-10-01',
              end: '2026-10-31',
              processed: true,
              closed: true,
            },
          ],
          allocations: [
            ...base.allocations,
            {
              id: 'alloc-closed',
              purposeId: 'purpose-food',
              amount: 2_000_000,
              kind: 'initial',
              periodId: 'period-closed',
              createdAt: '2026-10-01T00:00:00+07:00',
            },
          ],
          periodBundles: [
            {
              periodId: 'period-closed',
              lines: [
                {
                  purposeId: 'purpose-food',
                  allocatedVnd: 2_000_000,
                  spentVnd: 1_750_000,
                  remainingVnd: 250_000,
                  truncatedSpentVnd: 1_750_000,
                },
              ],
            },
          ],
        };

        const closedBudget = getLedgerBudget(
          closedState,
          'purpose-food',
          'period-closed',
        );
        expect(closedBudget.spent).toBe(1_750_000);
        expect(closedBudget.remaining).toBe(250_000);

        const truncatedOpenSpent = 1_900_000 - baseFoodSpent;
        const cappedOpenState: LedgerState = {
          ...base,
          hitEntryCap: true,
          periodBundles: [
            {
              periodId: base.period.id,
              lines: [
                {
                  purposeId: 'purpose-food',
                  allocatedVnd: 2_000_000,
                  spentVnd: 1_900_000,
                  remainingVnd: 100_000,
                  truncatedSpentVnd: truncatedOpenSpent,
                },
              ],
            },
          ],
        };
        expect(getLedgerBudget(cappedOpenState, 'purpose-food').spent).toBe(
          1_900_000,
        );
      },
    );

    it(
      'defaults the report range to the Vietnamese date at 01:30 UTC+7 while the UTC date is still the previous day',
      /** Verifies the default period end follows the business date, so the server report covers 2026-11-24 and not only 2026-11-23. @returns Promise settling after assertions. */ async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-11-23T18:30:00Z'));
        try {
          fetchLedgerReportMock.mockResolvedValue([]);
          const ledger = buildCappedLedger();
          const clearSession = vi.fn(
            /** Resolves clearSession spy. @returns Resolved promise. */ async () =>
              undefined,
          );

          await act(
            /** Renders the page without a query so it uses its default range. @returns Promise settling after render. */ async () => {
              root.render(
                <WorkspaceContext value={buildWorkspaceValue(clearSession)}>
                  <ReportsPage
                    state={ledger}
                    query={new URLSearchParams('')}
                    phase2
                  />
                </WorkspaceContext>,
              );
              await Promise.resolve();
              await Promise.resolve();
            },
          );

          expect(fetchLedgerReportMock).toHaveBeenCalledWith(
            'jwt-reports-page',
            ledger.period.start,
            '2026-11-25',
          );
        } finally {
          vi.useRealTimers();
        }
      },
    );
  },
);
