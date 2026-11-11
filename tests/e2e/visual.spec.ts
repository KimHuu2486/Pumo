/** Purpose: Capture reproducible browser evidence and verify original typography/control roles. */
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import {
  login,
  fillExpense,
  saveExpense,
  readyForScreenshot,
} from './prototype-helpers';

/** Read the rendered font and size of the amount control. @param input Native amount control. @returns Its computed typography and geometry. */
function controlStyle(input: Element): {
  family: string;
  size: string;
  weight: string;
  height: number;
  radius: string;
} {
  const style = getComputedStyle(input);
  return {
    family: style.fontFamily,
    size: style.fontSize,
    weight: style.fontWeight,
    height: input.getBoundingClientRect().height,
    radius: style.borderRadius,
  };
}

/** Capture an actual walkthrough for visual review without accepting an automatic baseline. @param context Browser fixture. @param info Per-test output directory. @returns Browser evidence and role checks. */
async function visualEvidence(
  { page }: { page: Page },
  info: TestInfo,
): Promise<void> {
  await page.goto('./#/login');
  await readyForScreenshot(page);
  await page.screenshot({
    path: info.outputPath('01-login.png'),
    fullPage: true,
  });
  await login(page);
  await readyForScreenshot(page);
  await page.screenshot({
    path: info.outputPath('02-overview-initial.png'),
    fullPage: true,
  });
  await page.goto('./#/budgets');
  await page.getByRole('button', { name: 'Phân bổ thêm', exact: true }).click();
  await page.getByLabel('Số tiền bổ sung').fill('200000');
  await readyForScreenshot(page);
  await page.screenshot({
    path: info.outputPath('02b-allocation-preview.png'),
    fullPage: false,
  });
  await page
    .getByRole('button', { name: 'Xác nhận phân bổ', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await fillExpense(page);
  const style = await page
    .getByLabel('Số tiền', { exact: true })
    .evaluate(controlStyle);
  expect(style.family).toContain('Inter');
  expect(style.size).toBe('16px');
  expect(style.weight).toBe('400');
  expect(style.height).toBe(56);
  expect(style.radius).toBe('14px');
  await readyForScreenshot(page);
  await page.screenshot({
    path: info.outputPath('03-expense-draft.png'),
    fullPage: false,
  });
  await saveExpense(page);
  for (const [route, name] of [
    ['/wallets/transactions', '04-history'],
    ['/budgets', '05-budgets'],
    ['/reports', '06-reports'],
    ['/overview', '07-overview-after'],
  ]) {
    await page.goto(`./#${route}`);
    await readyForScreenshot(page);
    await page.screenshot({
      path: info.outputPath(`${name}.png`),
      fullPage: true,
    });
  }
}
test('captures the real demo with the Inter web font', visualEvidence);
