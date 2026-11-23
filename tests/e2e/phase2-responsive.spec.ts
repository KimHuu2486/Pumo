/** Purpose: Verify all main Pumo routes render without horizontal overflow across desktop and mobile viewports. */
import { test, expect, type Page } from '@playwright/test';
import { login } from './prototype-helpers';

/** Collect browser viewport and horizontal overflow metrics. @returns Measured CSS viewport and font values. */
function geometry() {
  return {
    width: innerWidth,
    scale: visualViewport?.scale ?? 1,
    scrollWidth: document.documentElement.scrollWidth,
    inter: document.fonts.check('14px Inter'),
    bodyZoom: getComputedStyle(document.body).zoom,
  };
}

/** Check a loaded route has no horizontal overflow or unexpected viewport scaling. @param page Browser page. @returns Completion after assertions. */
async function checkLayout(page: Page): Promise<void> {
  await page.locator('main h1').waitFor();
  await page.evaluate(
    /** Wait until font rendering is ready. @returns Font readiness completion. */ () =>
      document.fonts.ready.then(
        /** Drop the nonserializable font set. @returns Nothing. */ () =>
          undefined,
      ),
  );
  const metrics = await page.evaluate(geometry);
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.width + 1);
  expect(metrics.scale).toBe(1);
  expect(metrics.inter).toBe(true);
  expect(metrics.bodyZoom).toBe('1');
}

/** Walk every primary user route on the active project viewport. @param context Playwright fixture. @returns Completion after all routes pass layout checks. */
async function verifyResponsiveRoutes({ page }: { page: Page }): Promise<void> {
  await login(page, '/overview');
  for (const route of [
    '/overview',
    '/wallets/sources',
    '/wallets/purposes',
    '/wallets/transactions',
    '/wallets/pending',
    '/wallets/archived',
    '/budgets',
    '/goals',
    '/budgets/history',
    '/reports',
    '/recurring',
    '/notifications',
    '/pumi',
    '/account',
  ]) {
    await page.goto(`./#${route}`);
    await checkLayout(page);
  }
}
test(
  'all primary routes render without horizontal overflow on desktop and mobile',
  verifyResponsiveRoutes,
);
