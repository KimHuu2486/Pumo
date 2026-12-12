/** Purpose: Verify BUG-19 weekly and monthly overview headings.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { OverviewPage } from './OverviewPage';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it.each([
  ['2026-11-23', '2026-11-29', 'Ngân sách tuần 23/11 – 29/11'],
  ['2026-11-30', '2026-12-06', 'Ngân sách tuần 30/11 – 06/12'],
  ['2026-11-01', '2026-11-30', 'Ngân sách tháng 11'],
])(
  'renders the budget heading for %s through %s',
  /** Protects BUG-19 / TC-083 weekly and monthly headings. @param start Period start. @param end Period end. @param heading Expected heading. @returns No value. */ (
    start,
    end,
    heading,
  ) => {
    const state = createPhase2Ledger();
    state.period = { ...state.period, start, end };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      act(
        /** Mounts overview with a selected period. @returns No value. */ () => {
          root.render(
            <OverviewPage
              state={state}
              phase2
              onExpense={vi.fn()}
              onAllocate={vi.fn()}
            />,
          );
        },
      );
      expect(
        container.querySelector('#overview-budgets-heading')?.textContent,
      ).toBe(heading);
      expect(
        container.querySelector('.overview-budget-top > span')?.textContent,
      ).toMatch(/^\d[\d.]*\s₫ \/ \d[\d.]*\s₫$/);
    } finally {
      act(/** Unmounts overview. @returns No value. */ () => root.unmount());
      container.remove();
    }
  },
);
