/** Purpose: Verify storage failure recovery, reset isolation and protected reloads. */
import { test, expect, type Page } from '@playwright/test';
import {
  login,
  fillExpense,
  quickAddButton,
  saveExpense,
  readLedger,
  requestReset,
} from './prototype-helpers';

/** Toggle a deterministic write fault in this document only. @param settings Target storage key and enabled state. @returns Nothing. */
function toggleStorageFault(settings: { key: string; enabled: boolean }): void {
  const state = window as Window & {
    originalPrototypeSetItem?: typeof Storage.prototype.setItem;
  };
  if (!state.originalPrototypeSetItem)
    state.originalPrototypeSetItem = Storage.prototype.setItem;
  const original = state.originalPrototypeSetItem;
  if (settings.enabled) {
    /** Refuse only the targeted storage key. @param key Storage key. @param value Serialized payload. @returns Nothing or storage error. */
    Storage.prototype.setItem = function setItem(
      key: string,
      value: string,
    ): void {
      if (key === settings.key)
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      original.call(this, key, value);
    };
  } else Storage.prototype.setItem = original;
}

/** Ensure a failed save keeps the draft and succeeds exactly once after retry. @param context Browser fixture. @returns Verified recovery. */
async function saveRecovery({ page }: { page: Page }): Promise<void> {
  await login(page);
  const initial = await readLedger(page);
  await fillExpense(page);
  await page.evaluate(toggleStorageFault, {
    key: 'pumo.prototype.state.v2',
    enabled: true,
  });
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect(await readLedger(page)).toEqual(initial);
  await expect(page.getByLabel('Ghi chú (tùy chọn)')).toHaveValue('Ăn trưa');
  await page.evaluate(toggleStorageFault, {
    key: 'pumo.prototype.state.v2',
    enabled: false,
  });
  await saveExpense(page);
  expect((await readLedger(page)).transactions).toHaveLength(
    initial.transactions.length + 1,
  );
}
test(
  'keeps the old snapshot and draft after a save failure, then retries once',
  saveRecovery,
);

/** Seed a neighboring application's value. @returns Nothing. */
function addNeighbor(): void {
  localStorage.setItem('other-app-test', 'preserve-me');
}
/** Read a neighboring application's value. @returns Stored neighbor value. */
function readNeighbor(): string | null {
  return localStorage.getItem('other-app-test');
}

/** Check reset confirmation, fixture restoration and key isolation. @param context Browser fixture. @returns Verified reset. */
async function resetIsolation({ page }: { page: Page }): Promise<void> {
  await login(page);
  const initial = await readLedger(page);
  await fillExpense(page);
  await saveExpense(page);
  await page.evaluate(addNeighbor);
  await requestReset(page);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Hủy', exact: true })
    .click();
  expect((await readLedger(page)).transactions).toHaveLength(
    initial.transactions.length + 1,
  );
  await requestReset(page);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Đặt lại', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await readLedger(page)).transactions).toHaveLength(24);
  expect(await page.evaluate(readNeighbor)).toBe('preserve-me');
  await page.reload();
  await expect(page.locator('.account-button')).toBeVisible();
}
test('resets only demo data after explicit confirmation', resetIsolation);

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

/** Keep an unsuccessful login unauthenticated when the session cannot be stored. @param context Browser fixture. @returns Verified login write recovery. */
async function loginFailure({ page }: { page: Page }): Promise<void> {
  await page.goto('./#/reports');
  await page.getByLabel('Email', { exact: true }).fill('kimhuu@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('PumoDemo!2026');
  await page.evaluate(toggleStorageFault, {
    key: 'pumo.prototype.session.v2',
    enabled: true,
  });
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Chưa thể lưu phiên đăng nhập',
  );
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue(
    'kimhuu@example.com',
  );
  await page.evaluate(toggleStorageFault, {
    key: 'pumo.prototype.session.v2',
    enabled: false,
  });
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Báo cáo thu chi', exact: true }),
  ).toBeVisible();
}
test('does not authenticate before the session marker is saved', loginFailure);

/** Verify allocation and reset use the same storage failure guarantees as an expense. @param context Browser fixture. @returns Both write errors recover without partial state. */
async function allocationResetFailures({
  page,
}: {
  page: Page;
}): Promise<void> {
  await login(page, '/budgets');
  await page
    .getByRole('button', { name: '+ Phân bổ ngân sách', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Xác nhận phân bổ', exact: true })
    .click();
  await expect(page.getByLabel('Số tiền bổ sung')).toBeFocused();
  await page.getByLabel('Số tiền bổ sung').fill('200000');
  const initial = await readLedger(page);
  await page.evaluate(toggleStorageFault, {
    key: 'pumo.prototype.state.v2',
    enabled: true,
  });
  await page
    .getByRole('button', { name: 'Xác nhận phân bổ', exact: true })
    .click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'Dữ liệu cũ được giữ nguyên',
  );
  expect(await readLedger(page)).toEqual(initial);
  await page.evaluate(toggleStorageFault, {
    key: 'pumo.prototype.state.v2',
    enabled: false,
  });
  await page
    .getByRole('button', { name: 'Xác nhận phân bổ', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const allocated = await readLedger(page);
  await requestReset(page);
  await page.evaluate(toggleStorageFault, {
    key: 'pumo.prototype.state.v2',
    enabled: true,
  });
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Đặt lại', exact: true })
    .click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect(await readLedger(page)).toEqual(allocated);
  await page.evaluate(toggleStorageFault, {
    key: 'pumo.prototype.state.v2',
    enabled: false,
  });
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Đặt lại', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await readLedger(page)).allocations).toHaveLength(
    initial.allocations.length,
  );
}
test(
  'retains allocation and reset drafts after failed writes',
  allocationResetFailures,
);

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
