/** Purpose: Verify deep-links from Overview and Notifications as well as dynamic filter presets. */
import { test, expect, type Page } from '@playwright/test';
import { login, pinDemoClock } from './prototype-helpers';

/** Verify Overview receipt CTA opens Pumi directly in receipt upload mode. @param context Browser fixture. @returns Verified receipt deep-link. */
async function receiptDeepLink({ page }: { page: Page }): Promise<void> {
  await login(page, '/overview');
  await page.getByRole('link', { name: 'Quét hóa đơn' }).click();
  await expect(page).toHaveURL(/#\/pumi\?action=receipt$/);
  await expect(page.getByLabel('Chọn ảnh hóa đơn')).toBeVisible();
}
test(
  'Overview receipt shortcut opens Pumi in receipt upload mode',
  receiptDeepLink,
);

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
  await page
    .getByLabel('Trạng thái hạn:', { exact: true })
    .selectOption('upcoming');
  await expect(page.locator('.recurring-row').first()).toBeVisible();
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
