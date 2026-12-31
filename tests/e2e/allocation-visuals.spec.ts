/** Purpose: Verify allocation strip labels, same-color textures and the expense breakdown legend (spec 13.4 points 1-3). */
import { expect, test, type Page } from '@playwright/test';
import {
  cardByHeading,
  fillExpense,
  login,
  pinDemoClock,
  saveExpense,
} from './prototype-helpers';

test.use({
  viewport: { width: 1260, height: 900 },
  isMobile: false,
  hasTouch: false,
});

/** Change a purpose wallet's color through its card menu. @param page Signed-in page. @param name Wallet name. @param color Hex color. @returns Completion after the direct save. */
async function recolor(page: Page, name: string, color: string): Promise<void> {
  await page.goto('./#/wallets/purposes');
  await cardByHeading(page, name)
    .getByRole('button', { name: 'Đổi biểu tượng & màu sắc', exact: true })
    .click();
  await page.getByLabel('Màu nhận diện', { exact: true }).fill(color);
  await page
    .getByRole('button', { name: 'Lưu giao diện', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Collect each visible strip label's text, hidden state and horizontal extent. @param page Overview page. @returns Label facts. */
function readLabels(page: Page) {
  return page.locator('[data-strip-label]').evaluateAll(
    /** Describe every label. @param nodes Label elements. @returns Facts per label. */ (
      nodes,
    ) =>
      nodes.map(
        /** Describe one label. @param node Label. @returns Facts. */ (
          node,
        ) => {
          const box = node.getBoundingClientRect();
          return {
            id: node.getAttribute('data-strip-label')!,
            text: node.textContent!.trim(),
            hidden: getComputedStyle(node).visibility === 'hidden',
            left: box.left,
            right: box.right,
            rowRight: node.parentElement!.getBoundingClientRect().right,
            clipped: node.scrollWidth > node.clientWidth + 1,
          };
        },
      ),
  );
}

test(
  'strip labels always show the currency',
  /** Shrinks one segment to almost nothing and checks every shown label ends with the currency without covering its neighbour. @param args Playwright fixtures. @returns Promise settling after layout checks. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    // Leave 5.000 in the food and housing budgets so two neighbouring segments become slivers.
    await fillExpense(page, '435000');
    await saveExpense(page);
    await fillExpense(page, '645000');
    await page
      .getByLabel('Mục đích chi (tùy chọn)', { exact: true })
      .selectOption('purpose:purpose-home');
    await page
      .getByLabel('Ví nguồn', { exact: true })
      .selectOption({ index: 1 });
    await saveExpense(page);
    await page.goto('./#/overview');
    await expect(page.locator('[data-strip-label]').first()).toBeVisible();
    for (const width of [1260, 1080, 1880]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(
          /** Count broken labels once the layout settles. @returns Descriptions of broken labels. */ async () => {
            const labels = await readLabels(page);
            const shown = labels.filter(
              /** Keep visible labels. @param label Facts. @returns Whether shown. */ (
                label,
              ) => !label.hidden,
            );
            const problems: string[] = [];
            for (const [index, label] of shown.entries()) {
              if (!label.text.endsWith('₫'))
                problems.push(`${label.id} lacks currency: ${label.text}`);
              if (label.clipped) problems.push(`${label.id} is clipped`);
              if (label.right > label.rowRight + 0.5)
                problems.push(`${label.id} leaves the row`);
              const next = shown[index + 1];
              if (next && label.right > next.left + 0.5)
                problems.push(`${label.id} covers ${next.id}`);
            }
            const legend = await page
              .locator('.alloc-overflow-list')
              .allTextContents();
            for (const label of labels) {
              if (
                label.hidden &&
                !legend
                  .join(' ')
                  .includes(label.text.replace(/\d.*$/, '').trim())
              )
                problems.push(`${label.id} hidden but missing from the legend`);
            }
            return problems;
          },
          { message: `labels at ${width}` },
        )
        .toEqual([]);
    }
    // The first sliver's label spills past its segment; the second would start elsewhere, so it moves to the legend.
    await page.setViewportSize({ width: 1080, height: 900 });
    const food = page.locator('[data-strip-label="purpose:purpose-food"]');
    await expect(food).toBeVisible();
    const foodSegment = page.locator(
      '.alloc-seg[data-seg="purpose:purpose-food"]',
    );
    expect((await food.boundingBox())!.width).toBeGreaterThan(
      (await foodSegment.boundingBox())!.width,
    );
    await expect(
      page.locator('[data-strip-label="purpose:purpose-home"]'),
    ).toBeHidden();
    await expect(
      page
        .locator('.alloc-overflow-list li')
        .filter({ hasText: 'Nhà ở & Hóa đơn' }),
    ).toContainText('5.000₫');
  },
);

