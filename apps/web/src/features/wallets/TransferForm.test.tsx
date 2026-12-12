/** Purpose: Verify both transfer forms keep their source and destination wallets distinct.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { ExpenseDialog } from './ExpenseDialog';
import { TransferForm } from './TransferForm';

vi.mock(
  '../../app/use-workspace',
  /** Provide the commands the quick-entry dialog reads at mount. @returns Workspace hook stub. */ () => ({
    /** Supply inert commands for this selection test. @returns Mock workspace commands. */
    useWorkspace: () => ({
      recordQuickExpense: vi.fn(),
      dispatchFinance: vi.fn(),
    }),
  }),
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it.each([
  { form: 'wallet transfer', sourceName: 'from', destinationName: 'to' },
  {
    form: 'quick-entry transfer',
    sourceName: 'sourceId',
    destinationName: 'toSourceId',
  },
])(
  'excludes the sending wallet and replaces the destination on collision in $form',
  /** Switch the sending wallet to the current destination through the select. @param example Form and field names. @returns No value. */
  (example) => {
    const ledger = createPhase2Ledger();
    ledger.lastSourceId = ledger.sources[0]!.id;
    const first = ledger.sources[0]!.id;
    const second = ledger.sources[1]!.id;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(
        /** Mount the selected transfer workflow. @returns No value. */ () => {
          root.render(
            example.sourceName === 'from' ? (
              <TransferForm
                ledger={ledger}
                onSave={vi.fn()}
                onClose={vi.fn()}
              />
            ) : (
              <ExpenseDialog
                state={ledger}
                initialKind="transfer"
                onClose={vi.fn()}
                onSuccess={vi.fn()}
              />
            ),
          );
        },
      );
      const source = container.querySelector<HTMLSelectElement>(
        `select[name="${example.sourceName}"]`,
      )!;
      const destination = container.querySelector<HTMLSelectElement>(
        `select[name="${example.destinationName}"]`,
      )!;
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
