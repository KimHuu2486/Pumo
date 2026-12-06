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
import { PlanningWorkspace } from './PlanningWorkspace';

const mockApi = vi.hoisted(
  /** Initializes mutable apiMode flag for API vs Sandbox plan form tests. @returns Mutable test config. */ () => ({
    apiMode: true,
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

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('PlanningWorkspace plan editing', /** Groups R2-WEB-03 and R2-WEB-09 (#136) regressions. @returns No value. */ () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(
    /** Creates a fresh React host. @returns No value. */ () => {
      mockApi.apiMode = true;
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
      ) => button.textContent?.includes('Thiết lập kế hoạch tự động'),
    )!;
    act(
      /** Opens plan configuration. @returns No value. */ () => setup.click(),
    );
  }

  it('retains suspended rules as read-only and saves only finite whole VND within bounds', /** Verifies saved rules survive edits, suspended additions stay excluded and all numeric boundaries reach dispatch safely. @returns Promise settling after assertions. */ async () => {
    const ledger = createPhase2Ledger();
    ledger.goals = [];
    ledger.purposes = [
      { ...ledger.purposes[0]!, id: 'active', name: 'Active', active: true },
      { ...ledger.purposes[0]!, id: 'paused', name: 'Paused', active: false },
      { ...ledger.purposes[0]!, id: 'unused', name: 'Unused', active: false },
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
        root.render(<PlanningWorkspace ledger={ledger} dispatch={dispatch} />),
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
  });

  it('clamps first API-mode plan date to today with min bound, keeps Sandbox period start, and shows grant badge only with processed true', /** Verifies R2-WEB-03b and R2-WEB-09 (#136) date clamping and processing badges. @returns No value. */ () => {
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
        root.render(<PlanningWorkspace ledger={ledger} dispatch={dispatch} />),
    );
    expect(host.textContent).toContain('Chờ xử lý đầu kỳ');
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
    const sandboxDateInput = host.querySelector<HTMLInputElement>('#plan-date');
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
        root.render(<PlanningWorkspace ledger={ledger} dispatch={dispatch} />),
    );
    expect(host.textContent).toContain('Đã cấp đầu kỳ');
  });

  it('allows saving a plan with a retained suspended purpose in Sandbox mode without preview error', /** Verifies R2-WEB-03a (#136) Sandbox preview and submit succeed when an existing plan rule belongs to a paused purpose. @returns Promise settling after assertions. */ async () => {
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
        root.render(<PlanningWorkspace ledger={ledger} dispatch={dispatch} />),
    );
    openPlan();
    expect(host.textContent).not.toContain('Mục đích không phù hợp');
    expect(host.textContent).not.toContain('Dữ liệu tài chính không hợp lệ');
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
  });
});
