/** Purpose: Verify deep-links from Overview and Notifications as well as dynamic filter presets. */
import { test, expect, type Page } from '@playwright/test';
import {
  cardByHeading,
  openWallet,
  openBankLink,
  confirmPreview,
  login,
  pinDemoClock,
  quickAddButton,
} from './prototype-helpers';

/** Verify direct receipt upload links still open the file picker view. @param context Browser fixture. @returns Verified deep-link. */
async function receiptDeepLink({ page }: { page: Page }): Promise<void> {
  await login(page, '/overview');
  await page.goto('./#/pumi?action=receipt');
  await expect(page).toHaveURL(/#\/pumi\?action=receipt$/);
  await expect(page.getByLabel('Chọn ảnh hóa đơn')).toBeAttached();
}
test('Direct receipt link opens Pumi in receipt upload mode', receiptDeepLink);

/** Verify budget and source deep-links highlight the requested card. @param context Browser fixture. @returns Verified focused target styling. */
async function entityFocusDeepLinks({ page }: { page: Page }): Promise<void> {
  await login(page, '/budgets?purposeId=purpose-food');
  await expect(
    page
      .locator('article.is-focused-target')
      .filter({ has: page.getByRole('heading', { name: 'Ăn uống' }) }),
  ).toBeVisible();

  await page.goto('./#/wallets/manage?sourceId=source-cash');
  await expect(
    page
      .locator('article.is-focused-target')
      .filter({ has: page.getByRole('heading', { name: 'Tiền mặt' }) }),
  ).toBeVisible();
}
test(
  'purposeId and sourceId query parameters highlight their target rows',
  entityFocusDeepLinks,
);

/** Verify dynamic calendar presets in TransactionFilters and RecurringPage. @param context Browser fixture. @returns Verified preset date bounds. */
async function calendarPresets({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/wallets/transactions');
  await page.getByRole('button', { name: 'Lọc', exact: true }).click();
  await page.getByRole('button', { name: 'Tuần này', exact: true }).click();
  await expect(page.getByLabel('Từ ngày', { exact: true })).toHaveValue(
    '2026-11-09',
  );
  await expect(page.getByLabel('Đến ngày', { exact: true })).toHaveValue(
    '2026-11-11',
  );
  await page.getByRole('button', { name: 'Tháng này', exact: true }).click();
  await expect(page.getByLabel('Từ ngày', { exact: true })).toHaveValue(
    '2026-11-01',
  );
  await page.getByRole('button', { name: 'Hôm nay', exact: true }).click();
  await expect(page.getByLabel('Từ ngày', { exact: true })).toHaveValue(
    '2026-11-11',
  );
  await page.getByRole('button', { name: 'Hủy', exact: true }).click();

  await page.goto('./#/recurring');
  await page.getByRole('button', { name: '7 ngày tới', exact: true }).click();
  await expect(page.locator('.rc-entry').first()).toBeVisible();
}
test(
  'history and recurring filters compute week, month and 7-day ranges dynamically',
  calendarPresets,
);

/** Verify the login form keeps typed values when only the route query changes, as it does right after logout. @param context Browser fixture. @returns Preserved credentials. */
async function loginFormSurvivesQueryChange({
  page,
}: {
  page: Page;
}): Promise<void> {
  await page.goto('./#/login?next=%2Fpumi');
  const email = page.getByLabel('Email', { exact: true });
  await email.fill('review@example.com');
  await page.evaluate(
    /** Drop the redirect target without reloading the page. @returns Nothing. */ () => {
      location.hash = '/login';
    },
  );
  await expect(page).toHaveURL(/#\/login$/);
  // Let the hashchange render commit before reading the field.
  await page.evaluate(
    /** Wait two frames. @returns Promise settling after the second frame. */ () =>
      new Promise(
        /** Chain the frames. @param resolve Completion. @returns Nothing. */ (
          resolve,
        ) =>
          requestAnimationFrame(
            /** Queue the second frame. @returns Frame handle. */ () =>
              requestAnimationFrame(resolve),
          ),
      ),
  );
  await expect(email).toHaveValue('review@example.com');
}
test(
  'login form keeps typed values when only the route query changes',
  loginFormSurvivesQueryChange,
);

/** Verify report income total link navigates to transaction history filtered by income type. @param context Browser fixture. @returns Verified filtered URL. */
async function reportIncomeFilterDeepLink({
  page,
}: {
  page: Page;
}): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/reports');
  await page
    .getByRole('link', { name: 'Xem giao dịch thu', exact: true })
    .click();
  await expect(page).toHaveURL(/#\/wallets\/transactions\?.*type=income/);
}
test('report totals link to filtered transactions', reportIncomeFilterDeepLink);

/** Verify ExpenseBreakdown drill-down for Goal and Unclassified slices and ensure legacy ?purposeId=pending does not deadlock filters. @param context Browser fixture. @returns Verified drill-down and filter behavior. */
async function reportBreakdownDrilldownAndLegacyFilter({
  page,
}: {
  page: Page;
}): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/goals');

  // 1. Record a goal-funded expense for Quỹ dự phòng (goal-reserve) in place on /goals
  await cardByHeading(page, 'Quỹ dự phòng')
    .locator('.goal-disclosure > summary')
    .click();
  await cardByHeading(page, 'Quỹ dự phòng')
    .getByRole('button', { name: 'Ghi khoản chi', exact: true })
    .click();
  await expect(page).toHaveURL(/#\/goals/);
  await page.getByLabel('Số tiền', { exact: true }).fill('25000');
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 2. Link bank-a and sync to produce an unclassified (pending) expense
  await page.goto('./#/wallets/sources');
  await openBankLink(page);
  await page
    .getByLabel('Tài khoản mẫu', { exact: true })
    .selectOption('bank-a');
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await confirmPreview(page);
  await (
    await openWallet(page, 'Ngân hàng A')
  )
    .getByRole('button', { name: 'Đồng bộ mô phỏng', exact: true })
    .click();
  await confirmPreview(page);

  // 3. Go to Reports and drill down into Goal slice
  await page.goto('./#/reports');
  await page
    .locator('.composition-legend button')
    .filter({ hasText: 'Quỹ dự phòng' })
    .click();
  await expect(page).toHaveURL(/goalId=goal-reserve/);
  await expect(page).toHaveURL(/type=expense/);
  expect(page.url()).not.toContain('purposeId=');

  // Open filters -> #filter-target shows goal-reserve; clear to "Tất cả" -> Apply -> list has > 0 rows
  await page.getByRole('button', { name: 'Lọc', exact: true }).click();
  await expect(page.locator('#filter-target')).toHaveValue('goal:goal-reserve');
  await page.locator('#filter-target').selectOption('');
  await page.getByRole('button', { name: 'Áp dụng', exact: true }).click();
  await expect(page.locator('.transaction-row').first()).toBeVisible();

  // 4. Drill down into Unclassified slice -> purposeId=unassigned&type=expense, no classification=
  await page.goto('./#/reports');
  await page
    .locator('.composition-legend button')
    .filter({ hasText: 'Chưa phân loại' })
    .click();
  await expect(page).toHaveURL(/purposeId=unassigned/);
  await expect(page).toHaveURL(/type=expense/);
  expect(page.url()).not.toContain('classification=');

  // 5. Open legacy bookmarked URL ?purposeId=pending -> #filter-target shows "Tất cả" (empty value) and Apply clears hidden filter
  await page.goto('./#/wallets/transactions?purposeId=pending');
  await page.getByRole('button', { name: 'Lọc', exact: true }).click();
  await expect(page.locator('#filter-target')).toHaveValue('');
  await page.getByRole('button', { name: 'Áp dụng', exact: true }).click();
  expect(page.url()).not.toContain('purposeId=pending');
  await expect(page.locator('.transaction-row').first()).toBeVisible();
}
test(
  'Reports ExpenseBreakdown drill-down on Goal and Unclassified slices maps to goalId/classification query params without filter deadlock',
  reportBreakdownDrilldownAndLegacyFilter,
);

/** Check search, transfer filtering and individual filter removal. @param context Browser page. @returns Verified history. */
async function historyControls({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/wallets/transactions');
  const search = page.getByLabel('Tìm ghi chú');
  const filters = page.getByRole('button', { name: 'Lọc', exact: true });
  const rows = page.locator('.history-day-rows .transaction-row');
  await expect(page.locator('.history-toolbar > *')).toHaveCount(2);
  const totals = page.locator('.history-totals');
  await expect(totals).toBeHidden();
  await page.getByRole('button', { name: 'Tổng kết' }).click();
  await expect(totals).toBeVisible();
  await expect(page.locator('.history-totals')).toContainText('505.000');
  await search.fill('tien nuoc');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Tiền nước');
  await filters.click();
  await page
    .getByLabel('Loại giao dịch', { exact: true })
    .selectOption('transfer');
  await page.getByRole('button', { name: 'Áp dụng' }).click();
  await expect(rows).toHaveCount(0);
  await filters.click();
  await page.getByRole('button', { name: 'Bỏ lọc Chuyển tiền' }).click();
  await page.getByRole('button', { name: 'Áp dụng' }).click();
  await expect(rows).toHaveCount(1);
  await filters.click();
  await page.getByRole('button', { name: 'Đặt lại', exact: true }).click();
  await page.getByRole('button', { name: 'Áp dụng' }).click();
  await expect(search).toHaveValue('');
  await expect(rows).toHaveCount(24);
  await filters.click();
  const target = page.locator('#filter-target');
  await target.selectOption('goal:goal-reserve');
  await page.getByRole('button', { name: 'Áp dụng' }).click();
  await expect(page).toHaveURL(/goalId=goal-reserve/);
  await filters.click();
  const purpose = await target
    .locator('option[value^="purpose:"]')
    .first()
    .getAttribute('value');
  await target.selectOption(purpose!);
  await page.getByRole('button', { name: 'Áp dụng' }).click();
  await expect(page).toHaveURL(/purposeId=/);
  await expect(page).not.toHaveURL(/goalId=/);
}
test(
  'history controls filter notes and remove active conditions',
  historyControls,
);

/** Verify that backdating never reuses the active budget. @param context Browser fixture. @returns Completed assertions. */
async function bookingPeriodChoices({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page);
  await quickAddButton(page).click();
  const option = page.locator('#target option').filter({ hasText: 'Ăn uống' });
  await expect(option).toHaveAttribute('data-amount', /Còn 440.000/);
  await page.locator('#target').selectOption({ label: 'Ăn uống' });
  await page.locator('#amount').fill('500000');
  const warning = page.getByText(/Khoản chi vượt ngân sách còn lại/);
  await expect(warning).toBeVisible();
  await page.locator('#date').fill('2025-01-01');
  await expect(option).not.toHaveAttribute('data-amount', /.+/);
  await expect(warning).toHaveCount(0);
  await page.locator('#date').fill('2026-11-11');
  await expect(warning).toBeVisible();
}
test(
  'transaction hints follow the selected booking period',
  bookingPeriodChoices,
);

/** Verify the new report sections preserve the period and navigation history. @param context Browser fixture. @returns Completed flow. */
async function reportSections({ page }: { page: Page }) {
  await pinDemoClock(page);
  await login(page, '/reports');
  const nav = page.locator('.report-nav');
  await nav.getByText('Phân tích chi tiêu').click();
  await expect(page.locator('.report-facts')).toBeVisible();
  await expect(page.locator('.report-entry').first()).toBeVisible();
  await nav.getByText('Xu hướng').click();
  await page.getByRole('button', { name: '12 tháng', exact: true }).click();
  await expect(page.locator('.trend-plot')).toBeVisible();
  await page.locator('a.trend-row').first().click();
  await expect(page.locator('.report-summary')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.trend-plot')).toBeVisible();
}
test('report analysis and monthly navigation', reportSections);
