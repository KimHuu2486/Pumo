/** Purpose: Verify Overview allocation strip hiding, keyboard reordering, persistence across reload and limit metric labels. */
import { expect, test } from '@playwright/test';
import { login, pinDemoClock } from './prototype-helpers';

test.describe(
  'Overview allocation configurator',
  /** Groups allocation configurator E2E tests. @returns Nothing. */ () => {
    test(
      'hide, reorder by keyboard, persist',
      /** Verifies hiding Quỹ dự phòng, moving Chưa phân bổ to first slot, and retaining both changes plus hidden chip after reload. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        await login(page, '/overview');
        await page
          .getByRole('button', { name: 'Tùy chỉnh', exact: true })
          .click();

        const dialog = page.getByRole('dialog', {
          name: 'Tùy chỉnh dải phân bổ',
        });
        await expect(dialog).toBeVisible();

        await dialog.getByRole('checkbox', { name: 'Quỹ dự phòng' }).uncheck();

        const moveUp = dialog.getByRole('button', {
          name: 'Đưa Chưa phân bổ lên',
          exact: true,
        });
        while (!(await moveUp.isDisabled())) {
          await moveUp.click();
        }

        await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
        await expect(
          page.getByRole('button', { name: 'Đang ẩn 1 mục', exact: true }),
        ).toBeVisible();

        const firstSegBeforeReload = page
          .locator('.alloc-strip .alloc-seg')
          .first();
        await expect(firstSegBeforeReload).toHaveAttribute(
          'data-seg',
          'unallocated',
        );
        await expect(
          page.locator('.alloc-strip .alloc-seg[data-seg="goal:goal-reserve"]'),
        ).toHaveCount(0);

        await page.reload();
        await expect(
          page.getByRole('button', { name: 'Đang ẩn 1 mục', exact: true }),
        ).toBeVisible();
        await expect(
          page.locator('.alloc-strip .alloc-seg').first(),
        ).toHaveAttribute('data-seg', 'unallocated');
        await expect(
          page.locator('.alloc-strip .alloc-seg[data-seg="goal:goal-reserve"]'),
        ).toHaveCount(0);
      },
    );

    test(
      'limit metric labels',
      /** Verifies switching to Hạn mức trong kỳ renders budget limit denominator labels for Ăn uống. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        // The Ăn uống limit exists only in the November 2026 demo period.
        await pinDemoClock(page);
        await login(page, '/overview');
        await page
          .getByRole('button', { name: 'Tùy chỉnh', exact: true })
          .click();

        const dialog = page.getByRole('dialog', {
          name: 'Tùy chỉnh dải phân bổ',
        });
        await dialog.getByLabel('Hạn mức trong kỳ').check();
        await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();

        const foodSeg = page.locator(
          '.alloc-strip .alloc-seg[data-seg="purpose:purpose-food"]',
        );
        await expect(foodSeg).toHaveAttribute('aria-label', /\/ 1\.200\.000/);

        const width = page.viewportSize()?.width ?? 1280;
        if (width > 900) {
          await expect(page.locator('.allocation-key')).toContainText(
            '/ 1.200.000',
          );
          await expect(page.locator('.alloc-brackets')).toContainText(
            'Hạn mức và mục tiêu',
          );
        } else {
          await expect(page.locator('.allocation-key')).toContainText(
            '/ 1.200.000',
          );
        }
      },
    );
  },
);
