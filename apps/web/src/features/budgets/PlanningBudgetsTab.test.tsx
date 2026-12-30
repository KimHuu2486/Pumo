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
      'displays held plus used to match the progress ring and shows breakdown only when spent',
      /** Confirms spent goals never show misleading 0 ₫ beside 100%. @returns Promise settling after assertions. */ async () => {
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
                onOpenMode={vi.fn()}
              />,
            );
          },
        );

        const text = host.textContent ?? '';
        expect(text).toContain('100%');
        expect(text).toContain('80.000\u00a0₫ trên 80.000\u00a0₫');
        expect(text).toContain('Đang giữ 0\u00a0₫ · Đã chi 80.000\u00a0₫');
        expect(text).toContain('2.250.000\u00a0₫ trên 5.000.000\u00a0₫');
        expect(text).not.toContain('Đang giữ 2.250.000');
      },
    );
  },
);
