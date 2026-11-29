/** Purpose: Verify the compact mouse-desktop density tokens and that touch desktops keep 44px hit areas (spec 13.2). */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { login, pinDemoClock } from './prototype-helpers';

/** Read an element's rendered border-box height. @param target Element locator. @returns Height in CSS pixels. */
async function heightOf(target: Locator): Promise<number> {
  await expect(target).toBeVisible();
  return (await target.boundingBox())!.height;
}

/** Count the pixel rows on a control's center column that resolve to the control. @param target Control locator. @returns Height of the tappable band in CSS pixels. */
async function tapHeight(target: Locator): Promise<number> {
  await target.scrollIntoViewIfNeeded();
  return target.evaluate(
    /** Hit-test every pixel row near the control. @param node Control. @returns Number of rows owned by the control. */ (
      node,
    ) => {
      const box = node.getBoundingClientRect();
      const x = box.left + box.width / 2;
      let rows = 0;
      for (
        let y = Math.floor(box.top) - 8;
        y <= Math.ceil(box.bottom) + 8;
        y += 1
      ) {
        if (node.contains(document.elementFromPoint(x, y))) rows += 1;
      }
      return rows;
    },
  );
}

/** Read which pointer type the browser reports. @param page Browser page. @returns True for a fine pointer. */
function reportsFinePointer(page: Page): Promise<boolean> {
  return page.evaluate(
    /** Query the pointer media feature. @returns Match flag. */ () =>
      matchMedia('(pointer: fine)').matches,
  );
}

test.describe('mouse desktop', /** Groups compact density checks on a fine pointer. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 1490, height: 900 },
    isMobile: false,
    hasTouch: false,
  });

  test('desktop density uses compact tokens with a mouse', /** Measures controls, sidebar and card radius at a 125% laptop width. @param args Playwright fixtures. @returns Promise settling after measurements. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    expect(await reportsFinePointer(page)).toBe(true);
    expect(await heightOf(page.locator('.sidebar nav a').first())).toBe(36);
    expect(
      await heightOf(
        page.getByRole('button', { name: 'Ghi giao dịch', exact: true }),
      ),
    ).toBe(36);
    expect((await page.locator('.sidebar').boundingBox())!.width).toBe(216);
    await expect(page.locator('.cashflow-panel')).toHaveCSS(
      'border-top-left-radius',
      '12px',
    );
    await expect(page.locator('.cashflow-panel')).toHaveCSS(
      'padding-top',
      '20px',
    );

    await page.goto('./#/recurring');
    expect(await heightOf(page.locator('#occurrence-filter'))).toBe(36);
    expect(await heightOf(page.getByRole('tab').first())).toBe(36);

    await page.goto('./#/account');
    await page
      .getByRole('button', { name: 'Chỉnh sửa hồ sơ', exact: true })
      .click();
    expect(await heightOf(page.locator('#profile-name'))).toBe(36);
    expect(
      await heightOf(
        page.getByRole('button', { name: 'Lưu hồ sơ', exact: true }),
      ),
    ).toBe(36);
  });
});

test.describe('touch desktop', /** Groups hit-area checks on a wide touch screen. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 1366, height: 900 },
    isMobile: true,
    hasTouch: true,
  });

  test('touch desktop keeps 40px controls with 44px hit areas', /** Checks a coarse pointer gets roomy tokens and every sampled button or menu row accepts a 44px tap. @param args Playwright fixtures. @returns Promise settling after hit tests. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    expect(await reportsFinePointer(page)).toBe(false);
    expect((await page.locator('.sidebar').boundingBox())!.width).toBe(236);
    const quickAdd = page.getByRole('button', {
      name: 'Ghi giao dịch',
      exact: true,
    });
    expect(await heightOf(quickAdd)).toBe(40);
    for (const [name, target] of [
      ['quick add', quickAdd],
      ['sidebar link', page.locator('.sidebar nav a').nth(1)],
      ['bell', page.locator('[data-page-header] .header-round')],
      [
        'compact button',
        page.getByRole('button', { name: 'Tùy chỉnh', exact: true }),
      ],
    ] as const) {
      expect(await tapHeight(target), name).toBeGreaterThanOrEqual(44);
    }
    await page.goto('./#/recurring');
    expect(
      await tapHeight(page.getByRole('tab').nth(1)),
      'tab',
    ).toBeGreaterThanOrEqual(44);
    expect(
      await heightOf(page.locator('#occurrence-filter')),
    ).toBeGreaterThanOrEqual(44);
  });
});
