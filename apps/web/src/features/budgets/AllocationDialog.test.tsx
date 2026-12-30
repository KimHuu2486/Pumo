/**
 * Purpose: Verify AllocationDialog previews unallocated balance using the net increase in remaining budget when prior spending already exists.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { formatMoney } from '../../app/domain/money';
import { applyFinance } from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import {
  WorkspaceContext,
  type WorkspaceContextValue,
} from '../../app/workspace-context';
import { AllocationDialog } from './AllocationDialog';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** Rejects any unexpected workspace command.
 * @returns Never resolves.
 */
async function unexpected(): Promise<never> {
  throw new Error('Unexpected');
}

/** Sets a controlled input value and dispatches a React-compatible input event.
 * @param input Target input element.
 * @param value Next text value.
 * @returns No value.
 */
function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  );
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe(
  'AllocationDialog',
  /** Groups budget allocation preview regression tests. @returns No value. */ () => {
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
      'subtracts only net remaining increase from unallocated when purpose already has prior spending',
      /** Verifies F3 preview matches backend available calculation when unbudgeted spending exists. @returns Promise settling after assertions. */ async () => {
        let state = createPhase2Ledger();
        const sourceId = state.sources[0]!.id;
        const purposeId = state.purposes[0]!.id;
        // Clear existing allocations and prior expenses on purposeId, then record 250.000 spent with limit = 0
        state = {
          ...state,
          allocations: state.allocations.filter(
            /** Excludes existing allocations for the target purpose in the open period. @param item Allocation entry. @returns Keep flag. */ (
              item,
            ) =>
              !(
                item.periodId === state.period.id &&
                item.purposeId === purposeId
              ),
          ),
          transactions: state.transactions.filter(
            /** Excludes existing expenses for the target purpose. @param tx Ledger transaction. @returns Keep flag. */ (
              tx,
            ) => tx.purposeId !== purposeId,
          ),
        };
        state = applyFinance(state, {
          type: 'recordExpense',
          operationId: 'prior-spend',
          sourceId,
          purposeId,
          amount: 250_000,
          date: state.period.start,
          note: 'Chi trước khi cấp ngân sách',
        });

        const beforeBudget = getLedgerBudget(state, purposeId);
        const beforeSummary = getLedgerSummary(state);
        expect(beforeBudget.spent).toBe(250_000);
        expect(beforeBudget.remaining).toBe(0);

        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);

        const workspace = {
          recordQuickAllocation: unexpected,
          dispatchFinance: unexpected,
        } as unknown as WorkspaceContextValue;

        await act(
          /** Renders AllocationDialog for the overspent purpose. @returns Promise settling after render. */ async () => {
            root?.render(
              <WorkspaceContext.Provider value={workspace}>
                <AllocationDialog
                  state={state}
                  purposeId={purposeId}
                  onClose={vi.fn()}
                  onSuccess={vi.fn()}
                />
              </WorkspaceContext.Provider>,
            );
          },
        );

        const amountInput =
          container.querySelector<HTMLInputElement>('#allocation-amount');
        expect(amountInput).not.toBeNull();

        await act(
          /** Enters 3.000.000 into the allocation amount input. @returns Promise settling after input change. */ async () => {
            setInputValue(amountInput!, '3000000');
          },
        );

        const rows = Array.from(
          container.querySelectorAll('.allocation-impact dl > div'),
        );
        const remainingRow = rows.find(
          /** Matches the remaining budget row. @param row Table row element. @returns Match flag. */ (
            row,
          ) => row.textContent?.includes('Còn lại'),
        );
        const unallocatedRow = rows.find(
          /** Matches the unallocated balance row. @param row Table row element. @returns Match flag. */ (
            row,
          ) => row.textContent?.includes('Chưa phân bổ'),
        );

        expect(remainingRow?.textContent).toContain(formatMoney(2_750_000));
        expect(unallocatedRow?.textContent).toContain(
          formatMoney(beforeSummary.unallocated),
        );
        expect(unallocatedRow?.textContent).toContain(
          formatMoney(beforeSummary.unallocated - 2_750_000),
        );
      },
    );
  },
);
