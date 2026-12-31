/** Purpose: Verify the fullscreen receipt camera overlay fills the viewport and reviews captures in place on desktop and mobile. */
import { expect, test } from '@playwright/test';
import { login, pinDemoClock, readOwnerLedger } from './prototype-helpers';

test.use({
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  },
  permissions: ['camera'],
});

test(
  'camera overlay fills the viewport',
  /** Checks the fullscreen camera dialog spans 100% of the active viewport with contain video framing. @param args Playwright fixtures. @returns Promise settling after geometry assertions pass. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/pumi');
    await page
      .getByRole('button', { name: 'Chụp hóa đơn', exact: true })
      .click();

    const overlay = page.getByRole('dialog', { name: 'Chụp hóa đơn' });
    await expect(overlay).toBeVisible();
    await expect(
      overlay.getByRole('button', { name: 'Chụp', exact: true }),
    ).toBeEnabled();

    const viewport = page.viewportSize()!;
    const box = await overlay.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeCloseTo(0, 0);
    expect(box!.y).toBeCloseTo(0, 0);
    expect(box!.width).toBeCloseTo(viewport.width, 0);
    expect(box!.height).toBeCloseTo(viewport.height, 0);
    await expect(overlay.locator('.capture-frame')).toBeVisible();
  },
);

test(
  'captured image is reviewable full screen',
  /** Captures one fake-camera frame and verifies full-screen review with object-fit contain. @param args Playwright fixtures. @returns Promise settling after review assertions pass. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/pumi');
    await page
      .getByRole('button', { name: 'Chụp hóa đơn', exact: true })
      .click();

    const overlay = page.getByRole('dialog', { name: 'Chụp hóa đơn' });
    const shutter = overlay.getByRole('button', { name: 'Chụp', exact: true });
    await expect(shutter).toBeEnabled();
    await shutter.click();

    await expect(
      overlay.getByRole('button', { name: 'Dùng ảnh', exact: true }),
    ).toBeVisible();
    const reviewImage = overlay.locator('img');
    await expect(reviewImage).toBeVisible();
    await expect(reviewImage).toHaveCSS('object-fit', 'contain');
    const imageUrl = await reviewImage.getAttribute('src');
    await page.clock.fastForward(31_000);
    await expect(reviewImage).toHaveAttribute('src', imageUrl!);
    await expect(
      overlay.getByRole('button', { name: 'Dùng ảnh', exact: true }),
    ).toBeVisible();
  },
);

test(
  'Overview scan opens the camera and only submitting the photo consumes one Pumi turn',
  /** Verify the shortcut and receipt usage. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    const before = (await readOwnerLedger(page)).pumiUsage.length;
    await page.getByRole('button', { name: 'Quét hóa đơn' }).click();
    await expect(page).toHaveURL(/#\/overview/);
    const overlay = page.getByRole('dialog', { name: 'Chụp hóa đơn' });
    await overlay.getByRole('button', { name: 'Chụp', exact: true }).click();
    const usePhoto = overlay.getByRole('button', {
      name: 'Dùng ảnh',
      exact: true,
    });
    await expect(usePhoto).toBeVisible();
    expect((await readOwnerLedger(page)).pumiUsage).toHaveLength(before);
    await usePhoto.click();
    await expect
      .poll(
        /** Count persisted turns. @returns Current usage. */ async () =>
          (await readOwnerLedger(page)).pumiUsage.length,
      )
      .toBe(before + 1);
  },
);
