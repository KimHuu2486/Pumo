/** Purpose: Guard the approved presentation cleanup, report ranges and deliberate tooling access. */
import { test, expect, type Page } from '@playwright/test';
import type { PrototypeState } from '@pumo/shared';
import {
  login,
  readLedger,
  allocate,
  fillExpense,
  saveExpense,
  requestReset,
} from './prototype-helpers';

/** Measure overlapping Pumi content without relying on a screenshot. @returns Named overlapping pairs. */
function pumiOverlaps(): string[] {
  const selectors = [
    '.pumi-card img',
    '.pumi-card > div > div',
    '.pumi-card > .unavailable',
  ];
  const overlaps: string[] = [];
  for (let first = 0; first < selectors.length; first += 1) {
    for (let second = first + 1; second < selectors.length; second += 1) {
      const a = document
        .querySelector(selectors[first]!)!
        .getBoundingClientRect();
      const b = document
        .querySelector(selectors[second]!)!
        .getBoundingClientRect();
      if (
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
      )
        overlaps.push(`${selectors[first]} overlaps ${selectors[second]}`);
    }
  }
  return overlaps;
}

/** Check Pumi at the reviewed desktop and mobile boundaries. @param context Browser fixture. @returns No content intersections. */
async function pumiGeometry({ page }: { page: Page }): Promise<void> {
  await login(page);
  for (const width of [1366, 1440, 1480, 1672, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(pumiOverlaps),
      `Pumi at ${width}px, 100% zoom`,
    ).toEqual([]);
  }
}
test('Pumi content never overlaps at reviewed viewport widths', pumiGeometry);

/** Check the normal sign-in page has no printed credentials. @param context Browser fixture. @returns No credential disclosure. */
async function loginCopy({ page }: { page: Page }): Promise<void> {
  await page.goto('./#/overview');
  await expect(page.locator('body')).not.toContainText('PumoDemo!2026');
  await expect(page.locator('body')).not.toContainText('kimhuu@example.com');
}
test('login does not print account credentials', loginCopy);

/** Check scoped screens and account menus use product language. @param context Browser fixture. @returns No tooling or technical copy in the normal flow. */
async function normalCopy({ page }: { page: Page }): Promise<void> {
  await login(page);
  for (const route of [
    '/overview',
    '/wallets/sources',
    '/wallets/transactions',
    '/budgets',
    '/reports',
  ]) {
    await page.goto(`./#${route}`);
    await expect(page.locator('body')).not.toContainText(
      /Dữ liệu mẫu|Hồ sơ demo|Tài khoản demo|Chưa có trong bản demo|localStorage/,
    );
  }
  await page.getByRole('button', { name: /Kim Hữu/ }).click();
  await expect(
    page.getByRole('button', { name: 'Đặt lại dữ liệu mẫu', exact: true }),
  ).toHaveCount(0);
}
test('normal product flow hides demo and technical language', normalCopy);

/** Check the default plot and accessible daily table. @param context Browser fixture. @returns Eleven daily data points including zero days without changing the ledger clock. */
async function dailyChart({ page }: { page: Page }): Promise<void> {
  await login(page);
  expect((await readLedger(page)).demoNow).toBe('2026-11-30T18:00:00+07:00');
  await expect(page.locator('.trend-card h2')).toContainText(/01.*11\/11/);
  await page.getByText('Xem số liệu biểu đồ', { exact: true }).click();
  await expect(page.locator('.chart-data tbody tr')).toHaveCount(11);
  await expect(page.locator('.chart-data tbody tr').first()).toContainText(
    '01/11',
  );
  await expect(page.locator('.chart-data tbody tr').last()).toContainText(
    '11/11',
  );
  await expect(
    page.locator('.chart-data tbody tr').first().locator('td').nth(1),
  ).toHaveText(/0\s*₫/);
  await expect(
    page.locator('.chart-data tbody tr').first().locator('td').nth(2),
  ).toHaveText(/0\s*₫/);
  const series = page.locator('.trend-svg path[data-series]');
  await expect(series).toHaveCount(2);
  for (const line of await series.all()) {
    await expect(line).toHaveAttribute('data-points', '11');
    await expect(line).toHaveAttribute('d', /^M.+C/);
  }
  await expect(page.locator('.trend-svg path[data-area]')).toHaveCount(2);
}
test('overview chart defaults to every day through November 11', dailyChart);

