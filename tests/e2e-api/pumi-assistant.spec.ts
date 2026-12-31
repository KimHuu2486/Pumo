/** Purpose: Verify PUMI-BUG-06 UI fixes in API mode: clarify candidate chips, unchanged compare guard & error preservation, cancel error display, quota camera lock and 401 session clear. */
import { expect, test } from '@playwright/test';
import {
  MOCK_API_BASE,
  ledgerApi,
  readMockState,
  resetMockAndClock,
  signInViaUi,
} from './helpers';

test(
  'Pumi UI renders clarify wallet candidates, preserves comparison & quota on unchanged compare click, surfaces cancel error, and clears session on 401',
  /** Verifies PUMI-BUG-06 UI behaviors in API mode. @param args Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);

    // Create two VCB wallets so "Tổng chi ví VCB tháng này" triggers clarify with candidates
    const token = await page.evaluate(
      /** Reads API session token from localStorage. @returns Token string. */ () =>
        localStorage.getItem('pumo.api.token') ?? '',
    );
    for (const name of ['VCB Lương', 'VCB Phụ']) {
      const res = await fetch(`${MOCK_API_BASE}/api/v1/ledger/source-wallets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name,
          openingBalanceVnd: 1_000_000,
          sourceType: 'bank',
        }),
      });
      expect(res.ok).toBe(true);
    }

    await page.goto('#/pumi');

    // 1. Clarify candidate chips rewrite composer without auto-sending or consuming quota
    await page.getByLabel('Yêu cầu của bạn').fill('Tổng chi ví VCB tháng này');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    const pickVcbSalary = page.getByRole('button', {
      name: 'Chọn ví: VCB Lương',
    });
    await expect(pickVcbSalary).toBeVisible();
    await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

    await pickVcbSalary.click();
    await expect(page.getByLabel('Yêu cầu của bạn')).toHaveValue(
      'Tổng chi ví VCB Lương tháng này',
    );
    await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

    // 2. Compare disables button when unchanged, and preserves previous comparison when 502 occurs on edited range
    await page
      .getByLabel('Yêu cầu của bạn')
      .fill('So sánh chi tiêu tháng này với tháng trước');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    await expect(page.getByLabel('Dữ kiện so sánh')).toBeVisible();
    await expect(page.getByText('2/15 lượt hôm nay')).toBeVisible();

    const compareBtn = page.getByRole('button', {
      name: 'So sánh',
      exact: true,
    });
    await expect(compareBtn).toBeDisabled();
    await expect(page.getByText('2/15 lượt hôm nay')).toBeVisible();

    await page.route(
      '**/api/v1/pumi/assistant/compare',
      /** Simulates 502 from compare endpoint. @param route Playwright route. @returns Promise settling after fulfillment. */ (
        route,
      ) =>
        route.fulfill({
          status: 502,
          contentType: 'application/problem+json',
          body: JSON.stringify({
            status: 502,
            detail: 'Dịch vụ nhận diện Gemini tạm thời không sẵn sàng.',
          }),
        }),
    );
    await page.getByLabel('Kỳ đầu từ').fill('2026-10-02');
    await expect(compareBtn).toBeEnabled();
    await compareBtn.click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'tạm thời không sẵn sàng' }),
    ).toBeVisible();
    // Previous comparison facts must remain visible after 502 error
    await expect(page.getByLabel('Dữ kiện so sánh')).toBeVisible();
    await page.unroute('**/api/v1/pumi/assistant/compare');

    // 3. Cancel draft failure surfaces alert and keeps cancel button usable
    await page.getByLabel('Yêu cầu của bạn').fill('Chi 55k ăn trưa tiền mặt');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    const cancelBtn = page.getByRole('button', { name: 'Hủy nháp' });
    await expect(cancelBtn).toBeVisible();

    await page.route(
      '**/api/v1/pumi/drafts/*/cancel',
      /** Simulates 500 on draft cancel. @param route Playwright route. @returns Promise settling after fulfillment. */ (
        route,
      ) =>
        route.fulfill({
          status: 500,
          contentType: 'application/problem+json',
          body: JSON.stringify({
            status: 500,
            detail: 'Không thể hủy bản nháp lúc này.',
          }),
        }),
    );
    await cancelBtn.click();
    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'Không thể hủy bản nháp lúc này.' }),
    ).toBeVisible();
    await expect(cancelBtn).toBeEnabled();
    await page.unroute('**/api/v1/pumi/drafts/*/cancel');

    // 4. Camera button disabled when quota is 15/15
    await page.route(
      '**/api/v1/pumi/usage/today',
      /** Simulates 15/15 daily usage. @param route Playwright route. @returns Promise settling after fulfillment. */ (
        route,
      ) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: '15',
        }),
    );
    await page.goto('#/overview');
    await expect(page.getByLabel('Yêu cầu của bạn')).toHaveCount(0);
    await page.goto('#/pumi');
    await expect(page.getByText('15/15 lượt hôm nay')).toBeVisible();
    const cameraBtn = page.getByRole('button', {
      name: /Chụp hóa đơn|Đã hết 15 lượt Pumi hôm nay/,
    });
    await expect(cameraBtn).toBeDisabled();
    await expect(cameraBtn).toHaveAttribute(
      'title',
      'Đã hết 15 lượt Pumi hôm nay',
    );
    await page.unroute('**/api/v1/pumi/usage/today');

    // 5. 401 from Pumi endpoint clears session and redirects to #/login
    await page.route(
      '**/api/v1/pumi/**',
      /** Simulates expired session 401. @param route Playwright route. @returns Promise settling after fulfillment. */ (
        route,
      ) =>
        route.fulfill({
          status: 401,
          contentType: 'application/problem+json',
          body: JSON.stringify({
            status: 401,
            detail: 'Phiên đăng nhập đã hết hạn.',
          }),
        }),
    );
    await page.getByLabel('Yêu cầu của bạn').fill('Ví Tiền mặt còn bao nhiêu?');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    await expect(page).toHaveURL(/#\/login/);
  },
);

/** Counts ledger entries across every user bucket of the mock server.
 * @returns Total number of stored ledger entries.
 */
async function countMockEntries(): Promise<number> {
  const state = await readMockState();
  return Object.values(state.users).reduce(
    /** Adds one user's entry count. @param total Running total. @param user User bucket. @returns New total. */ (
      total,
      user,
    ) => total + user.entries.length,
    0,
  );
}

test(
  'TC-115: a receipt draft cannot be confirmed after its 24-hour lifetime and the ledger stays untouched',
  /** Verifies receipt draft expiry end to end in API mode. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);
    const entriesBefore = await countMockEntries();

    await page.goto('#/pumi?action=receipt');
    await page
      .getByLabel('Chọn ảnh hóa đơn')
      .setInputFiles('apps/web/src/assets/receipts/meal-sample.png');
    await page.getByRole('button', { name: 'Nhận diện hóa đơn' }).click();
    await expect(page.locator('.pumi-draft')).toBeVisible();
    await page.getByRole('button', { name: 'Kiểm tra và xác nhận' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Loại giao dịch').selectOption('income');
    await dialog
      .getByLabel('Ví nguồn', { exact: true })
      .selectOption({ index: 1 });

    // One day and one minute later the 24-hour draft lifetime is over on the server
    const response = await fetch(`${MOCK_API_BASE}/__mock/clock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ now: '2026-11-24T10:01:00+07:00' }),
    });
    expect(response.ok).toBe(true);
    await page.clock.setFixedTime(new Date('2026-11-24T10:01:00+07:00'));

    await dialog.getByRole('button', { name: 'Xác nhận giao dịch' }).click();
    await expect(dialog.getByRole('alert')).toContainText('hết hạn');
    expect(await countMockEntries()).toBe(entriesBefore);
  },
);

