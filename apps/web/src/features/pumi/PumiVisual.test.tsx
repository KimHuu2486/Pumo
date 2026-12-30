/** Purpose: Verify interactive Pumi transactions visual renders split income/expense and invokes in-place modal callbacks.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { PumiVisual } from './PumiVisual';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it(
  'renders split income/expense summary and triggers in-place modal callbacks',
  /** Verify transactions visual rendering and callbacks. @returns Nothing. */ () => {
    const ledger = createPhase2Ledger();
    const onOpenTransaction = vi.fn();
    const onOpenPendingQueue = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      act(
        /** Render transaction list visual. @returns Nothing. */ () => {
          root.render(
            <PumiVisual
              ledger={ledger}
              visual={{
                kind: 'transactions',
                title: '2 giao dịch chưa phân loại',
                unit: 'vnd',
                subtitle: 'Chi 1.998.252 ₫ · Thu 2.000.000 ₫',
                items: [
                  {
                    label: 'Nạp ví MoMo',
                    value: 1_998_252,
                    status: 'pending-expense',
                    transactionId: 'tx-momo',
                    detail: '17/12/2026 · MBbank',
                  },
                  {
                    label: 'Lê Văn Nguyên',
                    value: 2_000_000,
                    status: 'pending-income',
                    transactionId: 'tx-income',
                    detail: '17/12/2026 · MBbank',
                  },
                ],
                action: {
                  kind: 'open_pending_queue',
                  count: 2,
                  autoOpen: false,
                },
              }}
              onOpenTransaction={onOpenTransaction}
              onOpenPendingQueue={onOpenPendingQueue}
            />,
          );
        },
      );

      expect(container.textContent).toContain('2 giao dịch chưa phân loại');
      expect(container.textContent).toContain('Chi 1.998.252 ₫');
      expect(container.textContent).toContain('Thu 2.000.000 ₫');

      const buttons = Array.from(container.querySelectorAll('button'));
      const classifyFirst = buttons.find(
        /** Locate first row classify button. @param btn Button element. @returns Match flag. */ (
          btn,
        ) => btn.textContent === 'Phân loại',
      );
      const openAll = buttons.find(
        /** Locate queue CTA button. @param btn Button element. @returns Match flag. */ (
          btn,
        ) => btn.textContent?.includes('Mở tất cả 2 giao dịch'),
      );

      act(
        /** Click row button and CTA. @returns Nothing. */ () => {
          classifyFirst?.click();
          openAll?.click();
        },
      );

      expect(onOpenTransaction).toHaveBeenCalledWith('tx-momo');
      expect(onOpenPendingQueue).toHaveBeenCalledTimes(1);
    } finally {
      act(/** Unmount component. @returns Nothing. */ () => root.unmount());
      container.remove();
    }
  },
);
