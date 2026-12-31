/** Purpose: Cover Epic 2 wallet lifecycles, reconciliation, classification and atomic manual transactions through API-mode UI. */
import { expect, test } from '@playwright/test';
import {
  createLedgerOccurrence,
  createLedgerPeriod,
  createLedgerPurpose,
  createLedgerWallet,
  createXePayWallet,
  DEFAULT_FIXED_NOW,
  ledgerApi,
  pushLedgerMovement,
  readMockState,
  setMockFaults,
  startEmptyLedger,
  type LedgerTestBudget,
  type LedgerTestEntry,
  type LedgerTestWallet,
} from './helpers';

test(
  'wallet appearance saves directly and keeps edits after a failed request',
  /** Retry a failed color and icon update without changing the balance. @param fixtures Browser fixture. @returns Completion after verifying persistence. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    const wallet = await createLedgerWallet(page, 'Ví du lịch', 500000);
    await page.goto('#/wallets/sources');
    await page.getByRole('button', { name: 'Chi tiết ví Ví du lịch' }).click();
    await page.getByRole('button', { name: 'Tùy chọn ví Ví du lịch' }).click();
    await page
      .getByRole('button', { name: 'Đổi biểu tượng & màu sắc' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Tùy chỉnh giao diện ví' });
    const save = dialog.getByRole('button', { name: 'Lưu giao diện' });
    await expect(save).toBeDisabled();
    const color = dialog.getByLabel('Màu nhận diện', { exact: true });
    const icon = dialog.getByLabel('Biểu tượng', { exact: true });
    await color.fill('#123456');
    await icon.selectOption('travel');
    let release!: () => void;
    const pending = new Promise<void>(
      /** Keep the first request in flight while testing dismissal. @param resolve Resume the request. @returns Nothing. */ (
        resolve,
      ) => {
        release = resolve;
      },
    );
    await page.route(
      `**/ledger/source-wallets/${wallet.id}`,
      /** Reject the first save to exercise retry. @param route Mocked wallet endpoint. @returns Failed response. */ async (
        route,
      ) => {
        await pending;
        await route.fulfill({
          status: 400,
          json: { title: 'Chưa lưu được giao diện.' },
        });
      },
      { times: 1 },
    );
    await save.click();
    try {
      await expect(
        dialog.getByRole('button', { name: 'Đang lưu…' }),
      ).toBeDisabled();
      await expect(
        dialog.getByRole('button', { name: 'Đóng', exact: true }),
      ).toBeDisabled();
      await page.keyboard.press('Escape');
      await page.mouse.click(5, 5);
      await expect(dialog).toBeVisible();
    } finally {
      release();
    }
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(color).toHaveValue('#123456');
    await expect(icon).toHaveValue('travel');
    await save.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const [updated] = await ledgerApi<LedgerTestWallet[]>(
      page,
      'ledger/source-wallets',
    );
    expect(updated).toMatchObject({
      id: wallet.id,
      balanceVnd: 500000,
      color: '#123456',
      icon: 'travel',
    });
  },
);

