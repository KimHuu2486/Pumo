/** Purpose: Verify real form validation, cancellation and ledger preservation. */
import { test, expect, type Page } from '@playwright/test';
import { login, fillExpense, readLedger, allocate } from './prototype-helpers';

/** Refuse malformed and unaffordable drafts while keeping their values. @param context Browser fixture. @returns Verified unchanged ledger. */
async function invalidDraft({ page }: { page: Page }): Promise<void> {
  await login(page);
  const initial = await readLedger(page);
  await fillExpense(page, '0');
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByLabel('Số tiền', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(page.getByLabel('Số tiền', { exact: true })).toBeFocused();
  await page.getByLabel('Số tiền', { exact: true }).fill('920001');
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toContainText('Số dư');
  expect(await readLedger(page)).toEqual(initial);
  await page.getByRole('button', { name: 'Hủy', exact: true }).click();
  expect(await readLedger(page)).toEqual(initial);
}
test(
  'refuses invalid amounts and cancelling does not change the ledger',
  invalidDraft,
);

/** Permit spending exactly the selected balance. @param context Browser fixture. @returns Verified zero balance. */
async function exactBalance({ page }: { page: Page }): Promise<void> {
  await login(page);
  await allocate(page, '500000');
  await fillExpense(page, '920000');
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await readLedger(page)).transactions.at(-1)?.amount).toBe(920000);
}
test('allows an expense equal to the selected source balance', exactBalance);

/** Reject unknown credentials without disclosing the wrong field. @param context Browser fixture. @returns Login rejection. */
async function invalidLogin({ page }: { page: Page }): Promise<void> {
  await page.goto('./#/reports');
  await page.getByLabel('Email', { exact: true }).fill('other@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Email hoặc mật khẩu không đúng',
  );
}
test('shows one generic error for incorrect demo credentials', invalidLogin);