test(
  'same color neighbours get a texture',
  /** Paints two wallets like the emergency fund and checks stripes alternate on the strip and donut. @param args Playwright fixtures. @returns Promise settling after texture checks. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/overview');
    await recolor(page, 'Nhà ở & Hóa đơn', '#00583b');
    await recolor(page, 'Đi lại & Học tập', '#00583b');
    await page.goto('./#/overview');
    const segments = page.locator('.alloc-strip .alloc-seg');
    await expect(segments).toHaveCount(5);
    const textured = await segments.evaluateAll(
      /** Read texture flags in strip order. @param nodes Segments. @returns Flag per segment. */ (
        nodes,
      ) =>
        nodes.map(
          /** Read one flag. @param node Segment. @returns Flag. */ (node) =>
            node.getAttribute('data-texture') === 'true',
        ),
    );
    expect(textured).toEqual([false, false, true, false, false]);

    await page.goto('./#/reports');
    await expect(page.locator('.donut-svg [data-texture="true"]')).toHaveCount(
      1,
    );
    await expect(
      page.locator('.composition-legend .legend-dot[data-texture="true"]'),
    ).toHaveCount(1);
  },
);

test(
  'breakdown legend uses dots sorted by amount',
  /** Checks the expense legend drops ordinal numbers and lists amounts from large to small. @param args Playwright fixtures. @returns Promise settling after legend checks. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/reports');
    // Make travel the largest expense so the stored purpose order is no longer the amount order.
    await page.goto('./#/overview');
    await fillExpense(page, '700000');
    await page
      .getByLabel('Mục đích chi (tùy chọn)', { exact: true })
      .selectOption('purpose:purpose-transport');
    await page
      .getByLabel('Ví nguồn', { exact: true })
      .selectOption({ index: 1 });
    await saveExpense(page);
    await page.goto('./#/reports');
    const rows = page.locator('.composition-legend button');
    await expect(rows.first()).toContainText('Đi lại & Học tập');
    await expect(page.locator('.legend-number')).toHaveCount(0);
    await expect(rows.first().locator('.legend-dot')).toHaveCSS(
      'width',
      '10px',
    );
    const amounts = await rows.locator('strong').allTextContents();
    const values = amounts.map(
      /** Parse one amount. @param text Formatted money. @returns Number. */ (
        text,
      ) => Number(text.replace(/\D/g, '')),
    );
    expect(values).toEqual(
      [...values].sort(
        /** Sort large first. @param a Value. @param b Value. @returns Order. */ (
          a,
          b,
        ) => b - a,
      ),
    );
  },
);
test(
  'wallet views describe the same total without losing purpose settings',
  /** Inspect source amounts and return to allocation. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page);
    const hero = page.locator('.overview-hero');
    await hero.getByRole('button', { name: 'Ví nguồn', exact: true }).click();
    const sources = hero.getByRole('list', {
      name: 'Tổng tài sản theo ví nguồn',
    });
    await expect(sources.getByRole('listitem')).toHaveCount(3);
    await expect(
      sources.getByRole('listitem', { name: /Ngân hàng.*2\.820\.000/ }),
    ).toBeVisible();
    await expect(hero.locator('.money-hero-digits')).toHaveText('3.955.000');
    await hero
      .getByRole('button', { name: 'Ví mục đích', exact: true })
      .click();
    await expect(hero.locator('.alloc-seg')).toHaveCount(5);
    await expect(hero.getByRole('button', { name: 'Tùy chỉnh' })).toBeVisible();
  },
);
