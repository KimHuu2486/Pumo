/** Purpose: Verify PlanningBudgetsTab goal amounts match progress rings when funds were already spent.
 * @vitest-environment happy-dom
 */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { getLedgerSummary } from '../../app/domain/phase2-selectors';
import { PlanningBudgetsTab } from './PlanningBudgetsTab';

let host: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(
  /** Unmount rendered React tree after each test. @returns Nothing. */ async () => {
    await act(
      /** Flush unmount cleanly. @returns Promise settling after unmount. */ async () => {
        root?.unmount();
      },
    );
    host?.remove();
    host = undefined;
    root = undefined;
  },
);

describe(
  'PlanningBudgetsTab goal progress',
  /** Verifies goal amount and breakdown copy. @returns Nothing. */ () => {
    it(
      'shows cumulative progress, available balances and the selected funding target',
      /** Confirms spent goals never show misleading 0 ₫ beside 100%. @returns Promise settling after assertions. */ async () => {
        const onOpenMode = vi.fn();
        const ledger = createPhase2Ledger();
        ledger.goals = [
          {
            id: 'goal-spent',
            name: 'Điện thoại mới 079',
            target: 80000,
            held: 0,
            used: 80000,
            status: 'active',
            auto: false,
            priority: 1,
            plannedAmount: 0,
            color: '#0d7f55',
            icon: 'target',
          },
          {
            id: 'goal-held',
            name: 'Du lịch 061',
            target: 5000000,
            held: 2250000,
            used: 0,
            status: 'active',
            auto: false,
            priority: 2,
            plannedAmount: 0,
            color: '#c95c1a',
            icon: 'target',
          },
        ];

        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(
          /** Render PlanningBudgetsTab into the test host. @returns Promise settling after render. */ async () => {
            root!.render(
              <PlanningBudgetsTab
                ledger={ledger}
                summary={getLedgerSummary(ledger)}
                periodId={ledger.period.id}
                viewedPeriod={ledger.period}
                viewedPeriodStatus={{ label: 'Đang mở', tone: 'ok' }}
                activeTheme="light"
                focusedPurposeRef={createRef()}
                onSelectPeriod={vi.fn()}
                onOpenMode={onOpenMode}
              />,
            );
          },
        );

        const text = host.textContent ?? '';
        expect(text).toContain('100%');
        const fund = host.querySelector<HTMLButtonElement>(
          'button[aria-label="Bổ sung tiền cho Du lịch 061"]',
        );
        fund?.click();
        expect(onOpenMode).toHaveBeenCalledWith('goal-fund', 'goal-held');
        expect(text).toContain('80.000\u00a0₫ / 80.000\u00a0₫');
        expect(text).toContain('Đã chi 80.000\u00a0₫');
        expect(text).toContain('2.250.000\u00a0₫ / 5.000.000\u00a0₫');
        const balances = Array.from(
          host.querySelectorAll('.plan-goal-remaining strong'),
          /** Extract remaining goal balance text. @param element Balance strong element. @returns Text content. */ (
            element,
          ) => element.textContent,
        );
        expect(balances).toEqual(
          expect.arrayContaining(['0\u00a0₫', '2.250.000\u00a0₫']),
        );
        expect(text).toContain('còn lại');
      },
    );
  },
);

