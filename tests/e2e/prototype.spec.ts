/** Purpose: Verify allocation, direct expense saving and synchronized screen data. */
import { test, expect, type Page } from '@playwright/test';
import {
  login,
  allocate,
  fillExpense,
  saveExpense,
  readLedger,
} from './prototype-helpers';

/** Complete the approved walkthrough with actual input. @param context Browser fixture. @returns Verified persisted walkthrough. */
async function walkthrough({ page }: { page: Page }): Promise<void> {
  await login(page);
  const initial = await readLedger(page);
  expect(initial.transactions).toHaveLength(10);
  await allocate(page);
  expect((await readLedger(page)).transactions).toHaveLength(
    initial.transactions.length,
  );
  await fillExpense(page);
  await expect(page.getByRole('dialog')).toContainText(/450\.000/);
  expect((await readLedger(page)).transactions).toHaveLength(
    initial.transactions.length,
  );
  await saveExpense(page);
  const saved = await readLedger(page);
  expect(saved.transactions).toHaveLength(initial.transactions.length + 1);
  expect(saved.transactions.at(-1)).toMatchObject({
    amount: 50000,
    sourceId: 'source-cash',
    purposeId: 'purpose-food',
    note: 'Ăn trưa',
  });
  await page.goto('./#/wallets/transactions');
  await expect(page.getByText('Ăn trưa', { exact: true })).toBeVisible();
  await page.goto('./#/budgets');
  await expect(page.getByText(/1\.200\.000/).first()).toBeVisible();
  await page.goto('./#/reports?from=2026-11-01&to=2026-11-30');
  await expect(page.getByText(/850\.000/).first()).toBeVisible();
  await page.reload();
  expect((await readLedger(page)).transactions).toHaveLength(
    initial.transactions.length + 1,
  );
  await expect(
    page.getByRole('heading', { name: 'Báo cáo', exact: true }),
  ).toBeVisible();
}
test(
  'completes allocation and an expense across synchronized screens',
  walkthrough,
);

/** Prove the result varies with the typed amounts. @param context Browser fixture. @returns Verified alternative values. */
async function alternateAmounts({ page }: { page: Page }): Promise<void> {
  await login(page);
  await allocate(page, '300000');
  await fillExpense(page, '75000');
  await saveExpense(page);
  const ledger = await readLedger(page);
  expect(ledger.transactions.at(-1)?.amount).toBe(75000);
  expect(ledger.allocations.at(-1)?.amount).toBe(300000);
  await expect(page.getByText(/6\.275\.000/).first()).toBeVisible();
  await page.goto('./#/budgets');
  await expect(page.getByText(/825\.000/).first()).toBeVisible();
}
test('calculates a second set of user-entered amounts', alternateAmounts);

/** Verify the normal four-action expense path without an extra review step. @param context Browser fixture. @returns One saved expense. */
async function fourActions({ page }: { page: Page }): Promise<void> {
  await login(page);
  const initial = await readLedger(page);
  await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
  await page.getByLabel('Số tiền', { exact: true }).fill('50000');
  await page
    .getByLabel('Mục đích', { exact: true })
    .selectOption({ label: 'Ăn uống' });
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await readLedger(page)).transactions).toHaveLength(
    initial.transactions.length + 1,
  );
}
test('saves a normal expense in four business actions', fourActions);

/** Preserve query filters while navigating reports, details and browser history. @param context Browser fixture. @returns Verified drill-down and history state. */
async function queryHistory({ page }: { page: Page }): Promise<void> {
  await login(page, '/reports?from=2026-11-01&to=2026-11-30');
  await page
    .locator('.composition-legend')
    .getByRole('button', { name: /Ăn uống/ })
    .click();
  await expect(page).toHaveURL(/purposeId=purpose-food/);
  await expect(page.getByText('Cà phê', { exact: true }).first()).toBeVisible();
  await page
    .getByRole('button', { name: /Chi tiết Cà phê/ })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toContainText('Ghi tay');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Đóng', exact: true })
    .first()
    .click();
  await page.goBack();
  await expect(
    page.getByRole('heading', { name: 'Báo cáo', exact: true }),
  ).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/purposeId=purpose-food/);
  await page.getByLabel('Tìm ghi chú').fill('không có kết quả');
  await page.getByRole('button', { name: 'Tìm', exact: true }).click();
  await expect(
    page.getByText('Không có giao dịch phù hợp', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Xóa bộ lọc', exact: true }).click();
  await expect(page.getByText('Cà phê', { exact: true }).first()).toBeVisible();
}
test('restores report drill-down filters with Back and Forward', queryHistory);

/** Protect old history entries after logout while retaining saved financial data. @param context Browser fixture. @returns Protected direct links and persisted ledger. */
async function logoutHistory({ page }: { page: Page }): Promise<void> {
  await login(page, '/reports');
  const initial = await readLedger(page);
  await fillExpense(page);
  await saveExpense(page);
  await page.getByRole('button', { name: /Kim Hữu/ }).click();
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await login(page, '/wallets/transactions');
  expect((await readLedger(page)).transactions).toHaveLength(
    initial.transactions.length + 1,
  );
  await expect(page.getByText('Ăn trưa', { exact: true })).toBeVisible();
}
test(
  'protects Back and direct links after logout without deleting the ledger',
  logoutHistory,
);
