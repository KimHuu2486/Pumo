/** Purpose: Verify the redesigned Overview hero, allocation strip, live update after expense and copy cleanup. */
import { expect, test } from '@playwright/test';
import {
  fillExpense,
  login,
  pinDemoClock,
  saveExpense,
  readOwnerLedger,
} from './prototype-helpers';

test.describe(
  'Overview redesign',
  /** Groups redesigned Overview dashboard E2E checks. @returns Nothing. */ () => {
    test.beforeEach(
      /** Enable reduced motion and open Overview before each case. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        // The demo budgets belong to November 2026; a later real date rolls the sandbox into an empty period.
        await pinDemoClock(page);
        await login(page, '/overview');
      },
    );

    test(
      'overview shortcuts and deferred installation in settings',
      /** Check desktop and mobile mode switching and a deferred install prompt. @param fixtures Browser fixture. @returns Verified controls. */ async ({
        page,
      }) => {
        await expect(page.locator('.overview-hero')).not.toContainText(
          /Chi (tăng|giảm|không đổi).*so với/,
        );
        const minimal = page.getByRole('button', {
          name: 'Chuyển sang giao diện tối giản',
        });
        await expect(minimal).toHaveCount(1);
        await minimal.click();
        await page.locator('html[data-ui-mode="minimal"]').waitFor();
        await page
          .getByRole('button', { name: /Đầy đủ|đầy đủ/ })
          .first()
          .click();
        await page.evaluate(
          /** Simulate an installation event before settings loads. @returns Nothing. */ () => {
            Object.defineProperty(navigator, 'install', { value: undefined });
            window.dispatchEvent(
              Object.assign(new Event('beforeinstallprompt'), {
                prompt:
                  /** Record a click without installing. @returns Completed prompt. */ async () => {
                    document.body.dataset.installPrompt = 'opened';
                  },
                userChoice: Promise.resolve({ outcome: 'dismissed' }),
              }),
            );
          },
        );
        const install = page.getByRole('button', { name: 'Cài ứng dụng Pumo' });
        await page.locator('.account-button:visible').click();
        await expect(install).toHaveCount(0);
        await page.locator('a[href="#/settings"]:visible').first().click();
        await install.click();
        await expect(page.locator('body')).toHaveAttribute(
          'data-install-prompt',
          'opened',
        );
      },
    );
    test(
      'theme shortcut persists and reflects the resolved theme',
      /** Verify all palette transitions and a reload. @param args Browser fixtures. @returns Completion. */ async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: 'light' });
        const root = page.locator('html');
        const account = page.locator('.account-button:visible');
        const toggle = page.getByRole('button', {
          name: /^Chuyển sang giao diện (giấy ấm|tối|sáng)$/,
        });
        await account.click();
        await expect(toggle).toHaveAccessibleName(
          'Chuyển sang giao diện giấy ấm',
        );
        await toggle.click();
        await expect(root).toHaveAttribute('data-theme', 'warm');
        await page.reload();
        await account.click();
        await expect(root).toHaveAttribute('data-theme', 'warm');
        await expect(toggle.locator('[data-icon="moon"]')).toBeVisible();
        await toggle.click();
        await expect(root).toHaveAttribute('data-theme', 'dark');
        await page.reload();
        await account.click();
        await expect(toggle.locator('[data-icon="sun"]')).toBeVisible();
        await expect(root).toHaveAttribute('data-theme', 'dark');
        await toggle.click();
        await expect(root).toHaveAttribute('data-theme', 'light');
      },
    );

    test(
      'hero shows total assets',
      /** Verifies the Overview hero renders total assets immediately under reduced motion. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        const hero = page.locator('.overview-hero');
        await expect(hero.getByText('3.955.000')).toBeVisible();
        await hero.getByRole('button', { name: 'Ẩn số dư' }).click();
        await expect(hero.locator('.alloc')).toBeHidden();
        await expect(hero.getByText('3.955.000')).toBeHidden();
        await hero.getByRole('button', { name: 'Hiện số dư' }).click();
        await page.locator('.pace-open-table').click();
        const table = page.locator('.pace-ledger');
        await expect(table.locator('th')).toHaveCount(3);
        await expect(table.locator('th').last()).toBeVisible();
        await expect(table.locator('td').last()).toContainText('1.945.000');
        await page.getByRole('button', { name: 'Tất cả thu chi' }).click();
        await expect(table.locator('th')).toHaveCount(5);
        await page.keyboard.press('Escape');
        await expect(table).toBeHidden();
      },
    );

    test(
      'recurring items have icons and distinguish future due dates',
      /** Verify the demo reminders. @param args Browser fixtures. @returns Completion. */ async ({
        page,
      }) => {
        const pending = page.locator('.overview-todo-list');
        await expect(pending.locator('[data-icon="wifi"]')).toBeVisible();
        await expect(pending.locator('[data-icon="car"]')).toBeVisible();
        await expect(pending.locator('[data-icon="income"]')).toBeVisible();
        await expect(pending.getByText('Sắp tới')).toBeVisible();
      },
    );

    test(
      'quick ranges filter cashflow and recent activity while retaining period budgets',
      /** Verify presets and custom date access. @param args Browser fixtures. @returns Completion. */ async ({
        page,
      }) => {
        const trigger = page.getByRole('button', {
          name: 'Chọn khoảng ngày tổng quan',
        });
        const dialog = page.getByRole('dialog');
        const budgets = page.getByRole('region', {
          name: 'Ngân sách tháng 11',
        });
        const initial = await budgets.innerText();
        await trigger.click();
        await expect(
          dialog.getByRole('button', { name: 'Tháng 11, 2026', pressed: true }),
        ).toBeVisible();
        await dialog.getByRole('button', { name: 'Hôm nay' }).click();
        await expect(page).toHaveURL(/from=2026-11-11&to=2026-11-11/);
        await expect(page.locator('.overview-tx-day')).toHaveCount(1);
        await expect(page.locator('.overview-tx-day')).toContainText(
          '11/11/2026',
        );
        expect(await budgets.innerText()).toBe(initial);
        await trigger.click();
        await dialog.getByRole('button', { name: '7 ngày gần nhất' }).click();
        await expect(page).toHaveURL(/from=2026-11-05&to=2026-11-11/);
        await trigger.click();
        await dialog
          .getByRole('button', { name: 'Chọn khoảng ngày khác' })
          .click();
        await expect(dialog.getByLabel('Từ ngày')).toHaveValue('2026-11-05');
        await dialog.getByRole('button', { name: 'Hủy' }).click();
        await trigger.click();
        await dialog.getByRole('button', { name: 'Tháng 11, 2026' }).click();
        await expect(page.locator('.pace-value')).toContainText('1.555.000');
      },
    );

    test(
      'strip segments are labelled',
      /** Verifies the allocation strip list exposes all 5 demo segments with Vietnamese currency aria-labels. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        const list = page.getByRole('list', {
          name: /chia theo nơi tiền đang được dành/,
        });
        const items = list.getByRole('listitem');
        await expect(items).toHaveCount(5);
        await expect(items.first()).toHaveAttribute('aria-label', /đồng/);
        const brackets = page.locator('.alloc-bracket');
        const reserved = await brackets.first().boundingBox();
        const free = await brackets.last().boundingBox();
        const lastWallet = await items.nth(3).boundingBox();
        const unallocated = await items.last().boundingBox();
        expect(
          Math.abs(
            reserved!.x + reserved!.width - lastWallet!.x - lastWallet!.width,
          ),
        ).toBeLessThan(0.5);
        expect(Math.abs(free!.x - unallocated!.x)).toBeLessThan(0.5);
      },
    );

    test(
      'strip shrinks after an expense',
      /** Verifies recording a 50.000 expense shrinks total assets and the Ăn uống segment immediately. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        await fillExpense(page, '50000');
        await saveExpense(page);
        const hero = page.locator('.overview-hero');
        await expect(hero.getByText('3.905.000')).toBeVisible();
        await expect(page.locator('.pace-value')).toContainText('1.505.000');
        const list = page.getByRole('list', {
          name: /chia theo nơi tiền đang được dành/,
        });
        await expect(
          list.getByRole('listitem', { name: /Ăn uống.*390\.000/ }),
        ).toBeVisible();
      },
    );
  },
);
/** Record view transitions after the initial page load. @param page Playwright page. @returns Completion. */
async function watchPageTransitions(
  page: import('@playwright/test').Page,
): Promise<void> {
  await page.evaluate(
    /** Record page transitions for the next navigation only. @returns Nothing. */ () => {
      const start = document.startViewTransition.bind(document);
      document.startViewTransition =
        /** Forward native transitions and mark any snapshot request. @param options Transition options or callback. @returns Native transition. */ (
          options,
        ) => {
          document.documentElement.dataset.transitionRequested = 'true';
          return start(options);
        };
    },
  );
}
test(
  'recent transaction opens above overview without a page snapshot',
  /** Exercise the in-place transaction modal with animations enabled. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await pinDemoClock(page);
    await login(page, '/overview');
    await watchPageTransitions(page);
    await page
      .locator('.overview-tx-list button')
      .filter({ hasText: 'Tiền nước' })
      .click();
    await expect(page).toHaveURL(/#\/overview/);
    const dialog = page.getByRole('dialog', {
      name: 'Chi tiết & chỉnh sửa giao dịch',
    });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Ghi chú')).toHaveValue('Tiền nước');
    await expect(page.locator('html')).not.toHaveAttribute(
      'data-transition-requested',
      'true',
    );
    await dialog.getByRole('button', { name: 'Hủy', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/#\/overview/);
  },
);

test(
  'forecast is reversible and never writes to the ledger',
  /** Verify inspection, simulation and resuming the same scenario. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await pinDemoClock(page);
    await login(page);
    const before = await readOwnerLedger(page);
    const panel = page.getByRole('region', { name: 'Nhịp chi tiêu' });
    await expect(panel.locator('.pace-value')).toContainText('1.555.000');
    await expect(panel.locator('.pace-insight')).toContainText('20/11');
    await expect(panel.locator('.pace-daily')).toContainText('81.842');
    await panel.getByRole('button', { name: 'Thử mức chi' }).click();
    await panel.getByRole('button', { name: 'Chia đều 19 ngày' }).click();
    await expect(panel.locator('.pace-insight')).toContainText(
      'vừa đủ đến 30/11',
    );
    await panel.getByRole('button', { name: 'Đã chi', exact: true }).click();
    await expect(panel.locator('.pace-value')).toContainText('1.945.000');
    const chart = panel.getByRole('slider');
    await chart.press('ArrowLeft');
    await expect(chart).toHaveAttribute(
      'aria-valuetext',
      /10\/11.*1\.710\.000/,
    );
    await chart.press('Escape');
    await expect(panel.locator('.pace-tip')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Còn lại', exact: true }).click();
    await expect(
      panel.getByRole('slider', { name: 'Mức chi từ ngày mai' }),
    ).toHaveValue('81842');
    await panel.getByRole('button', { name: 'Đóng mô phỏng' }).click();
    await expect(panel.locator('.pace-insight')).toContainText('20/11');
    expect(await readOwnerLedger(page)).toEqual(before);
  },
);
test(
  'historical ranges show spending without projecting current limits',
  /** Verify date query and exact data table. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview?from=2026-11-02&to=2026-11-02');
    await expect(page.locator('.pace-value')).toContainText('580.000');
    await expect(page.getByText('Thử mức chi')).toHaveCount(0);
    await page.getByText('Xem bảng số liệu').click();
    await expect(page.locator('.pace-data tbody tr')).toHaveCount(1);
  },
);
test(
  'reports switch between daily and cumulative values and open one day',
  /** Validate exact report values and links. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/reports');
    await expect(page.locator('.report-ratio')).toContainText('79,4%');
    const bars = page.locator('.interval-plot button');
    await expect(bars).toHaveCount(11);
    await bars.nth(1).click();
    await expect(page.locator('.interval-readout')).toContainText('580.000');
    await page.locator('.cashflow-data summary').click();
    const rows = page.locator('.cashflow-data tbody tr');
    await expect(rows).toHaveCount(11);
    await expect(rows.nth(1)).toContainText('-580.000');
    await page.getByRole('button', { name: 'Cộng dồn', exact: true }).click();
    await expect(
      page.locator('.cashflow-axis-t').filter({ hasText: '500 k' }),
    ).toBeVisible();
    await expect(rows.nth(1)).toContainText('+570.000');
    await expect(rows.last()).toContainText('+505.000');
    await rows.nth(1).getByRole('link').click();
    await expect(page).toHaveURL(
      /wallets\/transactions\?from=2026-11-02&to=2026-11-02/,
    );
  },
);
test(
  'notifications filter locally and keep mark-read separate from navigation',
  /** Verify feed filtering and follow an occurrence. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await login(page, '/notifications');
    await watchPageTransitions(page);
    await page.getByRole('button', { name: /^Chưa đọc/ }).click();
    const notices = page.locator('article.notification-row');
    const count = await notices.count();
    expect(count).toBeGreaterThan(1);
    await notices.first().getByRole('button', { name: 'Đã đọc' }).click();
    await expect(notices).toHaveCount(count - 1);
    await page.getByRole('button', { name: 'Tất cả', exact: true }).click();
    await expect(notices).toHaveCount(count);
    await expect(page.locator('.notice-new')).toHaveCount(count - 1);
    await page
      .locator('.notification-row.is-unread')
      .first()
      .getByRole('button', { name: 'Mở chi tiết' })
      .click();
    await expect(page).toHaveURL(/recurring\?occurrenceId=/);
    await expect(page.getByRole('dialog')).toBeVisible();
    const ledger = await readOwnerLedger(page);
    expect(
      ledger.notifications.filter(
        /** Count notices still unread after opening one. @param entry Notification. @returns Whether unread. */ (
          entry,
        ) => !entry.read,
      ),
    ).toHaveLength(count - 2);
    await expect(page.locator('html')).not.toHaveAttribute(
      'data-transition-requested',
      'true',
    );
  },
);
