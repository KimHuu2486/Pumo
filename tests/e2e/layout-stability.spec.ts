/** Purpose: Verify header, shared action controls, tab baselines, viewport width and scroll restoration stay stable across routes. */
import { expect, test, type Page } from '@playwright/test';
import { login, pinDemoClock } from './prototype-helpers';

const ROUTES: readonly { path: string; title: string }[] = [
  { path: '/overview', title: 'Tổng quan' },
  { path: '/wallets/sources', title: 'Ví & Giao dịch' },
  { path: '/wallets/transactions', title: 'Ví & Giao dịch' },
  { path: '/budgets', title: 'Kế hoạch' },
  { path: '/goals', title: 'Kế hoạch' },
  { path: '/recurring', title: 'Lịch định kỳ' },
  { path: '/reports', title: 'Báo cáo thu chi' },
  { path: '/notifications', title: 'Thông báo' },
  { path: '/settings', title: 'Cài đặt' },
  { path: '/account', title: 'Tài khoản' },
  { path: '/pumi', title: 'Trợ lý Pumi' },
];

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PageMetrics {
  h1: Box | null;
  quickAdd: Box | null;
  bell: Box | null;
  tabs: Box | null;
  clientWidth: number;
}

/** Measure shared header, primary action, bell, tab row and viewport client width on the active route.
 * @param page Active Playwright page.
 * @param expectedTitle Expected h1 heading text for the destination route.
 * @returns Bounding boxes and clientWidth for layout stability assertions.
 */
async function measure(
  page: Page,
  expectedTitle: string,
): Promise<PageMetrics> {
  const h1Loc = page.locator('[data-page-header] h1');
  await expect(h1Loc).toHaveText(expectedTitle);
  await expect(h1Loc).toBeVisible();
  const isDesktop = (page.viewportSize()?.width ?? 1440) > 900;
  if (isDesktop) {
    await expect(page.locator('.header-quick-add')).toBeVisible();
    await expect(
      page.locator('[data-page-header] .page-shared-chrome .header-round'),
    ).toBeVisible();
  }
  await page.evaluate(
    /** Waits two animation frames so any route View Transition settles before measuring geometry. @returns Promise resolving after paint. */ () =>
      new Promise<void>(
        /** Schedules two RAF ticks. @param resolve Promise resolver. @returns Nothing. */ (
          resolve,
        ) =>
          requestAnimationFrame(
            /** Schedules the second RAF tick. @returns Nothing. */ () =>
              requestAnimationFrame(
                /** Resolves after paint settles. @returns Nothing. */ () =>
                  resolve(),
              ),
          ),
      ),
  );
  const h1 = await h1Loc.boundingBox();
  const quickAdd = isDesktop
    ? await page.locator('.header-quick-add').boundingBox()
    : null;
  const bell = isDesktop
    ? await page
        .locator('[data-page-header] .page-shared-chrome .header-round')
        .boundingBox()
    : null;
  const tabsLoc = page.locator('[data-page-tabs]');
  const tabs = (await tabsLoc.count()) > 0 ? await tabsLoc.boundingBox() : null;
  const clientWidth = await page.evaluate(
    /** Reads documentElement.clientWidth to verify scrollbar gutter stability. @returns Viewport client width in CSS pixels. */ () =>
      document.documentElement.clientWidth,
  );
  return { h1, quickAdd, bell, tabs, clientWidth };
}