test(
  'TC-116..TC-126: the active Pumi conversation persists across reload and clears on new conversation',
  /** Verifies same-tab sessionStorage continuity across reload and reset via New Conversation. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);
    await page.goto('#/pumi');

    await page.getByLabel('Yêu cầu của bạn').fill('Ví Tiền mặt còn bao nhiêu?');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    await expect(page.getByLabel('Dữ kiện tài chính')).toContainText(
      'Tiền mặt',
    );
    await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Yêu cầu của bạn')).toBeVisible();
    await expect(page.getByLabel('Dữ kiện tài chính')).toContainText(
      'Tiền mặt',
    );
    await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

    await page.getByRole('button', { name: 'Cuộc trò chuyện mới' }).click();
    await expect(page.getByLabel('Dữ kiện tài chính')).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel('Dữ kiện tài chính')).toHaveCount(0);
    await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();
  },
);

test(
  'NFR-07: at 15/15 Pumi turns the app still records a manual expense',
  /** Verifies manual entry stays available when the Pumi quota is exhausted. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'pumi-limit');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);
    await page.goto('#/pumi');
    await page.getByLabel('Yêu cầu của bạn').fill('Ví Tiền mặt còn bao nhiêu?');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    await expect(page.getByText('15/15 lượt hôm nay')).toBeVisible();
    await page.getByLabel('Yêu cầu của bạn').fill('Ví Tiền mặt còn bao nhiêu?');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    await expect(page.getByRole('alert')).toContainText('15 lượt');

    await page.goto('#/overview');
    await page.getByRole('button', { name: 'Ghi giao dịch' }).click();
    await page.getByLabel('Số tiền').fill('42000');
    await page
      .getByLabel('Mục đích chi')
      .selectOption('purpose:b1000000-0000-4000-8000-000000000001');
    await page
      .getByLabel('Ghi chú (tùy chọn)')
      .fill('Chi tay khi hết lượt Pumi');
    await page.getByRole('button', { name: 'Lưu khoản chi' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.goto('#/wallets/transactions');
    await expect(page.getByText('Chi tay khi hết lượt Pumi')).toHaveCount(1);
  },
);

/** Opens a text draft for a 60k cash lunch and its confirmation dialog.
 * @param page Playwright page signed in on the seeded account.
 * @returns The confirmation dialog.
 */
async function openLunchDraftDialog(
  page: import('@playwright/test').Page,
): Promise<import('@playwright/test').Locator> {
  await page.goto('#/pumi');
  await page
    .getByLabel('Yêu cầu của bạn')
    .fill('Chi ăn trưa phở bò 60k tiền mặt');
  await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
  await expect(page.locator('.pumi-draft')).toContainText('60.000 ₫');
  await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();
  await page.getByRole('button', { name: 'Kiểm tra và xác nhận' }).click();
  return page.getByRole('dialog');
}

test(
  'TC-108, TC-112: editing the amount of a text draft before confirming records one entry with the edited amount and uses no further Pumi turn',
  /** Verifies the draft changes nothing until confirmed and that confirming an edited draft costs no extra AI turn. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);
    const entriesBefore = await countMockEntries();

    const dialog = await openLunchDraftDialog(page);
    expect(await countMockEntries()).toBe(entriesBefore);

    await dialog.getByLabel('Số tiền', { exact: true }).fill('45000');
    await dialog.getByRole('button', { name: 'Xác nhận giao dịch' }).click();
    await expect(page.getByText('Đã ghi giao dịch')).toBeVisible();

    expect(await countMockEntries()).toBe(entriesBefore + 1);
    const state = await readMockState();
    const amounts = Object.values(state.users)
      .flatMap(
        /** Lists the ledger entries of one user bucket. @param user User bucket. @returns Entries of that user. */ (
          user,
        ) => user.entries,
      )
      .map(
        /** Reads an entry amount. @param entry Ledger entry. @returns Amount in VND. */ (
          entry,
        ) => entry.amountVnd,
      );
    expect(amounts).toContain(45000);
    expect(amounts).not.toContain(60000);

    await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();
    await page.reload();
    await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();
  },
);

