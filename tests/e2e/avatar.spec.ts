/** Purpose: Verify choosing, cropping, saving, rejecting and removing the account avatar in the sandbox. */
import { expect, test, type Page } from '@playwright/test';
import { login } from './prototype-helpers';

/** Draw a PNG of the requested size inside the page so the test needs no binary fixture. @param page Browser page. @param width Pixel width. @param height Pixel height. @returns PNG bytes. */
async function pngBuffer(
  page: Page,
  width: number,
  height: number,
): Promise<Buffer> {
  const base64 = await page.evaluate(
    /** Paint a two-tone canvas and export it. @param size Canvas size. @returns Base64 PNG payload. */ (size: {
      width: number;
      height: number;
    }) => {
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#2f7fd8';
      context.fillRect(0, 0, size.width, size.height);
      context.fillStyle = '#d9691f';
      context.fillRect(size.width / 3, 0, size.width / 3, size.height);
      return canvas.toDataURL('image/png').split(',')[1]!;
    },
    { width, height },
  );
  return Buffer.from(base64, 'base64');
}

/** Open the avatar dialog from the account menu. @param page Signed-in browser page. @returns Dialog locator. */
async function openFromMenu(page: Page) {
  await page.locator('.account-button').click();
  const menu = page.locator('.account-popover');
  await expect(menu.getByText('Đổi ảnh đại diện', { exact: true })).toHaveCount(
    0,
  );
  await menu
    .getByRole('button', { name: 'Đổi ảnh đại diện', exact: true })
    .locator('.avatar')
    .click();
  const dialog = page.getByRole('dialog', { name: 'Ảnh đại diện' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Choose a PNG in the open dialog and save the crop. @param page Browser page. @returns Completion once the dialog has closed. */
async function chooseAndSave(page: Page): Promise<void> {
  const dialog = await openFromMenu(page);
  await dialog.getByTestId('avatar-file').setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: await pngBuffer(page, 600, 400),
  });
  const crop = dialog.getByRole('img', { name: 'Khung cắt ảnh' });
  await expect(crop).toBeVisible();
  await crop.focus();
  await page.keyboard.press('+');
  await page.keyboard.press('ArrowLeft');
  await dialog.getByRole('button', { name: 'Lưu ảnh', exact: true }).click();
  await expect(dialog).toBeHidden();
}

test(
  'set avatar from menu',
  /** Saves a cropped PNG and shows it in the account trigger after reload. @param context Isolated page. @returns Completion. */ async ({
    page,
  }) => {
    await login(page);
    await chooseAndSave(page);
    const image = page.locator('.account-button img');
    await expect(image).toHaveAttribute('src', /^data:image\//);
    await page.reload();
    await expect(image).toHaveAttribute('src', /^data:image\//);
  },
);

test(
  'rejects non-image',
  /** Reports wrong types, forged images and oversized files without closing the dialog. @param context Isolated page. @returns Completion. */ async ({
    page,
  }) => {
    await login(page);
    const dialog = await openFromMenu(page);
    const input = dialog.getByTestId('avatar-file');
    await input.setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hello'),
    });
    await expect(dialog.getByRole('alert')).toHaveText(
      'Chọn ảnh JPG, PNG hoặc WebP.',
    );
    await input.setInputFiles({
      name: 'forged.png',
      mimeType: 'image/png',
      buffer: Buffer.from('this is not a png'),
    });
    await expect(dialog.getByRole('alert')).toHaveText(
      'Chọn ảnh JPG, PNG hoặc WebP.',
    );
    await input.setInputFiles({
      name: 'huge.png',
      mimeType: 'image/png',
      buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
    });
    await expect(dialog.getByRole('alert')).toHaveText(
      'Ảnh lớn hơn 10 MB. Chọn ảnh khác.',
    );
    await expect(
      dialog.getByRole('button', { name: 'Lưu ảnh', exact: true }),
    ).toBeDisabled();
  },
);

test(
  'remove avatar shows initials',
  /** Removes a saved photo from the account page and falls back to the name initial. @param context Isolated page. @returns Completion. */ async ({
    page,
  }) => {
    await login(page);
    await chooseAndSave(page);
    await page.goto('./#/account');
    await page
      .locator('.profile-card')
      .getByRole('button', { name: 'Đổi ảnh đại diện', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Ảnh đại diện' });
    await dialog.getByRole('button', { name: 'Bỏ ảnh', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.account-button img')).toHaveCount(0);
    await expect(page.locator('.account-button .avatar-initial')).toHaveText(
      'K',
    );
  },
);
