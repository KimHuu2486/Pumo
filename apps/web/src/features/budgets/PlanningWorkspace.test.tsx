/** Purpose: Verify plan preservation, bounded VND edits, first-period defaults and processing badges.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  WorkspaceContext,
  type WorkspaceContextValue,
} from '../../app/workspace-context';
import { PlanningWorkspace } from './PlanningWorkspace';

const mockApi = vi.hoisted(
  /** Initializes mutable apiMode flag and fetchBudgetSummary spy for PlanningWorkspace tests. @returns Mutable test config. */ () => ({
    apiMode: true,
    fetchBudgetSummary: vi.fn(),
  }),
);

vi.mock(
  '../../app/data/api-client',
  /** Enables toggling API and Sandbox behavior for plan forms. @returns API module with controllable apiMode. */ async () => ({
    ...(await vi.importActual<typeof import('../../app/data/api-client')>(
      '../../app/data/api-client',
    )),
    get apiMode(): boolean {
      return mockApi.apiMode;
    },
  }),
);

vi.mock(
  '../../app/adapters/http/planning-api',
  /** Redirects fetchBudgetSummary to a controllable spy while keeping pure helpers real. @returns Planning API module with spied fetchBudgetSummary. */ async () => ({
    ...(await vi.importActual<
      typeof import('../../app/adapters/http/planning-api')
    >('../../app/adapters/http/planning-api')),
    fetchBudgetSummary:
      /** Forwards period summary requests to test spy. @param args Call arguments. @returns Mock summary promise. */ (
        ...args: unknown[]
      ) => mockApi.fetchBudgetSummary(...args),
  }),
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe(
  'PlanningWorkspace plan editing',
  /** Groups R2-WEB-03 and R2-WEB-09 (#136) regressions. @returns No value. */ () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(
      /** Creates a fresh React host. @returns No value. */ () => {
        mockApi.apiMode = true;
        mockApi.fetchBudgetSummary.mockReset();
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
      },
    );
    afterEach(
      /** Releases the rendered form. @returns No value. */ () => {
        act(/** Unmounts React. @returns No value. */ () => root.unmount());
        host.remove();
        vi.restoreAllMocks();
      },
    );

    it(
      'keeps period net independent of filters and counts both sides of a transfer once',
      /** Check signed totals and history labels. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        const first = ledger.allocations[0]!;
        ledger.allocations = [
          { ...first, kind: 'initial', amount: 500000 },
          { ...first, id: 'out', kind: 'transfer', amount: -100000 },
          {
            ...first,
            id: 'in',
            purposeId: 'other',
            kind: 'transfer',
            amount: 100000,
          },
          { ...first, id: 'return', kind: 'reclaim', amount: -50000 },
          { ...first, id: 'other-period', periodId: 'other', amount: 1000000 },
        ];
        act(
          /** Show the history tab. @returns Nothing. */ () =>
            root.render(
              <PlanningWorkspace
                ledger={ledger}
                dispatch={vi.fn()}
                section="history"
              />,
            ),
        );
        const total = host.querySelector('.allocation-total')!;
        expect(total.textContent).toContain('450.000');
        const filter = host.querySelector<HTMLSelectElement>(
          'select[aria-label="Loại thao tác"]',
        )!;
        act(
          /** Restrict results to transfer entries. @returns Nothing. */ () => {
            filter.value = 'transfer';
            filter.dispatchEvent(new Event('change', { bubbles: true }));
          },
        );
        expect(
          host.querySelectorAll('.allocation-record summary time'),
        ).toHaveLength(2);
        expect(
          host.querySelector('.allocation-history')?.textContent,
        ).toContain('Chuyển đi');
        expect(
          host.querySelector('.allocation-history')?.textContent,
        ).toContain('Chuyển đến');
        expect(total.textContent).toContain('450.000');
      },
    );
    it(
      'shows spending before expansion and hides the spend action for an empty goal',
      /** Check visible goal totals and grouping. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        const goal = ledger.goals[0]!;
        ledger.goals = [
          { ...goal, held: 0, used: 150000 },
          {
            ...goal,
            id: 'finished',
            status: 'completed',
            held: 0,
            used: 250000,
          },
        ];
        act(
          /** Display goal rows. @returns Nothing. */ () =>
            root.render(
              <PlanningWorkspace
                ledger={ledger}
                dispatch={vi.fn()}
                section="goals"
              />,
            ),
        );
        expect(
          host.querySelector('.goal-disclosure summary .goal-spent')
            ?.textContent,
        ).toContain('150.000');
        expect(host.querySelector('.savings-totals')?.textContent).toContain(
          '400.000',
        );
        expect(host.querySelectorAll('.savings-group')).toHaveLength(2);
        expect(host.textContent).not.toContain('Ghi khoản chi');
      },
    );
    it(
      'shows just one create button inside the empty goals panel',
      /** Check the empty goals workspace. @returns No value. */ () => {
        mockApi.apiMode = false;
        const ledger = createPhase2Ledger();
        ledger.goals = [];
        act(
          /** Render the empty goals tab. @returns No value. */ () => {
            root.render(
              <PlanningWorkspace
                section="goals"
                ledger={ledger}
                dispatch={vi.fn()}
              />,
            );
          },
        );
        const buttons = [...host.querySelectorAll('button')].filter(
          /** Identify creation actions. @param button Button element. @returns Match flag. */ (
            button,
          ) => button.textContent?.includes('Tạo mục tiêu'),
        );
        expect(buttons).toHaveLength(1);
        expect(buttons[0]?.closest('.phase2-empty')).toBeTruthy();
      },
    );

    /** Opens the automatic-plan form through its menu. @returns No value. */
    function openPlan(): void {
      const menu = [...host.querySelectorAll('button')].find(
        /** Finds the period menu. @param button Candidate button. @returns Whether its label matches. */ (
          button,
        ) => button.textContent?.includes('Thao tác kỳ'),
      )!;
      act(/** Opens the menu. @returns No value. */ () => menu.click());
      const setup = [...host.querySelectorAll('button')].find(
        /** Finds plan configuration. @param button Candidate button. @returns Whether its label matches. */ (
          button,
        ) => button.textContent?.includes('Kế hoạch tự động'),
      )!;
      act(
        /** Opens plan configuration. @returns No value. */ () => setup.click(),
      );
    }

    it(
      'retains suspended rules as read-only and saves only finite whole VND within bounds',
      /** Verifies saved rules survive edits, suspended additions stay excluded and all numeric boundaries reach dispatch safely. @returns Promise settling after assertions. */ async () => {
        const ledger = createPhase2Ledger();
        ledger.goals = [];
        ledger.purposes = [
          {
            ...ledger.purposes[0]!,
            id: 'active',
            name: 'Active',
            active: true,
          },
          {
            ...ledger.purposes[0]!,
            id: 'paused',
            name: 'Paused',
            active: false,
          },
          {
            ...ledger.purposes[0]!,
            id: 'unused',
            name: 'Unused',
            active: false,
          },
        ];
        const saved = {
          targetId: 'paused',
          targetType: 'purpose' as const,
          amount: 321,
          auto: true,
          priority: 0,
        };
        ledger.budgetPlan = {
          effectiveFrom: '2026-12-01',
          cadence: 'month',
          items: [
            saved,
            {
              targetId: 'active',
              targetType: 'purpose',
              amount: 10,
              auto: true,
              priority: 1,
            },
          ],
        };
        const dispatch = vi
          .fn<(command: FinanceCommand) => Promise<void>>()
          .mockResolvedValue(undefined);
        act(
          /** Renders the plan workspace. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace ledger={ledger} dispatch={dispatch} />,
            ),
        );
        openPlan();
        const fields = [
          ...host.querySelectorAll<HTMLFieldSetElement>('.phase2-plan-row'),
        ];
        expect(fields).toHaveLength(2);
        expect(fields[0]?.disabled).toBe(true);
        expect(fields[0]?.textContent).toContain(
          'Đang tạm ngưng – bỏ qua khi cấp tự động',
        );
        expect(fields[1]?.disabled).toBe(false);

        const input = fields[1]!.querySelector<HTMLInputElement>(
          'input[name="amount"]',
        )!;
        for (const [raw, expected] of [
          ['12.6', 13],
          ['-3', 0],
          ['10000000000000000', 1_000_000_000_000_000],
          ['Infinity', 0],
          ['NaN', 0],
        ] as const) {
          act(
            /** Simulates raw input including nonfinite values from a browser text fallback. @returns No value. */ () => {
              input.type = 'text';
              Object.getOwnPropertyDescriptor(
                HTMLInputElement.prototype,
                'value',
              )!.set!.call(input, raw);
              input.dispatchEvent(new Event('input', { bubbles: true }));
            },
          );
          expect(input.value).toBe(String(expected));
        }
        await act(
          /** Submits the form. @returns Promise settling after dispatch. */ async () => {
            host
              .querySelector('form')!
              .dispatchEvent(
                new Event('submit', { bubbles: true, cancelable: true }),
              );
          },
        );
        expect(dispatch).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'saveBudgetPlan',
            plan: expect.objectContaining({
              items: [
                saved,
                expect.objectContaining({ targetId: 'active', amount: 0 }),
              ],
            }),
          }),
        );
      },
    );

    it(
      'only shows pending processing for an effective automatic allocation',
      /** Exercise inactive, future and applicable plans. @returns No value. */ () => {
        mockApi.apiMode = false;
        const ledger = createPhase2Ledger();
        ledger.period = { ...ledger.period, processed: false, closed: false };
        ledger.periods = [ledger.period];
        const wallet = ledger.purposes.find(
          /** Select a spending wallet. @param item Wallet. @returns Match. */ (
            item,
          ) => item.active && item.kind === 'expense',
        )!;
        for (const [auto, effectiveFrom, show] of [
          [false, ledger.period.start, false],
          [true, '2099-01-01', false],
          [true, ledger.period.start, true],
        ] as const) {
          const budgetPlan = {
            effectiveFrom,
            cadence: 'month' as const,
            items: [
              {
                targetType: 'purpose' as const,
                targetId: wallet.id,
                auto,
                amount: 50000,
                priority: 0,
              },
            ],
          };
          act(
            /** Show this plan. @returns Nothing. */ () => {
              root.render(
                <PlanningWorkspace
                  ledger={{ ...ledger, budgetPlan }}
                  dispatch={vi.fn()}
                />,
              );
            },
          );
          expect(host.textContent?.includes('Chờ xử lý đầu kỳ')).toBe(show);
        }
      },
    );

    it(
      'keeps the current automatic plan while the next plan is scheduled',
      /** Verify a future version does not shadow the current one. @returns Nothing. */ () => {
        mockApi.apiMode = false;
        const ledger = createPhase2Ledger();
        ledger.period = { ...ledger.period, processed: false, closed: false };
        ledger.periods = [ledger.period];
        const wallet = ledger.purposes.find(
          /** Select a spending wallet. @param item Wallet. @returns Match. */ (
            item,
          ) => item.active && item.kind === 'expense',
        )!;
        ledger.currentBudgetPlan = {
          effectiveFrom: ledger.period.start,
          cadence: 'month',
          items: [
            {
              targetType: 'purpose',
              targetId: wallet.id,
              auto: true,
              amount: 50000,
              priority: 0,
            },
          ],
        };
        ledger.budgetPlan = {
          effectiveFrom: '2099-01-01',
          cadence: 'month',
          items: [],
        };
        act(
          /** Display the current period. @returns Nothing. */ () => {
            root.render(
              <PlanningWorkspace ledger={ledger} dispatch={vi.fn()} />,
            );
          },
        );
        expect(host.textContent).toContain('Chờ xử lý đầu kỳ');
      },
    );

    it(
      'clamps first API-mode plan date to today with min bound, keeps Sandbox period start, and shows grant badge only with processed true',
      /** Verifies R2-WEB-03b and R2-WEB-09 (#136) date clamping and processing badges. @returns No value. */ () => {
        vi.spyOn(Date, 'now').mockReturnValue(
          Date.parse('2026-11-23T10:00:00+07:00'),
        );
        const ledger = createPhase2Ledger();
        ledger.budgetPlan = undefined;
        ledger.demoNow = '2026-11-23T10:00:00+07:00';
        ledger.period = {
          id: 'first',
          start: '2026-11-01',
          end: '2026-11-30',
          processed: false,
          closed: false,
        };
        ledger.periods = [ledger.period];
        const dispatch = vi.fn().mockResolvedValue(undefined);
        act(
          /** Renders a manual period in API mode. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace ledger={ledger} dispatch={dispatch} />,
            ),
        );
        expect(host.textContent).not.toContain('Chờ xử lý đầu kỳ');
        expect(host.textContent).not.toContain('Đã cấp đầu kỳ');
        openPlan();
        const apiDateInput = host.querySelector<HTMLInputElement>('#plan-date');
        expect(apiDateInput?.value).toBe('2026-11-23');
        expect(apiDateInput?.min).toBe('2026-11-23');

        // Sandbox keeps ledger.period.start and does not clamp with min.
        mockApi.apiMode = false;
        act(
          /** Renders the same unpersisted first period in Sandbox mode. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace
                key="sandbox-first"
                ledger={ledger}
                dispatch={dispatch}
              />,
            ),
        );
        openPlan();
        const sandboxDateInput =
          host.querySelector<HTMLInputElement>('#plan-date');
        expect(sandboxDateInput?.value).toBe('2026-11-01');
        expect(sandboxDateInput?.getAttribute('min')).toBeNull();

        // R2-WEB-09 (#136): a real manual period already occupies this date range.
        mockApi.apiMode = true;
        ledger.period = { ...ledger.period, persisted: true };
        ledger.periods = [ledger.period];
        act(
          /** Renders a saved manual period with no grants. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace
                key="persisted"
                ledger={ledger}
                dispatch={dispatch}
              />,
            ),
        );
        openPlan();
        expect(host.querySelector<HTMLInputElement>('#plan-date')?.value).toBe(
          '2026-12-01',
        );
        ledger.period = { ...ledger.period, processed: true };
        ledger.periods = [ledger.period];
        act(
          /** Renders evidence of automatic processing. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace ledger={ledger} dispatch={dispatch} />,
            ),
        );
        expect(host.textContent).not.toContain('Đã cấp đầu kỳ');
        ledger.allocations.push({
          id: 'auto-example',
          periodId: ledger.period.id,
          purposeId: 'purpose-food',
          amount: 50000,
          kind: 'auto',
          createdAt: ledger.demoNow,
        });
        act(
          /** Refresh after a positive automatic grant. @returns Nothing. */ () =>
            root.render(
              <PlanningWorkspace ledger={ledger} dispatch={dispatch} />,
            ),
        );
        expect(host.textContent).toContain('Đã cấp đầu kỳ');
      },
    );

    it(
      'allows saving a plan with a retained suspended purpose in Sandbox mode without preview error',
      /** Verifies R2-WEB-03a (#136) Sandbox preview and submit succeed when an existing plan rule belongs to a paused purpose. @returns Promise settling after assertions. */ async () => {
        mockApi.apiMode = false;
        const base = createPhase2Ledger();
        const expensePurposes = base.purposes.filter(
          /** Selects active expense purposes from the fixture. @param purpose Purpose wallet. @returns Whether selectable. */ (
            purpose,
          ) => purpose.kind === 'expense' && purpose.active,
        );
        const pausedPurpose = expensePurposes[0]!;
        const activePurpose = expensePurposes[1]!;
        let ledger = applyFinance(base, {
          type: 'saveBudgetPlan',
          plan: {
            effectiveFrom: '2026-12-01',
            cadence: 'month',
            items: [
              {
                targetId: pausedPurpose.id,
                targetType: 'purpose',
                amount: 300_000,
                auto: true,
                priority: 0,
              },
              {
                targetId: activePurpose.id,
                targetType: 'purpose',
                amount: 500_000,
                auto: true,
                priority: 1,
              },
            ],
          },
        });
        ledger = applyFinance(ledger, {
          type: 'updatePurpose',
          purposeId: pausedPurpose.id,
          active: false,
        });
        const dispatch = vi.fn(
          /** Applies the Sandbox finance command through the domain engine. @param command Dispatched command. @returns Resolved promise after domain validation. */ async (
            command: FinanceCommand,
          ) => {
            applyFinance(ledger, command);
          },
        );
        act(
          /** Renders PlanningWorkspace in Sandbox mode. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace ledger={ledger} dispatch={dispatch} />,
            ),
        );
        openPlan();
        expect(host.textContent).not.toContain('Mục đích không phù hợp');
        expect(host.textContent).not.toContain(
          'Dữ liệu tài chính không hợp lệ',
        );
        await act(
          /** Submits the Sandbox plan form. @returns Promise settling after dispatch. */ async () => {
            host
              .querySelector('form')!
              .dispatchEvent(
                new Event('submit', { bubbles: true, cancelable: true }),
              );
          },
        );
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(host.textContent).toContain('Đã cập nhật kế hoạch tài chính.');
      },
    );

    it(
      'fetches only the viewed historical period BudgetSummary when hitEntryCap is true and viewedPeriod.start <= oldestLoadedDate',
      /** Verifies on-demand single-period BudgetSummary fetch in PlanningWorkspace when switching to an older period under hitEntryCap. @returns Promise settling after assertions. */ async () => {
        const base = createPhase2Ledger();
        const currentPeriod = {
          id: 'p-current',
          start: '2026-11-21',
          end: '2026-11-30',
          processed: true,
          persisted: true,
          closed: false,
        };
        const historicalPeriod = {
          id: 'p-oct',
          start: '2026-10-01',
          end: '2026-10-31',
          processed: true,
          persisted: true,
          closed: true,
        };
        const ledger = {
          ...base,
          hitEntryCap: true,
          oldestLoadedDate: '2026-11-20',
          period: currentPeriod,
          periods: [historicalPeriod, currentPeriod],
          allocations: [
            {
              id: 'alloc-oct-food',
              purposeId: 'purpose-food',
              amount: 2_000_000,
              kind: 'initial' as const,
              periodId: 'p-oct',
              createdAt: '2026-10-01T00:00:00+07:00',
            },
            {
              id: 'alloc-cur-food',
              purposeId: 'purpose-food',
              amount: 1_000_000,
              kind: 'initial' as const,
              periodId: 'p-current',
              createdAt: '2026-11-21T00:00:00+07:00',
            },
          ],
          periodBundles: [],
        };
        mockApi.fetchBudgetSummary.mockResolvedValueOnce({
          periodId: 'p-oct',
          lines: [
            {
              purposeId: 'purpose-food',
              allocatedVnd: 2_000_000,
              spentVnd: 1_650_000,
              remainingVnd: 350_000,
            },
          ],
        });
        const workspaceValue: WorkspaceContextValue = {
          state: null,
          account: null,
          ledger,
          token: 'jwt-planning-test',
          loading: false,
          error: '',
          errorPhase: '',
          stale: false,
          staleMessage: '',
          pendingRecovery: null,
          migrationRaw: null,
          reload:
            /** No-op reload stub. @returns Resolved promise. */ async () =>
              undefined,
          refreshAfterWrite:
            /** No-op refresh stub. @returns Resolved promise. */ async () =>
              undefined,
          clearSession:
            /** No-op clearSession stub. @returns Resolved promise. */ async () =>
              undefined,
          upgrade:
            /** No-op upgrade stub. @returns Resolved promise. */ async () =>
              undefined,
          dispatchAccount:
            /** Unused account dispatch stub. @returns Never resolves. */ async () => {
              throw new Error('Unexpected');
            },
          dispatchFinance:
            /** Unused finance dispatch stub. @returns Never resolves. */ async () => {
              throw new Error('Unexpected');
            },
          dispatchRecurring:
            /** No-op recurring stub. @returns Resolved promise. */ async () =>
              undefined,
          recordQuickExpense:
            /** Unused expense stub. @returns Never resolves. */ async () => {
              throw new Error('Unexpected');
            },
          recordQuickAllocation:
            /** Unused allocation stub. @returns Never resolves. */ async () => {
              throw new Error('Unexpected');
            },
          reset: /** No-op reset stub. @returns Resolved promise. */ async () =>
            undefined,
        };

        await act(
          /** Renders PlanningWorkspace on current period (starts after oldestLoadedDate). @returns Promise settling after render. */ async () => {
            root.render(
              <WorkspaceContext value={workspaceValue}>
                <PlanningWorkspace
                  ledger={ledger}
                  dispatch={vi.fn().mockResolvedValue(undefined)}
                />
              </WorkspaceContext>,
            );
            await Promise.resolve();
          },
        );

        // Current period starts 2026-11-21 > oldestLoadedDate 2026-11-20 -> 0 fetches!
        expect(mockApi.fetchBudgetSummary).not.toHaveBeenCalled();

        // Switch dropdown to historical period (2026-10-01 <= 2026-11-20) -> 1 fetch!
        const select = host.querySelector<HTMLSelectElement>(
          '#budget-period-choice',
        )!;
        await act(
          /** Switches selected period to historical October period and flushes summary fetch. @returns Promise settling after fetch. */ async () => {
            Object.getOwnPropertyDescriptor(
              HTMLSelectElement.prototype,
              'value',
            )!.set!.call(select, 'p-oct');
            select.dispatchEvent(new Event('change', { bubbles: true }));
            await Promise.resolve();
            await Promise.resolve();
          },
        );

        expect(mockApi.fetchBudgetSummary).toHaveBeenCalledTimes(1);
        expect(mockApi.fetchBudgetSummary).toHaveBeenCalledWith(
          'jwt-planning-test',
          'p-oct',
        );
        expect(host.textContent).toContain('1.650.000');
        expect(host.textContent).toContain('350.000');
        expect(host.textContent).toContain('Về kỳ hiện tại');
        expect(host.textContent).not.toContain('+ Phân bổ ngân sách');
        expect(host.textContent).not.toContain('Thao tác kỳ');
        expect(host.querySelector('.plan-goals')).toBeNull();
      },
    );

    it(
      'saves a plan containing zero and one-billion VND amounts',
      /** Protects BUG-11 / TC-066 form boundaries in the split PlanningActionModal. @returns Promise settling after assertions. */ async () => {
        const ledger = createPhase2Ledger();
        const dispatch = vi
          .fn<(command: FinanceCommand) => Promise<void>>()
          .mockResolvedValue(undefined);
        /** Updates a controlled input inside the active modal. @param selector CSS selector for the target input. @param value Raw string value to set. @returns Promise settling after React updates. */
        async function fill(selector: string, value: string): Promise<void> {
          const input = host.querySelector<HTMLInputElement>(selector)!;
          expect(input, selector).toBeTruthy();
          await act(
            /** Updates the controlled input value. @returns No value. */ async () => {
              Object.getOwnPropertyDescriptor(
                HTMLInputElement.prototype,
                'value',
              )!.set!.call(input, value);
              input.dispatchEvent(new Event('input', { bubbles: true }));
            },
          );
        }
        act(
          /** Renders PlanningWorkspace on the budgets section. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace ledger={ledger} dispatch={dispatch} />,
            ),
        );
        openPlan();
        await fill('#plan-date', '2026-12-01');
        await fill('[aria-label="Số tiền cấp Ăn uống"]', '0');
        await fill(
          `[aria-label="Số tiền cấp ${ledger.purposes[1]!.name}"]`,
          '1000000000',
        );
        await act(
          /** Submits the budget plan form. @returns Promise settling after dispatch. */ async () => {
            host
              .querySelector('#plan-date')!
              .closest('form')!
              .dispatchEvent(
                new Event('submit', { bubbles: true, cancelable: true }),
              );
          },
        );
        expect(dispatch).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'saveBudgetPlan',
            plan: expect.objectContaining({
              effectiveFrom: '2026-12-01',
              items: expect.arrayContaining([
                expect.objectContaining({
                  targetId: 'purpose-food',
                  amount: 0,
                }),
                expect.objectContaining({
                  targetId: 'purpose-home',
                  amount: 1_000_000_000,
                }),
              ]),
            }),
          }),
        );
      },
    );

    it(
      'edits overspent goal appearance without changing its target',
      /** Protects CHG-08 / BUG-17 / TC-079 in the split PlanningGoalsTab and PlanningActionModal. @returns Promise settling after assertions. */ async () => {
        const ledger = createPhase2Ledger();
        ledger.goals = [
          {
            ...ledger.goals[0]!,
            name: 'Tai nghe',
            target: 100_000,
            held: 0,
            used: 150_000,
          },
        ];
        const dispatch = vi
          .fn<(command: FinanceCommand) => Promise<void>>()
          .mockResolvedValue(undefined);
        act(
          /** Mounts the goals section with an overspent goal. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace
                ledger={ledger}
                dispatch={dispatch}
                section="goals"
              />,
            ),
        );
        const edit = [...host.querySelectorAll('button')].find(
          /** Finds the appearance editing action inside the goal popover. @param button Rendered button. @returns Match flag. */ (
            button,
          ) => button.textContent?.trim() === 'Sửa mục tiêu',
        )!;
        expect(edit).toBeTruthy();
        await act(
          /** Opens goal appearance editing modal. @returns No value. */ async () => {
            edit.click();
          },
        );
        const input = host.querySelector<HTMLInputElement>('#goal-name')!;
        expect(input).toBeTruthy();
        await act(
          /** Changes the goal name while preserving its target. @returns No value. */ async () => {
            Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              'value',
            )!.set!.call(input, 'Tai nghe mới');
            input.dispatchEvent(new Event('input', { bubbles: true }));
          },
        );
        await act(
          /** Submits unchanged target and updated name. @returns Promise settling after dispatch. */ async () => {
            input
              .closest('form')!
              .dispatchEvent(
                new Event('submit', { bubbles: true, cancelable: true }),
              );
          },
        );
        expect(dispatch).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'updateGoal',
            goalId: ledger.goals[0]!.id,
            name: 'Tai nghe mới',
            target: 100_000,
          }),
        );
      },
    );

    it.each([
      ['Rút về chưa phân bổ', '400.000 ₫'],
      ['+ Bổ sung tiền', '600.000 ₫'],
    ])(
      'shows the selected goal savings in %s',
      /** Verifies the goal delta and the unallocated row. @param action Action label. @param expected Expected saved balance. @returns No value. */ (
        action,
        expected,
      ) => {
        const ledger = createPhase2Ledger();
        const first = { ...ledger.goals[0]!, held: 1_000_000 };
        ledger.goals = [
          first,
          {
            ...first,
            id: 'second-goal',
            name: 'Mục tiêu thứ hai',
            held: 500_000,
          },
        ];
        ledger.reservedGoalAmount = 1_500_000;
        act(
          /** Renders both goals. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace
                ledger={ledger}
                dispatch={vi.fn()}
                section="goals"
              />,
            ),
        );
        const card = host.querySelectorAll('.goal-card')[1]!;
        const button = [...card.querySelectorAll('button')].find(
          /** Finds the action in the second card. @param item Button. @returns Whether the label matches. */ (
            item,
          ) => item.textContent?.trim() === action,
        )!;
        act(
          /** Opens the selected goal action. @returns No value. */ () =>
            button.click(),
        );
        const input = host.querySelector<HTMLInputElement>('#plan-amount')!;
        act(
          /** Enters a 100,000 VND savings change. @returns No value. */ () => {
            Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              'value',
            )!.set!.call(input, '100000');
            input.dispatchEvent(new Event('input', { bubbles: true }));
          },
        );
        const delta = host.querySelector('.impact-delta-list')!;
        expect(delta.textContent?.replace(/\s+/g, ' ')).toContain(
          `Số dư quỹ500.000 ₫ → ${expected}`,
        );
        expect(delta.textContent).toContain('Chưa phân bổ');
        expect(delta.textContent?.replace(/\s+/g, ' ')).not.toContain(
          '1.500.000 ₫',
        );
      },
    );

    it(
      'offers deletion only for visible cancelled goals and asks for confirmation',
      /** Exercises the cancelled goal button and dispatch. @returns Promise settling after assertions. */ async () => {
        const ledger = createPhase2Ledger();
        const base = { ...ledger.goals[0]!, held: 0, used: 0 };
        ledger.goals = [
          base,
          { ...base, id: 'complete', status: 'completed' },
          { ...base, id: 'cancelled', status: 'cancelled' },
          {
            ...base,
            id: 'deleted',
            name: 'Mục tiêu ẩn',
            status: 'cancelled',
            deletedAt: '2026-11-11T18:00:00+07:00',
          },
        ];
        ledger.reservedGoalAmount = 0;
        const dispatch = vi.fn().mockResolvedValue(undefined);
        act(
          /** Renders all goal statuses. @returns No value. */ () =>
            root.render(
              <PlanningWorkspace
                ledger={ledger}
                dispatch={dispatch}
                section="goals"
              />,
            ),
        );
        const buttons = [
          ...host.querySelectorAll<HTMLButtonElement>('.goal-card button'),
        ].filter(
          /** Finds delete actions across all cards. @param button Candidate button. @returns Whether this is the delete action. */ (
            button,
          ) => button.textContent === 'Xóa mục tiêu',
        );
        expect(buttons).toHaveLength(1);
        expect(host.textContent).not.toContain('Mục tiêu ẩn');
        act(
          /** Opens the confirmation without dispatching. @returns No value. */ () =>
            buttons[0]!.click(),
        );
        const form = host.querySelector('dialog form')!;
        expect(form.textContent).toContain(
          'Mục tiêu sẽ ẩn khỏi danh sách, lịch sử giao dịch vẫn được giữ.',
        );
        expect(dispatch).not.toHaveBeenCalled();
        await act(
          /** Confirms the deletion. @returns No value. */ async () => {
            form.dispatchEvent(
              new Event('submit', { bubbles: true, cancelable: true }),
            );
          },
        );
        expect(dispatch).toHaveBeenCalledOnce();
        expect(dispatch).toHaveBeenCalledWith({
          type: 'deleteGoal',
          goalId: 'cancelled',
        });
      },
    );
  },
);