test(
  'shared chrome does not move between routes',
  /** Visits every primary route and verifies title, shared actions and clientWidth stay within 0.5px. @param args Playwright fixtures. @returns Promise settling when stability assertions pass. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    const isDesktop = (page.viewportSize()?.width ?? 1440) > 900;

    const baseline = await measure(page, ROUTES[0]!.title);
    expect(baseline.h1).not.toBeNull();
    if (isDesktop) {
      expect(baseline.quickAdd).not.toBeNull();
      expect(baseline.bell).not.toBeNull();
    }

    for (const { path: route, title } of ROUTES.slice(1)) {
      await page.goto(`./#${route}`);
      const current = await measure(page, title);
      expect(current.clientWidth, `clientWidth on ${route}`).toBe(
        baseline.clientWidth,
      );
      expect(current.h1, `h1 on ${route}`).not.toBeNull();
      expect(
        Math.abs(current.h1!.x - baseline.h1!.x),
        `h1.x on ${route}`,
      ).toBeLessThanOrEqual(0.5);
      expect(
        Math.abs(current.h1!.y - baseline.h1!.y),
        `h1.y on ${route}`,
      ).toBeLessThanOrEqual(0.5);
      expect(
        Math.abs(current.h1!.height - baseline.h1!.height),
        `h1.height on ${route}`,
      ).toBeLessThanOrEqual(0.5);

      if (isDesktop) {
        expect(current.quickAdd, `quickAdd on ${route}`).not.toBeNull();
        expect(
          Math.abs(current.quickAdd!.x - baseline.quickAdd!.x),
          `quickAdd.x on ${route}`,
        ).toBeLessThanOrEqual(0.5);
        expect(
          Math.abs(current.quickAdd!.y - baseline.quickAdd!.y),
          `quickAdd.y on ${route}`,
        ).toBeLessThanOrEqual(0.5);
        expect(
          Math.abs(current.quickAdd!.height - baseline.quickAdd!.height),
          `quickAdd.height on ${route}`,
        ).toBeLessThanOrEqual(0.5);

        expect(current.bell, `bell on ${route}`).not.toBeNull();
        expect(
          Math.abs(current.bell!.x - baseline.bell!.x),
          `bell.x on ${route}`,
        ).toBeLessThanOrEqual(0.5);
        expect(
          Math.abs(current.bell!.y - baseline.bell!.y),
          `bell.y on ${route}`,
        ).toBeLessThanOrEqual(0.5);
        expect(
          Math.abs(current.bell!.height - baseline.bell!.height),
          `bell.height on ${route}`,
        ).toBeLessThanOrEqual(0.5);
      }
    }
  },
);

test(
  'tab rows share one baseline',
  /** Verifies every tabbed route renders its tab bar at the exact same vertical offset. @param args Playwright fixtures. @returns Promise settling when tab y coordinates match. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/wallets/sources');
    const tabbedRoutes: readonly { path: string; title: string }[] = [
      { path: '/wallets/sources', title: 'Ví & Giao dịch' },
      { path: '/wallets/transactions', title: 'Ví & Giao dịch' },
      { path: '/wallets/pending', title: 'Ví & Giao dịch' },
      { path: '/budgets', title: 'Kế hoạch' },
      { path: '/goals', title: 'Kế hoạch' },
      { path: '/recurring', title: 'Lịch định kỳ' },
    ];

    let baselineTabY: number | null = null;
    for (const { path: route, title } of tabbedRoutes) {
      await page.goto(`./#${route}`);
      const current = await measure(page, title);
      expect(current.tabs, `tabs on ${route}`).not.toBeNull();
      if (baselineTabY === null) {
        baselineTabY = current.tabs!.y;
      } else {
        expect(
          Math.abs(current.tabs!.y - baselineTabY),
          `tabs.y on ${route}`,
        ).toBeLessThanOrEqual(0.5);
      }
    }
  },
);

test(
  'switching section scrolls to top',
  /** Scrolls down on Overview, switches to Wallets via primary navigation and verifies scrollY resets to 0. @param args Playwright fixtures. @returns Promise settling when scroll position resets. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    await page.evaluate(
      /** Scrolls Overview down to simulate a long reading position before section switch. @returns Nothing. */ () => {
        window.scrollTo(0, 700);
      },
    );
    const isDesktop = (page.viewportSize()?.width ?? 1440) > 900;
    if (isDesktop) {
      await page
        .getByRole('navigation', { name: 'Điều hướng chính' })
        .getByRole('link', { name: /Ví & Giao dịch/ })
        .click();
    } else {
      await page
        .getByRole('navigation', { name: 'Điều hướng nhanh di động' })
        .getByRole('link', { name: /Ví/ })
        .click();
    }
    await expect(page).toHaveURL(/#\/wallets\/sources/);
    await expect(page.locator('[data-page-header] h1')).toHaveText(
      'Ví & Giao dịch',
    );
    const scrollY = await page.evaluate(
      /** Reads current window.scrollY after section navigation. @returns Vertical scroll offset in CSS pixels. */ () =>
        window.scrollY,
    );
    expect(scrollY).toBe(0);
  },
);

