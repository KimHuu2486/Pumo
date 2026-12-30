/** Purpose: Verify the API-mode avatar upload, authenticated reload through an object URL and removal against the mock server. */
import { expect, test } from '@playwright/test';
import { readMockState, resetMockAndClock, signInViaUi } from './helpers';

test(
  'uploads an avatar, keeps it after reload and removes it',
  /** Drives the avatar dialog in API mode and checks the three avatar requests. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page.locator('.account-button')).toBeVisible();

    await page.goto('#/account');
    await page
      .locator('.profile-card')
      .getByRole('button', { name: 'Đổi ảnh đại diện', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Ảnh đại diện' });
    const base64 = await page.evaluate(
      /** Paint a small PNG in the page. @returns Base64 PNG payload. */ () => {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 480;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#12884f';
        context.fillRect(0, 0, 320, 480);
        return canvas.toDataURL('image/png').split(',')[1]!;
      },
    );
    await dialog.getByTestId('avatar-file').setInputFiles({
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from(base64, 'base64'),
    });
    await dialog.getByRole('button', { name: 'Lưu ảnh', exact: true }).click();
    await expect(dialog).toBeHidden();

    const image = page.locator('.account-button img');
    await expect(image).toHaveAttribute('src', /^blob:/);
    await page.reload();
    await expect(image).toHaveAttribute('src', /^blob:/);
    await expect
      .poll(
        /** Confirm the object URL decodes to the 256px square export. @returns Natural width. */ () =>
          image.evaluate(
            /** Read the decoded width. @param node Image element. @returns Pixel width. */ (
              node,
            ) => (node as HTMLImageElement).naturalWidth,
          ),
      )
      .toBe(256);

    await page
      .locator('.profile-card')
      .getByRole('button', { name: 'Đổi ảnh đại diện', exact: true })
      .click();
    await dialog.getByRole('button', { name: 'Bỏ ảnh', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.account-button img')).toHaveCount(0);

    const methods = (await readMockState()).requestLog
      .filter(
        /** Keep avatar requests. @param entry Logged request. @returns Match flag. */ (
          entry,
        ) => entry.path === '/api/v1/identity/profile/avatar',
      )
      .map(
        /** Read the HTTP method. @param entry Logged request. @returns Method. */ (
          entry,
        ) => entry.method,
      );
    expect(methods).toEqual(expect.arrayContaining(['PUT', 'GET', 'DELETE']));
  },
);