test(
  'TC-034–TC-042 tạo, sửa, lưu trữ và khôi phục ví nguồn trong 30 ngày',
  /** Verifies source persistence and history preservation through lifecycle UI. @param fixtures Browser fixture. @returns Completion of lifecycle assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    await page.goto('#/wallets/sources');
    await page
      .getByRole('button', { name: '+ Tạo ví nguồn', exact: true })
      .click();
    await page.getByLabel('Tên ví').fill('Tiền mặt du lịch');
    await page.getByLabel('Số dư ban đầu').fill('500000');
    await page.getByRole('button', { name: 'Lưu ví', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const [wallet] = await ledgerApi<LedgerTestWallet[]>(
      page,
      'ledger/source-wallets',
    );
    expect(wallet).toMatchObject({
      name: 'Tiền mặt du lịch',
      balanceVnd: 500000,
    });
    await page
      .getByRole('button', { name: 'Chi tiết ví Tiền mặt du lịch' })
      .click();
    await page
      .getByRole('button', { name: 'Tùy chọn ví Tiền mặt du lịch' })
      .click();
    await page.getByRole('button', { name: 'Sửa ví', exact: true }).click();
    await page.getByLabel('Tên ví').fill('Quỹ du lịch');
    await page.getByRole('button', { name: 'Lưu ví', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Quỹ du lịch', exact: true }),
    ).toBeVisible();
    await ledgerApi(page, 'ledger/transactions', 'POST', {
      requestId: crypto.randomUUID(),
      sourceWalletId: wallet!.id,
      isExpense: false,
      amountVnd: 100000,
      occurredAt: DEFAULT_FIXED_NOW,
      note: 'Thu trước lưu trữ',
    });
    await page.reload();
    await page.getByRole('button', { name: 'Chi tiết ví Quỹ du lịch' }).click();
    await page.getByRole('button', { name: 'Tùy chọn ví Quỹ du lịch' }).click();
    await page
      .getByRole('button', { name: 'Lưu trữ / Xóa ví', exact: true })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Lưu trữ ví', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Quỹ du lịch', exact: true }),
    ).toHaveCount(0);
    await page.getByRole('link', { name: /^Lưu trữ/ }).click();
    await expect(page.getByText('Còn 30 ngày để khôi phục')).toBeVisible();
    await page.getByRole('button', { name: 'Khôi phục ví' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Khôi phục ví', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(
      (await ledgerApi<LedgerTestWallet[]>(page, 'ledger/source-wallets'))[0],
    ).toMatchObject({
      id: wallet!.id,
      name: 'Quỹ du lịch',
      balanceVnd: 600000,
      archivedAt: null,
    });
    await page.goto('#/wallets/transactions');
    await expect(
      page.getByText('Thu trước lưu trữ', { exact: true }),
    ).toBeVisible();
  },
);

test(
  'TC-038 tạm ngưng mục đích thu hồi phần hạn mức chưa dùng',
  /** Verifies pausing preserves spending while releasing the unused reservation. @param fixtures Browser fixture. @returns Completion of budget assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    const wallet = await createLedgerWallet(page, 'Ví chi tiêu', 1000000);
    const purpose = await createLedgerPurpose(page, 'Ăn trưa');
    const period = await createLedgerPeriod(page);
    await ledgerApi(page, `planning/periods/${period.id}/allocations`, 'POST', {
      requestId: crypto.randomUUID(),
      amountVnd: 400000,
      fromPurposeId: null,
      toPurposeId: purpose.id,
    });
    await ledgerApi(page, 'ledger/transactions', 'POST', {
      requestId: crypto.randomUUID(),
      sourceWalletId: wallet.id,
      purposeWalletId: purpose.id,
      isExpense: true,
      amountVnd: 100000,
      occurredAt: DEFAULT_FIXED_NOW,
      note: 'Ăn trước tạm ngưng',
    });
    expect(
      await ledgerApi<LedgerTestBudget>(page, `planning/periods/${period.id}`),
    ).toMatchObject({ confirmedBalanceVnd: 900000, availableVnd: 600000 });
    await page.goto('#/wallets/purposes');
    await page.getByRole('button', { name: 'Chi tiết ví Ăn trưa' }).click();
    await page
      .getByRole('button', { name: 'Tùy chọn mục đích Ăn trưa' })
      .click();
    await page.getByRole('button', { name: 'Tạm ngưng sử dụng' }).click();
    await expect(page.getByRole('dialog')).toContainText('300.000');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Tạm ngưng', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(
      await ledgerApi<LedgerTestBudget>(page, `planning/periods/${period.id}`),
    ).toMatchObject({
      confirmedBalanceVnd: 900000,
      availableVnd: 900000,
      lines: [
        expect.objectContaining({
          purposeId: purpose.id,
          spentVnd: 100000,
          remainingVnd: 0,
        }),
      ],
    });
  },
);

test(
  'TC-052–TC-053 đối soát XePay rồi gỡ liên kết về ví thủ công',
  /** Uses authoritative XePay sync for the mock-supported reconciliation lifecycle. @param fixtures Browser fixture. @returns Completion of reconciliation assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    const { wallet, accountId } = await createXePayWallet(
      page,
      'Ngân hàng đối soát',
      500000,
    );
    await setMockFaults({
      method: 'POST',
      path: `/api/v1/xepay/links/${wallet.id}/sync`,
      status: 502,
      remaining: 1,
    });
    await ledgerApi(
      page,
      `xepay/links/${wallet.id}/sync`,
      'POST',
      undefined,
      502,
    );
    await page.goto('#/wallets/sources');
    await page.reload();
    const card = page.getByRole('article').filter({
      has: page.getByRole('heading', { name: 'Ngân hàng đối soát' }),
    });
    await expect(card.locator('.wallet-row-toggle')).toContainText(
      'Chờ đối soát',
    );
    await card
      .getByRole('button', { name: 'Chi tiết ví Ngân hàng đối soát' })
      .click();
    const options = card.getByRole('button', {
      name: 'Tùy chọn ví Ngân hàng đối soát',
    });
    await options.click();
    await expect(
      card.getByRole('button', { name: 'Ngắt liên kết', exact: true }),
    ).toBeDisabled();
    await page.keyboard.press('Escape');
    await pushLedgerMovement(
      page,
      accountId,
      50000,
      false,
      'Thu khi chờ đối soát',
    );
    // Mock API supports XePay only: provider-authoritative sync replaces SePay OAuth + manually entered confirmedBalanceVnd here.
    // The SePay-specific input/query/body contracts are covered by WalletManager and HTTP adapter Vitest tests.
    await card.getByRole('button', { name: 'Đồng bộ XePay' }).click();
    await expect(card).toContainText('Đã liên kết');
    await expect(card).toContainText('550.000');
    expect(
      (await ledgerApi<LedgerTestWallet[]>(page, 'ledger/source-wallets'))[0],
    ).toMatchObject({ balanceVnd: 550000, awaitingReconciliation: false });
    await options.click();
    await card
      .getByRole('button', { name: 'Ngắt liên kết', exact: true })
      .click();
    await page
      .getByRole('button', {
        name: 'Ngắt liên kết và tự ghi giao dịch từ bây giờ',
      })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(card).toContainText('Ghi thủ công');
    expect(
      (await ledgerApi<LedgerTestWallet[]>(page, 'ledger/source-wallets'))[0],
    ).toMatchObject({ id: wallet.id, provider: null, balanceVnd: 550000 });
    expect(
      await ledgerApi<LedgerTestEntry[]>(page, 'ledger/transactions'),
    ).toEqual([
      expect.objectContaining({
        note: 'Thu khi chờ đối soát',
        amountVnd: 50000,
      }),
    ]);
  },
);

test(
  'TC-054–TC-058 phân loại một chiều và ghép chuyển nội bộ không đổi số dư',
  /** Verifies pending movements, inactive-purpose guard and linked pairing through UI and HTTP. @param fixtures Browser fixture. @returns Completion of classification assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    const first = await createXePayWallet(page, 'Ngân hàng A', 1000000);
    const second = await createXePayWallet(page, 'Ngân hàng B', 200000);
    const purpose = await createLedgerPurpose(page, 'Đi chợ');
    await pushLedgerMovement(
      page,
      first.accountId,
      80000,
      true,
      'Đi chợ đồng bộ',
    );
    await pushLedgerMovement(
      page,
      first.accountId,
      40000,
      false,
      'Thu hoàn tiền',
    );
    await pushLedgerMovement(
      page,
      first.accountId,
      100000,
      true,
      'Chuyển A sang B',
    );
    await pushLedgerMovement(
      page,
      second.accountId,
      100000,
      false,
      'Nhận từ A',
    );
    const pending = await ledgerApi<LedgerTestEntry[]>(
      page,
      'ledger/transactions',
    );
    const expense = pending.find(
      /** Finds the pending expense. @param row Entry DTO. @returns Match flag. */ (
        row,
      ) => row.note === 'Đi chợ đồng bộ',
    )!;
    const incoming = pending.find(
      /** Finds refund income. @param row Entry DTO. @returns Match flag. */ (
        row,
      ) => row.note === 'Thu hoàn tiền',
    )!;
    await ledgerApi(
      page,
      `ledger/purpose-wallets/${purpose.id}/status`,
      'PUT',
      {
        isActive: false,
      },
    );
    await ledgerApi(
      page,
      `ledger/transactions/${expense.id}/classification`,
      'PUT',
      { purposeWalletId: purpose.id },
      422,
    );
    await ledgerApi(
      page,
      `ledger/purpose-wallets/${purpose.id}/status`,
      'PUT',
      {
        isActive: true,
      },
    );
    await page.goto('#/reports?from=2026-11-23&to=2026-11-23');
    await page.reload();
    await expect(
      page.getByRole('button', { name: /Chưa phân loại/ }),
    ).toBeVisible();
    await page.goto('#/wallets/pending');
    await page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: 'Đi chợ đồng bộ' }) })
      .getByRole('button', { name: 'Phân loại ngay', exact: true })
      .click();
    await page
      .getByLabel('Ví mục đích', { exact: true })
      .selectOption(purpose.id);
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Lưu phân loại', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await ledgerApi(
      page,
      `ledger/transactions/${incoming.id}/classification`,
      'PUT',
      { purposeWalletId: null },
    );
    const counterpart = pending.find(
      /** Finds the incoming transfer leg. @param row Entry DTO. @returns Match flag. */ (
        row,
      ) => row.note === 'Nhận từ A',
    )!;
    const outgoing = pending.find(
      /** Finds the outgoing transfer leg. @param row Entry DTO. @returns Match flag. */ (
        row,
      ) => row.note === 'Chuyển A sang B',
    )!;
    const occurrence = await createLedgerOccurrence(
      page,
      'Thu định kỳ chặn ghép cặp',
      false,
      100000,
    );
    await ledgerApi(
      page,
      `recurring/occurrences/${occurrence.id}/confirmation`,
      'PUT',
      { transactionId: counterpart.id },
    );
    await ledgerApi(
      page,
      'ledger/internal-transfers/pair',
      'POST',
      { outgoingId: outgoing.id, incomingId: counterpart.id },
      422,
    );
    await ledgerApi(
      page,
      `recurring/occurrences/${occurrence.id}/confirmation`,
      'DELETE',
      undefined,
      204,
    );
    const beforePair = await ledgerApi<LedgerTestWallet[]>(
      page,
      'ledger/source-wallets',
    );
    await page.reload();
    await page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: 'Chuyển A sang B' }) })
      .getByRole('button', { name: 'Phân loại ngay', exact: true })
      .click();
    await page.getByLabel('Phân loại là').selectOption('linked');
    await page.getByLabel('Biến động đối ứng').selectOption(counterpart.id);
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Tiếp tục', exact: true })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Ghép giao dịch', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(
      await ledgerApi<LedgerTestWallet[]>(page, 'ledger/source-wallets'),
    ).toEqual(beforePair);
    const entries = await ledgerApi<LedgerTestEntry[]>(
      page,
      'ledger/transactions',
    );
    const legs = entries.filter(
      /** Selects paired transfer legs. @param row Entry DTO. @returns Match flag. */ (
        row,
      ) => Boolean(row.transferId),
    );
    expect(legs).toHaveLength(2);
    expect(legs[0]!.transferId).toBe(legs[1]!.transferId);
    expect(
      entries.every(
        /** Checks every movement is classified. @param row Entry DTO. @returns Classification flag. */ (
          row,
        ) => row.isClassified,
      ),
    ).toBe(true);
    await page.goto('#/wallets/manage?transactionId=' + counterpart.id);
    await expect(page.getByRole('dialog')).toContainText('chỉ được phép xem');
    await expect(
      page.getByRole('button', { name: 'Xóa giao dịch', exact: true }),
    ).toHaveCount(0);
  },
);