it(
  'distinguishes spent, overspent and unallocated envelopes without a false progress bar',
  /** Check the summary and labels when all money assigned to one wallet has been spent. @returns Rendered budget assertions. */
  async () => {
    const ledger = createPhase2Ledger();
    ledger.transactions = ledger.transactions.filter(
      /** Limit current expenses to the food envelope. @param item Ledger movement. @returns Whether included. */
      (item) => item.purposeId === 'purpose-food',
    );
    ledger.allocations = ledger.allocations.filter(
      /** Retain the food allocation only. @param item Budget allocation. @returns Whether included. */
      (item) => item.purposeId === 'purpose-food',
    );
    const allocation = ledger.allocations[0]!;
    allocation.amount = 760000;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    /** Render the current fixture into the test container. @returns Completion after React flush. */
    async function renderBudget(): Promise<void> {
      await act(
        /** Render the selected period. @returns Mounted budget panel. */
        async () => {
          root!.render(
            <PlanningBudgetsTab
              ledger={ledger}
              summary={getLedgerSummary(ledger)}
              periodId={ledger.period.id}
              viewedPeriod={ledger.period}
              viewedPeriodStatus={{ label: 'Đang mở', tone: 'ok' }}
              activeTheme="light"
              focusedPurposeRef={createRef()}
              onSelectPeriod={vi.fn()}
              onOpenMode={vi.fn()}
            />,
          );
        },
      );
    }
    await renderBudget();
    expect(host.querySelector('.budget-filters')).toBeNull();
    expect(host.querySelector('.plan-hero')?.textContent).toContain('760.000');
    expect(host.querySelector('.plan-row.exhausted')?.textContent).toContain(
      'Đã dùng hết',
    );
    expect(host.querySelector('.plan-row.unallocated')?.textContent).toContain(
      'Chưa phân bổ ngân sách',
    );
    expect(
      host.querySelector('.plan-row.unallocated [role="progressbar"]'),
    ).toBeNull();
    const original = ledger.purposes;
    const food = original.find(
      /** Locate the funded purpose. @param wallet Purpose wallet. @returns Whether funded. */
      (wallet) => wallet.id === 'purpose-food',
    )!;
    ledger.purposes = [food];
    for (let i = 1; i < 5; i++) {
      ledger.purposes.push({ ...food, id: 'extra-' + i, name: 'Extra ' + i });
    }
    await renderBudget();
    expect(host.querySelector('.budget-filters')).toBeNull();
    expect(host.querySelectorAll('.plan-row')).toHaveLength(5);
    expect(host.querySelector('.plan-row.exhausted')).toBeTruthy();
    allocation.amount = 950000;
    await renderBudget();
    expect(host.querySelector('.plan-row.near')).toBeTruthy();
    allocation.amount = 700000;
    await renderBudget();
    expect(host.querySelectorAll('.plan-row')).toHaveLength(5);
    expect(host.querySelector('.plan-row.over')).toBeTruthy();
    ledger.purposes = original;
    await renderBudget();
    expect(host.querySelector('.plan-row.over')?.textContent).toContain(
      'Vượt ngân sách',
    );
    expect(
      host.querySelector('.plan-row.over .plan-row-remaining')?.textContent,
    ).toContain('60.000');
  },
);

it(
  'opens allocation directly for an unallocated purpose without a popover menu',
  /** Verify limit-zero editable rows trigger quick allocate or fallback allocate mode directly. @returns Promise settling after assertions. */ async () => {
    const ledger = createPhase2Ledger();
    const unallocatedPurpose = ledger.purposes.find(
      /** Locate an active expense purpose. @param wallet Purpose wallet. @returns Match flag. */ (
        wallet,
      ) => wallet.kind === 'expense' && wallet.status === 'active',
    )!;
    ledger.allocations = [];
    const onQuickAllocate = vi.fn();
    const onOpenMode = vi.fn();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(
      /** Render Budgets tab with quick allocate handler. @returns Promise settling after render. */ async () => {
        root!.render(
          <PlanningBudgetsTab
            ledger={ledger}
            summary={getLedgerSummary(ledger)}
            periodId={ledger.period.id}
            viewedPeriod={ledger.period}
            viewedPeriodStatus={null}
            activeTheme="light"
            focusedPurposeRef={createRef()}
            onSelectPeriod={vi.fn()}
            onOpenMode={onOpenMode}
            onQuickAllocate={onQuickAllocate}
          />,
        );
      },
    );
    const directButton = host.querySelector<HTMLButtonElement>(
      `button[aria-label="Phân bổ ngân sách cho ${unallocatedPurpose.name}"]`,
    );
    expect(directButton).toBeTruthy();
    expect(directButton?.hasAttribute('aria-expanded')).toBe(false);
    directButton?.click();
    expect(onQuickAllocate).toHaveBeenCalledWith(unallocatedPurpose.id);
    expect(onOpenMode).not.toHaveBeenCalled();

    await act(
      /** Re-render Budgets tab without quick allocate handler to verify fallback. @returns Promise settling after render. */ async () => {
        root!.render(
          <PlanningBudgetsTab
            ledger={ledger}
            summary={getLedgerSummary(ledger)}
            periodId={ledger.period.id}
            viewedPeriod={ledger.period}
            viewedPeriodStatus={null}
            activeTheme="light"
            focusedPurposeRef={createRef()}
            onSelectPeriod={vi.fn()}
            onOpenMode={onOpenMode}
          />,
        );
      },
    );
    host
      .querySelector<HTMLButtonElement>(
        `button[aria-label="Phân bổ ngân sách cho ${unallocatedPurpose.name}"]`,
      )
      ?.click();
    expect(onOpenMode).toHaveBeenCalledWith('allocate', unallocatedPurpose.id);
  },
);
