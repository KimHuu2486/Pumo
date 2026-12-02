/** Purpose: Verify corrupt snapshot recovery and multi-tab stale-draft protection in the browser. */
import { test, expect, type Page } from '@playwright/test';
import {
  login,
  fillExpense,
  quickAddButton,
  saveExpense,
  readLedger,
} from './prototype-helpers';

/** Corrupt the financial snapshot without deleting it. @returns Nothing. */
function corruptLedger(): void {
  localStorage.setItem('pumo.prototype.state.v2', '{broken');
}
/** Read the raw financial value. @returns Stored text. */
function readRawLedger(): string | null {
  return localStorage.getItem('pumo.prototype.state.v2');
}

/** Leave corruption visible for a deliberate reset rather than overwriting it. @param context Browser fixture. @returns Safe load failure. */
async function corruptLoad({ page }: { page: Page }): Promise<void> {
  await login(page);
  await page.evaluate(corruptLedger);
  await page.reload();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(await page.evaluate(readRawLedger)).toBe('{broken');
  await page
    .getByRole('button', { name: 'Khôi phục dữ liệu', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Khôi phục', exact: true })
    .click();
  await login(page);
  await expect(page.locator('.account-button')).toBeVisible();
  await expect(page).toHaveURL(/#\/overview$/);
  expect((await readLedger(page)).transactions).toHaveLength(24);
}
test('does not overwrite a corrupt snapshot on reload', corruptLoad);

/** Block an old draft after another tab saves. @param context Browser page fixture. @returns No duplicate or stale write. */
async function staleTab({ page }: { page: Page }): Promise<void> {
  await login(page);
  const initial = await readLedger(page);
  await fillExpense(page);
  const second = await page.context().newPage();
  await login(second);
  await fillExpense(second, '10000');
  await saveExpense(second);
  await expect(page.getByRole('alert').first()).toContainText(
    'Dữ liệu đã thay đổi ở tab khác',
  );
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'tab khác',
  );
  expect((await readLedger(page)).transactions).toHaveLength(
    initial.transactions.length + 1,
  );
  await page.getByRole('button', { name: 'Hủy', exact: true }).click();
  await page
    .getByRole('button', { name: 'Tải lại dữ liệu', exact: true })
    .click();
  await expect(quickAddButton(page)).toBeVisible();
  await fillExpense(page, '20000');
  await saveExpense(page);
  expect((await readLedger(page)).transactions).toHaveLength(
    initial.transactions.length + 2,
  );
  await second.close();
}
test('requires reload before saving a draft from a stale tab', staleTab);
