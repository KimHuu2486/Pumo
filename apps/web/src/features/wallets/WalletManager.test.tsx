/** Purpose: Verify BUG-07 reconciliation controls and submitted balances in the wallet workspace.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { formatMoney } from '../../app/domain/money';
import { isActionablePendingTransaction } from '../../app/domain/phase2-selectors';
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

it(
  'renders confirmedBalanceVnd input and enables SePay unlink while awaitingReconciliation is true',
  /** Exercises BUG-07 / TC-053 through the mounted wallet manager. @returns Completion of UI assertions. */ async () => {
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
        excludeBalanceUntil: '2099-01-01T00:00:00Z',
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
      expect(container.textContent).toContain('Chưa tính vào tổng tài sản');
      const toggle =
        container.querySelector<HTMLButtonElement>('.wallet-row-toggle')!;
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      await act(
        /** Reveal the reconciliation form. @returns No value. */ async () => {
          toggle.click();
        },
      );
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      const input = container.querySelector<HTMLInputElement>(
        '.sepay-reconcile-form input',
      )!;
      expect(
        container.querySelector(`label[for="${input.id}"]`)?.textContent,
      ).toBe('Số dư thực tế trên ngân hàng');
      const unlink = Array.from(container.querySelectorAll('button')).find(
        /** Finds unlink action. @param button Rendered button. @returns Match flag. */ (
          button,
        ) => button.textContent?.trim() === 'Ngắt liên kết',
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
            button.textContent ===
            'Ngắt liên kết và tự ghi giao dịch từ bây giờ',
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
      act(
        /** Unmounts the workspace. @returns No value. */ () => root.unmount(),
      );
      container.remove();
    }
  },
);

it(
  'keeps pending movements of archived wallets with a restore hint and drops those of deleted wallets',
  /** Covers the pending queue for recoverable and permanently deleted source wallets. @returns Completion of UI assertions. */ async () => {
    const ledger = createPhase2Ledger();
    const base = ledger.sources[0]!;
    ledger.sources = [
      { ...base, id: 'archived-wallet', status: 'archived', active: false },
      { ...base, id: 'deleted-wallet', status: 'deleted', active: false },
    ];
    const baseTransaction = ledger.transactions[0]!;
    /** Builds a synced movement waiting for classification. @param id Source wallet and transaction ID. @param note Visible transaction note. @returns Pending transaction. */
    const pendingOn = (id: string, note: string) => ({
      ...baseTransaction,
      id,
      sourceId: id,
      note,
      origin: 'sync' as const,
      classification: 'pending' as const,
    });
    ledger.transactions = [
      pendingOn('archived-wallet', 'Giao dịch ví lưu trữ'),
      pendingOn('deleted-wallet', 'Giao dịch ví đã xóa'),
    ];
    expect(
      ledger.transactions.map(
        /** Applies the pending-queue rule. @param tx Ledger transaction. @returns Whether it is actionable. */ (
          tx,
        ) => isActionablePendingTransaction(ledger, tx),
      ),
    ).toEqual([true, false]);

    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(
        /** Mounts the pending classification tab. @returns No value. */ async () => {
          root.render(
            <WalletManager
              ledger={ledger}
              dispatch={vi.fn()}
              section="pending"
            />,
          );
        },
      );
      expect(container.textContent).toContain('Giao dịch ví lưu trữ');
      expect(container.textContent).not.toContain('Giao dịch ví đã xóa');
      expect(container.textContent).toContain('Ví nguồn đang lưu trữ');
      expect(
        container.querySelector('a[href="#/wallets/archived"]'),
      ).not.toBeNull();
      const classify = Array.from(container.querySelectorAll('button')).find(
        /** Finds the classify action. @param button Rendered button. @returns Match flag. */ (
          button,
        ) => button.getAttribute('aria-label') === 'Phân loại ngay',
      );
      expect(classify?.disabled).toBe(true);
    } finally {
      act(
        /** Unmounts the workspace. @returns No value. */ () => root.unmount(),
      );
      container.remove();
    }
  },
);

