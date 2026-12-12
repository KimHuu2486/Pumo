/** Purpose: Verify transfer direction in wallet-filtered transaction history.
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

it('resolves transfer direction when the wallet filter hides the other leg', /** Verify the sending leg still names the receiving wallet. @returns No value. */ () => {
  const state = createPhase2Ledger();
  const from = { ...state.sources[0]!, name: 'A' };
  const to = { ...state.sources[1]!, name: 'B' };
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
  state.transactions = [
    outgoing,
    {
      ...outgoing,
      id: 'incoming',
      type: 'income',
      sourceId: to.id,
      sequence: 2,
    },
  ];
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    act(
      /** Mount history filtered to the sending wallet. @returns No value. */ () => {
        root.render(
          <TransactionHistory
            state={state}
            query={new URLSearchParams({ sourceId: from.id })}
          />,
        );
      },
    );
    const rows =
      container.querySelectorAll<HTMLButtonElement>('.transaction-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.dataset.id).toBe(outgoing.id);
    expect(rows[0]?.querySelector('small')?.textContent).toBe(
      'Chuyển tiền nội bộ (A → B)',
    );
  } finally {
    act(
      /** Unmount the history list. @returns No value. */ () => root.unmount(),
    );
    container.remove();
  }
});
