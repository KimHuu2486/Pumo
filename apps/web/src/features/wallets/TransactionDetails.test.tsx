/**
 * Purpose: Verify transaction labels, transfer deletion review, and read-only details for ineligible transfers and closed-goal expenses.
 * @vitest-environment happy-dom
 */
import { act, useState, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { LedgerState, LedgerTransaction } from '../../app/models/index';

const mockState = vi.hoisted(
  /** Initializes hoisted apiMode flag for API vs Sandbox verification. @returns Mutable test state. */ () => ({
    apiMode: true,
  }),
);

vi.mock(
  '../../app/use-workspace',
  /** Supplies wallet workspace services for route-driven dialogs. @returns Workspace hook mock. */ () => ({
    /** Provides inert services for read and classify dialogs. @returns Mock workspace services. */
    useWorkspace: () => ({
      token: 'jwt-test',
      reload: vi.fn(),
      refreshAfterWrite: vi.fn(),
    }),
  }),
);

vi.mock(
  '../../app/data/api-client',
  /** Mocks apiMode while forwarding remaining exports. @returns Mock api-client module. */ async () => {
    const actual = await vi.importActual<
      typeof import('../../app/data/api-client')
    >('../../app/data/api-client');
    return {
      ...actual,
      get apiMode(): boolean {
        return mockState.apiMode;
      },
    };
  },
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe(
  'TransactionDetails',
  /** Groups component tests for WEB-BUG-07 labels and mutability rules. @returns No value. */ () => {
    let container: HTMLDivElement;
    let root: Root;

    /** Creates two manual transfer legs with known wallet balance changes. @returns Ledger and one leg of the pair. */
    function manualPair(): {
      ledger: LedgerState;
      outgoing: LedgerTransaction;
    } {
      const ledger = createPhase2Ledger();
      const from = {
        ...ledger.sources[0]!,
        name: 'Ví chuyển',
        openingBalance: 1_000_000,
      };
      const to = {
        ...ledger.sources[1]!,
        name: 'Ví nhận',
        openingBalance: 300_000,
      };
      ledger.sources = [from, to];
      ledger.allocations = [];
      ledger.schedules = [];
      ledger.occurrences = [];
      const outgoing: LedgerTransaction = {
        id: 'delete-outgoing',
        type: 'expense',
        sourceId: from.id,
        purposeId: '',
        amount: 200_000,
        occurredAt: '2026-11-11T10:00:00+07:00',
        note: '',
        sequence: 1,
        internal: true,
        transferId: 'delete-pair',
        origin: 'manual',
        classification: 'confirmed',
      };
      ledger.transactions = [
        outgoing,
        {
          ...outgoing,
          id: 'delete-incoming',
          type: 'income',
          sourceId: to.id,
          sequence: 2,
        },
      ];
      return { ledger, outgoing };
    }

    /** Finds a dialog action by its visible text. @param label Button label. @returns Matching button, if present. */
    function action(label: string): HTMLButtonElement | undefined {
      return Array.from(
        container.querySelectorAll<HTMLButtonElement>('dialog button'),
      ).find(
        /** Matches the button label. @param button Dialog button. @returns Whether the label matches. */
        (button) => button.textContent?.trim() === label,
      );
    }

    beforeEach(
      /** Mounts a fresh DOM host before each test. @returns No value. */ () => {
        mockState.apiMode = true;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
      },
    );

    afterEach(
      /** Unmounts rendered tree and clears module cache after each test. @returns No value. */ () => {
        act(
          /** Unmounts React root. @returns No value. */ () => {
            root.unmount();
          },
        );
        container.remove();
        vi.resetModules();
        vi.restoreAllMocks();
      },
    );

    it.each([true, false])(
      'previews and removes both manual transfer rows after confirmation (API mode %s)',
      /** Exercises the detail action in both modes through the wallet save flow. @param apiMode Whether the wallet manager uses API preview mode. @returns Promise settling after confirmation. */ async (
        apiMode,
      ) => {
        mockState.apiMode = apiMode;
        const { WalletManager } = await import('./WalletManager');
        const { applyFinance } =
          await import('../../app/domain/phase2-finance');
        const { ledger, outgoing } = manualPair();
        const saved = vi.fn<(command: FinanceCommand) => void>();

        /** Applies confirmed commands and refreshes history. @returns Stateful wallet manager. */
        function WalletHarness(): JSX.Element {
          const [current, setCurrent] = useState(ledger);
          /** Saves the command and displays its resulting ledger. @param command Confirmed finance command. @returns Promise settling after the state update. */
          async function dispatch(command: FinanceCommand): Promise<void> {
            saved(command);
            setCurrent(applyFinance(current, command));
          }
          return (
            <WalletManager
              ledger={current}
              dispatch={dispatch}
              section="transactions"
            />
          );
        }

        act(
          /** Mounts history with the manual pair. @returns Nothing. */ () =>
            root.render(<WalletHarness />),
        );
        expect(container.querySelectorAll('.transaction-row')).toHaveLength(2);
        act(
          /** Opens the outgoing leg. @returns Nothing. */ () =>
            container
              .querySelector<HTMLButtonElement>(`[data-id="${outgoing.id}"]`)!
              .click(),
        );
        expect(container.querySelector('dialog')?.textContent).not.toContain(
          'Sửa hoặc xóa',
        );
        expect(container.querySelector('dialog')?.textContent).not.toContain(
          'Giao dịch chuyển nội bộ này chỉ được phép xem.',
        );
        expect(container.querySelector('dialog')?.textContent).not.toContain(
          'Để điều chỉnh, ghi nhận khoản chuyển ngược chiều.',
        );
        expect(action('Xóa khoản chuyển')).toBeDefined();
        act(
          /** Opens the transfer deletion review. @returns Nothing. */ () =>
            action('Xóa khoản chuyển')!.click(),
        );
        expect(saved).not.toHaveBeenCalled();
        expect(container.querySelector('dialog')?.textContent).toContain(
          'Cả hai giao dịch chuyển đi và nhận vào sẽ bị xóa khỏi lịch sử.',
        );
        const rows = container.querySelectorAll('.impact-delta-row');
        expect(rows).toHaveLength(2);
        expect(rows[0]?.textContent).toMatch(
          /Ví chuyển.*800\.000.*1\.000\.000/,
        );
        expect(rows[1]?.textContent).toMatch(/Ví nhận.*500\.000.*300\.000/);

        await act(
          /** Confirms the pair removal. @returns Promise for the confirmation event. */ async () =>
            action('Xóa cả hai giao dịch')!.click(),
        );
        expect(saved).toHaveBeenCalledExactlyOnceWith({
          type: 'deleteTransferSources',
          transferId: outgoing.transferId,
        });
        expect(container.querySelectorAll('.transaction-row')).toHaveLength(0);
        expect(container.querySelector('dialog')).toBeNull();
      },
    );

    it(
      'allows API confirmation when the ledger snapshot warns about the restored balance',
      /** Verifies the local warning stays visible and the API can decide whether to delete. @returns Promise settling after confirmation. */ async () => {
        const { WalletManager } = await import('./WalletManager');
        const { ledger, outgoing } = manualPair();
        ledger.transactions.push({
          ...outgoing,
          id: 'spend-received-balance',
          sourceId: ledger.sources[1]!.id,
          amount: 500_000,
          sequence: 3,
          internal: false,
          transferId: undefined,
        });
        const dispatch = vi.fn<(_command: FinanceCommand) => Promise<void>>(
          /** Simulates a successful response from the server. @returns Resolved response. */ () =>
            Promise.resolve(),
        );
        act(
          /** Mounts history with the receiving wallet's available balance spent. @returns Nothing. */ () =>
            root.render(
              <WalletManager
                ledger={ledger}
                dispatch={dispatch}
                section="transactions"
              />,
            ),
        );
        act(
          /** Opens the outgoing transfer leg. @returns Nothing. */ () =>
            container
              .querySelector<HTMLButtonElement>(`[data-id="${outgoing.id}"]`)!
              .click(),
        );
        act(
          /** Opens the pair deletion review. @returns Nothing. */ () =>
            action('Xóa khoản chuyển')!.click(),
        );
        const dialog = container.querySelector('dialog');
        expect(dialog?.querySelector('[role="alert"]')?.textContent).toBe(
          'Số dư sau giao dịch không hợp lệ.',
        );
        const confirm = action('Xóa cả hai giao dịch');
        expect(confirm?.disabled).toBe(false);
        await act(
          /** Submits the deletion to the server. @returns Promise settling after the click. */ async () =>
            confirm!.click(),
        );
        expect(dispatch).toHaveBeenCalledExactlyOnceWith({
          type: 'deleteTransferSources',
          transferId: outgoing.transferId,
        });
      },
    );

    it(
      'keeps a transfer with a synced leg read-only',
      /** Verifies a manual-side detail still checks the synced counterpart. @returns Promise settling after rendering details. */ async () => {
        const { TransactionDetails } = await import('./TransactionDetails');
        const { ledger, outgoing } = manualPair();
        ledger.transactions[1]!.origin = 'sync';
        ledger.transactions[1]!.externalId = 'provider-entry';
        act(
          /** Mounts the manual leg of an ineligible pair. @returns Nothing. */ () =>
            root.render(
              <TransactionDetails
                state={ledger}
                transaction={outgoing}
                onClose={vi.fn()}
                onDeleteTransfer={vi.fn()}
              />,
            ),
        );
        expect(action('Xóa khoản chuyển')).toBeUndefined();
        expect(container.querySelector('dialog p.caption')?.textContent).toBe(
          'Giao dịch chuyển nội bộ này chỉ được phép xem. Để điều chỉnh, ghi nhận khoản chuyển ngược chiều.',
        );
        expect(container.querySelector('dialog')?.textContent).not.toContain(
          'Sửa hoặc xóa',
        );
      },
    );

    it(
      'opens classification from a pending deep link and keeps confirmed and history links read-only',
      /** Verifies R2-WEB-02 (#136) selects the actionable modal only for pending-section unclassified entries. @returns Promise settling after assertions. */ async () => {
        const { WalletManager } = await import('./WalletManager');
        const ledger = createPhase2Ledger();
        const transaction: LedgerTransaction = {
          ...ledger.transactions[0]!,
          id: 'pending-link',
          classification: 'pending',
          origin: 'sync',
          internal: false,
        };
        ledger.transactions = [transaction];
        const query = new URLSearchParams({ transactionId: transaction.id });
        act(
          /** Follows the overview link to the pending queue. @returns No value. */ () =>
            root.render(
              <WalletManager
                ledger={ledger}
                dispatch={vi.fn()}
                section="pending"
                query={query}
              />,
            ),
        );
        expect(container.querySelector('dialog form')).not.toBeNull();
        expect(container.querySelector('dialog')?.textContent).toContain(
          'Phân loại',
        );
        const archivedLedger: LedgerState = {
          ...ledger,
          sources: ledger.sources.map(
            /** Marks the transaction source wallet as archived. @param item Source wallet. @returns Updated source wallet. */ (
              item,
            ) =>
              item.id === transaction.sourceId
                ? { ...item, status: 'archived', active: false }
                : item,
          ),
        };
        act(
          /** Opens a pending entry whose source wallet is archived. @returns No value. */ () =>
            root.render(
              <WalletManager
                ledger={archivedLedger}
                dispatch={vi.fn()}
                section="pending"
                query={query}
              />,
            ),
        );
        expect(container.querySelector('dialog form')).toBeNull();
        act(
          /** Opens the same entry from history. @returns No value. */ () =>
            root.render(
              <WalletManager
                ledger={ledger}
                dispatch={vi.fn()}
                section="transactions"
                query={query}
              />,
            ),
        );
        expect(container.querySelector('dialog form')).toBeNull();
        transaction.classification = 'confirmed';
        act(
          /** Opens a confirmed entry from a stale pending link. @returns No value. */ () =>
            root.render(
              <WalletManager
                ledger={ledger}
                dispatch={vi.fn()}
                section="pending"
                query={query}
              />,
            ),
        );
        expect(container.querySelector('dialog form')).toBeNull();
      },
    );

    it(
      'renders accurate purpose/source labels for confirmed income and archived wallets while hiding edit link on closed-goal and internal transfer entries',
      /** Verifies all WEB-BUG-07 label and edit-link rules across API and Sandbox modes. @returns Promise settling after assertions. */ async () => {
        const base = createPhase2Ledger();
        const state: LedgerState = {
          ...base,
          sources: [
            ...base.sources,
            {
              id: 'source-archived',
              name: 'Ví lưu trữ cũ',
              openingBalance: 0,
              active: false,
              kind: 'manual',
              status: 'archived',
              mode: 'manual',
              sourceType: 'cash',
              syncBatchIds: [],
              color: '#666666',
              icon: 'wallet',
            },
          ],
          goals: [
            ...base.goals,
            {
              id: 'goal-closed',
              name: 'Mục tiêu đã xong',
              target: 500_000,
              held: 0,
              used: 500_000,
              status: 'completed',
              auto: false,
              priority: 1,
              plannedAmount: 0,
              color: '#00583B',
              icon: 'target',
            },
          ],
        };

        const confirmedIncome: LedgerTransaction = {
          id: 'tx-income-confirmed',
          amount: 2_000_000,
          type: 'income',
          sourceId: 'source-archived',
          purposeId: '',
          occurredAt: '2026-11-11T09:00:00+07:00',
          note: 'Lương tháng 11',
          sequence: 100,
          internal: false,
          origin: 'manual',
          classification: 'confirmed',
        };
        const closedGoalExpense: LedgerTransaction = {
          id: 'tx-closed-goal',
          amount: 100_000,
          type: 'expense',
          sourceId: 'source-cash',
          purposeId: '',
          goalId: 'goal-closed',
          occurredAt: '2026-11-11T10:00:00+07:00',
          note: 'Chi từ mục tiêu đã đóng',
          sequence: 101,
          internal: false,
          origin: 'manual',
          classification: 'confirmed',
        };
        const internalTransfer: LedgerTransaction = {
          id: 'tx-internal-transfer',
          amount: 300_000,
          type: 'expense',
          sourceId: 'source-cash',
          purposeId: '',
          occurredAt: '2026-11-11T11:00:00+07:00',
          note: 'Chuyển sang ngân hàng',
          sequence: 102,
          internal: true,
          transferId: 'tr-1',
          origin: 'manual',
          classification: 'confirmed',
        };

        // 1. API mode checks
        const { TransactionDetails: ApiDetails } =
          await import('./TransactionDetails');

        // Confirmed manual income with archived wallet -> "Không áp dụng" (not "Giao dịch nội bộ") and shows "Ví lưu trữ cũ" (not "Ví đã xóa")
        act(
          /** Renders confirmed income with archived source wallet. @returns No value. */ () => {
            root.render(
              <ApiDetails
                state={state}
                transaction={confirmedIncome}
                onClose={vi.fn()}
              />,
            );
          },
        );
        expect(container.textContent).not.toContain('Giao dịch nội bộ');
        expect(container.textContent).toContain('Không áp dụng');
        expect(container.textContent).toContain('Ví lưu trữ cũ');
        expect(container.textContent).not.toContain('Ví đã xóa');

        // BUG-12 (#118), TC-062/TC-082: closed-goal expenses remain read-only.
        // Closed-goal expense in API mode -> hides "Sửa hoặc xóa"
        act(
          /** Renders closed-goal expense in API mode. @returns No value. */ () => {
            root.render(
              <ApiDetails
                state={state}
                transaction={closedGoalExpense}
                onClose={vi.fn()}
              />,
            );
          },
        );
        expect(container.textContent).not.toContain('Sửa hoặc xóa');

        // Internal transfer -> shows "Giao dịch nội bộ" and hides "Sửa hoặc xóa"
        act(
          /** Renders internal transfer in API mode. @returns No value. */ () => {
            root.render(
              <ApiDetails
                state={state}
                transaction={internalTransfer}
                onClose={vi.fn()}
              />,
            );
          },
        );
        expect(container.textContent).toContain('Giao dịch nội bộ');
        expect(container.textContent).not.toContain('Sửa hoặc xóa');

        // 2. Sandbox mode checks (apiMode = false)
        act(
          /** Unmounts API-mode tree before switching to Sandbox mode. @returns No value. */ () => {
            root.unmount();
          },
        );
        vi.resetModules();
        mockState.apiMode = false;
        root = createRoot(container);
        const { TransactionDetails: SandboxDetails } =
          await import('./TransactionDetails');

        act(
          /** Renders closed-goal expense in Sandbox mode. @returns No value. */ () => {
            root.render(
              <SandboxDetails
                state={state}
                transaction={closedGoalExpense}
                onClose={vi.fn()}
              />,
            );
          },
        );
        expect(container.textContent).not.toContain('Sửa hoặc xóa');

        act(
          /** Renders internal transfer in Sandbox mode. @returns No value. */ () => {
            root.render(
              <SandboxDetails
                state={state}
                transaction={internalTransfer}
                onClose={vi.fn()}
              />,
            );
          },
        );
        expect(container.textContent).not.toContain('Sửa hoặc xóa');
      },
    );
  },
);
