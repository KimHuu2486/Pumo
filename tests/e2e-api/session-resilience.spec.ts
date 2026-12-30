/** Purpose: Verify in API mode that sessions stay consistent across browser tabs: sign-out and account switches propagate through localStorage without losing the newer token (WEB-BUG-01). */
import { expect, test } from '@playwright/test';
import {
  DEFAULT_FIXED_NOW,
  readMockState,
  resetMockAndClock,
  setMockFaults,
  signInViaUi,
} from './helpers';

test.describe(
  'multi-tab session sync',
  /** Groups two-tab session tests that share one browser context. @returns No value. */ () => {
    test(
      'TC-011: signing out in one tab sends the other tab of the same browser back to login',
      /** Verifies sign-out propagation. @param fixtures Playwright page and context. @returns Promise settling after assertions. */ async ({
        page,
        context,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        const secondTab = await context.newPage();
        await secondTab.clock.install({ time: new Date(DEFAULT_FIXED_NOW) });
        await secondTab.goto('#/overview');
        await expect(secondTab).toHaveURL(/#\/overview/);

        await page.locator('.account-button').click();
        await page
          .getByRole('button', { name: 'Đăng xuất', exact: true })
          .click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Phiên hiện tại' })
          .click();
        await expect(page).toHaveURL(/#\/login/);
        await expect(secondTab).toHaveURL(/#\/login/);
      },
    );

    test(
      'WEB-BUG-01: signing in as another account in one tab moves the other tab to that account without clearing the newer token',
      /** Verifies account switch propagation keeps the newest token. @param fixtures Playwright page and context. @returns Promise settling after assertions. */ async ({
        page,
        context,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        const secondTab = await context.newPage();
        await secondTab.clock.install({ time: new Date(DEFAULT_FIXED_NOW) });
        await secondTab.goto('#/overview');
        await expect(secondTab).toHaveURL(/#\/overview/);
        await expect(
          secondTab.getByText('Chưa có giao dịch trong khoảng ngày này.'),
        ).toHaveCount(0);

        await page.locator('.account-button').click();
        await page
          .getByRole('button', { name: 'Đăng xuất', exact: true })
          .click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Phiên hiện tại' })
          .click();
        await expect(page).toHaveURL(/#\/login/);
        await signInViaUi(page, 'empty@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        const newestToken = await page.evaluate(
          /** Reads the session token written by the newest sign-in. @returns Token string. */ () =>
            localStorage.getItem('pumo.api.token') ?? '',
        );
        expect(newestToken).not.toBe('');

        // The old tab follows the new session instead of wiping it
        await expect(
          secondTab.getByText('Chưa có giao dịch trong khoảng ngày này.'),
        ).toBeVisible();
        expect(
          await secondTab.evaluate(
            /** Reads the shared session token from the old tab. @returns Token string. */ () =>
              localStorage.getItem('pumo.api.token') ?? '',
          ),
        ).toBe(newestToken);
      },
    );
  },
);

for (const [route, endpoint] of [
  ['account', '/api/v1/identity/sessions'],
  ['settings', '/api/v1/notifications/preferences'],
]) {
  test(
    `R2-WEB-08: a 401 in ${route} invalidates the active session`,
    /** Verifies page-specific 401 handling. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
      page,
    }) => {
      await resetMockAndClock(page, 'seeded');
      await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
      await expect(page).toHaveURL(/#\/overview/);
      await setMockFaults({
        method: 'GET',
        path: endpoint!,
        status: 401,
        remaining: 1,
      });
      await page.goto(`#/${route}`);
      await expect(page).toHaveURL(/#\/login/);
    },
  );
}

test(
  'PostWriteRefreshError: a saved expense whose refresh fails shows the reload banner, and reloading does not send the write again',
  /** Verifies the partial-success banner after a write and that reloading re-reads data without resending the mutation. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);

    // The expense is saved, then the follow-up read of the wallets fails once
    await setMockFaults({
      method: 'GET',
      path: '/api/v1/ledger/source-wallets',
      status: 500,
      remaining: 1,
    });
    await page.getByRole('button', { name: 'Ghi giao dịch' }).click();
    await page.getByLabel('Số tiền').fill('38000');
    await page
      .getByLabel('Mục đích chi')
      .selectOption('purpose:b1000000-0000-4000-8000-000000000001');
    await page.getByRole('button', { name: 'Lưu khoản chi' }).click();

    const banner = page
      .locator('.stale-banner')
      .filter({ hasText: 'chưa tải lại được dữ liệu mới' });
    await expect(banner).toBeVisible();

    // The dialog stays open with the same message and covers the banner until it is closed
    const dialog = page.getByRole('dialog', { name: 'Ghi giao dịch' });
    await expect(dialog).toContainText('chưa tải lại được dữ liệu mới');
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog).toHaveCount(0);

    await banner.getByRole('button', { name: 'Tải lại dữ liệu' }).click();
    await expect(banner).toHaveCount(0);

    const state = await readMockState();
    const expensePosts = state.requestLog.filter(
      /** Matches expense creation requests. @param row Log record. @returns Match flag. */ (
        row,
      ) => row.method === 'POST' && row.path === '/api/v1/ledger/transactions',
    );
    expect(expensePosts).toHaveLength(1);
  },
);
