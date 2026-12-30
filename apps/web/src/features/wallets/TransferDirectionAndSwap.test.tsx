/**
 * Purpose: Verify transfer direction and signs in history, auto-swapping, and receiving wallet options.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { applyFinance } from '../../app/domain/phase2-finance';
import {
  WorkspaceContext,
  type WorkspaceContextValue,
} from '../../app/workspace-context';
import { ExpenseDialog } from './ExpenseDialog';
import { TransactionHistory } from './TransactionHistory';
import { TransferForm } from './TransferForm';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** Rejects unexpected workspace commands.
 * @returns Never resolves.
 */
async function unexpected(): Promise<never> {
  throw new Error('Unexpected');
}

/** Updates a controlled select value and fires a React change event.
 * @param select Target select element.
 * @param value Next option value.
 * @returns No value.
 */
function selectValue(select: HTMLSelectElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLSelectElement.prototype,
    'value',
  );
  descriptor?.set?.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

describe(
  'Internal transfer history & form UX (U3, U4)',
  /** Groups regression tests for U3 and U4. @returns No value. */ () => {
    let root: Root | null = null;
    let container: HTMLDivElement | null = null;

    afterEach(
      /** Cleans up mounted DOM root after each test. @returns No value. */ () => {
        if (root) {
          act(
            /** Unmounts the React root. @returns No value. */ () => {
              root?.unmount();
            },
          );
        }
        container?.remove();
        root = null;
        container = null;
      },
    );

    it(
      'shows transfer direction arrows and minus/plus signs on internal transfer rows in TransactionHistory (U3)',
      /** Verifies U3 internal transfer clarity in TransactionHistory. @returns Promise settling after assertions. */ async () => {
        let state = createPhase2Ledger();
        const firstSource = state.sources[0]!;
        const secondSource = state.sources[1]!;
        state = applyFinance(state, {
          type: 'transferSources',
          operationId: 'u3-transfer',
          fromSourceId: firstSource.id,
          toSourceId: secondSource.id,
          amount: 100_000,
          date: state.period.start,
          note: 'Rút tiền mặt test U3',
        });

        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);

        await act(
          /** Renders TransactionHistory filtered to the U3 internal transfer. @returns Promise settling after render. */ async () => {
            root?.render(
              <TransactionHistory
                state={state}
                query={
                  new URLSearchParams(
                    'search=R%C3%BAt%20ti%E1%BB%81n%20m%E1%BA%B7t%20test%20U3',
                  )
                }
              />,
            );
          },
        );

        const rows = Array.from(container.querySelectorAll('.transaction-row'));
        expect(rows).toHaveLength(2);
        const amounts = rows.map(
          /** Extracts formatted row amount text. @param row Row button element. @returns Amount text. */ (
            row,
          ) => row.querySelector('.history-row-amount')?.textContent ?? '',
        );
        const subs = rows.map(
          /** Extracts row subtitle text. @param row Row button element. @returns Subtitle text. */ (
            row,
          ) => row.querySelector('small')?.textContent ?? '',
        );

        expect(
          amounts.some(
            /** Checks for formatted outgoing transfer amount. @param text Formatted amount text. @returns Match flag. */ (
              text,
            ) => text.startsWith('−100.000'),
          ),
        ).toBe(true);
        expect(
          amounts.some(
            /** Checks for formatted incoming transfer amount. @param text Formatted amount text. @returns Match flag. */ (
              text,
            ) => text.startsWith('+100.000'),
          ),
        ).toBe(true);
        expect(
          subs.every(
            /** Checks for directional arrow between source and destination wallets. @param text Row subtitle text. @returns Match flag. */ (
              text,
            ) => text.includes(`${firstSource.name} → ${secondSource.name}`),
          ),
        ).toBe(true);
      },
    );

    it(
      'swaps destination wallet and excludes selected source wallet when switching transfer source in ExpenseDialog (U4)',
      /** Verifies U4 duplicate wallet prevention in ExpenseDialog transfer tab. @returns Promise settling after assertions. */ async () => {
        const state = createPhase2Ledger();
        const firstId = state.sources[0]!.id;
        const secondId = state.sources[1]!.id;

        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);

        const workspace = {
          recordQuickExpense: unexpected,
          dispatchFinance: unexpected,
        } as unknown as WorkspaceContextValue;

        await act(
          /** Renders ExpenseDialog and switches to transfer tab. @returns Promise settling after render. */ async () => {
            root?.render(
              <WorkspaceContext.Provider value={workspace}>
                <ExpenseDialog
                  state={state}
                  onClose={vi.fn()}
                  onSuccess={vi.fn()}
                />
              </WorkspaceContext.Provider>,
            );
          },
        );

        const transferTab = Array.from(
          container.querySelectorAll('[role="tab"]'),
        ).find(
          /** Matches the transfer tab button. @param el Tab element. @returns Match flag. */ (
            el,
          ) => el.textContent === 'Chuyển ví',
        ) as HTMLButtonElement | undefined;
        expect(transferTab).toBeDefined();

        await act(
          /** Activates the transfer tab. @returns Promise settling after click. */ async () => {
            transferTab?.click();
          },
        );

        const fromSelect = container.querySelector<HTMLSelectElement>(
          'select[name="sourceId"]',
        );
        const toSelect = container.querySelector<HTMLSelectElement>(
          'select[name="toSourceId"]',
        );
        expect(fromSelect?.value).toBe(firstId);
        expect(toSelect?.value).toBe(secondId);

        expect(
          Array.from(toSelect!.options).some(
            /** Checks whether option value equals source wallet. @param opt Option element. @returns Match flag. */ (
              opt,
            ) => opt.value === firstId,
          ),
        ).toBe(false);

        await act(
          /** Changes source wallet to secondId. @returns Promise settling after change. */ async () => {
            selectValue(fromSelect!, secondId);
          },
        );

        expect(fromSelect?.value).toBe(secondId);
        expect(toSelect?.value).toBe(firstId);
        expect(
          Array.from(toSelect!.options).some(
            /** Checks whether option value equals new source wallet. @param opt Option element. @returns Match flag. */ (
              opt,
            ) => opt.value === secondId,
          ),
        ).toBe(false);
      },
    );

    it(
      'shows the only eligible receiving wallet and uses the placeholder when none are eligible',
      /** Verifies receiving options for one and zero eligible wallets. @returns Promise settling after assertions. */ async () => {
        const ledger = createPhase2Ledger();
        const wallet = ledger.sources[0]!;
        const onSave = vi.fn();
        const onClose = vi.fn();

        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);

        await act(
          /** Renders the transfer form with one eligible wallet. @returns Promise settling after render. */ async () => {
            root?.render(
              <TransferForm
                ledger={{ ...ledger, sources: [wallet] }}
                onSave={onSave}
                onClose={onClose}
              />,
            );
          },
        );

        const receivingWallet =
          container.querySelector<HTMLSelectElement>('#transfer-to')!;
        expect(receivingWallet.options).toHaveLength(1);
        expect(receivingWallet.value).toBe(wallet.id);
        expect(receivingWallet.options[0]?.textContent).toContain(wallet.name);

        await act(
          /** Rerenders the transfer form after the last wallet becomes unavailable. @returns Promise settling after render. */ async () => {
            root?.render(
              <TransferForm
                ledger={{ ...ledger, sources: [] }}
                onSave={onSave}
                onClose={onClose}
              />,
            );
          },
        );

        expect(receivingWallet.options).toHaveLength(1);
        expect(receivingWallet.value).toBe('');
        expect(receivingWallet.options[0]?.disabled).toBe(true);
        expect(receivingWallet.options[0]?.textContent).toBe(
          'Chưa có ví nguồn, hãy tạo ví trước',
        );
      },
    );
  },
);
