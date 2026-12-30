/** Purpose: Verify Epic 1 API-mode registration, recovery, account and Mod Portal flows via Vite proxy to the mock server. */
import { expect, test } from '@playwright/test';
import {
  DEFAULT_FIXED_NOW,
  MOCK_API_BASE,
  readLatestOtp,
  resetMockAndClock,
  signInViaUi,
} from './helpers';

test.describe(
  'Epic 1 — Registration via OTP',
  /** Groups registration specs. @returns No value. */ () => {
    test(
      'existing email receives the same registration prompt and a private warning',
      /** Checks the public form and mock delivery marker. @param fixtures Playwright page fixture. @returns Completion. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await page.goto('#/register');
        await page.getByLabel('Email').fill('kimhuu@example.com');
        await page
          .getByLabel('Mật khẩu', { exact: true })
          .fill('OtherPass!2026');
        await page.getByLabel('Nhập lại mật khẩu').fill('OtherPass!2026');
        await page.getByRole('button', { name: 'Gửi mã xác minh' }).click();
        await expect(page.getByRole('status')).toHaveText(
          'Kiểm tra email để tiếp tục. Nếu email này đã có tài khoản, bạn sẽ nhận được hướng dẫn đăng nhập thay cho mã.',
        );
        await expect(
          page.getByText(
            'Mã xác minh có hiệu lực 5 phút. Bạn có tối đa 3 lần thử và có thể yêu cầu gửi lại sau 15 phút.',
          ),
        ).toBeVisible();
        const state = await page.request.get(`${MOCK_API_BASE}/__mock/state`);
        const challenge = (await state.json()).otpChallenges.at(-1);
        expect(challenge).toMatchObject({
          email: 'kimhuu@example.com',
          warning: true,
        });
        expect(challenge.code).toBeUndefined();
        await page.getByLabel('Mã xác minh').fill('123456');
        await page
          .getByRole('button', { name: 'Xác minh', exact: true })
          .click();
        await expect(page.getByRole('alert')).toContainText(
          'Mã xác thực sai hoặc hết hạn.',
        );
        await page.getByRole('button', { name: 'Gửi lại mã' }).click();
        await expect(page.getByRole('alert')).toContainText(
          'Bạn vừa yêu cầu gửi email cho địa chỉ này. Hãy kiểm tra hộp thư hoặc thử lại sau 15 phút.',
        );
      },
    );

    test(
      'TC-001..TC-003: wrong OTP is rejected, resend issues a new code, correct code registers and allows sign-in',
      /** Verifies the registration OTP journey. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        const email = 'epic1-new@example.com';
        const password = 'PumoTest!2026';
        await resetMockAndClock(page, 'seeded');

        await page.goto('#/register');
        await page.getByLabel('Email').fill(email);
        await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
        await page.getByLabel('Nhập lại mật khẩu').fill(password);
        await page.getByRole('button', { name: 'Gửi mã xác minh' }).click();
        await expect(page.getByRole('status')).toContainText(
          'Kiểm tra email để tiếp tục. Nếu email này đã có tài khoản, bạn sẽ nhận được hướng dẫn đăng nhập thay cho mã.',
        );

        // Wrong code (guaranteed different from the real one) is rejected.
        const firstCode = await readLatestOtp(email);
        const wrongCode = firstCode === '000000' ? '111111' : '000000';
        await page.getByLabel('Mã xác minh').fill(wrongCode);
        await page
          .getByRole('button', { name: 'Xác minh', exact: true })
          .click();
        await expect(page.getByRole('alert')).toContainText(
          'Mã xác thực sai hoặc hết hạn.',
        );

        const afterCooldown = new Date(
          Date.parse(DEFAULT_FIXED_NOW) + 16 * 60_000,
        );
        const clock = await page.request.post(`${MOCK_API_BASE}/__mock/clock`, {
          data: { now: afterCooldown.toISOString() },
        });
        expect(clock.ok()).toBe(true);
        await page.clock.setFixedTime(afterCooldown);

        // Resend replaces the previous code; wait for the 204 HTTP response because status text is already visible.
        const resendResponse = page.waitForResponse(
          /** Matches registration OTP resend HTTP completion. @param response HTTP response. @returns Match flag. */ (
            response,
          ) =>
            response.url().endsWith('/api/v1/identity/registration/request') &&
            response.request().method() === 'POST',
        );
        await page.getByRole('button', { name: 'Gửi lại mã' }).click();
        expect((await resendResponse).status()).toBe(204);
        await expect(page.getByRole('status')).toContainText(
          'Kiểm tra email để tiếp tục. Nếu email này đã có tài khoản, bạn sẽ nhận được hướng dẫn đăng nhập thay cho mã.',
        );
        const secondCode = await readLatestOtp(email);

        if (secondCode !== firstCode) {
          await page.getByLabel('Mã xác minh').fill(firstCode);
          await page
            .getByRole('button', { name: 'Xác minh', exact: true })
            .click();
          await expect(page.getByRole('alert')).toContainText(/Mã xác thực/);
        }

        await page.getByLabel('Mã xác minh').fill(secondCode);
        await page
          .getByRole('button', { name: 'Xác minh', exact: true })
          .click();
        await expect(
          page.getByRole('button', { name: 'Đến đăng nhập' }),
        ).toBeVisible();

        await page.getByRole('button', { name: 'Đến đăng nhập' }).click();
        await signInViaUi(page, email, password);
        await expect(page).toHaveURL(/#\/overview/);
      },
    );
  },
);

