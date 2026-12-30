/** Purpose: Cover Epic 3 plan priorities, budget reservations, goal expense rules and report drill-down in API mode. */
import { expect, test } from '@playwright/test';
import {
  createLedgerPeriod,
  createLedgerPurpose,
  createLedgerWallet,
  createXePayWallet,
  DEFAULT_FIXED_NOW,
  ledgerApi,
  pushLedgerMovement,
  startEmptyLedger,
  type LedgerTestBudget,
  type LedgerTestEntry,
  type LedgerTestGoal,
} from './helpers';

test(
  'TC-066–TC-068 lưu kế hoạch 0đ, ưu tiên và mở kỳ thiếu nguồn',
  /** Verifies explicit plan data, priority grants and partial funding on shortfall. @param fixtures Browser fixture. @returns Completion of plan assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    await createLedgerWallet(page, 'Nguồn kế hoạch', 800000);
    const low = await createLedgerPurpose(page, 'Ưu tiên sau');
    const high = await createLedgerPurpose(page, 'Ưu tiên trước');
    const zero = await createLedgerPurpose(page, 'Chưa cấp');
    await page.goto('#/budgets');
    await page.reload();
    await page
      .getByRole('button', { name: 'Thao tác kỳ', exact: true })
      .click();
    await page.getByRole('button', { name: 'Kế hoạch tự động' }).click();
    await page.getByLabel('Ngày bắt đầu áp dụng').fill('2026-11-23');
    await page.getByLabel('Chu kỳ', { exact: true }).selectOption('week');
    await page
      .getByLabel('Số tiền cấp Ưu tiên sau', { exact: true })
      .fill('1000000000');
    await page
      .getByLabel('Số tiền cấp Ưu tiên trước', { exact: true })
      .fill('600000');
    await page.getByLabel('Số tiền cấp Chưa cấp', { exact: true }).fill('0');
    await page.getByLabel('Tự động Ưu tiên sau', { exact: true }).check();
    await page.getByLabel('Tự động Ưu tiên trước', { exact: true }).check();
    await page.getByLabel('Tự động Chưa cấp', { exact: true }).check();
    await page
      .getByRole('button', { name: 'Tăng ưu tiên Ưu tiên trước', exact: true })
      .click();
    await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const plan = await ledgerApi<{
      plan: {
        items: {
          targetId: string;
          amount: number;
          priority: number;
          auto: boolean;
        }[];
      };
    }>(page, 'planning/plan');
    expect(plan.plan.items).toEqual([
      expect.objectContaining({
        targetId: high.id,
        amount: 600000,
        priority: 0,
        auto: true,
      }),
      expect.objectContaining({
        targetId: low.id,
        amount: 1000000000,
        priority: 1,
        auto: true,
      }),
      expect.objectContaining({
        targetId: zero.id,
        amount: 0,
        priority: 2,
        auto: true,
      }),
    ]);
    const { period } = await ledgerApi<{ period: { id: string } }>(
      page,
      'planning/periods/process',
      'POST',
      {},
    );
    const grants = await ledgerApi<
      { targetId: string; grantedVnd: number; plannedVnd: number }[]
    >(page, `planning/periods/${period.id}/automatic-grants`);
    expect(grants).toEqual([
      expect.objectContaining({ targetId: high.id, grantedVnd: 600000 }),
      expect.objectContaining({ targetId: low.id, grantedVnd: 200000 }),
      expect.objectContaining({ targetId: zero.id, grantedVnd: 0 }),
    ]);
    expect(
      await ledgerApi<LedgerTestBudget>(page, `planning/periods/${period.id}`),
    ).toMatchObject({
      availableVnd: 0,
      shortfallVnd: 0,
      confirmedBalanceVnd: 800000,
    });
    await ledgerApi(page, 'planning/periods/process', 'POST', {});
    expect(
      await ledgerApi(page, `planning/periods/${period.id}/automatic-grants`),
    ).toEqual(grants);
    await page.goto('#/notifications');
    await page.reload();
    await expect(
      page.getByText('Phân bổ đầu kỳ thiếu nguồn', { exact: true }),
    ).toBeVisible();
    await page.reload();
    expect(await ledgerApi(page, 'planning/plan')).toEqual(plan);
  },
);

test(
  'TC-069–TC-071 cấp thêm, điều chuyển và thu hồi hạn mức',
  /** Verifies budget-only operations preserve physical balances and cashflow. @param fixtures Browser fixture. @returns Completion of allocation assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    await createLedgerWallet(page, 'Nguồn ngân sách', 1000000);
    const food = await createLedgerPurpose(page, 'Ăn uống');
    const travel = await createLedgerPurpose(page, 'Đi lại');
    const period = await createLedgerPeriod(page);
    await ledgerApi(page, `planning/periods/${period.id}/allocations`, 'POST', {
      requestId: crypto.randomUUID(),
      fromPurposeId: null,
      toPurposeId: food.id,
      amountVnd: 400000,
    });
    await page.goto('#/budgets');
    await page.reload();
    await page
      .getByRole('button', { name: 'Tùy chọn ngân sách Ăn uống' })
      .click();
    await page.getByRole('button', { name: 'Chuyển ngân sách' }).click();
    await page.getByLabel('Từ mục đích', { exact: true }).selectOption(food.id);
    await page.getByLabel('Sang mục đích nhận').selectOption(travel.id);
    await page.getByLabel('Số tiền', { exact: true }).fill('150000');
    await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(
      await ledgerApi<LedgerTestBudget>(page, `planning/periods/${period.id}`),
    ).toMatchObject({
      availableVnd: 600000,
      lines: [
        expect.objectContaining({ purposeId: food.id, allocatedVnd: 250000 }),
        expect.objectContaining({ purposeId: travel.id, allocatedVnd: 150000 }),
      ],
    });
    await page
      .getByRole('button', { name: 'Tùy chọn ngân sách Đi lại' })
      .click();
    await page
      .getByRole('button', { name: 'Thu hồi ngân sách', exact: true })
      .click();
    await page.getByLabel('Số tiền', { exact: true }).fill('50000');
    await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(
      await ledgerApi<LedgerTestBudget>(page, `planning/periods/${period.id}`),
    ).toMatchObject({
      confirmedBalanceVnd: 1000000,
      availableVnd: 650000,
      lines: [
        expect.objectContaining({ purposeId: food.id, remainingVnd: 250000 }),
        expect.objectContaining({ purposeId: travel.id, remainingVnd: 100000 }),
      ],
    });
    const before = await ledgerApi(page, `planning/periods/${period.id}`);
    await ledgerApi(
      page,
      `planning/periods/${period.id}/allocations`,
      'POST',
      {
        requestId: crypto.randomUUID(),
        fromPurposeId: food.id,
        toPurposeId: travel.id,
        amountVnd: 250001,
      },
      422,
    );
    expect(await ledgerApi(page, `planning/periods/${period.id}`)).toEqual(
      before,
    );
    expect(await ledgerApi(page, 'ledger/transactions')).toEqual([]);
  },
);

test(
  'TC-078–TC-082 nạp/rút, chi mục tiêu Luật 1–2–4–5, CHG-08 và hoàn quỹ khi đóng',
  /** Follows saved/topup accounting through edits, synced classification and closure. @param fixtures Browser fixture. @returns Completion of goal assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    const wallet = await createLedgerWallet(page, 'Nguồn mục tiêu', 2000000);
    const period = await createLedgerPeriod(page);
    const goal = await ledgerApi<LedgerTestGoal>(
      page,
      'planning/goals',
      'POST',
      { name: 'Tai nghe', targetVnd: 250000 },
      201,
    );
    const base = `planning/goals/${goal.id}`;
    await ledgerApi(
      page,
      `${base}/savings`,
      'POST',
      { requestId: crypto.randomUUID(), amountVnd: 2000001 },
      422,
    );
    expect(await ledgerApi<LedgerTestGoal[]>(page, 'planning/goals')).toEqual([
      expect.objectContaining({ savedVnd: 0, spentVnd: 0 }),
    ]);
    await page.goto('#/goals');
    await page.reload();
    await page
      .getByRole('button', { name: '+ Bổ sung tiền', exact: true })
      .click();
    await page.getByLabel('Số tiền', { exact: true }).fill('200000');
    await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await ledgerApi(page, `${base}/savings`, 'POST', {
      requestId: crypto.randomUUID(),
      amountVnd: -50000,
    });
    const first = await ledgerApi<{
      transactionId: string;
      fromSavedVnd: number;
      topupVnd: number;
    }>(page, `${base}/expenses`, 'POST', {
      requestId: crypto.randomUUID(),
      sourceWalletId: wallet.id,
      amountVnd: 100000,
      occurredAt: DEFAULT_FIXED_NOW,
      note: 'Luật 1',
    });
    expect(first).toMatchObject({ fromSavedVnd: 100000, topupVnd: 0 });
    const second = await ledgerApi<{
      transactionId: string;
      fromSavedVnd: number;
      topupVnd: number;
    }>(page, `${base}/expenses`, 'POST', {
      requestId: crypto.randomUUID(),
      sourceWalletId: wallet.id,
      amountVnd: 120000,
      occurredAt: DEFAULT_FIXED_NOW,
      note: 'Luật 2',
    });
    expect(second).toMatchObject({ fromSavedVnd: 50000, topupVnd: 70000 });
    await ledgerApi(page, `${base}/savings`, 'POST', {
      requestId: crypto.randomUUID(),
      amountVnd: 80000,
    });
    const edited = await ledgerApi(
      page,
      `${base}/expenses/${second.transactionId}`,
      'PUT',
      {
        sourceWalletId: wallet.id,
        amountVnd: 200000,
        occurredAt: DEFAULT_FIXED_NOW,
        note: null,
      },
    );
    expect(edited).toMatchObject({ fromSavedVnd: 130000, topupVnd: 70000 });
    expect(await ledgerApi<LedgerTestGoal[]>(page, 'planning/goals')).toEqual([
      expect.objectContaining({ savedVnd: 0, spentVnd: 300000 }),
    ]);
    await page.goto('#/goals');
    await page.reload();
    await page
      .getByRole('button', { name: 'Tùy chọn mục tiêu Tai nghe' })
      .click();
    await page.getByRole('button', { name: 'Sửa mục tiêu' }).click();
    await page.getByLabel('Tên mục tiêu').fill('Tai nghe mới');
    await page
      .getByRole('button', { name: 'Lưu mục tiêu', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await ledgerApi<LedgerTestGoal[]>(page, 'planning/goals')).toEqual([
      expect.objectContaining({
        name: 'Tai nghe mới',
        targetVnd: 250000,
        spentVnd: 300000,
      }),
    ]);
    await ledgerApi(page, base, 'PUT', { targetVnd: 240000 }, 422);
    expect(
      await ledgerApi(page, `${base}/expenses/${second.transactionId}`, 'PUT', {
        sourceWalletId: wallet.id,
        amountVnd: 100000,
        occurredAt: DEFAULT_FIXED_NOW,
        note: null,
      }),
    ).toMatchObject({ fromSavedVnd: 100000, topupVnd: 0 });
    await ledgerApi(
      page,
      `${base}/expenses/${second.transactionId}`,
      'DELETE',
      undefined,
      204,
    );
    expect(await ledgerApi<LedgerTestGoal[]>(page, 'planning/goals')).toEqual([
      expect.objectContaining({ savedVnd: 130000, spentVnd: 100000 }),
    ]);
    const linked = await createXePayWallet(page, 'Ngân hàng mục tiêu', 500000);
    await pushLedgerMovement(
      page,
      linked.accountId,
      180000,
      true,
      'Luật 4 đồng bộ vượt quỹ',
    );
    const movement = (
      await ledgerApi<LedgerTestEntry[]>(page, 'ledger/transactions')
    ).find(
      /** Finds the synced goal expense. @param row Entry DTO. @returns Match flag. */ (
        row,
      ) => row.note === 'Luật 4 đồng bộ vượt quỹ',
    )!;
    expect(
      await ledgerApi(page, `${base}/linked-expenses/${movement.id}`, 'PUT'),
    ).toMatchObject({ fromSavedVnd: 130000, topupVnd: 50000 });
    await ledgerApi(page, `${base}/savings`, 'POST', {
      requestId: crypto.randomUUID(),
      amountVnd: 40000,
    });
    const beforeClose = await ledgerApi<LedgerTestBudget>(
      page,
      `planning/periods/${period.id}`,
    );
    await page.goto('#/goals');
    await page.reload();
    await page
      .getByRole('button', { name: 'Tùy chọn mục tiêu Tai nghe mới' })
      .click();
    await page.getByRole('button', { name: 'Đánh dấu hoàn thành' }).click();
    await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(
      await ledgerApi<LedgerTestBudget>(page, `planning/periods/${period.id}`),
    ).toMatchObject({
      confirmedBalanceVnd: beforeClose.confirmedBalanceVnd,
      availableVnd: beforeClose.availableVnd + 40000,
    });
    expect(await ledgerApi<LedgerTestGoal[]>(page, 'planning/goals')).toEqual([
      expect.objectContaining({
        status: 'completed',
        savedVnd: 0,
        spentVnd: 280000,
      }),
    ]);
    await ledgerApi(
      page,
      `${base}/expenses`,
      'POST',
      {
        requestId: crypto.randomUUID(),
        sourceWalletId: wallet.id,
        amountVnd: 1,
        occurredAt: DEFAULT_FIXED_NOW,
      },
      422,
    );
    await ledgerApi(
      page,
      `${base}/expenses/${first.transactionId}`,
      'DELETE',
      undefined,
      422,
    );
    await ledgerApi(
      page,
      `${base}/expenses/${first.transactionId}`,
      'PUT',
      {
        sourceWalletId: wallet.id,
        amountVnd: 50000,
        occurredAt: DEFAULT_FIXED_NOW,
      },
      422,
    );
    await page.goto(`#/wallets/manage?transactionId=${first.transactionId}`);
    await expect(page.getByRole('dialog')).toContainText(
      'mục tiêu đã đóng chỉ được phép xem',
    );
    await expect(
      page.getByRole('button', { name: 'Xóa giao dịch', exact: true }),
    ).toHaveCount(0);
  },
);

