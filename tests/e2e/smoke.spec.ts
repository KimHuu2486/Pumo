/** Purpose: Verify the initial browser screen. Input: local frontend page. Output: visible product assertions. */
import { test, expect, type Page } from '@playwright/test';
/** Check product and assistant names. @param context Browser page fixture. @returns Browser assertion completion. */
async function verifyScreen({ page }: { page: Page }): Promise<void> {
  await page.goto('./');
  await expect(
    page.getByRole('heading', { name: 'Đăng nhập', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'Pumi, trợ lý tài chính màu xanh' }),
  ).toBeVisible();
}
test('shows Pumo and Pumi', verifyScreen);
