/** Purpose: Verify draggable floating Pumi launcher hide-by-drag, Settings restore, desktop resize clamping, mobile suppression and route visibility rules. */
import { expect, test } from '@playwright/test';
import { login } from './prototype-helpers';

test.describe('Floating Pumi launcher', /** Groups floating Pumi launcher E2E scenarios. @returns Nothing. */ () => {
  test('launcher hides by drag and returns from settings', /** Verifies dragging into the bottom-center dismiss zone hides the launcher with an undo toast and Settings restores it on the right edge. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    test.skip(
      (page.viewportSize()?.width ?? 1280) <= 900,
      'Floating Pumi launcher is desktop-only; mobile uses bottom-nav Pumi tab.',
    );
    await login(page, '/overview');
    const launcher = page.getByRole('button', {
      name: 'Mở chat với Pumi',
      exact: true,
    });
    await expect(launcher).toBeVisible();

    const box = (await launcher.boundingBox())!;
    const viewport = page.viewportSize()!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(viewport.width / 2, viewport.height - 96, {
      steps: 10,
    });
    await page.mouse.up();

    await expect(launcher).toHaveCount(0);
    await expect(page.getByText('Đã ẩn Pumi')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Hoàn tác', exact: true }),
    ).toBeVisible();

    await page.goto('./#/settings');
    const toggle = page.getByRole('switch', {
      name: 'Nút Pumi nổi',
      exact: true,
    });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(launcher).toBeVisible();
    const restored = (await launcher.boundingBox())!;
    expect(restored.x + restored.width / 2).toBeGreaterThan(viewport.width / 2);
  });

  test('launcher stays within viewport after resize', /** Verifies shrinking desktop viewport clamps the launcher, mobile width hides it and restoring desktop shows it again. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    await login(page, '/overview');
    const launcher = page.getByRole('button', {
      name: 'Mở chat với Pumi',
      exact: true,
    });
    const isMobile = (page.viewportSize()?.width ?? 1280) <= 900;
    if (isMobile) {
      await expect(launcher).toHaveCount(0);
      await page
        .locator('.mobile-bottom-nav')
        .getByRole('link', { name: 'Pumi' })
        .click();
      await expect(page).toHaveURL(/#\/pumi$/);
      return;
    }

    await expect(launcher).toBeVisible();
    await page.setViewportSize({ width: 960, height: 600 });
    await expect(
      /** Checks all four bounds after the desktop viewport changes. @returns Completion once the launcher is fully inside the viewport. */ async () => {
        const box = await launcher.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(960);
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height).toBeLessThanOrEqual(600);
      },
    ).toPass({ timeout: 2000 });

    await page.setViewportSize({ width: 390, height: 600 });
    await expect(launcher).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(launcher).toBeVisible();
  });

  test('launcher opens for a synthetic zero-detail click', /** Exercises screen-reader activation without a pointer sequence. @param fixtures Playwright page fixture. @returns Completion after the panel opens. */ async ({
    page,
  }) => {
    test.skip(
      (page.viewportSize()?.width ?? 1280) <= 900,
      'Floating Pumi launcher is desktop-only; mobile uses bottom-nav Pumi tab.',
    );
    await login(page, '/overview');
    await page
      .getByRole('button', { name: 'Mở chat với Pumi', exact: true })
      .dispatchEvent('click', { detail: 0 });
    await expect(
      page.getByRole('dialog', { name: 'Pumi', exact: true }),
    ).toBeVisible();
  });

  test('launcher absent on /pumi and /login', /** Verifies floating launcher is suppressed on /pumi and public auth routes. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    await page.goto('./#/login');
    await expect(
      page.getByRole('button', { name: 'Mở chat với Pumi', exact: true }),
    ).toHaveCount(0);

    await login(page, '/pumi');
    await expect(
      page.getByRole('button', { name: 'Mở chat với Pumi', exact: true }),
    ).toHaveCount(0);
  });
});
