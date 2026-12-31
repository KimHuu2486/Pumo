/** Purpose: Verify Wave 2 API-mode write/read persistence, partial-success recovery, recurring generation retry, ambiguous Pumi drafts and isolated User/Mod lock enforcement via Vite proxy. */
import { expect, test } from '@playwright/test';
import {
  DEFAULT_FIXED_NOW,
  readMockState,
  resetMockAndClock,
  setMockFaults,
  signInViaUi,
} from './helpers';

const SEEDED_USER_ID = '11111111-1111-4111-8111-111111111111';

test.describe(
  'Wave 2 — API Mode Core Modules & Edge Cases',
  /** Groups Wave 2 browser integration specs. @returns No value. */ () => {
    test(
      'AC-03 + Partial Success: records expense when read refresh fails 500, shows stale banner and recovers single entry',
      /** Verifies write-200 + read-500 stale banner and single persisted record. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        await setMockFaults({
          method: 'GET',
          path: '/api/v1/planning/goals',
          status: 500,
          remaining: 1,
        });

        await page.getByRole('button', { name: 'Ghi giao dịch' }).click();
        await page.getByLabel('Số tiền').fill('75000');
        await page
          .getByLabel('Mục đích chi')
          .selectOption('purpose:b1000000-0000-4000-8000-000000000001');
        await page
          .getByLabel('Ghi chú (tùy chọn)')
          .fill('Phở bò partial success');
        await page.getByRole('button', { name: 'Lưu khoản chi' }).click();

        await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
          'máy chủ ghi nhận',
        );
        await page.getByRole('button', { name: 'Hủy' }).click();
        await expect(page.locator('.stale-banner')).toBeVisible();
        await page.getByRole('button', { name: 'Tải lại dữ liệu' }).click();
        await expect(page.locator('.stale-banner')).toHaveCount(0);

        await page.goto('#/wallets/transactions');
        await expect(page.getByText('Phở bò partial success')).toHaveCount(1);
      },
    );

    test(
      'AC-05 Partial Success: retries occurrence generation after schedule save without duplicating schedule',
      /** Verifies schedule save 201 + /occurrences/generate 500 recovery retries generation then reloads without duplicating the schedule. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/recurring');

        await setMockFaults({
          method: 'POST',
          path: '/api/v1/recurring/occurrences/generate',
          status: 500,
          remaining: 1,
        });

        await page.getByRole('button', { name: '+ Tạo lịch định kỳ' }).click();
        await page.getByLabel('Tên lịch').fill('Tiền nước chung cư');
        await page.getByLabel('Số tiền dự kiến').fill('180000');
        await page.getByLabel('Ngày đến hạn đầu tiên').fill('2026-11-23');
        await page.getByRole('button', { name: 'Lưu lịch' }).click();

        // Schedule is persisted, modal closes and stale banner offers occurrence regeneration + reload
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.locator('.stale-banner')).toBeVisible();
        const beforeRetry = await readMockState();
        const userBefore = beforeRetry.users[SEEDED_USER_ID];
        expect(
          userBefore?.schedules.filter(
            /** Matches newly saved water bill schedule. @param item Schedule row. @returns Match flag. */ (
              item,
            ) => item.name === 'Tiền nước chung cư',
          ),
        ).toHaveLength(1);
        expect(
          userBefore?.occurrences.filter(
            /** Matches water bill occurrences before retry. @param item Occurrence row. @returns Match flag. */ (
              item,
            ) => item.name === 'Tiền nước chung cư',
          ),
        ).toHaveLength(0);

        await page
          .getByRole('button', { name: 'Sinh lại kỳ và tải lại dữ liệu' })
          .click();
        await expect(page.locator('.stale-banner')).toHaveCount(0);
        await expect(
          page.getByRole('heading', { name: 'Tiền nước chung cư' }),
        ).toBeVisible();

        const afterRetry = await readMockState();
        const userAfter = afterRetry.users[SEEDED_USER_ID];
        expect(
          userAfter?.schedules.filter(
            /** Matches water bill schedule after retry. @param item Schedule row. @returns Match flag. */ (
              item,
            ) => item.name === 'Tiền nước chung cư',
          ),
        ).toHaveLength(1);
        expect(
          userAfter?.occurrences.filter(
            /** Matches generated water bill occurrence after retry. @param item Occurrence row. @returns Match flag. */ (
              item,
            ) => item.name === 'Tiền nước chung cư',
          ),
        ).toHaveLength(1);
        expect(
          afterRetry.requestLog.filter(
            /** Counts POST schedule calls to confirm no duplicate creation. @param row Log row. @returns Match flag. */ (
              row,
            ) =>
              row.method === 'POST' &&
              row.path === '/api/v1/recurring/schedules',
          ),
        ).toHaveLength(1);
        expect(
          afterRetry.requestLog.filter(
            /** Counts POST occurrence generation calls (1 failed + 1 retried). @param row Log row. @returns Match flag. */ (
              row,
            ) =>
              row.method === 'POST' &&
              row.path === '/api/v1/recurring/occurrences/generate',
          ),
        ).toHaveLength(2);

        await page.reload();
        await expect(
          page.getByRole('heading', { name: 'Tiền nước chung cư' }),
        ).toBeVisible();
      },
    );

    test(
      'AC-07 Missing Type: Pumi draft with isExpense=null leaves type blank and requires explicit Thu/Chi selection',
      /** Verifies ambiguous Pumi draft does not default to Chi and requires user selection before confirmation. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/pumi');

        await page.getByLabel('Yêu cầu của bạn').fill('55k tiền mặt');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(page.locator('.pumi-draft')).toContainText(
          'Chưa xác định loại Thu/Chi',
        );
        await expect(page.locator('.pumi-draft')).toContainText('55.000 ₫');

        await page
          .getByRole('button', { name: 'Kiểm tra và xác nhận' })
          .click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByLabel('Loại giao dịch')).toHaveValue('');

        // Submitting without selecting Thu or Chi must fail validation and keep the draft uncommitted
        await dialog
          .getByRole('button', { name: 'Xác nhận giao dịch' })
          .click();
        await expect(dialog.getByRole('alert')).toContainText(
          'Vui lòng chọn loại giao dịch Thu hoặc Chi',
        );
        await expect(dialog).toBeVisible();

        // Selecting Thu (income) allows confirmation and persists as income
        await dialog.getByLabel('Loại giao dịch').selectOption('income');
        await dialog
          .getByRole('button', { name: 'Xác nhận giao dịch' })
          .click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByText('Đã ghi giao dịch')).toBeVisible();
        await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

        await page.reload();
        await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

        const state = await readMockState();
        const saved = state.users[SEEDED_USER_ID]?.entries.find(
          /** Finds the confirmed 55k entry. @param entry Ledger entry. @returns Match flag. */ (
            entry,
          ) => entry.note === 'tiền mặt',
        );
        expect(saved).toMatchObject({ amountVnd: 55_000, isExpense: false });
      },
    );

    test(
      'Receipt OCR opens a draft with no preselected Thu/Chi',
      /** Checks incomplete OCR through the upload and confirmation UI. @param fixtures Playwright page fixture. @returns Completion of the assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/pumi?action=receipt');
        await page
          .getByLabel('Chọn ảnh hóa đơn')
          .setInputFiles('apps/web/src/assets/receipts/meal-sample.png');
        await page.getByRole('button', { name: 'Nhận diện hóa đơn' }).click();
        await expect(page.locator('.pumi-draft')).toContainText(
          'Chưa xác định loại Thu/Chi',
        );
        await page
          .getByRole('button', { name: 'Kiểm tra và xác nhận' })
          .click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByLabel('Loại giao dịch')).toHaveValue('');
        await dialog
          .getByRole('button', { name: 'Xác nhận giao dịch' })
          .click();
        await expect(dialog.getByRole('alert')).toContainText(
          'Vui lòng chọn loại giao dịch Thu hoặc Chi',
        );
        await dialog.getByLabel('Loại giao dịch').selectOption('income');
        await dialog
          .getByLabel('Ví nguồn', { exact: true })
          .selectOption({ index: 1 });
        await dialog
          .getByRole('button', { name: 'Xác nhận giao dịch' })
          .click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByText('Đã ghi giao dịch')).toBeVisible();
      },
    );

    test(
      'AC-07 + AC-08: confirms Pumi draft and enforces Mod lock/unlock revocation across isolated browser contexts',
      /** Verifies Pumi draft confirmation in User context and real Mod lock/unlock revoking User session in a separate Mod context. @param fixtures Playwright page and browser fixtures. @returns Promise settling after assertions. */ async ({
        page,
        browser,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/pumi');

        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('Chi ăn trưa bún chả 55k tiền mặt');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(
          page.getByRole('button', { name: 'Kiểm tra và xác nhận' }),
        ).toBeVisible();
        await page
          .getByRole('button', { name: 'Kiểm tra và xác nhận' })
          .click();
        await page.getByRole('button', { name: 'Xác nhận giao dịch' }).click();
        await expect(page.getByText('Đã ghi giao dịch')).toBeVisible();
        await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

        await page.reload();
        await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

        // Open a clean isolated browser context for Mod Portal (no shared localStorage/sessionStorage)
        const modContext = await browser.newContext();
        try {
          const modPage = await modContext.newPage();
          await modPage.clock.install({ time: new Date(DEFAULT_FIXED_NOW) });
          await signInViaUi(modPage, 'mod@example.com', 'PumoMod!2026', 'mod');
          await expect(modPage).toHaveURL(/#\/mod\/users/);
          await modPage.getByRole('link', { name: 'Nhật ký' }).first().click();
          await expect(modPage).toHaveURL(/#\/mod\/activity/);
          await modPage.getByRole('link', { name: 'Cảnh báo' }).first().click();
          await expect(modPage).toHaveURL(/#\/mod\/alerts/);
          await modPage
            .getByRole('link', { name: 'Tài khoản', exact: true })
            .first()
            .click();
          await expect(modPage).toHaveURL(/#\/mod\/users/);

          // Lock Trần Kim Hữu with explicit reason
          const userCard = modPage
            .locator('article.phase2-card')
            .filter({ hasText: 'kimhuu@example.com' });
          await userCard
            .getByRole('button', { name: 'Khóa tài khoản' })
            .click();
          await modPage
            .getByLabel('Lý do')
            .fill('Kiểm tra khóa tài khoản qua API E2E');
          await modPage.getByRole('button', { name: 'Xem lại' }).click();
          await modPage
            .getByRole('button', { name: 'Xác nhận khóa tài khoản' })
            .click();
          await expect(userCard).toContainText('Đã khóa');

          // Verify action appears newest-first in #/mod/actions after reload
          await modPage.goto('#/mod/actions');
          await modPage.reload();
          await modPage
            .locator('article.phase2-card')
            .first()
            .getByRole('button', { name: 'Xem chi tiết' })
            .click();
          await expect(modPage.getByRole('dialog')).toContainText(
            'Kiểm tra khóa tài khoản qua API E2E',
          );
          await modPage
            .getByRole('dialog')
            .getByRole('button', { name: 'Đóng' })
            .click();

          // User context session must be revoked (401 -> redirected to #/login) and blocked from signing back in with generic 401
          await page.reload();
          await expect(page).toHaveURL(/#\/login/);
          const lockedLoginResponse = page.waitForResponse(
            /** Matches the blocked sign-in attempt for a locked user. @param response HTTP response. @returns Match flag. */ (
              response,
            ) =>
              response.url().endsWith('/api/v1/identity/login') &&
              response.request().method() === 'POST',
          );
          await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
          expect((await lockedLoginResponse).status()).toBe(401);
          await expect(page).toHaveURL(/#\/login/);
          await expect(page.getByRole('alert')).toBeVisible();

          // Unlocking the user in Mod context allows User to sign in again
          await modPage.goto('#/mod/users');
          const lockedCard = modPage
            .locator('article.phase2-card')
            .filter({ hasText: 'kimhuu@example.com' });
          await lockedCard
            .getByRole('button', { name: 'Mở khóa tài khoản' })
            .click();
          await modPage.getByLabel('Lý do').fill('Mở khóa sau kiểm thử E2E');
          await modPage.getByRole('button', { name: 'Xem lại' }).click();
          await modPage
            .getByRole('button', { name: 'Xác nhận mở khóa tài khoản' })
            .click();
          await expect(lockedCard).toContainText('Đang hoạt động');

          await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
          await expect(page).toHaveURL(/#\/overview/);
        } finally {
          await modContext.close();
        }
      },
    );

    test(
      'Pumi U501-U506 assistant queries, compare, budget U302 handoff, camera denial fallback and 15/15 quota enforcement in API mode',
      /** Verifies U501-U506 API-mode workflows end to end against mock HTTP backend. @param args Playwright fixtures. @returns Promise settling after all Pumi E2E assertions pass. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/pumi?demoTools=1');

        // U502 clarify when unclear (missing amount)
        await page.getByLabel('Yêu cầu của bạn').fill('mua một cái gì đó');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(
          page.getByRole('button', { name: 'Nhập giao dịch thủ công' }),
        ).toBeVisible();
        await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

        // U503 balance query with grounded wallet name & timestamp
        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('Ví Tiền mặt còn bao nhiêu?');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(page.locator('.pumi-reply').last()).toContainText(
          /Tiền mặt.*₫/,
        );
        await expect(page.getByLabel('Dữ kiện tài chính')).toContainText(
          'Tiền mặt',
        );
        await expect(page.getByText('2/15 lượt hôm nay')).toBeVisible();

        // U504 same-scope two-period comparison
        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('So sánh chi 01-05/11 và 06-11/11');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(page.getByLabel('Mục đích so sánh')).toBeVisible();
        await expect(page.getByText('3/15 lượt hôm nay')).toBeVisible();

        // U506 camera denial -> fallback to upload button cleanly
        await page.evaluate(
          /** Makes the browser refuse camera access. @returns Nothing. */ () => {
            navigator.mediaDevices.getUserMedia =
              /** Rejects like a denied permission prompt. @returns Rejected stream request. */ () =>
                Promise.reject(new DOMException('denied', 'NotAllowedError'));
          },
        );
        await page
          .getByRole('button', { name: 'Chụp hóa đơn', exact: true })
          .click();
        // The URL above carries ?demoTools=1, which must stay inert in API mode.
        await expect(
          page.getByRole('button', {
            name: 'Mô phỏng từ chối / không camera',
            exact: true,
          }),
        ).toHaveCount(0);
        // A refused camera shows the fallback panel and, separately, the reason.
        await expect(
          page.getByRole('alert').filter({ hasText: 'Camera không khả dụng' }),
        ).toBeVisible();
        await page
          .getByRole('button', { name: 'Chuyển sang tải ảnh', exact: true })
          .click();
        await expect(page.locator('input[type="file"]')).toBeAttached();
        await page.getByRole('button', { name: 'Hủy', exact: true }).click();

        // U505 budget adjustment suggestion -> handoff to U302 allocation dialog
        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('Gợi ý ngân sách cho Ăn uống');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        const openBudgetButton = page.getByRole('button', {
          name: 'Mở Phân bổ để kiểm tra',
        });
        await expect(openBudgetButton).toBeVisible();
        await openBudgetButton.click();
        await expect(page).toHaveURL(/#\/pumi/);
        await expect(page.getByRole('dialog')).toBeVisible();

        // Shared 15/15 daily quota enforcement via seeded pumi-limit scenario
        await resetMockAndClock(page, 'pumi-limit');
        await page.evaluate(
          /** Clears cached session token before signing into the pumi-limit scenario. @returns No value. */ () => {
            localStorage.clear();
            sessionStorage.clear();
          },
        );
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/pumi');
        await expect(page.getByText('14/15 lượt hôm nay')).toBeVisible();
        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('Ví Tiền mặt còn bao nhiêu?');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(page.getByText('15/15 lượt hôm nay')).toBeVisible();
        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('Ví Tiền mặt còn bao nhiêu?');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(page.getByRole('alert')).toContainText('15 lượt');
      },
    );

    test(
      'Review1 & Review3: Pumi preserves comparison scope on re-compare and handles lost confirm response retry/conflict safely',
      /** Verifies U504 comparison keeps source & purpose scope across edits and U502 confirm retry handles lost responses without duplicate entries. @param args Playwright fixtures. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/pumi');

        // Bug 1: Compare scoped to Ví Tiền mặt -> edit date -> click So sánh -> must preserve sourceWalletId
        const comparePayloads: Record<string, unknown>[] = [];
        page.on(
          'request',
          /** Captures comparison POST payloads sent by PumiComparison. @param req Playwright request. @returns No value. */ (
            req,
          ) => {
            if (
              req.url().includes('/api/v1/pumi/assistant/compare') &&
              req.method() === 'POST'
            ) {
              comparePayloads.push(
                req.postDataJSON() as Record<string, unknown>,
              );
            }
          },
        );

        await page
          .getByLabel('Yêu cầu của bạn')
          .fill(
            'So sánh chi ví Tiền mặt mục đích Ăn uống 01-05/11 và 06-11/11',
          );
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(page.getByLabel('Nguồn so sánh')).toHaveValue(
          'a1000000-0000-4000-8000-000000000001',
        );
        await expect(page.getByLabel('Mục đích so sánh')).toHaveValue(
          'b1000000-0000-4000-8000-000000000001',
        );
        await page.getByLabel('Kỳ đầu từ').fill('2026-11-02');
        await page
          .getByRole('button', { name: 'So sánh', exact: true })
          .click();
        await expect
          .poll(
            /** Counts sent /assistant/compare requests. @returns Request count. */ () =>
              comparePayloads.length,
          )
          .toBeGreaterThanOrEqual(1);
        expect(comparePayloads.at(-1)?.sourceWalletId).toBe(
          'a1000000-0000-4000-8000-000000000001',
        );
        expect(comparePayloads.at(-1)?.purposeWalletId).toBe(
          'b1000000-0000-4000-8000-000000000001',
        );

        // Bug 3: Confirm succeeds on server while HTTP response is dropped -> retry & conflict keep 1 entry
        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('Chi ăn trưa phở bò 60k tiền mặt');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await page
          .getByRole('button', { name: 'Kiểm tra và xác nhận' })
          .click();

        let dropFirstConfirm = true;
        await page.route(
          '**/api/v1/pumi/drafts/*/confirmation',
          /** Simulates response loss after backend commits on first confirmation attempt. @param route Playwright route. @returns Promise settling after forwarding or aborting. */ async (
            route,
          ) => {
            if (dropFirstConfirm && route.request().method() === 'PUT') {
              dropFirstConfirm = false;
              const response = await route.fetch();
              expect(response.status()).toBe(200);
              await route.abort('failed');
              return;
            }
            await route.continue();
          },
        );

        await page.getByRole('button', { name: 'Xác nhận giao dịch' }).click();
        await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();

        // Retry with edited different amount -> must report conflict, keep single entry of 60k
        await page.getByLabel('Số tiền', { exact: true }).fill('99000');
        await page.getByRole('button', { name: 'Xác nhận giao dịch' }).click();
        await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
          'xác nhận',
        );

        // Retry with original 60k -> succeeds idempotently and updates UI to recorded transaction
        await page.getByLabel('Số tiền', { exact: true }).fill('60000');
        await page.getByRole('button', { name: 'Xác nhận giao dịch' }).click();
        await expect(page.getByText('Đã ghi giao dịch')).toBeVisible();

        const state = await readMockState();
        const recorded = state.users[SEEDED_USER_ID]?.entries.filter(
          /** Filters entries matching the recorded draft note. @param entry Ledger entry. @returns Match flag. */ (
            entry,
          ) => entry.amountVnd === 60000 || entry.amountVnd === 99000,
        );
        expect(recorded).toHaveLength(1);
        expect(recorded?.[0]?.amountVnd).toBe(60000);
      },
    );

    test(
      'Round3: Pumi enforces exact partial wallet clarify, explicit prior-year budget block, and typed payload truth on UI',
      /** Verifies end-to-end API and UI handling of partial wallet hints, explicit user budget period priority, and typed payload display replacing a contradicting sentence. @param args Playwright fixtures. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/pumi');

        // 1) Partial wallet name ("Tiền mặt công ty" when only "Tiền mặt" exists) must clarify
        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('Tổng thu chi ví nguồn Tiền mặt công ty tháng này');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(
          page.getByRole('button', { name: 'Nhập giao dịch thủ công' }),
        ).toBeVisible();

        // 2) Explicit prior-year budget period ("tháng 11/2025") must NOT open U302 for 11/2026
        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('Gợi ý ngân sách tháng 11/2025 cho Ăn uống');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(
          page
            .getByText(/01\/11\/2025.*30\/11\/2025|2025-11-01.*2025-11-30/)
            .first(),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Mở Phân bổ để kiểm tra' }),
        ).toHaveCount(0);

        // 4) A sentence that agrees with the typed fields is shown as written. A contradicting one is replaced from the typed fields.
        let message = '';
        await page.route(
          '**/api/v1/pumi/assistant/query',
          /** Injects the current sentence next to fixed typed answer fields. @param route Playwright route. @returns Promise settling after response fulfillment. */ async (
            route,
          ) => {
            if (route.request().method() === 'POST') {
              await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                  kind: 'answer',
                  message,
                  usageToday: 3,
                  answer: {
                    scopeLabel: 'Tất cả ví',
                    asOf: '2026-11-10T10:00:00+07:00',
                    startOn: '2026-11-10',
                    endOnInclusive: '2026-11-10',
                    totalIncomeVnd: 500000,
                    totalExpenseVnd: 200000,
                    unclassifiedExpenseVnd: 0,
                    goalExpenseVnd: 0,
                    hasUnknownData: false,
                    unknownReason: null,
                    wallets: [],
                  },
                }),
              });
              return;
            }
            await route.continue();
          },
        );

        const turn = page.locator('.pumi-turn').last();
        /** Sends the same question with a new backend sentence. @param text Sentence returned by the backend. @returns Promise settling after the figures card is shown. */
        const ask = async (text: string) => {
          message = text;
          const before = await page.locator('.pumi-turn').count();
          await page
            .getByLabel('Yêu cầu của bạn')
            .fill('Tổng thu chi ngày 10/11/2026');
          await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
          await expect(page.locator('.pumi-turn')).toHaveCount(before + 1);
          await expect(turn.locator('dd')).toContainText([
            'Tất cả ví',
            '10/11/2026 – 10/11/2026',
          ]);
          await expect(turn.locator('.pumi-fact-kpi strong')).toContainText([
            '500.000 ₫',
            '200.000 ₫',
          ]);
        };

        await ask(
          'Chào bạn, tổng thu là 500.000 ₫ và tổng chi là 200.000 ₫ nhé.',
        );
        await expect(turn.getByText(/^Chào bạn, tổng thu là/)).toBeVisible();

        await ask(
          'Kỳ 01/10/2026–05/10/2026: tiền vào 200.000 ₫, tiền ra 500.000 ₫.',
        );
        const reply = turn.locator('.pumi-reply');
        await expect(reply).toContainText('10/11/2026–10/11/2026');
        await expect(reply.getByRole('listitem')).toHaveText([
          'Tổng thu 500.000 ₫',
          'Tổng chi 200.000 ₫',
        ]);
        await expect(page.getByText(/tiền vào 200\.000/)).toHaveCount(0);
        await expect(page.getByText(/01\/10\/2026/)).toHaveCount(0);
      },
    );

    test(
      'an unauthorized avatar download ends the session',
      /** Verifies a 401 from the avatar image request returns the user to sign-in. @param args Playwright fixtures. @returns Promise settling after the login form returns. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        const uploadStatus = await page.evaluate(
          /** Stores a photo for the signed-in account so the shell has an image to download. @returns Upload status. */ async () => {
            const form = new FormData();
            // Minimal valid 1x1 transparent PNG with a 25-byte IHDR chunk accepted by .NET AvatarImageInspector.
            const png = new Uint8Array([
              137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0,
              0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10,
              73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45,
              180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
            ]);
            form.append(
              'file',
              new Blob([png], { type: 'image/png' }),
              'a.png',
            );
            const response = await fetch('/api/v1/identity/profile/avatar', {
              method: 'PUT',
              headers: {
                Authorization: `Bearer ${localStorage.getItem('pumo.api.token')}`,
              },
              body: form,
            });
            return response.status;
          },
        );
        expect(uploadStatus).toBe(200);
        await page.route(
          '**/api/v1/identity/profile/avatar',
          /** Rejects the image download as an expired session would. @param route Intercepted request. @returns Fulfillment. */ (
            route,
          ) => route.fulfill({ status: 401, body: '' }),
        );

        await page.reload();

        await expect(page).toHaveURL(/#\/login/);
        await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
      },
    );

    test(
      'WEB-BUG-05: supports immediate sync classification, clear 404 fallback, and dropping closed required goal on recurring occurrences',
      /** Verifies API-mode immediate classification, 404 unsupported error message, and closed required-goal drop flow. @param args Playwright fixtures. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'pending-sync');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/recurring');

        // Create a no-target recurring expense due today
        await page.getByRole('button', { name: '+ Tạo lịch định kỳ' }).click();
        await page.getByLabel('Tên lịch').fill('Đi siêu thị định kỳ');
        await page.getByLabel('Số tiền dự kiến').fill('120000');
        await page.getByLabel('Ngày đến hạn đầu tiên').fill('2026-11-23');
        await page.getByRole('button', { name: 'Lưu lịch' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // 1. Intercept classify-and-confirm with 404 (simulating .NET backend before @pnthuc adds route)
        let simulate404 = true;
        await page.route(
          '**/api/v1/recurring/occurrences/*/classify-and-confirm',
          /** Simulates 404 on first attempt, then lets mock handle the request. @param route Intercepted route. @returns Promise settling after handling. */ async (
            route,
          ) => {
            if (simulate404) {
              simulate404 = false;
              await route.fulfill({ status: 404, body: '' });
              return;
            }
            await route.continue();
          },
        );

        const marketCard = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Đi siêu thị định kỳ' });
        await marketCard.getByRole('button', { name: 'Xử lý kỳ' }).click();
        const dialog = page.getByRole('dialog');
        await dialog
          .locator('#occurrence-transaction')
          .selectOption('20000000-0000-4000-8000-000000000091');
        await dialog.getByLabel('Phân loại ngay', { exact: true }).check();
        await dialog
          .locator('#occurrence-classify-purpose')
          .selectOption('b1000000-0000-4000-8000-000000000001');
        await dialog
          .getByRole('button', { name: 'Xác nhận giao dịch' })
          .click();

        await expect(dialog.getByRole('alert')).toContainText(
          'Máy chủ chưa hỗ trợ thao tác này. Hãy chọn Phân loại sau.',
        );

        // 2. Retry against live mock -> succeeds atomically
        await dialog
          .getByRole('button', { name: 'Xác nhận giao dịch' })
          .click();
        await expect(dialog).toHaveCount(0);

        // 3. Create a goal-linked schedule, close the goal, then drop requiredGoalId on the pending occurrence
        await page.getByRole('button', { name: '+ Tạo lịch định kỳ' }).click();
        await page.getByLabel('Tên lịch').fill('Góp quỹ dự phòng');
        await page.getByLabel('Số tiền dự kiến').fill('100000');
        await page
          .getByLabel('Mục đích hoặc mục tiêu')
          .selectOption('goal:c1000000-0000-4000-8000-000000000001');
        await page.getByLabel('Ngày đến hạn đầu tiên').fill('2026-11-23');
        await page.getByRole('button', { name: 'Lưu lịch' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // Close the goal via API so the pending occurrence points to a closed required goal
        const closeStatus = await page.evaluate(
          /** Closes the seeded savings goal via API. @returns HTTP status code. */ async () => {
            const res = await fetch(
              '/api/v1/planning/goals/c1000000-0000-4000-8000-000000000001/close',
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${localStorage.getItem('pumo.api.token')}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ completed: false }),
              },
            );
            return res.status;
          },
        );
        expect(closeStatus).toBe(200);
        await page.reload();

        const goalCard = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Góp quỹ dự phòng' });
        await goalCard.getByRole('button', { name: 'Xử lý kỳ' }).click();
        const goalDialog = page.getByRole('dialog');
        await expect(goalDialog.getByRole('alert')).toContainText(
          'Mục tiêu của kỳ này đã đóng.',
        );
        await goalDialog
          .getByRole('button', { name: 'Bỏ yêu cầu mục tiêu' })
          .click();
        await expect(
          goalDialog.getByText('Mục tiêu của kỳ này đã đóng.'),
        ).toHaveCount(0);
        await expect(
          goalDialog.getByRole('button', { name: 'Bỏ yêu cầu mục tiêu' }),
        ).toHaveCount(0);
      },
    );
  },
);
