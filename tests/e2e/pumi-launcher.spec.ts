/** Purpose: Verify draggable floating Pumi launcher hide-by-drag, Settings restore, viewport resize clamping and route visibility rules. */
import { expect, test, type Page } from '@playwright/test';
import { login } from './prototype-helpers';

test.describe('Floating Pumi launcher', /** Groups floating Pumi launcher E2E scenarios. @returns Nothing. */ () => {
  test('launcher hides by drag and returns from settings', /** Verifies dragging into the bottom-center dismiss zone hides the launcher with an undo toast and Settings restores it on the right edge. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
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

  test('launcher stays within viewport after resize', /** Verifies shrinking the viewport clamps the launcher fully inside visible bounds. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    await login(page, '/overview');
    const launcher = page.getByRole('button', {
      name: 'Mở chat với Pumi',
      exact: true,
    });
    await expect(launcher).toBeVisible();

    await page.setViewportSize({ width: 390, height: 600 });
    await expect(launcher).toBeVisible();
    const box = (await launcher.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(600);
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

test.describe('Pumi launcher on a scrolling phone', /** Groups the hide-while-scrolling behavior on a phone. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  /** Jump the window to a scroll offset. @param page Browser page. @param top Target offset. @returns Completion. */
  async function scrollTo(page: Page, top: number): Promise<void> {
    await page.evaluate(
      /** Scroll the window. @param offset Target offset. @returns Nothing. */ (
        offset,
      ) => window.scrollTo(0, offset),
      top,
    );
  }

  test('launcher steps aside while scrolling down', /** Hides on a downward scroll past 24px and returns on an upward scroll or after the page rests. @param fixtures Playwright page fixture. @returns Completion after the three transitions. */ async ({
    page,
  }) => {
    await login(page, '/overview');
    const launcher = page.locator('.pumi-launcher');
    await expect(launcher).toHaveAttribute('data-hidden', 'false');
    await scrollTo(page, 20);
    await page.waitForTimeout(100);
    await expect(launcher).toHaveAttribute('data-hidden', 'false');

    await scrollTo(page, 200);
    await expect(launcher).toHaveAttribute('data-hidden', 'true');
    await expect(launcher).toHaveCSS('opacity', '0');
    await expect(launcher).toHaveCSS('pointer-events', 'none');
    await scrollTo(page, 170);
    await expect(launcher).toHaveAttribute('data-hidden', 'false');

    await scrollTo(page, 400);
    await expect(launcher).toHaveAttribute('data-hidden', 'true');
    const started = Date.now();
    await expect(launcher).toHaveAttribute('data-hidden', 'false');
    expect(Date.now() - started).toBeGreaterThan(300);
    await expect(launcher).toHaveCSS('opacity', '1');
    await expect(launcher).toHaveCSS('transition-duration', '0.16s, 0.16s');
  });

  test('launcher hides without motion when motion is reduced', /** Checks reduced motion removes every launcher transition. @param fixtures Playwright page fixture. @returns Completion after assertions. */ async ({
    page,
  }) => {
    await page.addInitScript(
      /** Enable the app's reduced motion preference. @returns Nothing. */ () =>
        localStorage.setItem(
          'pumo.ui.preferences.v1',
          JSON.stringify({ theme: 'light', reducedMotion: true }),
        ),
    );
    await login(page, '/overview');
    const launcher = page.locator('.pumi-launcher');
    await scrollTo(page, 300);
    await expect(launcher).toHaveAttribute('data-hidden', 'true');
    await expect(launcher).toHaveCSS('transition-duration', '0s');
    await expect(launcher).toHaveCSS('opacity', '0');
  });
});

test.describe('Pumi launcher on a mouse desktop', /** Groups desktop scroll and end-of-page behavior. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 1490, height: 900 },
    isMobile: false,
    hasTouch: false,
  });

  /** Jump the window to a scroll offset. @param page Browser page. @param top Target offset. @returns Completion. */
  async function scrollTo(page: Page, top: number): Promise<void> {
    await page.evaluate(
      /** Scroll the window. @param offset Target offset. @returns Nothing. */ (
        offset,
      ) => window.scrollTo(0, offset),
      top,
    );
  }

  test('launcher steps aside on desktop too', /** Hides while scrolling down on a wide screen, and stays put once the user has moved it. @param fixtures Playwright page fixture. @returns Completion after both dock positions. */ async ({
    page,
  }) => {
    await login(page, '/overview');
    const launcher = page.locator('.pumi-launcher');
    await expect(launcher).toHaveAttribute('data-hidden', 'false');
    await scrollTo(page, 300);
    await expect(launcher).toHaveAttribute('data-hidden', 'true');
    await expect(launcher).toHaveCSS('opacity', '0');
    await expect(launcher).toHaveCSS('transition-duration', '0.16s, 0.16s');
    await scrollTo(page, 260);
    await expect(launcher).toHaveAttribute('data-hidden', 'false');

    await scrollTo(page, 0);
    await expect(launcher).toHaveCSS('opacity', '1');
    const box = (await launcher.boundingBox())!;
    await page.mouse.move(box.x + 28, box.y + 28);
    await page.mouse.down();
    await page.mouse.move(100, 300, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(
        /** Wait for the button to dock on the left. @returns Left edge. */ async () =>
          Math.round((await launcher.boundingBox())!.x),
      )
      .toBe(24);
    await scrollTo(page, 300);
    await page.waitForTimeout(200);
    await expect(launcher).toHaveAttribute('data-hidden', 'false');
    await expect(launcher).toHaveCSS('opacity', '1');
  });

  for (const width of [1490, 1880]) {
    test(`launcher never covers the end of the page at ${width}`, /** Scrolls long pages to the bottom and checks no link or button sits under the resting button. @param fixtures Playwright page fixture. @returns Completion after both routes. */ async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await login(page, '/overview');
      for (const route of ['/overview', '/recurring']) {
        await page.goto(`./#${route}`);
        const launcher = page.locator('.pumi-launcher');
        await expect(launcher).toBeVisible();
        await expect(page.locator('main a, main button').first()).toBeVisible();
        await page.waitForTimeout(400);
        await scrollTo(page, 100_000);
        await page.waitForTimeout(700);
        await expect(launcher).toHaveAttribute('data-hidden', 'false');
        await expect(launcher).toHaveCSS('opacity', '1');
        const result = await page.evaluate(
          /** Intersect page controls with the button and measure the bottom padding. @returns Overlapping control names and padding facts. */ () => {
            const button = document.querySelector('.pumi-launcher')!;
            const area = button.getBoundingClientRect();
            return {
              overlapping: [
                ...document.querySelectorAll<HTMLElement>(
                  'main a[href], main button',
                ),
              ]
                .filter(
                  /** Keep rendered controls outside popovers that touch the button. @param node Control. @returns Whether it overlaps. */ (
                    node,
                  ) => {
                    if (
                      !node.checkVisibility() ||
                      node === button ||
                      node.closest('[popover]')
                    )
                      return false;
                    const box = node.getBoundingClientRect();
                    return (
                      box.left < area.right &&
                      box.right > area.left &&
                      box.top < area.bottom &&
                      box.bottom > area.top
                    );
                  },
                )
                .map(
                  /** Name a covered control. @param node Control. @returns Its text. */ (
                    node,
                  ) => node.textContent!.trim(),
                ),
              padding: parseFloat(
                getComputedStyle(document.querySelector('main.page-content')!)
                  .paddingBottom,
              ),
              needed: window.innerHeight - area.top + 16,
            };
          },
        );
        expect(result.overlapping, route).toEqual([]);
        expect(result.padding, route).toBeGreaterThanOrEqual(result.needed);
      }
    });
  }
});
