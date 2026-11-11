/** Purpose: Verify the scoped November chart cutoff and unchanged selectable ledger ranges. */
import { test, expect, type Page } from '@playwright/test';
import { login, readLedger } from './prototype-helpers';

/** Check both default views share the cutoff while storage and financial clock stay untouched. @param context Browser fixture. @returns Eleven daily points and matching report totals. */
async function defaultChartRange({ page }: { page: Page }): Promise<void> {
  await login(page);
  const before = await readLedger(page);
  expect(before.demoNow).toBe('2026-11-30T18:00:00+07:00');
  for (const route of ['/overview', '/reports']) {
    await page.goto(`./#${route}`);
    await expect(page.locator('.trend-card h2')).toContainText('01–11/11');
    await expect(page.getByRole('slider')).toHaveAttribute(
      'aria-valuemax',
      '11',
    );
    await page.getByText('Xem số liệu biểu đồ', { exact: true }).click();
    await expect(page.locator('.chart-data tbody tr')).toHaveCount(11);
    await expect(page.locator('.chart-data tbody tr').last()).toContainText(
      '11/11/2026',
    );
  }
  await expect(page.getByRole('button', { name: /Tổng thu/ })).toContainText(
    /0\s*₫/,
  );
  await expect(page.getByRole('button', { name: /Tổng chi/ })).toContainText(
    '400.000',
  );
  expect(await readLedger(page)).toEqual(before);
}
test(
  'both charts default to November 1 through 11 without changing saved dates',
  defaultChartRange,
);

/** Select another supported range and check its own totals and original daily tooltip. @param context Browser fixture. @returns Date selection stays effective beyond the default cutoff. */
async function selectedChartRange({ page }: { page: Page }): Promise<void> {
  await login(page, '/reports');
  const before = await readLedger(page);
  await page.getByRole('button', { name: 'Chọn khoảng ngày báo cáo' }).click();
  await page.getByLabel('Từ ngày', { exact: true }).fill('2026-11-12');
  await page.getByLabel('Đến ngày', { exact: true }).fill('2026-11-30');
  await page.getByRole('button', { name: 'Áp dụng', exact: true }).click();
  await expect(page.locator('.trend-card h2')).toContainText('12–30/11');
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuemax', '19');
  await expect(page.getByRole('button', { name: /Tổng thu/ })).toContainText(
    '100.000',
  );
  await expect(page.getByRole('button', { name: /Tổng chi/ })).toContainText(
    '400.000',
  );
  await page.getByRole('slider').focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.chart-selection')).toContainText('12/11/2026');
  await expect(page.locator('.chart-selection')).toContainText('Thu: 100.000');
  await expect(page.locator('.chart-selection')).toContainText(/Chi: 0\s*₫/);
  await page.reload();
  await expect(page.locator('.trend-card h2')).toContainText('12–30/11');
  expect(await readLedger(page)).toEqual(before);
}
test(
  'selected report ranges retain their own dates, totals and daily values',
  selectedChartRange,
);

/** Measure tooltip containment at each inspected daily point. @returns Whether the rendered tooltip stays inside its chart horizontally. */
function tooltipFits(): boolean {
  const chart = document
    .querySelector('.chart-interaction')!
    .getBoundingClientRect();
  const tooltip = document
    .querySelector('.chart-selection')!
    .getBoundingClientRect();
  return tooltip.left >= chart.left - 1 && tooltip.right <= chart.right + 1;
}

/** Verify curved strokes and fills use identical geometry while endpoint/zero/peak inspection remains usable. @param context Browser fixture. @returns Matching SVG curves and original tooltip values on desktop and touch. */
async function curvedChartInteraction({
  page,
  isMobile,
}: {
  page: Page;
  isMobile: boolean;
}): Promise<void> {
  await login(page);
  const strokes = page.locator('path[data-series]');
  await expect(strokes).toHaveCount(2);
  for (const series of ['income', 'expense']) {
    const line = page.locator(`path[data-series="${series}"]`);
    await expect(line).toHaveAttribute('data-points', '11');
    const curve = (await line.getAttribute('d'))!;
    expect(curve.match(/C/g)).toHaveLength(10);
    const area = (await page
      .locator(`path[data-area="${series}"]`)
      .getAttribute('d'))!;
    expect(area.startsWith(curve)).toBe(true);
    expect(area.endsWith('Z')).toBe(true);
  }
  const chart = page.getByRole('slider');
  await chart.focus();
  for (const key of ['Home', 'ArrowRight', 'End']) {
    await page.keyboard.press(key);
    expect(await page.evaluate(tooltipFits)).toBe(true);
    if (key === 'Home')
      await expect(page.locator('.chart-selection')).toContainText(
        /Chi: 0\s*₫/,
      );
    if (key === 'ArrowRight')
      await expect(page.locator('.chart-selection')).toContainText(
        'Chi: 150.000',
      );
    if (key === 'End')
      await expect(page.locator('.chart-selection')).toContainText(
        '11/11/2026',
      );
  }
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  const marker = await page
    .locator('[data-chart-point="2"] rect')
    .boundingBox();
  expect(marker).not.toBeNull();
  const point = {
    x: marker!.x + marker!.width / 2,
    y: marker!.y + marker!.height / 2,
  };
  if (isMobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.move(point.x, point.y);
  await expect(chart).toHaveAttribute(
    'aria-valuetext',
    /02\/11\/2026.*150\.000/,
  );
  expect(await page.evaluate(tooltipFits)).toBe(true);
}
test(
  'curved fills match their strokes and daily tooltips stay inside the chart',
  curvedChartInteraction,
);