test(
  'TC-080 Luật 3 phân loại chi đồng bộ trong quỹ, không trừ số dư lần hai',
  /** Verifies U307 Rule 3 for a synced expense within the saved reservation. @param fixtures Browser fixture. @returns Completion of goal and balance assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    const linked = await createXePayWallet(page, 'Ngân hàng Luật 3', 1000000);
    const goal = await ledgerApi<LedgerTestGoal>(
      page,
      'planning/goals',
      'POST',
      { name: 'Mục tiêu Luật 3', targetVnd: 500000 },
      201,
    );
    await ledgerApi(page, `planning/goals/${goal.id}/savings`, 'POST', {
      requestId: crypto.randomUUID(),
      amountVnd: 100000,
    });
    await pushLedgerMovement(
      page,
      linked.accountId,
      80000,
      true,
      'Chi đồng bộ trong quỹ',
    );
    const before = await ledgerApi(page, 'ledger/source-wallets');
    const movement = (
      await ledgerApi<LedgerTestEntry[]>(page, 'ledger/transactions')
    )[0]!;
    await page.goto('#/wallets/pending');
    await page.reload();
    await page
      .getByRole('button', { name: 'Phân loại ngay', exact: true })
      .click();
    await page.getByLabel('Phân loại là').selectOption('goal');
    await page.getByLabel('Mục tiêu', { exact: true }).selectOption(goal.id);
    await page.getByRole('button', { name: 'Xem trước phân loại' }).click();
    await page.getByRole('button', { name: 'Xác nhận thay đổi' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await ledgerApi(page, 'ledger/source-wallets')).toEqual(before);
    expect(await ledgerApi<LedgerTestGoal[]>(page, 'planning/goals')).toEqual([
      expect.objectContaining({ savedVnd: 20000, spentVnd: 80000 }),
    ]);
    const split = await ledgerApi(
      page,
      `planning/goals/${goal.id}/linked-expenses/${movement.id}`,
      'PUT',
    );
    expect(split).toMatchObject({ fromSavedVnd: 80000, topupVnd: 0 });
    expect(await ledgerApi<LedgerTestGoal[]>(page, 'planning/goals')).toEqual([
      expect.objectContaining({ savedVnd: 20000, spentVnd: 80000 }),
    ]);
  },
);

test(
  'TC-085–TC-086 báo cáo theo kỳ và drill-down lịch sử đã lọc',
  /** Verifies cashflow totals exclude transfers and links preserve date/type/purpose filters. @param fixtures Browser fixture. @returns Completion of report assertions. */ async ({
    page,
  }) => {
    await startEmptyLedger(page);
    const wallet = await createLedgerWallet(page, 'Ví báo cáo', 1000000);
    const other = await createLedgerWallet(page, 'Ví nhận chuyển', 0);
    const food = await createLedgerPurpose(page, 'Đi chợ');
    const travel = await createLedgerPurpose(page, 'Đi lại');
    await ledgerApi(page, 'ledger/transactions', 'POST', {
      requestId: crypto.randomUUID(),
      sourceWalletId: wallet.id,
      amountVnd: 500000,
      isExpense: false,
      occurredAt: DEFAULT_FIXED_NOW,
      note: 'Thu trong kỳ',
    });
    await ledgerApi(page, 'ledger/transactions', 'POST', {
      requestId: crypto.randomUUID(),
      sourceWalletId: wallet.id,
      purposeWalletId: food.id,
      amountVnd: 80000,
      isExpense: true,
      occurredAt: DEFAULT_FIXED_NOW,
      note: 'Chợ trong kỳ',
    });
    await ledgerApi(page, 'ledger/transactions', 'POST', {
      requestId: crypto.randomUUID(),
      sourceWalletId: wallet.id,
      purposeWalletId: travel.id,
      amountVnd: 30000,
      isExpense: true,
      occurredAt: DEFAULT_FIXED_NOW,
      note: 'Xe buýt trong kỳ',
    });
    await ledgerApi(page, 'ledger/transactions', 'POST', {
      requestId: crypto.randomUUID(),
      sourceWalletId: wallet.id,
      purposeWalletId: food.id,
      amountVnd: 90000,
      isExpense: true,
      occurredAt: '2026-11-22T09:00:00+07:00',
      note: 'Ngoài kỳ',
    });
    await ledgerApi(page, 'ledger/internal-transfers/manual', 'POST', {
      requestId: crypto.randomUUID(),
      fromWalletId: wallet.id,
      toWalletId: other.id,
      amountVnd: 100000,
      occurredAt: DEFAULT_FIXED_NOW,
      note: 'Nội bộ không tính thu chi',
    });
    expect(
      await ledgerApi(
        page,
        'ledger/report?startOn=2026-11-23&endOnExclusive=2026-11-24',
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ isExpense: false, totalVnd: 500000 }),
        expect.objectContaining({ purposeWalletId: food.id, totalVnd: 80000 }),
        expect.objectContaining({
          purposeWalletId: travel.id,
          totalVnd: 30000,
        }),
      ]),
    );
    await page.goto('#/reports?from=2026-11-23&to=2026-11-23');
    await page.reload();
    const summary = page.getByRole('region', { name: 'Tổng thu chi trong kỳ' });
    await expect(summary).toContainText('500.000');
    await expect(summary).toContainText('110.000');
    await page.getByRole('button', { name: /Đi chợ/ }).click();
    await expect(page).toHaveURL(
      new RegExp(
        `#/wallets/transactions\\?from=2026-11-23&to=2026-11-23&type=expense&purposeId=${food.id}`,
      ),
    );
    await expect(page.getByText('Chợ trong kỳ', { exact: true })).toBeVisible();
    await expect(page.getByText('Ngoài kỳ', { exact: true })).toHaveCount(0);
    await expect(
      page.getByText('Xe buýt trong kỳ', { exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText('Thu trong kỳ', { exact: true })).toHaveCount(
      0,
    );
    await page.goto('#/reports?from=2026-11-23&to=2026-11-23');
    await page
      .getByRole('link', { name: 'Xem giao dịch thu', exact: true })
      .click();
    await expect(page).toHaveURL(/type=income/);
    await expect(page.getByText('Thu trong kỳ', { exact: true })).toBeVisible();
    await expect(page.getByText('Chợ trong kỳ', { exact: true })).toHaveCount(
      0,
    );
  },
);
