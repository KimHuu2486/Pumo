/** Purpose: Verify transfer leg signs, direction, filtering and missing-counterpart display in history.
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

it('renders separate signed transfer legs and resolves direction outside the wallet filter', /** Verify a paired transfer and the fallback when its incoming leg is unavailable. @returns No value. */ () => {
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
      /** Mount history with both transfer legs visible. @returns No value. */ () => {
        root.render(
          <TransactionHistory state={state} query={new URLSearchParams()} />,
        );
      },
    );
    expect(container.querySelectorAll('.transaction-row')).toHaveLength(2);
    const outgoingRow = container.querySelector<HTMLButtonElement>(
      '[data-id="outgoing"]',
    )!;
    const incomingRow = container.querySelector<HTMLButtonElement>(
      '[data-id="incoming"]',
    )!;
    expect(
      outgoingRow.querySelector('.history-row-main strong')?.textContent,
    ).toBe('Chuyển đi');
    expect(
      incomingRow.querySelector('.history-row-main strong')?.textContent,
    ).toBe('Nhận chuyển');
    expect(outgoingRow.querySelector('small')?.textContent).toBe('A → B');
    expect(incomingRow.querySelector('small')?.textContent).toBe('A → B');
    expect(outgoingRow.querySelector('.history-row-amount')?.textContent).toBe(
      '−250.000\u00a0₫',
    );
    expect(incomingRow.querySelector('.history-row-amount')?.textContent).toBe(
      '+250.000\u00a0₫',
    );
    expect(incomingRow.querySelector('.history-row-amount.income')).toBeNull();
    expect(outgoingRow.getAttribute('aria-label')).toContain('−250.000\u00a0₫');
    expect(incomingRow.getAttribute('aria-label')).toContain('+250.000\u00a0₫');

    act(
      /** Open the outgoing leg's read-only details. @returns No value. */ () =>
        outgoingRow.click(),
    );
    expect(container.querySelector('dialog')?.textContent).toContain('A → B');
    expect(container.querySelector('dialog')?.textContent).not.toContain(
      'Sửa hoặc xóa',
    );

    const query = new URLSearchParams({ sourceId: from.id });
    act(
      /** Apply the sending wallet filter without dropping the counterpart data. @returns No value. */ () => {
        root.render(<TransactionHistory state={state} query={query} />);
      },
    );
    expect(container.querySelectorAll('.transaction-row')).toHaveLength(1);
    expect(outgoingRow.querySelector('small')?.textContent).toBe('A → B');

    act(
      /** Simulate a snapshot where the incoming leg has not been loaded. @returns No value. */ () => {
        root.render(
          <TransactionHistory
            state={{
              ...state,
              transactions: [{ ...outgoing, note: 'Gửi tiền' }],
            }}
            query={query}
          />,
        );
      },
    );
    expect(outgoingRow.querySelector('small')?.textContent).toBe('A');
    expect(
      outgoingRow.querySelector('.history-row-main strong')?.textContent,
    ).toBe('Gửi tiền');
  } finally {
    act(
      /** Unmount history and details. @returns No value. */ () =>
        root.unmount(),
    );
    container.remove();
  }
});
