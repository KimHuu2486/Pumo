/** Purpose: Verify BUG-07 reconciliation controls and submitted balances in the wallet workspace.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { WalletManager } from './WalletManager';

vi.mock(
  '../../app/use-workspace',
  /** Supplies workspace services used by WalletManager. @returns Workspace hook stub. */ () => ({
    useWorkspace:
      /** Provides stable session services. @returns Session services. */ () => ({
        reload: vi.fn(),
        token: '',
      }),
  }),
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it('renders confirmedBalanceVnd input and enables SePay unlink while awaitingReconciliation is true', /** Exercises BUG-07 / TC-053 through the mounted wallet manager. @returns Completion of UI assertions. */ async () => {
  const ledger = createPhase2Ledger();
  ledger.sources = [
    {
      ...ledger.sources[0]!,
      id: 'sepay-wallet',
      name: 'SePay test',
      mode: 'linked',
      kind: 'manual',
      provider: 'sepay',
      linkedAccountId: 'sepay-account',
      linkedBalance: 500000,
      awaitingReconciliation: true,
    },
  ];
  ledger.transactions = [];
  const dispatch = vi.fn().mockResolvedValue(undefined);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(
      /** Mounts the wallet workspace. @returns No value. */ async () => {
        root.render(<WalletManager ledger={ledger} dispatch={dispatch} />);
      },
    );
    expect(container.textContent).toContain('Chờ đối soát');
    const input = container.querySelector<HTMLInputElement>(
      '.sepay-reconcile-form input',
    )!;
    expect(
      container.querySelector(`label[for="${input.id}"]`)?.textContent,
    ).toBe('Số dư thực tế trên ngân hàng');
    const unlink = Array.from(container.querySelectorAll('button')).find(
      /** Finds unlink action. @param button Rendered button. @returns Match flag. */ (
        button,
      ) => button.textContent === 'Ngắt liên kết',
    )!;
    expect(unlink.disabled).toBe(false);
    await act(
      /** Enters the owner-confirmed bank balance. @returns No value. */ async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(input, '420000');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      },
    );
    await act(
      /** Submits reconciliation. @returns No value. */ async () => {
        input
          .closest('form')!
          .dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
      },
    );
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: 'sepay-wallet',
        confirmedBalanceVnd: 420000,
      }),
    );
    expect(container.textContent).toContain('Đã xác nhận số dư');
    await act(
      /** Opens unlink review while the supplied wallet is still awaiting reconciliation. @returns No value. */ async () => {
        unlink.click();
      },
    );
    const confirm =
      document.querySelector<HTMLButtonElement>('.modal button.primary') ??
      Array.from(document.querySelectorAll('button')).find(
        /** Finds the explicit unlink confirmation. @param button Rendered button. @returns Match flag. */ (
          button,
        ) =>
          button.textContent === 'Ngắt liên kết và tự ghi giao dịch từ bây giờ',
      );
    expect(confirm).toBeTruthy();
    await act(
      /** Confirms unlinking. @returns No value. */ async () => {
        confirm!.click();
      },
    );
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'unlinkSource',
        operationId: expect.any(String),
        walletId: 'sepay-wallet',
        accountId: 'sepay-account',
      }),
    );
  } finally {
    act(/** Unmounts the workspace. @returns No value. */ () => root.unmount());
    container.remove();
  }
});