test(
  'TC-059–TC-063 sửa và xóa mềm giao dịch nguyên tử, bảo toàn số dư',
  /** Verifies failed income edits/deletes and successful multi-field expense changes. @param fixtures Browser fixture. @returns Completion of transaction assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    const source = await createLedgerWallet(page, 'Ví ban đầu', 0);
    const destination = await createLedgerWallet(page, 'Ví thay thế', 500000);
    const oldPurpose = await createLedgerPurpose(page, 'Mua sắm');
    const newPurpose = await createLedgerPurpose(page, 'Sách');
    const income = await ledgerApi<LedgerTestEntry>(
      page,
      'ledger/transactions',
      'POST',
      {
        requestId: crypto.randomUUID(),
        sourceWalletId: source.id,
        amountVnd: 200000,
        isExpense: false,
        occurredAt: DEFAULT_FIXED_NOW,
        note: 'Thu tạo số dư',
      },
    );
    const expense = await ledgerApi<LedgerTestEntry>(
      page,
      'ledger/transactions',
      'POST',
      {
        requestId: crypto.randomUUID(),
        sourceWalletId: source.id,
        purposeWalletId: oldPurpose.id,
        amountVnd: 150000,
        isExpense: true,
        occurredAt: DEFAULT_FIXED_NOW,
        note: 'Chi cần sửa',
      },
    );
    const occurrence = await createLedgerOccurrence(
      page,
      'Chi định kỳ mở lại sau xóa',
      true,
      150000,
    );
    await ledgerApi(
      page,
      `recurring/occurrences/${occurrence.id}/confirmation`,
      'PUT',
      { transactionId: expense.id },
    );
    const before = await ledgerApi<LedgerTestWallet[]>(
      page,
      'ledger/source-wallets',
    );
    await ledgerApi(
      page,
      `ledger/transactions/${income.id}`,
      'DELETE',
      undefined,
      422,
    );
    await ledgerApi(
      page,
      `ledger/transactions/${income.id}`,
      'PUT',
      {
        sourceWalletId: source.id,
        amountVnd: 100000,
        isExpense: false,
        occurredAt: DEFAULT_FIXED_NOW,
        note: 'Không đủ số dư',
      },
      422,
    );
    expect(
      await ledgerApi<LedgerTestWallet[]>(page, 'ledger/source-wallets'),
    ).toEqual(before);
    await page.goto(`#/wallets/manage?transactionId=${expense.id}`);
    await page
      .getByLabel('Ví nguồn', { exact: true })
      .selectOption(destination.id);
    await page
      .getByLabel('Mục đích hoặc mục tiêu')
      .selectOption(`purpose:${newPurpose.id}`);
    await page.getByLabel('Số tiền', { exact: true }).fill('120000');
    await page.getByLabel('Ghi chú', { exact: true }).fill('Sách đã sửa');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Lưu thay đổi', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(
      await ledgerApi<LedgerTestWallet[]>(page, 'ledger/source-wallets'),
    ).toEqual([
      expect.objectContaining({ id: source.id, balanceVnd: 200000 }),
      expect.objectContaining({ id: destination.id, balanceVnd: 380000 }),
    ]);
    expect(
      await ledgerApi<LedgerTestEntry[]>(page, 'ledger/transactions'),
    ).toContainEqual(
      expect.objectContaining({
        id: expense.id,
        sourceWalletId: destination.id,
        purposeWalletId: newPurpose.id,
        amountVnd: 120000,
        note: 'Sách đã sửa',
      }),
    );
    await page.goto(`#/wallets/manage?transactionId=${expense.id}`);
    await page.reload();
    await page
      .getByRole('button', { name: 'Xóa giao dịch', exact: true })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Xóa giao dịch', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(
      await ledgerApi<LedgerTestEntry[]>(page, 'ledger/transactions'),
    ).not.toContainEqual(expect.objectContaining({ id: expense.id }));
    expect(await ledgerApi(page, 'recurring/occurrences')).toContainEqual(
      expect.objectContaining({ id: occurrence.id, transactionId: null }),
    );
    const state = await readMockState();
    const deleted = Object.values(state.users)
      .flatMap(
        /** Collects persisted entries across user buckets. @param user Mock user bucket. @returns Persisted entries. */ (
          user,
        ) => user.entries,
      )
      .find(
        /** Finds the deleted row. @param row Persisted entry. @returns Match flag. */ (
          row,
        ) => row.id === expense.id,
      );
    expect(deleted).toMatchObject({ isDeleted: true, amountVnd: 120000 });
    expect(
      await ledgerApi<LedgerTestWallet[]>(page, 'ledger/source-wallets'),
    ).toEqual([
      expect.objectContaining({ id: source.id, balanceVnd: 200000 }),
      expect.objectContaining({ id: destination.id, balanceVnd: 500000 }),
    ]);
    // The deleted transaction stays absent after hydration; deleting does not manufacture a compensating income.
    await page.goto('#/wallets/transactions');
    await page.reload();
    await expect(page.getByText('Sách đã sửa', { exact: true })).toHaveCount(0);
  },
);