test(
  'TC-108, TC-112: switching a text draft to a savings goal before confirming spends from the goal and uses no further Pumi turn',
  /** Verifies a draft redirected to a savings goal is recorded against the goal at the edited target. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);
    const goalId = 'c1000000-0000-4000-8000-000000000001';
    const goalsBefore = await ledgerApi<{ id: string; spentVnd: number }[]>(
      page,
      'planning/goals',
    );
    const spentBefore =
      goalsBefore.find(
        /** Finds the reserve goal. @param goal Goal row. @returns Match flag. */ (
          goal,
        ) => goal.id === goalId,
      )?.spentVnd ?? -1;
    expect(spentBefore).toBeGreaterThanOrEqual(0);

    const dialog = await openLunchDraftDialog(page);
    await dialog
      .getByLabel('Mục đích hoặc mục tiêu')
      .selectOption(`goal:${goalId}`);
    await dialog.getByRole('button', { name: 'Xác nhận giao dịch' }).click();
    await expect(page.getByText('Đã ghi giao dịch')).toBeVisible();

    const goalsAfter = await ledgerApi<{ id: string; spentVnd: number }[]>(
      page,
      'planning/goals',
    );
    expect(
      goalsAfter.find(
        /** Finds the reserve goal. @param goal Goal row. @returns Match flag. */ (
          goal,
        ) => goal.id === goalId,
      )?.spentVnd,
    ).toBe(spentBefore + 60000);
    await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();
  },
);

