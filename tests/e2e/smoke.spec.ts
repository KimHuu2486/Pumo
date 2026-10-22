/** Purpose: Verify the initial browser screen. Input: local frontend page. Output: visible product assertions. */
import { test, expect, type Page } from '@playwright/test';
/** Check product and assistant names. @param context Browser page fixture. @returns Browser assertion completion. */
async function verifyScreen({ page }: { page: Page }): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Pumo' })).toBeVisible();
  await expect(page.getByText('Trợ lý Pumi')).toBeVisible();
}
test('shows Pumo and Pumi', verifyScreen);
