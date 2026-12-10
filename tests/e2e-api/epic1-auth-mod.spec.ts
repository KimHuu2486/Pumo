/** Purpose: Verify Epic 1 API-mode registration, recovery, account and Mod Portal flows via Vite proxy to the mock server. */
import { expect, test } from '@playwright/test';
import {
  DEFAULT_FIXED_NOW,
  readLatestOtp,
  resetMockAndClock,
  signInViaUi,
} from './helpers';

test.describe('Epic 1 — Registration via OTP', /** Groups registration specs. @returns No value. */ () => {
  test('TC-001..TC-003: wrong OTP is rejected, resend issues a new code, correct code registers and allows sign-in', /** Verifies the registration OTP journey. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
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
      'Kiểm tra email để lấy mã xác minh đăng ký.',
    );

    // Wrong code (guaranteed different from the real one) is rejected.
    const firstCode = await readLatestOtp(email);
    const wrongCode = firstCode === '000000' ? '111111' : '000000';
    await page.getByLabel('Mã xác minh').fill(wrongCode);
    await page.getByRole('button', { name: 'Xác minh', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(
      'Mã xác thực không đúng.',
    );

    // Resend replaces the previous code.
    await page.getByRole('button', { name: 'Gửi lại mã' }).click();
    await expect(page.getByRole('status')).toContainText(
      'Kiểm tra email để lấy mã xác minh đăng ký.',
    );
    const secondCode = await readLatestOtp(email);

    await page.getByLabel('Mã xác minh').fill(secondCode);
    await page.getByRole('button', { name: 'Xác minh', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Đến đăng nhập' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Đến đăng nhập' }).click();
    await signInViaUi(page, email, password);
    await expect(page).toHaveURL(/#\/overview/);
  });
});

test.describe('Epic 1 — Lockout and password recovery', /** Groups lockout specs. @returns No value. */ () => {
  test('TC-005..TC-007, TC-013: five wrong passwords lock sign-in for 15 minutes, OTP recovery lifts the lock', /** Verifies lockout and recovery journey. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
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
    await page.getByRole('button', { name: 'Xác minh', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Về đăng nhập' }),
    ).toBeVisible();

    // The lock is lifted at once and the new password works.
    await page.getByRole('button', { name: 'Về đăng nhập' }).click();
    await signInViaUi(page, email, newPassword);
    await expect(page).toHaveURL(/#\/overview/);
  });
});

test.describe('Epic 1 — Account page sessions and password', /** Groups account page specs. @returns No value. */ () => {
  test('TC-011: revoking one other device signs that device out and keeps this one', /** Verifies single device revocation. @param fixtures Playwright fixtures. @returns Promise settling after assertions. */ async ({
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
      await page.getByRole('button', { name: 'Đăng xuất thiết bị' }).click();
      await expect(page.getByText('1 thiết bị')).toBeVisible();

      await otherPage.reload();
      await expect(otherPage).toHaveURL(/#\/login/);
      await page.reload();
      await expect(page).toHaveURL(/#\/account/);
    } finally {
      await otherContext.close();
    }
  });

  test('TC-012: signing out all other devices keeps only the current session', /** Verifies bulk revocation. @param fixtures Playwright fixtures. @returns Promise settling after assertions. */ async ({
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
  });

  test('TC-016: changing the password signs out every session and the new password works at once', /** Verifies password change flow. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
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
    await page.getByLabel('Mật khẩu mới', { exact: true }).fill(newPassword);
    await page.getByLabel('Nhập lại mật khẩu mới').fill(newPassword);
    await page.getByRole('button', { name: 'Xác nhận đổi mật khẩu' }).click();
    await expect(page).toHaveURL(/#\/login/);

    await signInViaUi(page, email, newPassword);
    await expect(page).toHaveURL(/#\/overview/);
  });
});

test.describe('Epic 1 — Profile', /** Groups profile specs. @returns No value. */ () => {
  test('TC-018: editing the display name saves it and keeps it after reload', /** Verifies profile name update. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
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
    await expect(page.getByRole('heading', { name: newName })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('heading', { name: newName })).toBeVisible();
  });
});

test.describe('Epic 1 — Mod Portal', /** Groups Mod Portal specs. @returns No value. */ () => {
  test('TC-023..TC-033: four Mod tabs show identity, never GUIDs or financial data', /** Verifies Mod Portal tabs and privacy. @param fixtures Playwright fixtures. @returns Promise settling after assertions. */ async ({
    page,
    browser,
  }) => {
    const guid =
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const money = /\d[\d.,]*\s?(₫|đ\b|VND)/;
    await resetMockAndClock(page, 'seeded');

    // ALERT: wrong passwords to raise a failed-login alert, then a real sign-in for activity.
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await signInViaUi(page, 'kimhuu@example.com', 'WrongPassword!1');
      await expect(page.getByRole('alert')).toBeVisible();
    }
    await signInViaUi(page, 'kimhuu-user2@example.com', 'x');

    const modContext = await browser.newContext();
    try {
      const mod = await modContext.newPage();
      await mod.clock.install({ time: new Date(DEFAULT_FIXED_NOW) });
      await signInViaUi(mod, 'mod@example.com', 'PumoMod!2026', 'mod');
      await expect(mod).toHaveURL(/#\/mod\/users/);

      // Tab 1 — Tài khoản: server-side search.
      await mod.getByLabel('Tìm theo tên hoặc email').fill('kimhuu');
      const userCard = mod
        .locator('article.phase2-card')
        .filter({ hasText: 'kimhuu@example.com' });
      await expect(userCard).toBeVisible();
      await expect(userCard).toContainText('Đang hoạt động');

      // Tab 2 — Nhật ký.
      await mod.getByRole('link', { name: 'Nhật ký' }).first().click();
      await expect(mod).toHaveURL(/#\/mod\/activity/);
      await expect(mod.getByRole('status')).toHaveCount(0);
      const activityText = await mod.locator('main').innerText();
      expect(activityText).not.toMatch(money);

      // Tab 3 — Cảnh báo (ALERT).
      await mod.getByRole('link', { name: 'Cảnh báo' }).first().click();
      await expect(mod).toHaveURL(/#\/mod\/alerts/);
      await expect(
        mod
          .getByRole('heading', { name: 'Nhiều lần đăng nhập thất bại' })
          .first(),
      ).toBeVisible();
      expect(await mod.locator('main').innerText()).not.toMatch(money);

      // Lock from the Accounts tab to create a Mod history row.
      await mod
        .getByRole('link', { name: 'Tài khoản', exact: true })
        .first()
        .click();
      await mod.getByLabel('Tìm theo tên hoặc email').fill('kimhuu');
      await userCard.getByRole('button', { name: 'Khóa tài khoản' }).click();
      await mod.getByLabel('Lý do').fill('Khóa kiểm thử E2E Epic 1');
      await mod.getByRole('button', { name: 'Xem lại' }).click();
      await mod
        .getByRole('button', { name: 'Xác nhận khóa tài khoản' })
        .click();
      await expect(userCard).toContainText('Đã khóa');

      // Tab 4 — Lịch sử thao tác: names, not raw GUIDs.
      await mod.getByRole('link', { name: 'Lịch sử thao tác' }).first().click();
      await expect(mod).toHaveURL(/#\/mod\/actions/);
      const lockRow = mod
        .locator('article.phase2-card')
        .filter({ hasText: 'Khóa tài khoản' })
        .first();
      await expect(lockRow).toBeVisible();
      expect(await lockRow.innerText()).not.toMatch(guid);
      expect(await mod.locator('main').innerText()).not.toMatch(money);

      // The locked User can no longer sign in.
      await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
      await expect(page).toHaveURL(/#\/login/);
    } finally {
      await modContext.close();
    }
  });
});
