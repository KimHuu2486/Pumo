/** Purpose: Verify allocation previews show the increase in remaining budget and warn based on the full allocation.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { AllocationDialog } from './AllocationDialog';

vi.mock(
  '../../app/data/api-client',
  /** Enable the API-mode preview warning. @param importOriginal Original module loader. @returns API client test module. */
  async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../app/data/api-client')>()),
    apiMode: true,
  }),
);

vi.mock(
  '../../app/use-workspace',
  /** Provide the allocation command used by the dialog. @returns Workspace hook stub. */ () => ({
    /** Supply an inert allocation command. @returns Mock workspace commands. */
    useWorkspace: () => ({ recordQuickAllocation: vi.fn() }),
  }),
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it.each([
  {
    amount: '3000000',
    remaining: '2.750.000',
    unallocated: '2.250.000',
    warning: false,
  },
  {
    amount: '5100000',
    remaining: '4.850.000',
    unallocated: '150.000',
    warning: true,
  },
  {
    amount: '5300000',
    remaining: '5.050.000',
    unallocated: '-50.000',
    warning: true,
  },
])(
  'previews budget remaining and available funds for $amount VND',
  /** Verify preview balances and the full-amount warning independently. @param example Input amount and expected preview. @returns No value. */
  (example) => {
    const state = createPhase2Ledger();
    const source = state.sources[0]!;
    state.sources = [{ ...source, openingBalance: 5_250_000 }];
    state.goals = [];
    state.allocations = [];
    state.transactions = [
      {
        ...state.transactions[0]!,
        amount: 250_000,
        type: 'expense',
        sourceId: source.id,
        purposeId: 'purpose-food',
      },
    ];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(
        /** Mount the live preview with an overspent budget. @returns No value. */ () => {
          root.render(
            <AllocationDialog
              state={state}
              purposeId="purpose-food"
              initialAmount={example.amount}
              onClose={vi.fn()}
              onSuccess={vi.fn()}
            />,
          );
        },
      );
      const rows = container.querySelectorAll<HTMLTableRowElement>('tbody tr');
      expect(rows[2]?.cells[0]?.textContent).toBe('Còn lại');
      expect(rows[2]?.cells[2]?.textContent).toBe(
        `${example.remaining}\u00a0₫`,
      );
      expect(rows[3]?.cells[0]?.textContent).toBe('Tiền chưa phân bổ');
      expect(rows[3]?.cells[1]?.textContent).toBe('5.000.000\u00a0₫');
      expect(rows[3]?.cells[2]?.textContent).toBe(
        `${example.unallocated}\u00a0₫`,
      );
      expect(
        container.querySelector('.allocation-preview .warning') !== null,
      ).toBe(example.warning);
    } finally {
      act(/** Unmount the preview. @returns No value. */ () => root.unmount());
      container.remove();
    }
  },
);
