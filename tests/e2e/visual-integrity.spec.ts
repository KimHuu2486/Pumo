/** Purpose: Guard layouts that functional tests miss: money in goal cards stays on one line and the Pumi composer is never clipped. */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { login, pinDemoClock } from './prototype-helpers';

/** Create one goal through the planning dialog. @param page Signed-in page on the goals tab. @param name Goal name. @returns Completion once the dialog closes. */
async function createGoal(page: Page, name: string): Promise<void> {
  await page
    .getByRole('button', { name: '+ Tạo mục tiêu', exact: true })
    .click();
  await page.getByLabel('Tên mục tiêu', { exact: true }).fill(name);
  await page.getByLabel('Số tiền mục tiêu', { exact: true }).fill('999999999');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Xác nhận', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Check that every goal figure renders on a single line. @param page Page showing the goals tab. @param label Context for failure messages. @returns Completion. */
async function expectSingleLineFigures(
  page: Page,
  label: string,
): Promise<void> {
  const figures = page.locator('.goal-card .info-rows dd');
  await expect(page.locator('.goal-card').first()).toBeVisible();
  await expect(figures.first()).toBeAttached();
  const wrapped = await figures.evaluateAll(
    /** Find values taller than one text line. @param nodes Definition values. @returns Text of wrapped values. */ (
      nodes,
    ) =>
      nodes
        .filter(
          /** Detect collapsed or wrapped values. @param node Value element. @returns Whether it is unreadable. */ (
            node,
          ) => {
            const box = node.getBoundingClientRect();
            return box.width < 1 || box.height > 30;
          },
        )
        .map(
          /** Describe a wrapped value. @param node Value element. @returns Its text. */ (
            node,
          ) => node.textContent,
        ),
  );
  expect(wrapped, label).toEqual([]);
}

test('goal figures stay on one line with one or several goals', /** Checks the goals tab at phone and desktop widths before and after adding two large goals. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  await pinDemoClock(page);
  await login(page, '/goals');
  const original = page.viewportSize()!;
  await expectSingleLineFigures(page, 'one goal');
  await createGoal(page, 'Kỳ nghỉ dài ngày');
  await createGoal(page, 'Máy tính mới');
  for (const width of [original.width, 1280, 1024]) {
    await page.setViewportSize({ width, height: original.height });
    await expectSingleLineFigures(page, `three goals at ${width}px`);
  }
});

/** Check the composer shows all of its controls without inner clipping. @param composer Composer container. @returns Completion. */
async function expectUnclipped(composer: Locator): Promise<void> {
  const send = composer.getByRole('button', {
    name: 'Gửi yêu cầu',
    exact: true,
  });
  await expect(send).toBeVisible();
  await expect
    .poll(
      /** Measure how much composer content is hidden. @returns Hidden pixels. */ () =>
        composer.evaluate(
          /** Read the inner overflow. @param node Composer. @returns Hidden pixels. */ (
            node,
          ) => node.scrollHeight - node.clientHeight,
        ),
    )
    .toBeLessThanOrEqual(1);
  const outer = (await composer.boundingBox())!;
  const inner = (await send.boundingBox())!;
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
  const frame = (await composer.locator('xpath=..').boundingBox())!;
  expect(outer.x).toBeGreaterThanOrEqual(frame.x - 0.5);
  expect(outer.x + outer.width).toBeLessThanOrEqual(
    frame.x + frame.width + 0.5,
  );
  expect(outer.y + outer.height).toBeLessThanOrEqual(
    composer.page().viewportSize()!.height,
  );
}

test('pumi composer is fully visible on the page and in the panel', /** Checks the empty-conversation composer on /pumi and in the floating panel. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  await pinDemoClock(page);
  await login(page, '/pumi');
  await expectUnclipped(page.locator('.pumi-composer'));
  await page.goto('./#/overview');
  await page.locator('.pumi-launcher').click();
  await expectUnclipped(page.getByRole('dialog').locator('.pumi-composer'));
});

test('report totals share one left edge on a phone', /** Checks the main report figure and the secondary figures stacked under it line up. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await pinDemoClock(page);
  await login(page, '/reports');
  const labels = page.locator(
    '.report-summary .money-hero-label, .report-summary [data-kpi]:first-child .kpi-label',
  );
  await expect(labels).toHaveCount(2);
  const lefts = await labels.evaluateAll(
    /** Read each label's left edge. @param nodes Total labels. @returns Rounded positions. */ (
      nodes,
    ) =>
      nodes.map(
        /** Round one position. @param node Label. @returns Left edge. */ (
          node,
        ) => Math.round(node.getBoundingClientRect().left),
      ),
  );
  expect(new Set(lefts).size, lefts.join(',')).toBe(1);
  const hero = (await page
    .locator('.report-summary [data-money-hero]')
    .boundingBox())!;
  const kpi = (await page
    .locator('.report-summary [data-kpi]')
    .first()
    .boundingBox())!;
  expect(kpi.y).toBeGreaterThanOrEqual(hero.y + hero.height);
});

