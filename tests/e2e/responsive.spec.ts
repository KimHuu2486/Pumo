/** Purpose: Verify every scoped screen and the expense dialog at approved viewport boundaries. */
import { test, expect, type Page } from '@playwright/test';
import { login } from './prototype-helpers';

/** Read document overflow. @returns CSS pixels overflowing the viewport. */
function horizontalOverflow(): number {
  return document.documentElement.scrollWidth - window.innerWidth;
}

/** Exercise layouts at each width rather than checking one dashboard screenshot. @param context Browser fixture. @returns No horizontal overflow and an operable form. */
async function responsiveScreens({ page }: { page: Page }): Promise<void> {
  test.setTimeout(90000);
  await login(page);
  const sizes = [
    [1672, 941],
    [1480, 900],
    [1440, 900],
    [1366, 900],
    [1280, 800],
    [1279, 800],
    [1024, 768],
    [768, 1024],
    [767, 844],
    [390, 844],
    [320, 568],
  ];
  for (const size of sizes) {
    const [width = 390, height = 844] = size;
    await page.setViewportSize({ width, height });
    for (const route of [
      '/overview',
      '/wallets/sources',
      '/wallets/transactions',
      '/budgets',
      '/reports',
    ]) {
      await page.goto(`./#${route}`);
      await expect(page.getByRole('button', { name: /Kim Hữu/ })).toBeVisible();
      expect(
        await page.evaluate(horizontalOverflow),
        `${route} at ${width}px`,
      ).toBeLessThanOrEqual(1);
    }
  }
  await page.goto('./#/overview');
  await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByLabel('Số tiền', { exact: true })).toBeFocused();
  expect(await page.evaluate(horizontalOverflow)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Ghi chi', exact: true }),
  ).toBeFocused();
  await page.goto('./#/budgets');
  await page.getByRole('button', { name: 'Phân bổ thêm', exact: true }).click();
  await page.getByLabel('Số tiền bổ sung').fill('200000');
  expect(
    await page.getByRole('dialog').evaluate(dialogOverflow),
  ).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Hủy', exact: true }).click();
}
test(
  'keeps scoped pages and error forms usable across responsive widths',
  responsiveScreens,
);

/** Check each editable dialog fits the specifically reviewed widths. @param context Browser fixture. @returns Usable expense, allocation and report-date controls. */
async function responsiveDialogs({ page }: { page: Page }): Promise<void> {
  test.setTimeout(90000);
  await login(page);
  for (const width of [1366, 1440, 1480, 1672, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [route, button] of [
      ['/overview', 'Ghi chi'],
      ['/budgets', 'Phân bổ thêm'],
      ['/reports', 'Chọn khoảng ngày báo cáo'],
    ]) {
      await page.goto(`./#${route}`);
      await page.getByRole('button', { name: button, exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      expect(
        await dialog.evaluate(dialogOverflow),
        `${button} at ${width}px`,
      ).toBeLessThanOrEqual(1);
      expect(await page.evaluate(horizontalOverflow)).toBeLessThanOrEqual(1);
      await expect(dialog.locator('input').first()).toBeVisible();
      await dialog.getByRole('button', { name: 'Hủy', exact: true }).click();
      await expect(dialog).toHaveCount(0);
    }
  }
}
test(
  'fits all editable dialogs at reviewed viewport widths',
  responsiveDialogs,
);

/** Detect clipped horizontal content inside a small dialog. @param dialog Rendered modal surface. @returns Horizontal overflow in CSS pixels. */
function dialogOverflow(dialog: Element): number {
  return dialog.scrollWidth - dialog.clientWidth;
}
