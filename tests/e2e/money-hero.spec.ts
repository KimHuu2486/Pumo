/** Purpose: Verify every summary page shows exactly one main figure with tiered sizes, ink digits and no overflow for huge totals (spec 13.3). */
import { expect, test, type Page } from '@playwright/test';
import { login, pinDemoClock } from './prototype-helpers';

const PAGES = [
  '/overview',
  '/wallets/sources',
  '/budgets',
  '/reports',
] as const;

/** Resolve a theme color token to its computed rgb() form. @param page Browser page. @param token Custom property name. @returns Computed color. */
function tokenColor(page: Page, token: string): Promise<string> {
  return page.evaluate(
    /** Paint a probe element with the token. @param name Custom property. @returns Computed color. */ (
      name,
    ) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${name})`;
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    },
    token,
  );
}

test.describe('mouse desktop', /** Groups desktop figure checks. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 1490, height: 900 },
    isMobile: false,
    hasTouch: false,
  });

  test('one hero per page', /** Counts the main figure on each summary page. @param args Playwright fixtures. @returns Promise settling after all pages. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    for (const route of PAGES) {
      await page.goto(`./#${route}`);
      await expect(page.locator('[data-money-hero]'), route).toHaveCount(1);
    }
  });

  test('hero size by tier', /** Checks the digit size at each desktop tier. @param args Playwright fixtures. @returns Promise settling after all widths. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    for (const [width, size] of [
      [1260, '56px'],
      [1490, '64px'],
      [1880, '72px'],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of PAGES) {
        await page.goto(`./#${route}`);
        await expect(
          page.locator('[data-money-hero] .money-hero-digits'),
          `${route} at ${width}`,
        ).toHaveCSS('font-size', size);
      }
    }
  });

  test('kpi digits stay ink', /** Checks secondary figures keep ink digits and only tint the sign. @param args Playwright fixtures. @returns Promise settling after color checks. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    const ink = await tokenColor(page, '--ink');
    const positive = await tokenColor(page, '--pos');
    const muted = await tokenColor(page, '--ink-2');
    for (const route of PAGES) {
      await page.goto(`./#${route}`);
      const digits = page.locator('[data-kpi] .kpi-digits');
      await expect(digits.first()).toBeVisible();
      for (const item of await digits.all()) {
        await expect(item).toHaveCSS('color', ink);
        await expect(item).toHaveCSS('font-size', '18px');
      }
      for (const sign of await page.locator('[data-kpi] .kpi-sign').all()) {
        const text = (await sign.textContent())!;
        await expect(sign).toHaveCSS('color', text === '+' ? positive : muted);
      }
    }
    await page.goto('./#/overview');
    await expect(page.locator('[data-kpi] .kpi-sign')).toHaveText([
      '+',
      '−',
      '+',
    ]);
  });

  test('report totals link to filtered transactions', /** Follows the income link under the report figures. @param args Playwright fixtures. @returns Promise settling after navigation. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/reports');
    await page
      .getByRole('link', { name: 'Xem giao dịch thu', exact: true })
      .click();
    await expect(page).toHaveURL(/#\/wallets\/transactions\?.*type=income/);
  });
});

test('hero size by tier on a phone', /** Checks the phone digit size. @param args Playwright fixtures. @returns Promise settling after all pages. */ async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await pinDemoClock(page);
  await login(page, '/overview');
  for (const route of PAGES) {
    await page.goto(`./#${route}`);
    await expect(
      page.locator('[data-money-hero] .money-hero-digits'),
      route,
    ).toHaveCSS('font-size', '44px');
  }
});

test('huge hero fits', /** Sets a 13-digit total and checks every summary page keeps all digits on screen at phone and D1 widths. @param args Playwright fixtures. @returns Promise settling after all pages and sizes. */ async ({
  page,
}) => {
  test.setTimeout(60_000);
  await pinDemoClock(page);
  await login(page, '/overview');
  // One sandbox entry is capped far below 13 digits, so the total is seeded through the opening balance.
  await page.evaluate(
    /** Raise one wallet's opening balance in the persisted sandbox ledger. @returns Nothing. */ () => {
      const key = 'pumo.prototype.state.v2';
      const envelope = JSON.parse(localStorage.getItem(key)!);
      envelope.ledgers['demo-kim-huu'].sources[0].openingBalance =
        9_999_999_000_000;
      localStorage.setItem(key, JSON.stringify(envelope));
    },
  );
  await page.reload();
  await expect(page.locator('.overview-hero')).toContainText(
    /\d\.\d{3}\.\d{3}\.\d{3}\.\d{3}|\d{1,3}(\.\d{3}){4}/,
  );
  for (const size of [
    { width: 390, height: 844 },
    { width: 1080, height: 900 },
  ]) {
    await page.setViewportSize(size);
    for (const route of PAGES) {
      await page.goto(`./#${route}`);
      const hero = page.locator('[data-money-hero] .money-hero-value');
      await expect(hero).toBeVisible();
      await expect
        .poll(
          /** Measure document and hero overflow. @returns Extra pixels of the worst offender. */ () =>
            hero.evaluate(
              /** Compare the figure with its box and the page with the viewport. @param node Figure row. @returns Worst overflow. */ (
                node,
              ) =>
                Math.max(
                  document.documentElement.scrollWidth -
                    document.documentElement.clientWidth,
                  node.scrollWidth - node.clientWidth,
                  Math.ceil(
                    node.lastElementChild!.getBoundingClientRect().right -
                      node.parentElement!.getBoundingClientRect().right,
                  ),
                ),
            ),
          { message: `${route} at ${size.width}` },
        )
        .toBeLessThanOrEqual(0);
    }
  }
});
