/** Purpose: Verify the redesigned Overview hero, allocation strip, live update after expense and copy cleanup. */
import { expect, test } from '@playwright/test';
import {
  fillExpense,
  login,
  pinDemoClock,
  saveExpense,
} from './prototype-helpers';

test.describe('Overview redesign', /** Groups redesigned Overview dashboard E2E checks. @returns Nothing. */ () => {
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

  test('hero shows total assets', /** Verifies the Overview hero renders total assets immediately under reduced motion. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    const hero = page.locator('.overview-hero');
    await expect(hero.getByText('3.955.000')).toBeVisible();
  });

  test('strip segments are labelled', /** Verifies the allocation strip list exposes all 5 demo segments with Vietnamese currency aria-labels. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    const list = page.getByRole('list', {
      name: /chia theo nơi tiền đang được dành/,
    });
    const items = list.getByRole('listitem');
    await expect(items).toHaveCount(5);
    await expect(items.first()).toHaveAttribute('aria-label', /đồng/);
  });

  test('strip shrinks after an expense', /** Verifies recording a 50.000 expense shrinks total assets and the Ăn uống segment immediately. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    await fillExpense(page, '50000');
    await saveExpense(page);
    const hero = page.locator('.overview-hero');
    await expect(hero.getByText('3.905.000')).toBeVisible();
    const list = page.getByRole('list', {
      name: /chia theo nơi tiền đang được dành/,
    });
    await expect(
      list.getByRole('listitem', { name: /Ăn uống.*390\.000/ }),
    ).toBeVisible();
  });

  test('no filler copy', /** Verifies removed filler phrases do not appear anywhere on the Overview page. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
    page,
  }) => {
    await expect(page.getByText('Trên 4 ví nguồn')).toHaveCount(0);
    await expect(page.getByText(/Ghi thu chi bằng tiếng Việt/)).toHaveCount(0);
    await expect(page.getByText(/Chạm, rê chuột/)).toHaveCount(0);
  });
});