/** Verify a saved expense updates the same daily series across reload and reset. @param context Browser fixture. @returns Ledger and plotted daily totals remain consistent. */
async function dailyMutations({ page }: { page: Page }): Promise<void> {
  await login(page);
  await fillExpense(page, '50000');
  await expect(page.getByLabel('Ngày giao dịch', { exact: true })).toHaveValue(
    '2026-11-30',
  );
  await saveExpense(page);
  expect((await readLedger(page)).transactions.at(-1)?.occurredAt).toMatch(
    /^2026-11-30T/,
  );
  await page.reload();
  await page.getByText('Xem số liệu biểu đồ', { exact: true }).click();
  await expect(page.locator('.chart-data tbody tr')).toHaveCount(11);
  await expect(page.locator('.chart-data tbody tr').last()).toContainText(
    '11/11',
  );
  await expect(
    page.locator('.chart-data tbody tr').last().locator('td').nth(2),
  ).toHaveText(/0\s*₫/);
  await page.goto('./#/reports?from=2026-11-01&to=2026-11-30');
  await page.getByText('Xem số liệu biểu đồ', { exact: true }).click();
  await expect(page.locator('.chart-data tbody tr')).toHaveCount(30);
  await expect(page.locator('.chart-data tbody tr').last()).toContainText(
    '30/11',
  );
  await expect(
    page.locator('.chart-data tbody tr').last().locator('td').nth(2),
  ).toHaveText(/75\.000\s*₫/);
  await expect(page.getByRole('button', { name: /Tổng chi/ })).toContainText(
    '850.000',
  );
  await requestReset(page);
  await page.getByRole('button', { name: 'Đặt lại', exact: true }).click();
  await page.goto('./#/reports?from=2026-11-01&to=2026-11-30');
  await page.getByText('Xem số liệu biểu đồ', { exact: true }).click();
  await expect(page.locator('.chart-data tbody tr')).toHaveCount(30);
  await expect(
    page.locator('.chart-data tbody tr').last().locator('td').nth(2),
  ).toHaveText(/25\.000\s*₫/);
}
test(
  'daily chart follows saved expenses, reload and deliberate reset',
  dailyMutations,
);

/** Guard against an unbounded daily expansion from a crafted direct link. @param context Browser fixture. @returns Invalid ranges fall back to the bounded default chart. */
async function boundedChart({ page }: { page: Page }): Promise<void> {
  await login(page);
  await page.goto('./#/reports?from=0001-01-01&to=2026-11-30');
  await expect(page.getByRole('alert')).toContainText('không hợp lệ');
  await expect(page.locator('.trend-card h2')).toContainText(/01.*11\/11/);
  await page.getByText('Xem số liệu biểu đồ', { exact: true }).click();
  await expect(page.locator('.chart-data tbody tr')).toHaveCount(11);
}
test(
  'unsupported historical ranges cannot expand the chart indefinitely',
  boundedChart,
);

/** Check a chart has one keyboard stop and reads selected days. @param context Browser fixture. @returns Pointer and keyboard selection with Thu and Chi values. */
async function chartInteraction({
  page,
  isMobile,
}: {
  page: Page;
  isMobile: boolean;
}): Promise<void> {
  await login(page);
  const chart = page.locator('.chart-interaction');
  await expect(chart).toHaveCount(1);
  await expect(chart).toHaveAttribute('tabindex', '0');
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(page.locator('.trend-card [tabindex="0"]')).toHaveCount(1);
  await chart.focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.chart-selection')).toContainText('01/11');
  await expect(page.locator('.chart-selection-values')).toHaveText(
    /Thu:\s*0\s*₫\s*Chi:\s*0\s*₫/,
  );
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.chart-selection')).toContainText('02/11');
  await expect(page.locator('.chart-selection')).toContainText(/150\.000/);
  await expect(chart).toHaveAttribute('aria-valuetext', /02\/11.*Thu.*Chi/);
  await page.keyboard.press('End');
  await expect(page.locator('.chart-selection')).toContainText('11/11');
  await expect(page.locator('.chart-selection-values')).toHaveText(
    /Thu:\s*0\s*₫\s*Chi:\s*0\s*₫/,
  );
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.chart-selection')).toContainText('10/11');
  await expect(page.locator('.chart-selection-values')).toContainText(
    /Chi:\s*100\.000\s*₫/,
  );
  await expect(page.locator('.chart-selection')).toContainText('Thu');
  await expect(page.locator('.chart-selection')).toContainText('Chi');
  if (isMobile) await chart.tap({ position: { x: 80, y: 100 } });
  else await chart.click({ position: { x: 80, y: 100 } });
  await expect(page.locator('.chart-selection')).toBeVisible();
  await expect(page.locator('.chart-selection')).not.toContainText('10/11');
}
test(
  'daily chart exposes pointer and keyboard day selection',
  chartInteraction,
);

