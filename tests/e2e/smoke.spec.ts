/** Purpose: Verify the built Pages frontend accepts typed demo credentials. */
import { test, expect, type Page } from '@playwright/test';
import { login, readLedger } from './prototype-helpers';
/** Verify login and the shared identity on the production base path. @param context Browser page fixture. @returns Browser assertion completion. */
async function verifyScreen({ page }: { page: Page }): Promise<void> {
  await login(page);
  await expect(
    page.getByRole('button', { name: 'Ghi chi', exact: true }),
  ).toBeVisible();
  expect((await readLedger(page)).profile.name).toBe('Kim Hữu');
  expect(page.url()).toContain('/Pumo/');
}
test('signs in on the Pages base and opens the demo', verifyScreen);
