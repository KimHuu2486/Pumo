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

/** Find single-line fields whose content box is shorter than one line of their text. @param page Browser page. @returns Descriptions of clipped fields. */
function clippedFields(page: Page): Promise<string[]> {
  return page
    .locator(
      'select, input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]):not([type="hidden"])',
    )
    .evaluateAll(
      /** Compare each field's content height with its line height. @param nodes Fields. @returns Clipped field descriptions. */ (
        nodes,
      ) =>
        nodes
          .filter(
            /** Keep rendered fields without room for a line. @param node Field. @returns Whether clipped. */ (
              node,
            ) => {
              if (!node.checkVisibility()) return false;
              const style = getComputedStyle(node);
              const line =
                style.lineHeight === 'normal'
                  ? parseFloat(style.fontSize) * 1.2
                  : parseFloat(style.lineHeight);
              const content =
                node.clientHeight -
                parseFloat(style.paddingTop) -
                parseFloat(style.paddingBottom);
              return content < line - 0.5;
            },
          )
          .map(
            /** Name a clipped field. @param node Field. @returns Identifier. */ (
              node,
            ) =>
              node.id ||
              node.getAttribute('aria-label') ||
              node.outerHTML.slice(0, 80),
          ),
    );
}

test.describe('mouse desktop fields', /** Groups text-fit checks for compact fields. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 1490, height: 900 },
    isMobile: false,
    hasTouch: false,
  });

  test('compact fields leave room for a full line of text', /** Walks pages and dialogs with form fields and checks none clips its text; also checks the recurring filter keeps space below it. @param args Playwright fixtures. @returns Promise settling after every surface. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    for (const route of [
      '/wallets/transactions',
      '/budgets',
      '/budgets/history',
      '/recurring',
      '/reports',
    ]) {
      await page.goto(`./#${route}`);
      await expect(page.locator('[data-page-header] h1')).toBeVisible();
      await page.waitForTimeout(150);
      expect(await clippedFields(page), route).toEqual([]);
    }
    await page.goto('./#/recurring');
    const filter = (await page.locator('.phase2-toolbar').boundingBox())!;
    const firstRow = (await page
      .locator('.recurring-row')
      .first()
      .boundingBox())!;
    expect(firstRow.y - (filter.y + filter.height)).toBeGreaterThanOrEqual(12);
    expect(
      Math.abs(
        (await page.locator('.phase2-toolbar label').boundingBox())!.x -
          firstRow.x,
      ),
    ).toBeLessThanOrEqual(1);

    await page.goto('./#/account');
    await page
      .getByRole('button', { name: 'Chỉnh sửa hồ sơ', exact: true })
      .click();
    expect(await clippedFields(page), 'profile form').toEqual([]);
    await page
      .getByRole('button', { name: 'Ghi giao dịch', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await clippedFields(page), 'transaction dialog').toEqual([]);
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

/** Read a root custom property's computed value. @param page Browser page. @param name Property name. @returns Trimmed value. */
function rootToken(page: Page, name: string): Promise<string> {
  return page.evaluate(
    /** Resolve one custom property on the root. @param token Property name. @returns Value. */ (
      token,
    ) =>
      getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    name,
  );
}

test.describe('phone spacing', /** Groups the touch spacing check with real phone emulation. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test('touch density keeps the original spacing', /** Checks phones use 16px between blocks and 20px inside cards while mouse desktops are unchanged. @param args Playwright fixtures. @returns Promise settling after both pointer types. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/wallets/sources');
    expect(await rootToken(page, '--gap-section')).toBe('16px');
    expect(await rootToken(page, '--pad-card')).toBe('20px');
    await expect(page.locator('.phase2-wallet').first()).toHaveCSS(
      'padding',
      '20px',
    );
  });
});

test.describe('mouse spacing', /** Groups the unchanged mouse desktop spacing check. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 1490, height: 900 },
    isMobile: false,
    hasTouch: false,
  });

  test('mouse desktop spacing is unchanged', /** Checks the compact spacing tokens on a mouse desktop. @param args Playwright fixtures. @returns Promise settling after reads. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    expect(await rootToken(page, '--gap-section')).toBe('16px');
    expect(await rootToken(page, '--pad-card')).toBe('20px');
    expect(await rootToken(page, '--control-h')).toBe('36px');
  });
});