it(
  'shows a recoverable wallet type and balance with a labelled restore input',
  /** Opens the restore form and verifies the recoverable and expired cards. @returns No value. */ () => {
    const ledger = createPhase2Ledger();
    const archived = {
      ...ledger.sources[0]!,
      name: 'Ví lưu trữ còn hạn',
      sourceType: 'cash' as const,
      mode: 'manual' as const,
      status: 'archived' as const,
      active: false,
      openingBalance: 123_456,
      expiresAt: '2026-12-01T10:00:00+07:00',
    };
    ledger.sources = [
      archived,
      { ...archived, id: 'expired', expiresAt: '2026-11-01T10:00:00+07:00' },
    ];
    ledger.transactions = [];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-23T10:00:00+07:00'));
    try {
      act(
        /** Opens the archived wallet tab. @returns No value. */ () => {
          root.render(
            <WalletManager
              ledger={ledger}
              dispatch={vi.fn()}
              section="archived"
            />,
          );
        },
      );
      const recoverable = container.querySelector('.wallet-inbox-row');
      const expired = container.querySelector('.wallet-expired');
      expect(recoverable?.querySelector('.phase2-badge')?.textContent).toBe(
        'Tiền mặt',
      );
      expect(recoverable?.textContent).toContain('Ghi thủ công');
      expect(recoverable?.querySelector('.ledger-amount')?.textContent).toBe(
        formatMoney(123_456),
      );
      expect(expired?.textContent).toContain('1 ví đã hết hạn khôi phục');
      expect(expired?.querySelector('.ledger-amount')).toBeNull();
      act(
        /** Opens the restore review. @returns No value. */ () =>
          recoverable?.querySelector('button')?.click(),
      );
      expect(
        container.querySelector('label[for="restore-wallet-name"]')
          ?.textContent,
      ).toBe('Tên ví khi khôi phục');
      expect(
        container.querySelector<HTMLInputElement>('#restore-wallet-name')
          ?.value,
      ).toBe(archived.name);
      expect(recoverable?.textContent).toContain('Xóa vĩnh viễn');
    } finally {
      act(
        /** Unmounts the workspace. @returns No value. */ () => root.unmount(),
      );
      vi.useRealTimers();
      container.remove();
    }
  },
);

it.each([true, false])(
  'keeps deleted goal expenses readable in history (local record: %s)',
  /** Covers the sandbox deletion record and the omitted HTTP goal. @param keepGoal Whether the ledger retains a deletion record. @returns No value. */ (
    keepGoal,
  ) => {
    const ledger = createPhase2Ledger();
    const goal = ledger.goals[0]!;
    ledger.goals = keepGoal
      ? [
          {
            ...goal,
            status: 'cancelled',
            held: 0,
            deletedAt: '2026-11-11T18:00:00+07:00',
          },
        ]
      : [];
    const transaction = {
      ...ledger.transactions[0]!,
      type: 'expense' as const,
      purposeId: '',
      goalId: goal.id,
    };
    ledger.transactions = [transaction];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      act(
        /** Mounts history filtered to the transaction's goal. @returns No value. */ () => {
          root.render(
            <WalletManager
              ledger={ledger}
              dispatch={vi.fn()}
              section="transactions"
              query={new URLSearchParams({ goalId: goal.id })}
            />,
          );
        },
      );
      const row =
        container.querySelector<HTMLButtonElement>('.transaction-row')!;
      expect(row.querySelector('small')?.textContent).toContain(
        'Mục tiêu đã xóa',
      );
      expect(row.textContent).not.toContain(goal.name);
      act(
        /** Opens the preserved transaction. @returns No value. */ () =>
          row.click(),
      );
      expect(container.querySelector('dialog')?.textContent).toContain(
        'Mục tiêu đã xóa',
      );
      expect(container.querySelector('dialog')?.textContent).not.toContain(
        'Chỉnh sửa',
      );
    } finally {
      act(
        /** Unmounts the workspace. @returns No value. */ () => root.unmount(),
      );
      container.remove();
    }
  },
);

