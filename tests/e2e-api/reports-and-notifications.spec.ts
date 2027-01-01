/** Purpose: Verify in API mode the report drill-down, two-period comparison and the four-interaction quick expense on a 360x800 phone (TC-085, TC-086, NFR-03). */
import { expect, test } from '@playwright/test';
import { resetMockAndClock, signInViaUi } from './helpers';

test(
  'TC-085: a report total links to the transaction history filtered by the same type',
  /** Verifies report drill-down in API mode. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);
    await page.goto('#/reports');
    await page
      .getByRole('link', { name: 'Xem giao dịch thu', exact: true })
      .click();
    await expect(page).toHaveURL(/#\/wallets\/transactions\?.*type=income/);
    await expect(page.locator('.transaction-row').first()).toContainText(
      'Khoản thu',
    );
  },
);

test(
  'TC-086: an empty reference period does not imply a spending increase',
  /** Verifies the two-period comparison in API mode. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);
    await page.goto('#/reports');

    await page.getByText('So sánh thu chi').click();
    await page.getByRole('button', { name: 'Đổi kỳ', exact: true }).click();
    await page.getByLabel('Từ ngày đối chiếu').fill('2026-10-01');
    await page.getByLabel('Đến ngày đối chiếu').fill('2026-10-31');
    await page.getByRole('button', { name: 'So sánh', exact: true }).click();

    const summary = page
      .getByRole('status')
      .filter({ hasText: 'Kỳ đối chiếu' });
    await expect(page.locator('.compare-tools')).toContainText('Tháng 10/2026');

    await expect(summary).toContainText('chưa có giao dịch thu chi');
  },
);

test.describe(
  'phone viewport 360x800',
  /** Groups the small-screen quick expense test. @returns No value. */ () => {
    test.use({ viewport: { width: 360, height: 800 } });

    test(
      'NFR-03: a quick expense takes four interactions and the screen does not scroll sideways',
      /** Verifies the four-interaction expense flow on a phone. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        // Interaction 1: open the expense form
        await page.getByRole('button', { name: 'Ghi giao dịch' }).click();
        // Interaction 2: enter the amount
        await page.getByLabel('Số tiền').fill('38000');
        // Interaction 3: choose the purpose
        await page
          .getByLabel('Mục đích chi')
          .selectOption('purpose:b1000000-0000-4000-8000-000000000001');
        // Interaction 4: save
        await page.getByRole('button', { name: 'Lưu khoản chi' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        const overflow = await page.evaluate(
          /** Measures horizontal overflow of the page. @returns Pixels of content wider than the viewport. */ () =>
            document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);

        await page.goto('#/wallets/transactions');
        await expect(page.getByText('38.000')).not.toHaveCount(0);
      },
    );
  },
);