/** Check report dates remain configurable within the completed month. @param context Browser fixture. @returns A filtered daily chart and matching dynamic title. */
async function filteredChart({ page }: { page: Page }): Promise<void> {
  await login(page, '/reports');
  await expect(page.locator('.trend-card h2')).toContainText(/01.*11\/11/);
  await page
    .getByRole('button', { name: 'Chọn khoảng ngày báo cáo', exact: true })
    .click();
  await page.getByLabel('Từ ngày', { exact: true }).fill('2026-11-21');
  await page.getByLabel('Đến ngày', { exact: true }).fill('2026-11-30');
  await page.getByRole('button', { name: 'Áp dụng', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.trend-card h2')).toContainText(/21.*30\/11/);
  await page.getByText('Xem số liệu biểu đồ', { exact: true }).click();
  await expect(page.locator('.chart-data tbody tr')).toHaveCount(10);
  await expect(page.locator('.chart-data tbody tr').first()).toContainText(
    '21/11',
  );
  await expect(page.locator('.chart-data tbody tr').last()).toContainText(
    '30/11',
  );
  await page.reload();
  await expect(page.locator('.trend-card h2')).toContainText(/21.*30\/11/);
}
test(
  'report range changes preserve daily granularity and dynamic titles',
  filteredChart,
);

/** Check only the actual URL query opts into reset tools. @param context Browser fixture. @returns Explicit query access with a protected default. */
async function resetOptIn({ page }: { page: Page }): Promise<void> {
  await login(page);
  const reset = page.getByRole('button', {
    name: 'Đặt lại dữ liệu mẫu',
    exact: true,
  });
  for (const path of ['./#/overview?demoTools=1', './?demoTools=0#/overview']) {
    await page.goto(path);
    await page.getByRole('button', { name: /Kim Hữu/ }).click();
    await expect(reset).toHaveCount(0);
  }
  await page.goto('./?demoTools=1#/overview');
  await page.getByRole('button', { name: /Kim Hữu/ }).click();
  await expect(reset).toBeVisible();
  await reset.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Hủy', exact: true })
    .click();
}
test('reset tools require an explicit query outside the hash', resetOptIn);

/** Install a serialized prior-release snapshot. @param snapshot Original storage evidence. @returns Nothing. */
function installLegacy(snapshot: string): void {
  localStorage.setItem('pumo.prototype.state.v1', snapshot);
}

/** Preserve old seed records and real saved operations when advancing the clock. @param context Browser fixture. @returns Lossless, idempotent browser migration. */
async function legacySnapshot({ page }: { page: Page }): Promise<void> {
  await login(page);
  await allocate(page, '200000');
  await fillExpense(page, '50000');
  await saveExpense(page);
  const current = await readLedger(page);
  const savedExpense = current.transactions.at(-1)!;
  const savedAllocation = current.allocations.at(-1)!;
  const legacyTransactions: PrototypeState['transactions'] = [
    {
      id: 'fixture-home',
      amount: 300000,
      type: 'expense',
      sourceId: 'source-bank',
      purposeId: 'purpose-home',
      occurredAt: '2026-11-02T09:00:00+07:00',
      note: 'Vật dụng gia đình',
      sequence: 1,
    },
    {
      id: 'fixture-market',
      amount: 350000,
      type: 'expense',
      sourceId: 'source-bank',
      purposeId: 'purpose-food',
      occurredAt: '2026-11-03T09:00:00+07:00',
      note: 'Đi chợ',
      sequence: 2,
    },
    {
      id: 'fixture-book',
      amount: 100000,
      type: 'expense',
      sourceId: 'source-bank',
      purposeId: 'purpose-transport',
      occurredAt: '2026-11-04T09:00:00+07:00',
      note: 'Mua sách',
      sequence: 3,
    },
    {
      id: 'fixture-refund',
      amount: 100000,
      type: 'income',
      sourceId: 'source-cash',
      purposeId: 'purpose-income',
      occurredAt: '2026-11-04T12:00:00+07:00',
      note: 'Hoàn tiền',
      sequence: 4,
    },
    {
      id: 'fixture-coffee',
      amount: 50000,
      type: 'expense',
      sourceId: 'source-cash',
      purposeId: 'purpose-food',
      occurredAt: '2026-11-05T09:00:00+07:00',
      note: 'Cà phê',
      sequence: 5,
    },
    { ...savedExpense, sequence: 6, occurredAt: '2026-11-06T12:00:00+07:00' },
  ];
  const legacy = {
    ...current,
    demoNow: '2026-11-06T18:00:00+07:00',
    transactions: legacyTransactions,
    allocations: [
      ...current.allocations.slice(0, -1),
      { ...savedAllocation, createdAt: '2026-11-06T18:00:00+07:00' },
    ],
  };
  await page.evaluate(installLegacy, JSON.stringify(legacy));
  await page.reload();
  await expect(page.getByRole('button', { name: /Kim Hữu/ })).toBeVisible();
  const migrated = await readLedger(page);
  expect(migrated).toEqual({ ...legacy, demoNow: '2026-11-30T18:00:00+07:00' });
  expect(migrated.revision).toBe(current.revision);
  expect(migrated.transactions.at(-1)?.operationId).toBe(
    savedExpense.operationId,
  );
  expect(migrated.allocations.at(-1)?.operationId).toBe(
    savedAllocation.operationId,
  );
  await page.reload();
  expect(await readLedger(page)).toEqual(migrated);
  await fillExpense(page, '10000');
  await saveExpense(page);
  expect((await readLedger(page)).transactions).toHaveLength(7);
  expect((await readLedger(page)).revision).toBe(current.revision + 1);
}
test(
  'upgrades a legacy clock without replacing saved ledger operations',
  legacySnapshot,
);