it(
  'pre-fills pending expense suggestions from rules and excludes archived wallets from the tab badge',
  /** Verifies suggest-only inline prefill, batch approval button and active-only badge count. @returns No value. */ () => {
    const ledger = createPhase2Ledger();
    const activeSource = ledger.sources[0]!;
    const archivedSource = {
      ...activeSource,
      id: 'archived-src',
      status: 'archived' as const,
      active: false,
      expiresAt: '2026-12-01T10:00:00+07:00',
    };
    const expensePurpose = ledger.purposes.find(
      /** Finds an active expense purpose. @param p Purpose wallet. @returns Match flag. */ (
        p,
      ) => p.kind === 'expense' && p.active,
    )!;
    ledger.sources = [activeSource, archivedSource];
    ledger.transactions = [
      {
        id: 'pending-active',
        amount: 45_000,
        type: 'expense',
        sourceId: activeSource.id,
        purposeId: '',
        occurredAt: '2026-11-11T09:00:00+07:00',
        note: 'MBVCB.12345.GRABFOOD',
        sequence: 1,
        internal: false,
        origin: 'sync',
        classification: 'pending',
      },
      {
        id: 'pending-archived',
        amount: 20_000,
        type: 'expense',
        sourceId: archivedSource.id,
        purposeId: '',
        occurredAt: '2026-11-11T08:00:00+07:00',
        note: 'GRABFOOD cũ',
        sequence: 2,
        internal: false,
        origin: 'sync',
        classification: 'pending',
      },
    ];
    ledger.classificationRules = [
      {
        id: 'rule-grabfood',
        pattern: 'GRABFOOD',
        isExpense: true,
        purposeId: expensePurpose.id,
        createdAt: '2026-11-10T00:00:00+07:00',
      },
    ];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      act(
        /** Renders pending tab with rule-matched active and archived items. @returns No value. */ () => {
          root.render(
            <WalletManager
              ledger={ledger}
              dispatch={vi.fn()}
              section="pending"
            />,
          );
        },
      );
      expect(container.textContent).toContain('Gợi ý · ' + expensePurpose.name);
      expect(container.querySelector('.pending-panel')).toBeNull();
      act(
        /** Expand active row. @returns Nothing. */ () =>
          container
            .querySelector<HTMLButtonElement>('.pending-toggle:not([disabled])')
            ?.click(),
      );
      expect(container.textContent).toContain('Gợi ý theo quy tắc: GRABFOOD');
      expect(
        container.querySelector<HTMLSelectElement>('#classify-target')?.value,
      ).toBe('purpose:' + expensePurpose.id);
      expect(
        container.querySelector('#classify-mode option[value=goal]'),
      ).toBeNull();
      expect(container.querySelector('.classification-skip')?.textContent).toBe(
        'Bỏ qua',
      );
      const pendingTab = container.querySelector('a[href="#/wallets/pending"]');
      expect(pendingTab?.textContent).toContain('1');
      expect(pendingTab?.textContent).not.toContain('2');
    } finally {
      act(
        /** Unmounts the workspace. @returns No value. */ () => root.unmount(),
      );
      container.remove();
    }
  },
);

it(
  'caps batch approve label at 100 items and surfaces quickClassify errors outside modal',
  /** Verifies batch slice capping and inline error display when quick classify fails. @returns Completion after assertions. */ async () => {
    const ledger = createPhase2Ledger();
    const activeSource = ledger.sources[0]!;
    const expensePurpose = ledger.purposes.find(
      /** Finds an active expense purpose. @param p Purpose wallet. @returns Match flag. */ (
        p,
      ) => p.kind === 'expense' && p.active,
    )!;
    ledger.sources = [activeSource];
    ledger.transactions = Array.from(
      { length: 105 },
      /** Generates pending expense rows matching GRABFOOD. @param _ Unused item. @param index Row index. @returns Pending transaction. */ (
        _,
        index,
      ) => ({
        id: `pending-${index}`,
        amount: 10_000,
        type: 'expense' as const,
        sourceId: activeSource.id,
        purposeId: '',
        occurredAt: '2026-11-11T09:00:00+07:00',
        note: `GRABFOOD ${index}`,
        sequence: index + 1,
        internal: false,
        origin: 'sync' as const,
        classification: 'pending' as const,
      }),
    );
    ledger.classificationRules = [
      {
        id: 'rule-grabfood',
        pattern: 'GRABFOOD',
        isExpense: true,
        purposeId: expensePurpose.id,
        createdAt: '2026-11-10T00:00:00+07:00',
      },
    ];
    const dispatch = vi.fn().mockRejectedValueOnce(new Error('Lỗi batch 409'));
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      act(
        /** Renders pending tab with 105 matched expenses. @returns No value. */ () => {
          root.render(
            <WalletManager
              ledger={ledger}
              dispatch={dispatch}
              section="pending"
            />,
          );
        },
      );
      const batchButton = Array.from(container.querySelectorAll('button')).find(
        /** Finds the batch approval button. @param button Button element. @returns Match flag. */ (
          button,
        ) => button.textContent?.includes('Duyệt 100/105 khoản chi'),
      );
      expect(batchButton).toBeTruthy();
      await act(
        /** Clicks batch approval to verify payload cap and error surfacing. @returns Completion promise. */ async () => {
          batchButton!.click();
          await Promise.resolve();
        },
      );
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch.mock.calls[0]![0].items).toHaveLength(100);
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        'Lỗi batch 409',
      );
    } finally {
      act(
        /** Unmounts the workspace. @returns No value. */ () => root.unmount(),
      );
      container.remove();
    }
  },
);

