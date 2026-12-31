/** Purpose: Verify the standalone transfer form keeps its source and destination wallets distinct.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { TransferForm } from './TransferForm';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it(
  'excludes the sending wallet and swaps wallets on collision in TransferForm',
  /** Switch the sending wallet to the current destination through the select. @returns No value. */ () => {
    const ledger = createPhase2Ledger();
    const first = ledger.sources[0]!.id;
    const second = ledger.sources[1]!.id;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(
        /** Mount the standalone wallet transfer form. @returns No value. */ () => {
          root.render(
            <TransferForm ledger={ledger} onSave={vi.fn()} onClose={vi.fn()} />,
          );
        },
      );
      const source = container.querySelector<HTMLSelectElement>(
        'select[name="from"]',
      )!;
      const destination =
        container.querySelector<HTMLSelectElement>('select[name="to"]')!;
      expect(source.value).toBe(first);
      expect(destination.value).toBe(second);
      expect(destination.querySelector(`option[value="${first}"]`)).toBeNull();

      act(
        /** Select the current receiving wallet as the sender. @returns No value. */ () => {
          source.value = second;
          source.dispatchEvent(new Event('change', { bubbles: true }));
        },
      );
      expect(source.value).toBe(second);
      expect(destination.value).toBe(first);
      expect(destination.querySelector(`option[value="${second}"]`)).toBeNull();
    } finally {
      act(/** Unmount the form. @returns No value. */ () => root.unmount());
      container.remove();
    }
  },
);

it(
  'keeps the money parse error when the sending wallet has a negative balance',
  /** Enters invalid text while source balance is negative and checks parse error is not overwritten. @returns No value. */ () => {
    const ledger = createPhase2Ledger();
    ledger.sources[0] = {
      ...ledger.sources[0]!,
      mode: 'manual',
      openingBalance: -100_000,
    };
    ledger.transactions = [];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(
        /** Mount transfer form with negative source balance. @returns No value. */ () => {
          root.render(
            <TransferForm ledger={ledger} onSave={vi.fn()} onClose={vi.fn()} />,
          );
        },
      );
      const amountInput = container.querySelector<HTMLInputElement>(
        'input[name="amount"]',
      )!;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      act(
        /** Enter invalid non-numeric amount. @returns No value. */ () => {
          setter?.call(amountInput, 'abc');
          amountInput.dispatchEvent(new Event('input', { bubbles: true }));
        },
      );
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        'Nhập số tiền nguyên hợp lệ',
      );
      expect(container.textContent).not.toContain('Ví chuyển không đủ tiền.');
    } finally {
      act(/** Unmount the form. @returns No value. */ () => root.unmount());
      container.remove();
    }
  },
);