test(
  'Pumi updates daily usage after a rejected receipt',
  /** Verifies a rejected OCR request can still spend one daily turn. @param fixtures Playwright page fixture. @returns Completion after quota refresh. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    let used = 0;
    await page.route(
      '**/api/v1/pumi/usage/today',
      /** Returns the currently recorded usage. @param route Playwright network route. @returns Fulfillment promise. */ (
        route,
      ) => route.fulfill({ json: used }),
    );
    await page.route(
      '**/api/v1/pumi/drafts/receipt',
      /** Records OCR quota before returning a domain error. @param route Playwright network route. @returns Fulfillment promise. */ (
        route,
      ) => {
        used += 1;
        return route.fulfill({
          status: 422,
          json: { detail: 'Không đọc được một hóa đơn rõ ràng.' },
        });
      },
    );
    await page.goto('#/pumi');
    await expect(page.getByText('0/15 lượt hôm nay')).toBeVisible();
    await page
      .getByRole('button', { name: 'Tải ảnh hóa đơn', exact: true })
      .click();
    await page
      .locator('input[type="file"]')
      .setInputFiles('apps/web/src/assets/receipts/meal-sample.png');
    await page.getByRole('button', { name: /nhận diện/i }).click();
    await expect(page.getByRole('alert')).toContainText('Không đọc được');
    await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();
  },
);

test(
  'Pumi replaces a missing wallet even when the suggestions share no prefix',
  /** Reproduce the unmatched wallet question from staging. @param args Playwright page fixture. @returns Completion. */ async ({
    page,
  }) => {
    await resetMockAndClock(page, 'seeded');
    await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
    await expect(page).toHaveURL(/#\/overview/);
    await page.goto('#/pumi');
    let calls = 0;
    await page.route(
      '**/api/v1/pumi/assistant/query',
      /** Return the unrelated wallet candidates offered after a failed lookup. @param route Intercepted request. @returns Completion. */ async (
        route,
      ) => {
        calls++;
        await route.fulfill({
          json: {
            kind: 'clarify',
            usageToday: 1,
            message: 'Không tìm thấy ví phù hợp trong tài khoản của bạn.',
            clarify: {
              reason: 'Không tìm thấy ví',
              missingFields: ['sourceWallet'],
              candidatePurposes: [],
              candidateGoals: [],
              candidateWallets: [
                { id: 'a', name: 'MBbank', kind: 'source' },
                { id: 'b', name: 'Pumi QA 2712', kind: 'source' },
              ],
            },
          },
        });
      },
    );
    const field = page.getByLabel('Yêu cầu của bạn');
    await field.fill('Ví Không Tồn Tại QA 987654 còn bao nhiêu?');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    await page.getByRole('button', { name: 'Chọn ví: Pumi QA 2712' }).click();
    await expect(field).toHaveValue('Ví Pumi QA 2712 còn bao nhiêu?');
    await expect(field).toBeFocused();
    expect(calls).toBe(1);
  },
);