/** Mount pending items with two eligible expenses in the first wallet. @returns Filtered manager and rerender controls. */
function filteredInbox() {
  const ledger = createPhase2Ledger();
  const [first, second] = ledger.sources;
  const purpose = ledger.purposes.find(
    /** Identify usable purpose. @param item Wallet. @returns Match. */ (
      item,
    ) => item.active && item.kind === 'expense',
  )!;
  ledger.transactions = [first!, second!, first!].map(
    /** Generate matched rows with equal timestamps. @param source Wallet. @param index Position. @returns Pending expense. */ (
      source,
      index,
    ) => ({
      id: 'row-' + index,
      sourceId: source.id,
      amount: 10000,
      purposeId: '',
      internal: false,
      origin: 'sync' as const,
      type: 'expense' as const,
      classification: 'pending' as const,
      sequence: index + 1,
      occurredAt: '2026-11-11T09:00:00+07:00',
      note: 'GRABFOOD ' + index,
    }),
  );
  ledger.classificationRules = [
    {
      id: 'food-rule',
      pattern: 'GRABFOOD',
      isExpense: true,
      purposeId: purpose.id,
      createdAt: '2026-11-10T00:00:00+07:00',
    },
  ];
  const dispatch = vi.fn().mockResolvedValue(undefined);
  const container = document.createElement('div');
  const root = createRoot(container);
  /** Apply a new snapshot to the same component. @returns Nothing. */
  function render() {
    act(
      /** Refresh pending transactions. @returns Nothing. */ () =>
        root.render(
          <WalletManager
            ledger={{ ...ledger }}
            dispatch={dispatch}
            section="pending"
          />,
        ),
    );
  }
  render();
  act(
    /** Reveal filters. @returns Nothing. */ () =>
      container.querySelector<HTMLButtonElement>('.filter-button')!.click(),
  );
  const select = container.querySelector<HTMLSelectElement>(
    'select[aria-label="Ví nguồn"]',
  )!;
  act(
    /** Filter by source. @returns Nothing. */ () => {
      select.value = first!.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
  );
  return { container, select, dispatch, ledger, render, root };
}

it(
  'approves only matching rows in descending sequence for equal timestamps',
  /** Verify the filtered batch payload. @returns Completion. */ async () => {
    const { root, dispatch, container } = filteredInbox();
    try {
      await act(
        /** Send current batch. @returns Completion. */ async () => {
          container
            .querySelector<HTMLButtonElement>(
              '.wallet-pending-toolbar .primary',
            )!
            .click();
        },
      );
      expect(dispatch.mock.calls[0]![0].items).toEqual([
        expect.objectContaining({ transactionId: 'row-2' }),
        expect.objectContaining({ transactionId: 'row-0' }),
      ]);
    } finally {
      act(/** Release manager. @returns Nothing. */ () => root.unmount());
    }
  },
);

it(
  'clears a depleted wallet filter and shows remaining movements',
  /** Verify the filter, count and rows stay aligned. @returns Nothing. */ () => {
    const { root, container, ledger, select, render } = filteredInbox();
    try {
      expect(container.querySelectorAll('.pending-item')).toHaveLength(2);
      ledger.transactions = [ledger.transactions[1]!];
      render();
      expect(select.value).toBe('');
      expect(
        container.querySelector('.filter-button')?.textContent?.trim(),
      ).toBe('Lọc');
      expect(container.querySelector('.pending-item')?.textContent).toContain(
        'GRABFOOD 1',
      );
    } finally {
      act(/** Release manager. @returns Nothing. */ () => root.unmount());
    }
  },
);