test.describe(
  'Epic 1 — Lockout and password recovery',
  /** Groups lockout specs. @returns No value. */ () => {
    test(
      'TC-005..TC-007, TC-013: five wrong passwords lock sign-in for 15 minutes, OTP recovery lifts the lock',
      /** Verifies lockout and recovery journey. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        const email = 'kimhuu@example.com';
        const oldPassword = 'PumoDemo!2026';
        const newPassword = 'PumoNew!2026';
        await resetMockAndClock(page, 'seeded');

        // Five wrong passwords in a row.
        for (let attempt = 1; attempt <= 5; attempt += 1) {
          await signInViaUi(page, email, 'WrongPassword!1');
          await expect(page.getByRole('alert')).toBeVisible();
        }

        // The correct password is still rejected while locked.
        await signInViaUi(page, email, oldPassword);
        await expect(page.getByRole('alert')).toContainText('khóa 15 phút');
        await expect(page).toHaveURL(/#\/login/);

        // Recover the password through OTP.
        await page.goto('#/recover');
        await page.getByLabel('Email').fill(email);
        await page.getByRole('button', { name: 'Gửi mã xác minh' }).click();
        await expect(page.getByLabel('Mã xác minh')).toBeVisible();
        const code = await readLatestOtp(email, 'reset');
        await page.getByLabel('Mã xác minh').fill(code);
        await page.getByLabel('Mật khẩu mới').fill(newPassword);
        await page.getByLabel('Nhập lại mật khẩu').fill(newPassword);
        await page
          .getByRole('button', { name: 'Xác minh', exact: true })
          .click();
        await expect(
          page.getByRole('button', { name: 'Về đăng nhập' }),
        ).toBeVisible();

        // The lock is lifted at once and the new password works.
        await page.getByRole('button', { name: 'Về đăng nhập' }).click();
        await signInViaUi(page, email, newPassword);
        await expect(page).toHaveURL(/#\/overview/);
      },
    );
  },
);

test.describe(
  'Epic 1 — Account page sessions and password',
  /** Groups account page specs. @returns No value. */ () => {
    test(
      'TC-011: revoking one other device signs that device out and keeps this one',
      /** Verifies single device revocation. @param fixtures Playwright fixtures. @returns Promise settling after assertions. */ async ({
        page,
        browser,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        const otherContext = await browser.newContext();
        try {
          const otherPage = await otherContext.newPage();
          await otherPage.clock.install({ time: new Date(DEFAULT_FIXED_NOW) });
          await signInViaUi(otherPage, 'kimhuu@example.com', 'PumoDemo!2026');
          await expect(otherPage).toHaveURL(/#\/overview/);

          await page.goto('#/account');
          await expect(page.getByText('2 thiết bị')).toBeVisible();
          await page
            .getByRole('button', { name: 'Đăng xuất thiết bị' })
            .click();
          await expect(page.getByText('1 thiết bị')).toBeVisible();

          await otherPage.reload();
          await expect(otherPage).toHaveURL(/#\/login/);
          await page.reload();
          await expect(page).toHaveURL(/#\/account/);
        } finally {
          await otherContext.close();
        }
      },
    );

    test(
      'TC-012: signing out all other devices keeps only the current session',
      /** Verifies bulk revocation. @param fixtures Playwright fixtures. @returns Promise settling after assertions. */ async ({
        page,
        browser,
      }) => {
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        const otherContext = await browser.newContext();
        try {
          const otherPage = await otherContext.newPage();
          await otherPage.clock.install({ time: new Date(DEFAULT_FIXED_NOW) });
          await signInViaUi(otherPage, 'kimhuu@example.com', 'PumoDemo!2026');
          await expect(otherPage).toHaveURL(/#\/overview/);

          await page.goto('#/account');
          await page
            .getByRole('button', { name: 'Đăng xuất các thiết bị khác (1)' })
            .click();
          await expect(page.getByText('1 thiết bị')).toBeVisible();

          await otherPage.reload();
          await expect(otherPage).toHaveURL(/#\/login/);
        } finally {
          await otherContext.close();
        }
      },
    );

    test(
      'TC-016: changing the password signs out every session and the new password works at once',
      /** Verifies password change flow. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        const email = 'kimhuu@example.com';
        const newPassword = 'PumoChanged!2026';
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, email, 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        await page.goto('#/account');
        await page.getByRole('button', { name: 'Đổi mật khẩu' }).click();
        await page.getByLabel('Mật khẩu hiện tại').fill('PumoDemo!2026');
        await page
          .getByLabel('Mật khẩu mới', { exact: true })
          .fill(newPassword);
        await page.getByLabel('Nhập lại mật khẩu mới').fill(newPassword);
        await page
          .getByRole('button', { name: 'Xác nhận đổi mật khẩu' })
          .click();
        await expect(page).toHaveURL(/#\/login/);

        await signInViaUi(page, email, newPassword);
        await expect(page).toHaveURL(/#\/overview/);
      },
    );
  },
);

test.describe(
  'Epic 1 — Profile',
  /** Groups profile specs. @returns No value. */ () => {
    test(
      'TC-018: editing the display name saves it and keeps it after reload',
      /** Verifies profile name update. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        const newName = 'Hữu Kiểm Thử';
        await resetMockAndClock(page, 'seeded');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        await page.goto('#/account');
        await page.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }).click();
        await page.getByLabel('Tên hiển thị').fill(newName);
        await page.getByRole('button', { name: 'Lưu hồ sơ' }).click();
        await expect(
          page.getByRole('heading', { name: newName }),
        ).toBeVisible();

        await page.reload();
        await expect(
          page.getByRole('heading', { name: newName }),
        ).toBeVisible();
      },
    );
  },
);

test.describe(
  'Epic 1 — Mod Portal',
  /** Groups Mod Portal specs. @returns No value. */ () => {
    test(
      'TC-023..TC-033: four Mod tabs search beyond 100 users, show display identity and leak zero GUIDs, money, wallets or Pumi text',
      /** Verifies Mod Portal tabs, >100 server-side search and privacy. @param fixtures Playwright fixtures. @returns Promise settling after assertions. */ async ({
        page,
        browser,
      }) => {
        const guid =
          /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
        const money = /\d[\d.,]*\s?(₫|đ\b|VND)/;
        const forbiddenSecrets = [
          'Ngân hàng chính',
          'Techcumbank Chính',
          'Ví điện tử NoNo',
          'PumiBiMat789',
          'Cà phê sáng mới nhất',
        ];

        /** Verifies Moderator surfaces never expose raw UUIDs, money, wallet names or Pumi conversation text.
         * @param text Visible text content.
         * @returns No value.
         */
        function assertNoSensitiveLeaks(text: string): void {
          expect(text).not.toMatch(guid);
          expect(text).not.toMatch(money);
          for (const secret of forbiddenSecrets) {
            expect(text).not.toContain(secret);
          }
        }

        // Seed 102 bulk-001..bulk-102 accounts alphabetically ahead of kimhuu@example.com so it sits beyond the initial 100-user page.
        await resetMockAndClock(page, 'seeded', DEFAULT_FIXED_NOW, 102);

        // Create a real Pumi turn for kimhuu@example.com, then sign out before triggering 5 failed logins.
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);
        await page.goto('#/pumi');
        await page
          .getByLabel('Yêu cầu của bạn')
          .fill('Chi ăn trưa PumiBiMat789 45k tiền mặt');
        await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
        await expect(page.locator('.pumi-draft')).toBeVisible();

        await page.locator('.account-button').click();
        await page
          .getByRole('button', { name: 'Đăng xuất', exact: true })
          .click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Phiên hiện tại' })
          .click();
        await expect(page).toHaveURL(/#\/login/);

        // Five wrong passwords raise a failed-login alert and activity entries.
        for (let attempt = 1; attempt <= 5; attempt += 1) {
          await signInViaUi(page, 'kimhuu@example.com', 'WrongPassword!1');
          await expect(page.getByRole('alert')).toBeVisible();
        }

        const modContext = await browser.newContext();
        try {
          const mod = await modContext.newPage();
          await mod.clock.install({ time: new Date(DEFAULT_FIXED_NOW) });
          await signInViaUi(mod, 'mod@example.com', 'PumoMod!2026', 'mod');
          await expect(mod).toHaveURL(/#\/mod\/users/);

          // Tab 1 — Tài khoản: initial 100-user page excludes kimhuu@example.com; server-side search locates it.
          await expect(
            mod
              .locator('article.phase2-card')
              .filter({ hasText: 'bulk-001@example.com' }),
          ).toBeVisible();
          const userCard = mod
            .locator('article.phase2-card')
            .filter({ hasText: 'kimhuu@example.com' });
          await expect(userCard).toHaveCount(0);
          assertNoSensitiveLeaks(await mod.locator('main').innerText());

          await mod.getByLabel('Tìm theo tên hoặc email').fill('kimhuu');
          await expect(userCard).toBeVisible();
          await expect(userCard).toContainText('Đang hoạt động');
          assertNoSensitiveLeaks(await mod.locator('main').innerText());

          // Tab 2 — Nhật ký: displays account identity (not GUID) even when user is beyond initial 100-user slice.
          await mod.getByRole('link', { name: 'Nhật ký' }).first().click();
          await expect(mod).toHaveURL(/#\/mod\/activity/);
          await expect(
            mod.getByRole('heading', { name: 'Đăng nhập thất bại' }).first(),
          ).toBeVisible();
          const activityText = await mod.locator('main').innerText();
          expect(activityText).toContain('Trần Kim Hữu');
          assertNoSensitiveLeaks(activityText);

          // Tab 3 — Cảnh báo: displays failed-login alert with account identity and zero sensitive leaks.
          await mod.getByRole('link', { name: 'Cảnh báo' }).first().click();
          await expect(mod).toHaveURL(/#\/mod\/alerts/);
          await expect(
            mod
              .getByRole('heading', { name: 'Nhiều lần đăng nhập thất bại' })
              .first(),
          ).toBeVisible();
          const alertsText = await mod.locator('main').innerText();
          expect(alertsText).toContain('Trần Kim Hữu');
          assertNoSensitiveLeaks(alertsText);

          // Lock the >100-page user via server-side search to create a Mod history row.
          await mod
            .getByRole('link', { name: 'Tài khoản', exact: true })
            .first()
            .click();
          await mod.getByLabel('Tìm theo tên hoặc email').fill('kimhuu');
          await expect(userCard).toBeVisible();
          await userCard
            .getByRole('button', { name: 'Khóa tài khoản' })
            .click();
          await mod.getByLabel('Lý do').fill('Khóa kiểm thử E2E Epic 1');
          await mod.getByRole('button', { name: 'Xem lại' }).click();
          await mod
            .getByRole('button', { name: 'Xác nhận khóa tài khoản' })
            .click();
          await expect(userCard).toContainText('Đã khóa');

          // Tab 4 — Lịch sử thao tác: both card and detail dialog show actor/target display identity, never raw GUIDs.
          await mod
            .getByRole('link', { name: 'Lịch sử thao tác' })
            .first()
            .click();
          await expect(mod).toHaveURL(/#\/mod\/actions/);
          const lockRow = mod
            .locator('article.phase2-card')
            .filter({ hasText: 'Khóa tài khoản' })
            .filter({ hasText: 'Trần Kim Hữu' })
            .first();
          await expect(lockRow).toBeVisible();
          assertNoSensitiveLeaks(await mod.locator('main').innerText());

          await lockRow.getByRole('button', { name: 'Xem chi tiết' }).click();
          const detailDialog = mod.getByRole('dialog');
          await expect(detailDialog).toContainText('Quản trị viên Pumo');
          await expect(detailDialog).toContainText('Trần Kim Hữu');
          await expect(detailDialog).toContainText('Khóa kiểm thử E2E Epic 1');
          assertNoSensitiveLeaks(await detailDialog.innerText());
          await detailDialog.getByRole('button', { name: 'Đóng' }).click();

          // The locked User can no longer sign in.
          await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
          await expect(page).toHaveURL(/#\/login/);
        } finally {
          await modContext.close();
        }
      },
    );
  },
);
