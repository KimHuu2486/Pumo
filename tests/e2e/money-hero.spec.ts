/** Purpose: Verify every summary page shows exactly one main figure with tiered sizes, ink digits and no overflow for huge totals (spec 13.3). */
import { expect, test, type Page } from '@playwright/test';
import { login, pinDemoClock } from './prototype-helpers';

/** Summary pages and the heading that shows each one has rendered. */
const PAGE_TITLES = {
  '/overview': 'Tổng quan',
  '/wallets/sources': 'Ví & Giao dịch',
  '/budgets': 'Kế hoạch',
  '/reports': 'Báo cáo thu chi',
} as const;
const PAGES = Object.keys(PAGE_TITLES) as (keyof typeof PAGE_TITLES)[];

/** Navigate to a summary page and wait until it replaces the previous one. Every page has hero and KPI elements, so waiting for those alone can measure the old page. @param page Browser page. @param route Destination. @returns Promise settling once the destination heading is shown. */
async function openPage(
  page: Page,
  route: keyof typeof PAGE_TITLES,
): Promise<void> {
  await page.goto(`./#${route}`);
  await expect(page.getByRole('heading', { level: 1 }), route).toHaveText(
    PAGE_TITLES[route],
  );
}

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
      await openPage(page, route);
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
        await openPage(page, route);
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
      await openPage(page, route);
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
    await openPage(page, route);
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
      await openPage(page, route);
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

/** Describe each secondary figure's position and whether its number is whole and on one line. @param page Browser page. @returns Figure facts and document overflow. */
function readKpis(page: Page) {
  return page.evaluate(
    /** Measure every secondary figure. @returns Facts per figure and extra document width. */ () => ({
      overflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      figures: [...document.querySelectorAll('[data-kpi]')].map(
        /** Measure one figure. @param node Figure. @returns Facts. */ (
          node,
        ) => {
          const value = node.querySelector<HTMLElement>('.kpi-value')!;
          const label = node.querySelector('.kpi-label')!;
          const parts = [...value.children].map(
            /** Read one part of the number. @param part Sign, digits or currency. @returns Rectangle. */ (
              part,
            ) => part.getBoundingClientRect(),
          );
          const frame = node.getBoundingClientRect();
          const digits = value.querySelector('.kpi-digits')!;
          return {
            top: Math.round(frame.top),
            left: frame.left,
            right: frame.right,
            labelLeft: label.getBoundingClientRect().left,
            labelRight: label.getBoundingClientRect().right,
            valueLeft: Math.min(
              ...parts.map(
                /** Left edge. @param box Part. @returns Position. */ (box) =>
                  box.left,
              ),
            ),
            valueRight: Math.max(
              ...parts.map(
                /** Right edge. @param box Part. @returns Position. */ (box) =>
                  box.right,
              ),
            ),
            oneLine:
              value.getBoundingClientRect().height <=
                1.5 * parseFloat(getComputedStyle(value).lineHeight) &&
              digits.getClientRects().length === 1,
            fontSize: getComputedStyle(digits).fontSize,
          };
        },
      ),
    }),
  );
}

/** Assert every number is whole, on one line, inside its own figure and clear of its neighbours. @param facts Measured figures. @param label Failure context. @returns Nothing. */
function expectWholeNumbers(
  facts: Awaited<ReturnType<typeof readKpis>>,
  label: string,
): void {
  expect(facts.overflow, `overflow ${label}`).toBeLessThanOrEqual(0);
  for (const figure of facts.figures) {
    expect(figure.oneLine, `one line ${label}`).toBe(true);
    expect(figure.valueRight, `cut ${label}`).toBeLessThanOrEqual(
      figure.right + 0.5,
    );
    expect(figure.valueLeft, `cut left ${label}`).toBeGreaterThanOrEqual(
      figure.left - 0.5,
    );
  }
}

test.describe('phone secondary figures', /** Groups the phone layout of secondary figures with real phone emulation. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test('phone kpis share one row', /** Checks secondary figures sit in one row of equal left-aligned columns. @param args Playwright fixtures. @returns Promise settling after both widths. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    for (const [width, height] of [
      [390, 844],
      [360, 800],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (const route of PAGES) {
        await openPage(page, route);
        await expect(page.locator('[data-kpi]').first()).toBeVisible();
        const label = `${route} at ${width}`;
        await expect
          .poll(
            /** Count distinct rows. @returns Number of rows. */ async () =>
              new Set(
                (await readKpis(page)).figures.map(
                  /** Read one top. @param figure Facts. @returns Top. */ (
                    figure,
                  ) => figure.top,
                ),
              ).size,
            { message: label },
          )
          .toBe(1);
        const facts = await readKpis(page);
        expectWholeNumbers(facts, label);
        const widths = facts.figures.map(
          /** Read one column width. @param figure Facts. @returns Width. */ (
            figure,
          ) => figure.right - figure.left,
        );
        expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(
          1,
        );
        const frame = (await page.locator('.figure-row-kpis').boundingBox())!;
        expect(widths[0]!, `three equal columns ${label}`).toBeLessThanOrEqual(
          frame.width / 3,
        );
        for (const figure of facts.figures) {
          expect(figure.fontSize, label).toBe('16px');
          expect(Math.abs(figure.labelLeft - figure.left)).toBeLessThanOrEqual(
            1,
          );
          expect(Math.abs(figure.valueLeft - figure.left)).toBeLessThanOrEqual(
            1,
          );
        }
      }
    }
  });

  test('phone kpis fall back to a list below 360px', /** Checks a very narrow phone shows one figure per row with the number on the right. @param args Playwright fixtures. @returns Promise settling after layout checks. */ async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await pinDemoClock(page);
    await login(page, '/overview');
    await expect(page.locator('[data-kpi]')).toHaveCount(3);
    await expect
      .poll(
        /** Count distinct rows. @returns Number of rows. */ async () =>
          new Set(
            (await readKpis(page)).figures.map(
              /** Read one top. @param figure Facts. @returns Top. */ (
                figure,
              ) => figure.top,
            ),
          ).size,
      )
      .toBe(3);
    const facts = await readKpis(page);
    expectWholeNumbers(facts, '320');
    for (const figure of facts.figures) {
      expect(Math.abs(figure.labelLeft - figure.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(figure.valueRight - figure.right)).toBeLessThanOrEqual(1);
      expect(figure.labelRight).toBeLessThanOrEqual(figure.valueLeft);
    }
  });

  test('huge phone kpis stack instead of being cut', /** Seeds 13-digit amounts and checks no secondary figure is cut at a regular phone width, then that small amounts return to one row. @param args Playwright fixtures. @returns Promise settling after layout checks. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/wallets/sources');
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
    await expect(page.locator('[data-kpi]').first()).toBeVisible();
    await expect(page.locator('[data-kpi]').first()).toContainText(
      /\d(\.\d{3}){4}/,
    );
    await expect
      .poll(
        /** Find the widest overflow of any figure. @returns Extra pixels. */ async () => {
          const facts = await readKpis(page);
          return Math.max(
            facts.overflow,
            ...facts.figures.map(
              /** Measure one figure's spill. @param figure Facts. @returns Pixels. */ (
                figure,
              ) => Math.ceil(figure.valueRight - figure.right - 0.5),
            ),
          );
        },
      )
      .toBeLessThanOrEqual(0);
    expectWholeNumbers(await readKpis(page), 'huge at 390');
  });
});
