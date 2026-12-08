/**
 * Purpose: Verify TransactionDetails displays accurate purpose/source labels and hides edit/delete link on internal transfers and closed-goal expenses.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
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

describe('TransactionDetails', /** Groups component tests for WEB-BUG-07 labels and mutability rules. @returns No value. */ () => {
  let container: HTMLDivElement;
  let root: Root;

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

  it('opens classification from a pending deep link and keeps confirmed and history links read-only', /** Verifies R2-WEB-02 (#136) selects the actionable modal only for pending-section unclassified entries. @returns Promise settling after assertions. */ async () => {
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
  });

  it('renders accurate purpose/source labels for confirmed income and archived wallets while hiding edit link on closed-goal and internal transfer entries', /** Verifies all WEB-BUG-07 label and edit-link rules across API and Sandbox modes. @returns Promise settling after assertions. */ async () => {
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
  });
});