test('the phone login heading stays clear of the mascot in two lines', /** Checks the welcome heading is neither covered nor broken into many lines. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./#/login');
  const heading = page.locator('.login-welcome h1');
  await expect(heading).toBeVisible();
  await expect
    .poll(
      /** Measure the heading's text lines against the mascot. @returns Line count and covered line count. */ () =>
        heading.evaluate(
          /** Intersect text boxes with the image. @param node Heading. @returns Layout facts. */ (
            node,
          ) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const boxes = [...range.getClientRects()].filter(
              /** Skip empty boxes from the line break. @param box Text box. @returns Whether it has text. */ (
                box,
              ) => box.width > 2,
            );
            const mascot = node
              .parentElement!.querySelector('img')!
              .getBoundingClientRect();
            return {
              lines: new Set(
                boxes.map(
                  /** Group boxes by row. @param box Text box. @returns Row position. */ (
                    box,
                  ) => Math.round(box.top),
                ),
              ).size,
              covered: boxes.filter(
                /** Detect overlap. @param box Text box. @returns Whether the mascot covers it. */ (
                  box,
                ) =>
                  box.right > mascot.left &&
                  box.left < mascot.right &&
                  box.bottom > mascot.top &&
                  box.top < mascot.bottom,
              ).length,
            };
          },
        ),
    )
    .toEqual({ lines: 2, covered: 0 });
});

/** List visible elements under a selector whose text is cut with an ellipsis. @param page Browser page. @param selector Elements to check. @returns Text of truncated elements. */
function truncatedTexts(page: Page, selector: string): Promise<string[]> {
  return page
    .locator(selector)
    .evaluateAll(
      /** Find horizontally clipped text. @param nodes Candidates. @returns Their text. */ (
        nodes,
      ) =>
        nodes
          .filter(
            /** Keep rendered, clipped elements. @param node Element. @returns Whether clipped. */ (
              node,
            ) =>
              node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1,
          )
          .map(
            /** Describe a clipped element. @param node Element. @returns Text. */ (
              node,
            ) => node.textContent!.trim(),
          ),
    );
}

test('phone and laptop rows keep names whole and money on one line', /** Checks the demo names, wallet labels, account email and history amounts are not cut or broken at the widths used for acceptance. @param context Isolated page. @returns Completion after every width. */ async ({
  page,
}) => {
  await pinDemoClock(page);
  await login(page, '/overview');
  for (const width of [390, 1366, 1490]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('./#/overview');
    await expect(page.locator('.overview-budget-name').first()).toBeVisible();
    expect(
      await truncatedTexts(page, '.overview-budget-name strong'),
      `budget names at ${width}`,
    ).toEqual([]);
    expect(
      await truncatedTexts(
        page,
        '.overview-tx-list .recent-tx-row strong, .overview-tx-list .recent-tx-row small, .overview-pumi-ask > span:first-child',
      ),
      `recent rows at ${width}`,
    ).toEqual([]);
    if (width > 900) {
      expect(
        await truncatedTexts(page, '.sidebar-account-meta .account-email'),
        `account email at ${width}`,
      ).toEqual([]);
    }
    await page.goto('./#/wallets/transactions');
    await expect(page.locator('.history-row-main').first()).toBeVisible();
    expect(
      await truncatedTexts(
        page,
        '.history-row-main strong, .history-row-main small',
      ),
      `history rows at ${width}`,
    ).toEqual([]);
  }
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('./#/budgets/history');
    const amounts = page.locator('.history-summary-amount');
    await expect(amounts.first()).toBeVisible();
    for (const amount of await amounts.all()) {
      expect(
        (await amount.boundingBox())!.height,
        `history amount at ${width}`,
      ).toBeLessThanOrEqual(30);
    }
  }
});
