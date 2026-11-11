/** Purpose: Drive the public demo through real browser controls and inspect persisted evidence. */
import { expect, type Page } from '@playwright/test';
import type { PrototypeState } from '@pumo/shared';

/** Sign in through the visible demo form. @param page Isolated browser page. @param destination Internal hash route. @returns Completed login. */
export async function login(
  page: Page,
  destination = '/overview',
): Promise<void> {
  await page.goto(`./#${destination}`);
  await page.getByLabel('Email', { exact: true }).fill('kimhuu@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('PumoDemo!2026');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.getByRole('button', { name: /Kim Hữu/ })).toBeVisible();
}

/** Read the ledger without altering it. @param page Browser page. @returns Persisted financial snapshot. */
export async function readLedger(page: Page): Promise<PrototypeState> {
  return page.evaluate(readSnapshot);
}
/** Deserialize browser evidence. @returns Current financial snapshot. */
function readSnapshot(): PrototypeState {
  return JSON.parse(
    localStorage.getItem('pumo.prototype.state.v1') ?? 'null',
  ) as PrototypeState;
}

/** Allocate additional food money through the budget form. @param page Browser page. @param amount Raw VND amount. @returns Confirmed allocation. */
export async function allocate(page: Page, amount = '200000'): Promise<void> {
  await page.goto('./#/budgets');
  await page.getByRole('button', { name: 'Phân bổ thêm', exact: true }).click();
  await page.getByLabel('Số tiền bổ sung').fill(amount);
  await page
    .getByRole('button', { name: 'Xác nhận phân bổ', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Open and fill a real expense draft. @param page Browser page. @param amount Raw VND amount. @returns Filled draft without a save. */
export async function fillExpense(page: Page, amount = '50000'): Promise<void> {
  await page.goto('./#/overview');
  await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
  await page.getByLabel('Số tiền', { exact: true }).fill(amount);
  await page
    .getByLabel('Mục đích', { exact: true })
    .selectOption({ label: 'Ăn uống' });
  await page.getByLabel('Ghi chú (tùy chọn)', { exact: true }).fill('Ăn trưa');
}

/** Save the current expense and await persistence feedback. @param page Browser page. @returns Confirmed expense. */
export async function saveExpense(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(/Đã ghi khoản chi/)).toBeVisible();
}

/** Open the account menu and request reset. @param page Browser page. @returns Open reset confirmation. */
export async function requestReset(page: Page): Promise<void> {
  const url = new URL(page.url());
  url.searchParams.set('demoTools', '1');
  await page.goto(url.href);
  await expect(page.getByRole('button', { name: /Kim Hữu/ })).toBeVisible();
  await page.getByRole('button', { name: /Kim Hữu/ }).click();
  await page
    .getByRole('button', { name: 'Đặt lại dữ liệu mẫu', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

/** Wait for the bundled font and all visible image decodes. @param page Browser page. @returns Stable screenshot readiness. */
export async function readyForScreenshot(page: Page): Promise<void> {
  await page.evaluate(waitForAssets);
}
/** Wait inside the document without persisting any application data. @returns Asset readiness. */
async function waitForAssets(): Promise<void> {
  await document.fonts.ready;
  for (const image of Array.from(document.images)) {
    await image.decode();
  }
}
