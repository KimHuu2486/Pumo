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
      page.locator('[data-page-header] .header-round'),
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
    ? await page.locator('[data-page-header] .header-round').boundingBox()
    : null;
  const tabsLoc = page.locator('[data-page-tabs]');
  const tabs = (await tabsLoc.count()) > 0 ? await tabsLoc.boundingBox() : null;
  const clientWidth = await page.evaluate(
    /** Reads documentElement.clientWidth to verify scrollbar gutter stability. @returns Viewport client width in CSS pixels. */ () =>
      document.documentElement.clientWidth,
  );
  return { h1, quickAdd, bell, tabs, clientWidth };
}

test('shared chrome does not move between routes', /** Visits every primary route and verifies title, shared actions and clientWidth stay within 0.5px. @param args Playwright fixtures. @returns Promise settling when stability assertions pass. */ async ({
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
});

test('tab rows share one baseline', /** Verifies every tabbed route renders its tab bar at the exact same vertical offset. @param args Playwright fixtures. @returns Promise settling when tab y coordinates match. */ async ({
  page,
}) => {
  await pinDemoClock(page);
  await login(page, '/wallets/sources');
  const tabbedRoutes: readonly { path: string; title: string }[] = [
    { path: '/wallets/sources', title: 'Ví & Giao dịch' },
    { path: '/wallets/transactions', title: 'Ví & Giao dịch' },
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
});

test('switching section scrolls to top', /** Scrolls down on Overview, switches to Wallets via primary navigation and verifies scrollY resets to 0. @param args Playwright fixtures. @returns Promise settling when scroll position resets. */ async ({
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
});

test('sub-tab navigation in Wallets and Planning keeps Tabs mounted and skips ViewTransition', /** Verifies intra-group tab switches preserve the tab DOM node, keep the sliding indicator ready, skip startViewTransition, and preserve Back/Forward history. @param args Playwright fixtures. @returns Promise settling when sub-tab stability assertions pass. */ async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await pinDemoClock(page);
  await login(page, '/wallets/sources');

  await expect(page.locator('[data-page-tabs] .tab-indicator')).toHaveAttribute(
    'data-ready',
    'true',
  );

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
  await walletTabs.getByRole('link', { name: /Chờ phân loại/ }).click();
  await expect(page).toHaveURL(/#\/wallets\/pending/);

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
  await expect(page.locator('[data-page-tabs] .tab-indicator')).toHaveAttribute(
    'data-ready',
    'true',
  );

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
});

test('no horizontal overflow and stable chrome from 320 to 1280px', /** Walks every primary route at three extra widths and checks nothing widens the document. @param args Playwright fixtures. @returns Promise settling after all widths are checked. */ async ({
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
});

test.describe('phone chrome', /** Runs phone navigation checks with real phone emulation, which uses overlay scrollbars. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test('bottom nav columns are equal and the add button is centered', /** Enlarges the root font size and measures the five phone navigation columns and the add button. @param args Playwright fixtures. @returns Promise settling after the geometry checks. */ async ({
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
          return {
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
      expect(geometry.columns).toHaveLength(5);
      expect(
        Math.max(...geometry.columns) - Math.min(...geometry.columns),
        `column widths at ${fontSize}: ${geometry.columns.join(', ')}`,
      ).toBeLessThanOrEqual(1);
      expect(geometry.offset, `add button at ${fontSize}`).toBeLessThanOrEqual(
        1,
      );
      expect(geometry.overflow).toBeLessThanOrEqual(0);
    }
  });
});

const MENU_ROUTES: readonly { path: string; title: string }[] = [
  { path: '/overview', title: 'Tổng quan' },
  { path: '/wallets/sources', title: 'Ví & Giao dịch' },
  { path: '/budgets', title: 'Kế hoạch' },
  { path: '/recurring', title: 'Lịch định kỳ' },
  { path: '/reports', title: 'Báo cáo thu chi' },
  { path: '/pumi', title: 'Trợ lý Pumi' },
];
const ZOOM_WIDTHS = [1080, 1260, 1366, 1490, 1600, 1880] as const;

test.describe('zoom widths', /** Walks the laptop zoom widths with a mouse pointer. @returns Nothing. */ () => {
  test.use({ isMobile: false, hasTouch: false });

  test('content fills the area beside the sidebar at every zoom width', /** Checks width use, overflow, left alignment and a steady title across tier changes. @param args Playwright fixtures. @returns Promise settling after every width and route. */ async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await pinDemoClock(page);
    await login(page, '/overview');
    for (const width of ZOOM_WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      let titleY: number | null = null;
      for (const { path: route, title } of MENU_ROUTES) {
        await page.goto(`./#${route}`);
        const current = await measure(page, title);
        titleY ??= current.h1!.y;
        expect(
          Math.abs(current.h1!.y - titleY),
          `title y on ${route} at ${width}px`,
        ).toBeLessThanOrEqual(0.5);
        // A running view transition briefly widens the document by the scrollbar, so wait for it to settle.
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
        const geometry = await page.evaluate(
          /** Read sidebar, content frame and overflow. @returns Geometry in CSS pixels. */ () => {
            const sidebar = document
              .querySelector('.app-shell .sidebar')!
              .getBoundingClientRect();
            const frame = document
              .querySelector('.page-frame')!
              .getBoundingClientRect();
            return {
              frame: frame.width,
              gap: frame.left - sidebar.right,
              available: window.innerWidth - sidebar.width,
            };
          },
        );
        const label = `${route} at ${width}px`;
        expect(geometry.gap, `left gap ${label}`).toBeLessThanOrEqual(40);
        if (width >= 1280) {
          expect(
            geometry.frame >= 0.85 * geometry.available ||
              geometry.frame >= 1599,
            `frame ${geometry.frame} of ${geometry.available} ${label}`,
          ).toBe(true);
        }
      }
    }
  });

  test('side panels stack in D1, sit two to one in D2 and lists become card grids in D3', /** Checks the three layout tiers on overview, planning, reports and recurring. @param args Playwright fixtures. @returns Promise settling after tier checks. */ async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await pinDemoClock(page);
    await login(page, '/overview');
    const pairs = [
      { route: '/overview', main: '.cashflow-panel', side: '.overview-panel' },
      {
        route: '/budgets',
        main: '.plan-grid > :first-child',
        side: '.plan-grid > :nth-child(2)',
      },
      {
        route: '/reports',
        main: '.report-charts > :first-child',
        side: '.report-charts > :nth-child(2)',
      },
    ];
    for (const { route, main, side } of pairs) {
      for (const width of [1260, 1490]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`./#${route}`);
        await expect(page.locator(main).first()).toBeVisible();
        const first = (await page.locator(main).first().boundingBox())!;
        const second = (await page.locator(side).first().boundingBox())!;
        if (width < 1280) {
          expect(
            second.y,
            `${route} stacks at ${width}`,
          ).toBeGreaterThanOrEqual(first.y + first.height);
          expect(Math.abs(second.width - first.width)).toBeLessThanOrEqual(1);
        } else {
          expect(
            Math.abs(second.y - first.y),
            `${route} row at ${width}`,
          ).toBeLessThanOrEqual(1);
          expect(first.width / second.width, `${route} ratio`).toBeCloseTo(
            2,
            1,
          );
        }
      }
    }
    for (const width of [1490, 1880]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('./#/recurring');
      const rows = page.locator('.recurring-row');
      await expect(rows.nth(2)).toBeVisible();
      const layout = await page.locator('.recurring-list').evaluate(
        /** Count first-line cards and the columns the 520px auto-fill rule allows. @param node List container. @returns Rendered and expected columns. */ (
          node,
        ) => {
          const tops = [...node.querySelectorAll('.recurring-row')].map(
            /** Round one top edge. @param row Recurring row. @returns Top. */ (
              row,
            ) => Math.round(row.getBoundingClientRect().top),
          );
          const gap = parseFloat(getComputedStyle(node).rowGap) || 0;
          return {
            rendered: tops.filter(
              /** Keep rows on the first line. @param top Row top. @returns Match flag. */ (
                top,
              ) => top === tops[0],
            ).length,
            fits: Math.floor((node.clientWidth + gap) / (520 + gap)),
          };
        },
      );
      if (width < 1600) {
        expect(layout.rendered, `recurring columns at ${width}`).toBe(1);
      } else {
        expect(layout.rendered, `recurring columns at ${width}`).toBe(
          Math.min(layout.fits, await rows.count()),
        );
        expect(layout.rendered).toBeGreaterThanOrEqual(2);
      }
    }
  });
});
