/** Purpose: Verify the mobile account recovery flow with intercepted identity responses. */
import { expect, test } from '@playwright/test';
import { resetMockAndClock, signInViaUi } from './helpers';

test(
  'Zalo account can verify a recovery email and set a first password',
  /** Exercise the two steps without contacting a mail provider. @param fixtures Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await resetMockAndClock(page, 'seeded');
    let original: Record<string, unknown> = {};
    const email = 'member@example.com';
    const delivery = Promise.withResolvers<void>();
    await page.route(
      '**/identity/profile',
      /** Model a Zalo-only user. @param route Profile request. @returns Completion. */ async (
        route,
      ) => {
        const response = await route.fetch();
        original = await response.json();
        await route.fulfill({
          response,
          json: {
            ...original,
            email: 'zalo-123@zalo.pumo.invalid',
            google: false,
            zalo: true,
            hasPassword: false,
          },
        });
      },
    );
    await page.route(
      '**/identity/telegram/config',
      /** Enable Telegram. @param route Config request. @returns Response. */ (
        route,
      ) => route.fulfill({ json: { enabled: true, botId: '123' } }),
    );
    await page.route(
      '**/identity/email/link/request',
      /** Check the selected email. @param route OTP request. @returns Response. */ async (
        route,
      ) => {
        expect(route.request().postDataJSON()).toEqual({ email });
        await delivery.promise;
        await route.fulfill({ status: 204 });
      },
    );
    await page.route(
      '**/identity/email/link/confirm',
      /** Verify the submitted proof. @param route Link request. @returns Response. */ async (
        route,
      ) => {
        expect(route.request().postDataJSON()).toEqual({
          email,
          code: '012345',
          newPassword: 'TestExample!26',
        });

        await route.fulfill({
          json: {
            ...original,
            email,
            google: false,
            zalo: true,
            hasPassword: true,
          },
        });
      },
    );
    await page.route(
      'https://accounts.google.com/gsi/client',
      /** Simulate a Google chooser entirely in the test browser. @param route Script request. @returns Response. */ (
        route,
      ) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `window.google={accounts:{id:{
        initialize(options){this.callback=options.callback;},
        renderButton(node){
          const button=document.createElement('button');
          button.textContent='Google test';
          button.onclick=()=>this.callback({credential:'simulated-google-identity'});
          node.append(button);
        }
      }}};`,
        }),
    );
    await page.route(
      '**/identity/google/config',
      /** Enable the test chooser. @param route Config request. @returns Response. */ (
        route,
      ) => route.fulfill({ json: { clientId: 'test-client' } }),
    );
    await page.route(
      '**/identity/google/link',
      /** Confirm linking uses the signed-in account. @param route Link request. @returns Completion. */ async (
        route,
      ) => {
        expect(route.request().postDataJSON()).toEqual({
          credential: 'simulated-google-identity',
        });
        await route.fulfill({
          json: {
            ...original,
            email,
            google: true,
            zalo: true,
            hasPassword: true,
          },
        });
      },
    );
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);
    await page.goto('#/account');
    await expect(
      page.getByRole('button', { name: 'Thêm email' }),
    ).toBeVisible();
    await expect(
      page.locator('.account-method').filter({ hasText: 'Zalo' }),
    ).toContainText('Đang sử dụng');
    await expect(
      page.getByRole('button', { name: 'Hủy liên kết Zalo' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Thêm email' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Email', { exact: true }).fill(email);
    await dialog.getByRole('button', { name: 'Gửi mã' }).click();
    try {
      await expect(dialog.getByLabel('Email', { exact: true })).toBeDisabled();
      await expect(
        dialog.getByRole('button', { name: 'Đóng', exact: true }),
      ).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
    } finally {
      delivery.resolve();
    }
    await dialog.getByLabel('Mã xác minh').fill('012345');
    await dialog.locator('#link-password').fill('TestExample!26');
    await dialog.locator('#link-repeat').fill('TestExample!26');
    await dialog.getByRole('button', { name: 'Xác minh email' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('button', { name: 'Liên kết Google' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Đổi mật khẩu' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Liên kết Google' }).click();
    await dialog.getByRole('button', { name: 'Google test' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator('.account-method').filter({ hasText: 'Google' }),
    ).toContainText('Đã liên kết');
    await expect(page).toHaveURL(/#\/account/);
  },
);
