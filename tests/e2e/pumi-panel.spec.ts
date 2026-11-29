/** Purpose: Verify the floating Pumi chat panel opens in place, shares conversation state with /pumi, survives desktop navigation, prefills without sending and restores focus on Escape. */
import { expect, test } from '@playwright/test';
import { login } from './prototype-helpers';

test.describe('Floating Pumi chat panel', /** Groups floating Pumi chat panel E2E tests. @returns Nothing. */ () => {
  test('launcher opens chat in place', /** Verifies tapping the floating launcher opens the Pumi dialog without navigating away from /overview. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    await login(page, '/overview');
    await page
      .getByRole('button', { name: 'Mở chat với Pumi', exact: true })
      .click();
    await expect(
      page.getByRole('dialog', { name: 'Pumi', exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(/#\/overview/);
  });

  test('panel and page share one conversation', /** Verifies a turn sent in the floating panel appears inside /pumi after clicking Open Pumi page. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    await login(page, '/overview');
    await page
      .getByRole('button', { name: 'Mở chat với Pumi', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Pumi', exact: true });
    await dialog
      .getByLabel('Yêu cầu của bạn')
      .fill('Ví Tiền mặt còn bao nhiêu?');
    await dialog
      .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
      .click();
    await expect(dialog.locator('.pumi-message--assistant')).toHaveCount(1);

    await dialog
      .getByRole('button', { name: 'Mở trang Pumi', exact: true })
      .click();
    await expect(page).toHaveURL(/#\/pumi$/);
    await expect(page.locator('.pumi-thread')).toContainText(
      'Ví Tiền mặt còn bao nhiêu?',
    );
  });

  test('panel survives navigation', /** Verifies the desktop floating panel remains open with its messages when switching routes via the sidebar, and on mobile retains its conversation across routes. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    const width = page.viewportSize()?.width ?? 1280;
    await login(page, '/overview');
    await page
      .getByRole('button', { name: 'Mở chat với Pumi', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Pumi', exact: true });
    await dialog
      .getByLabel('Yêu cầu của bạn')
      .fill('Ví Tiền mặt còn bao nhiêu?');
    await dialog
      .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
      .click();
    await expect(dialog.locator('.pumi-message--assistant')).toHaveCount(1);

    if (width <= 900) {
      await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
      await page
        .locator('.mobile-bottom-nav')
        .getByRole('link', { name: 'Ví' })
        .click();
      await expect(page).toHaveURL(/#\/wallets\/sources$/);
      await page
        .getByRole('button', { name: 'Mở chat với Pumi', exact: true })
        .click();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.pumi-message--user')).toContainText(
        'Ví Tiền mặt còn bao nhiêu?',
      );
      return;
    }

    await page
      .locator('.sidebar')
      .getByRole('link', { name: 'Ví & Giao dịch' })
      .click();
    await expect(page).toHaveURL(/#\/wallets\/sources$/);
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.pumi-message--user')).toContainText(
      'Ví Tiền mặt còn bao nhiêu?',
    );
  });

  test('quick ask prefills without sending', /** Verifies clicking the Overview Pumi quick-ask card opens the panel with prefilled text and zero sent user messages. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    await login(page, '/overview');
    await page
      .getByRole('button', { name: /Hôm nay chi 50\.000 tiền mặt ăn trưa/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Pumi', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Yêu cầu của bạn')).toHaveValue(
      'Hôm nay chi 50.000 tiền mặt ăn trưa',
    );
    await expect(dialog.locator('.pumi-message--user')).toHaveCount(0);
  });

  test('escape closes and returns focus', /** Verifies pressing Escape closes the floating panel and returns focus to the launcher button. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    await login(page, '/overview');
    const launcher = page.getByRole('button', {
      name: 'Mở chat với Pumi',
      exact: true,
    });
    await launcher.click();
    const dialog = page.getByRole('dialog', { name: 'Pumi', exact: true });
    await expect(dialog).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(launcher).toBeFocused();
  });
});