test(
  'sub-tab navigation in Wallets and Planning keeps Tabs mounted and skips ViewTransition',
  /** Verifies intra-group tab switches preserve the tab DOM node, keep the sliding indicator ready, skip startViewTransition, and preserve Back/Forward history. @param args Playwright fixtures. @returns Promise settling when sub-tab stability assertions pass. */ async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await pinDemoClock(page);
    await login(page, '/wallets/sources');

    await expect(
      page.locator('[data-page-tabs] .tab-indicator'),
    ).toHaveAttribute('data-ready', 'true');

    await page.evaluate(
      /** Tracks startViewTransition calls and captures the current tab bar element reference for identity checks. @returns Nothing. */ () => {
        const win = window as Window & {
          __vtCalls?: number;
          __savedTabBar?: Element | null;
        };
        win.__vtCalls = 0;
        win.__savedTabBar = document.querySelector('[data-page-tabs]');
        const doc = document as Document & {
          startViewTransition?: (callback: () => void) => unknown;
        };
        if (typeof doc.startViewTransition === 'function') {
          const original = doc.startViewTransition.bind(doc);
          doc.startViewTransition =
            /** Counts View Transition invocations before forwarding to the native API. @param callback DOM update callback. @returns Native ViewTransition object. */ (
              callback: () => void,
            ) => {
              win.__vtCalls = (win.__vtCalls ?? 0) + 1;
              return original(callback);
            };
        }
      },
    );

    const walletTabs = page.locator('[data-page-tabs]');
    await walletTabs.getByRole('link', { name: 'Ví mục đích' }).click();
    await expect(page).toHaveURL(/#\/wallets\/purposes/);
    await walletTabs.getByRole('link', { name: 'Lịch sử giao dịch' }).click();
    await expect(page).toHaveURL(/#\/wallets\/transactions/);
    if ((page.viewportSize()?.width ?? 1440) <= 900)
      await walletTabs.getByRole('button', { name: 'Thêm mục' }).click();
    await walletTabs.getByRole('link', { name: /Chờ phân loại/ }).click();
    await expect(page).toHaveURL(/#\/wallets\/pending/);
    await expect(
      walletTabs.getByRole('link', { name: /Chờ phân loại/ }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(walletTabs.locator('.tab-indicator')).toHaveAttribute(
      'data-ready',
      'true',
    );

    const afterWalletTabs = await page.evaluate(
      /** Reads whether the Wallets tab bar stayed mounted, indicator remained ready, and ViewTransition was skipped. @returns Inspection snapshot. */ () => {
        const win = window as Window & {
          __vtCalls?: number;
          __savedTabBar?: Element | null;
        };
        const currentTabBar = document.querySelector('[data-page-tabs]');
        const indicator = currentTabBar?.querySelector<HTMLElement>(
          '[data-sliding-indicator]',
        );
        return {
          sameElement: currentTabBar === win.__savedTabBar,
          ready: indicator?.dataset.ready ?? '',
          vtCalls: win.__vtCalls ?? 0,
        };
      },
    );
    expect(afterWalletTabs.sameElement).toBe(true);
    expect(afterWalletTabs.ready).toBe('true');
    expect(afterWalletTabs.vtCalls).toBe(0);

    await page.goBack();
    await expect(page).toHaveURL(/#\/wallets\/transactions/);
    await page.goForward();
    await expect(page).toHaveURL(/#\/wallets\/pending/);
    await expect(
      walletTabs.getByRole('link', { name: /Chờ phân loại/ }),
    ).toHaveAttribute('aria-current', 'page');
    const afterWalletHistory = await page.evaluate(
      /** Verifies browser Back/Forward inside Wallets keeps the same tab bar and skips ViewTransition. @returns Inspection snapshot. */ () => {
        const win = window as Window & {
          __vtCalls?: number;
          __savedTabBar?: Element | null;
        };
        return {
          sameElement:
            document.querySelector('[data-page-tabs]') === win.__savedTabBar,
          vtCalls: win.__vtCalls ?? 0,
        };
      },
    );
    expect(afterWalletHistory.sameElement).toBe(true);
    expect(afterWalletHistory.vtCalls).toBe(0);

    const isDesktop = (page.viewportSize()?.width ?? 1440) > 900;
    if (isDesktop) {
      await page
        .getByRole('navigation', { name: 'Điều hướng chính' })
        .getByRole('link', { name: 'Kế hoạch' })
        .click();
    } else {
      await page
        .getByRole('navigation', { name: 'Điều hướng nhanh di động' })
        .getByRole('link', { name: 'Kế hoạch' })
        .click();
    }
    await expect(page).toHaveURL(/#\/budgets/);
    await expect(
      page
        .locator('[data-page-tabs]')
        .getByRole('link', { name: 'Ngân sách', exact: true }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(
      page.locator('[data-page-tabs] .tab-indicator'),
    ).toHaveAttribute('data-ready', 'true');

    const crossSectionVt = await page.evaluate(
      /** Checks cross-section navigation used ViewTransition when supported and captures the Planning tab bar node. @returns Cross-section transition status. */ () => {
        const win = window as Window & {
          __vtCalls?: number;
          __savedTabBar?: Element | null;
        };
        const supported =
          typeof (document as Document & { startViewTransition?: unknown })
            .startViewTransition === 'function';
        const calls = win.__vtCalls ?? 0;
        win.__vtCalls = 0;
        win.__savedTabBar = document.querySelector('[data-page-tabs]');
        return { supported, calls };
      },
    );
    if (crossSectionVt.supported) {
      expect(crossSectionVt.calls).toBeGreaterThanOrEqual(1);
    }

    const planningTabs = page.locator('[data-page-tabs]');
    await planningTabs.getByRole('link', { name: /Mục tiêu/ }).click();
    await expect(page).toHaveURL(/#\/goals/);
    await planningTabs.getByRole('link', { name: 'Lịch sử phân bổ' }).click();
    await expect(page).toHaveURL(/#\/budgets\/history/);
    await planningTabs.getByRole('link', { name: 'Ngân sách' }).click();
    await expect(page).toHaveURL(/#\/budgets$/);
    await expect(
      planningTabs.getByRole('link', { name: 'Ngân sách', exact: true }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(planningTabs.locator('.tab-indicator')).toHaveAttribute(
      'data-ready',
      'true',
    );

    const afterPlanningTabs = await page.evaluate(
      /** Reads whether the Planning tab bar stayed mounted, indicator remained ready, and ViewTransition was skipped. @returns Inspection snapshot. */ () => {
        const win = window as Window & {
          __vtCalls?: number;
          __savedTabBar?: Element | null;
        };
        const currentTabBar = document.querySelector('[data-page-tabs]');
        const indicator = currentTabBar?.querySelector<HTMLElement>(
          '[data-sliding-indicator]',
        );
        return {
          sameElement: currentTabBar === win.__savedTabBar,
          ready: indicator?.dataset.ready ?? '',
          vtCalls: win.__vtCalls ?? 0,
        };
      },
    );
    expect(afterPlanningTabs.sameElement).toBe(true);
    expect(afterPlanningTabs.ready).toBe('true');
    expect(afterPlanningTabs.vtCalls).toBe(0);

    await page.goBack();
    await expect(page).toHaveURL(/#\/budgets\/history/);
  },
);

test(
  'no horizontal overflow and stable chrome from 320 to 1280px',
  /** Walks every primary route at three extra widths and checks nothing widens the document. @param args Playwright fixtures. @returns Promise settling after all widths are checked. */ async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await pinDemoClock(page);
    await login(page, '/overview');
    for (const width of [320, 768, 901, 1024, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      let chromeBox: Box | null = null;
      let tabsY: number | null = null;
      for (const { path: route, title } of ROUTES) {
        await page.goto(`./#${route}`);
        await expect(page.locator('[data-page-header] h1')).toHaveText(title);
        await expect
          .poll(
            /** Measure how far the document exceeds the viewport. @returns Extra pixels. */ () =>
              page.evaluate(
                /** Read document overflow. @returns Extra pixels. */ () =>
                  document.documentElement.scrollWidth -
                  document.documentElement.clientWidth,
              ),
            { message: `overflow on ${route} at ${width}px` },
          )
          .toBeLessThanOrEqual(0);
        if (width > 900) {
          const current = await measure(page, title);
          chromeBox ??= current.quickAdd!;
          expect(
            Math.abs(current.quickAdd!.x - chromeBox.x) +
              Math.abs(current.quickAdd!.y - chromeBox.y),
            `quickAdd position on ${route} at ${width}px`,
          ).toBeLessThanOrEqual(1);
          if (current.tabs) {
            tabsY ??= current.tabs.y;
            expect(
              Math.abs(current.tabs.y - tabsY),
              `tabs.y on ${route} at ${width}px`,
            ).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  },
);

test.describe(
  'phone chrome',
  /** Runs phone navigation checks with real phone emulation, which uses overlay scrollbars. @returns Nothing. */ () => {
    test.use({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });

    test(
      'bottom nav columns are equal and the add button is centered',
      /** Enlarges the root font size and measures the five phone navigation columns and the add button. @param args Playwright fixtures. @returns Promise settling after the geometry checks. */ async ({
        page,
      }) => {
        await pinDemoClock(page);
        await login(page, '/overview');
        for (const fontSize of ['14px', '20px']) {
          await page.evaluate(
            /** Simulate a large phone text setting. @param size Root font size. @returns Nothing. */ (
              size,
            ) => {
              document.documentElement.style.fontSize = size;
              for (const label of document.querySelectorAll<HTMLElement>(
                '.mobile-bottom-nav > * > span:last-child',
              )) {
                label.style.fontSize = size === '20px' ? '1rem' : '';
              }
            },
            fontSize,
          );
          const geometry = await page.evaluate(
            /** Read column widths and the add button offset. @returns Widths and distance from the screen center. */ () => {
              const columns = [
                ...document.querySelector('.mobile-bottom-nav')!.children,
              ].map(
                /** Measure one column. @param node Column. @returns Width. */ (
                  node,
                ) => node.getBoundingClientRect().width,
              );
              const circle = document
                .querySelector('.mobile-bottom-fab-circle')!
                .getBoundingClientRect();
              const glyph = document
                .querySelector(
                  '.mobile-bottom-fab-circle [data-icon="plus"] path',
                )!
                .getBoundingClientRect();
              return {
                glyphOffset: Math.max(
                  Math.abs(
                    glyph.x + glyph.width / 2 - circle.x - circle.width / 2,
                  ),
                  Math.abs(
                    glyph.y + glyph.height / 2 - circle.y - circle.height / 2,
                  ),
                ),
                columns,
                offset: Math.abs(
                  circle.left + circle.width / 2 - window.innerWidth / 2,
                ),
                overflow:
                  document.documentElement.scrollWidth -
                  document.documentElement.clientWidth,
              };
            },
          );
          expect(geometry.glyphOffset).toBeLessThanOrEqual(0.5);
          expect(geometry.columns).toHaveLength(5);
          expect(
            Math.max(...geometry.columns) - Math.min(...geometry.columns),
            `column widths at ${fontSize}: ${geometry.columns.join(', ')}`,
          ).toBeLessThanOrEqual(1);
          expect(
            geometry.offset,
            `add button at ${fontSize}`,
          ).toBeLessThanOrEqual(1);
          expect(geometry.overflow).toBeLessThanOrEqual(0);
        }
      },
    );
  },
);
test(
  'pace views keep the same height and fit the available width',
  /** Check both phone and desktop when changing modes. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await pinDemoClock(page);
    await login(page);
    const panel = page.getByRole('region', { name: 'Nhịp chi tiêu' });
    const initial = await panel.boundingBox();
    await panel.getByRole('button', { name: 'Đã chi', exact: true }).click();
    await expect(panel.locator('.pace-spent')).toBeVisible();
    expect(
      Math.abs((await panel.boundingBox())!.height - initial!.height),
    ).toBeLessThanOrEqual(1);
    expect(
      await panel.evaluate(
        /** Check overflow of monetary labels. @param element Panel. @returns Excess pixels. */ (
          element,
        ) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await expect(page.getByText(/Mốc hôm nay/)).toHaveCount(0);
  },
);
