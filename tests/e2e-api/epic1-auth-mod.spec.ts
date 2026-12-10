/** Purpose: Verify Epic 1 API-mode registration, recovery, account and Mod Portal flows via Vite proxy to the mock server. */
import { expect, test } from '@playwright/test';
import { readLatestOtp, resetMockAndClock, signInViaUi } from './helpers';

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
