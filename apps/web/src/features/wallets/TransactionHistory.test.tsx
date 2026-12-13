/** Purpose: Verify transfer directions and fallback labels in wallet-filtered transaction history.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import type { LedgerTransaction } from '../../app/models/index';
import { TransactionHistory } from './TransactionHistory';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it.each([
  {
    scenario: 'the wallet filter hides the receiving leg',
    deleted: false,
    incomingOnly: false,
    subtitle: 'Chuyển tiền nội bộ (A → B)',
  },
  {
    scenario: 'the receiving wallet has been deleted',
    deleted: true,
    incomingOnly: false,
    subtitle: 'Chuyển tiền nội bộ (A → Ví đã xóa)',
  },
  {
    scenario: 'only the receiving leg is loaded',
    deleted: false,
    incomingOnly: true,
    subtitle: 'Chuyển tiền nội bộ (Nhận chuyển), B',
  },
])(
  'labels the transfer when $scenario',
  /** Verify the subtitle with the available legs and wallets. @param testCase Transfer fixture options and expected subtitle. @returns No value. */ (
    testCase,
  ) => {
    const { deleted, incomingOnly, subtitle } = testCase;
    const state = createPhase2Ledger();
    const from = { ...state.sources[0]!, name: 'A' };
    const to = { ...state.sources[1]!, name: 'B' };
    if (deleted) to.status = 'deleted';
    state.sources = [from, to];
    const outgoing: LedgerTransaction = {
      id: 'outgoing',
      amount: 250_000,
      type: 'expense',
      sourceId: from.id,
      purposeId: '',
      occurredAt: '2026-11-11T10:00:00+07:00',
      note: '',
      sequence: 1,
      internal: true,
      transferId: 'pair',
      origin: 'manual',
      classification: 'confirmed',
    };
    const incoming: LedgerTransaction = {
      ...outgoing,
      id: 'incoming',
      type: 'income',
      sourceId: to.id,
      sequence: 2,
    };
    state.transactions = incomingOnly ? [incoming] : [outgoing, incoming];
    const visibleLeg = incomingOnly ? incoming : outgoing;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(
        /** Mount history filtered to the visible leg's wallet. @returns No value. */ () => {
          root.render(
            <TransactionHistory
              state={state}
              query={new URLSearchParams({ sourceId: visibleLeg.sourceId })}
            />,
          );
        },
      );
      const rows =
        container.querySelectorAll<HTMLButtonElement>('.transaction-row');
      expect(rows).toHaveLength(1);
      expect(rows[0]?.dataset.id).toBe(visibleLeg.id);
      expect(rows[0]?.querySelector('small')?.textContent).toBe(subtitle);
    } finally {
      act(
        /** Unmount the history list. @returns No value. */ () =>
          root.unmount(),
      );
      container.remove();
    }
  },
);
