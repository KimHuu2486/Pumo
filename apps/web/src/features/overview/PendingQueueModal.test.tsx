/** Purpose: Verify the queue preserves the direction of each transaction.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { formatMoney } from '../../app/domain/money';
import { PendingQueueModal } from './PendingQueueModal';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it(
  'distinguishes incoming and outgoing payments of the same amount',
  /** Check both signs in the shared queue. @returns No value. */ () => {
    const tx = { ...createPhase2Ledger().transactions[0]!, amount: 17_000 };
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      act(
        /** Render both directions. @returns No value. */ () => {
          root.render(
            <PendingQueueModal
              title="Giao dịch chờ phân loại"
              subtitle=""
              transactions={[
                { ...tx, id: 'in', type: 'income' },
                { ...tx, id: 'out', type: 'expense' },
              ]}
              sourceNames={new Map()}
              onSelectTransaction={vi.fn()}
              onClose={vi.fn()}
            />,
          );
        },
      );
      const amounts = document.querySelectorAll('.pending-queue-amount');
      expect(amounts[0]?.textContent).toBe('+' + formatMoney(tx.amount));
      expect(amounts[1]?.textContent).toBe('−' + formatMoney(tx.amount));
    } finally {
      act(/** Unmount the queue. @returns No value. */ () => root.unmount());
      host.remove();
    }
  },
);
