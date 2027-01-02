/** Purpose: Verify local OTP/account lifecycles and bounded Mod actions with real controls and no financial log disclosure. */
import { test, expect, type Page } from '@playwright/test';
import type { LocalAccount } from '../../apps/web/src/app/models/index';
import { login, readIdentities } from './prototype-helpers';

/** Register only after OTP and then recover a password through the same challenge policy. @param context Isolated page. @returns End-to-end account recovery. */
async function registerRecover({ page }: { page: Page }): Promise<void> {
  await page.goto('./#/register');
  await page
    .getByLabel('Email', { exact: true })
    .fill('phase2-review@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('Review!2026');
  await page
    .getByLabel('Nhập lại mật khẩu', { exact: true })
    .fill('Review!2026');
  await page
    .getByRole('button', { name: 'Gửi mã xác minh', exact: true })
    .click();
  await expect(page.getByLabel('Mã xác minh', { exact: true })).toBeVisible();
  expect((await readIdentities(page)).accounts.some(newAccount)).toBe(false);
  await page.getByLabel('Mã xác minh', { exact: true }).fill('000000');
  await page.getByRole('button', { name: 'Xác minh', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(/không đúng/);
  await page.getByLabel('Mã xác minh', { exact: true }).fill('246810');
  await page.getByRole('button', { name: 'Xác minh', exact: true }).click();
  await page
    .getByRole('button', { name: 'Đến đăng nhập', exact: true })
    .click();
  await page
    .getByLabel('Email', { exact: true })
    .fill('phase2-review@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('Review!2026');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('.account-button')).toBeVisible();
  const account = (await readIdentities(page)).accounts.find(newAccount)!;
  expect(account).toMatchObject({ locale: 'vi', currency: 'VND' });
  expect(JSON.stringify(account.password)).not.toContain('Review!2026');
  await page.locator('.account-button').click();
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Đăng xuất', exact: true })
    .click();
  await page.getByRole('link', { name: 'Quên mật khẩu?', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Khôi phục mật khẩu', exact: true }),
  ).toBeVisible();
  await page
    .getByLabel('Email', { exact: true })
    .fill('phase2-review@example.com');
  await page.getByRole('button', { name: /Gửi mã/ }).click();
  await page.getByLabel('Mã xác minh', { exact: true }).fill('246811');
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('Changed!2026');
  await page
    .getByLabel('Nhập lại mật khẩu', { exact: true })
    .fill('Changed!2026');
  await page.getByRole('button', { name: 'Xác minh', exact: true }).click();
  await page.getByRole('button', { name: 'Về đăng nhập', exact: true }).click();
  await page
    .getByLabel('Email', { exact: true })
    .fill('phase2-review@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('Changed!2026');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('.account-button')).toBeVisible();
  /** Identify only the newly registered User. @param item Registry entry. @returns Match flag. */
  function newAccount(item: LocalAccount): boolean {
    return item.email === 'phase2-review@example.com';
  }
}
test(
  'U101 U102 U103 U104 OTP registration and password recovery persist across local sessions',
  registerRecover,
);

test(
  'unknown signed-out hashes show the not-found page',
  /** Covers mistyped recovery and arbitrary client routes. @param fixtures Playwright page fixture. @returns Completion after assertions. */ async ({
    page,
  }) => {
    for (const hash of ['nonexistent', 'recovery']) {
      await page.goto(`./#/${hash}`);
      await expect(
        page.getByRole('heading', { name: 'Không tìm thấy trang' }),
      ).toBeVisible();
    }
  },
);

/** Lock and unlock a User through the Mod reason/preview flow and inspect safe audit metadata. @param context Isolated page. @returns Persistent administrative actions without finance fields. */
async function moderation({ page }: { page: Page }): Promise<void> {
  await page.goto('./#/mod/login');
  await page.getByLabel('Email', { exact: true }).fill('mod@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('PumoMod!2026');
  await page.getByRole('button', { name: /Đăng nhập/ }).click();
  await page.getByLabel('Tìm theo tên hoặc email').fill('review@example.com');
  await page.getByRole('button', { name: 'Xem nhật ký', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(
    /đăng nhập|login|Đăng nhập/,
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Đóng', exact: true })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Khóa tài khoản', exact: true })
    .click();
  await page
    .getByLabel('Lý do', { exact: true })
    .fill('Kiểm tra truy cập bất thường');
  await page.getByRole('button', { name: 'Xem lại', exact: true }).click();
  await page
    .getByRole('button', { name: 'Xác nhận khóa tài khoản', exact: true })
    .click();
  await expect(page.getByText('Đã khóa', { exact: true })).toBeVisible();
  await page
    .getByRole('button', { name: 'Mở khóa tài khoản', exact: true })
    .click();
  await page.getByLabel('Lý do', { exact: true }).fill('Đã kiểm tra');
  await page.getByRole('button', { name: 'Xem lại', exact: true }).click();
  await page
    .getByRole('button', { name: 'Xác nhận mở khóa tài khoản', exact: true })
    .click();
  const saved = await readIdentities(page);
  expect(saved.modActions).toHaveLength(2);
  for (const activity of saved.activity)
    expect(Object.keys(activity).sort()).toEqual([
      'accountId',
      'address',
      'at',
      'category',
      'device',
      'event',
      'id',
    ]);
  await page.goto('./#/mod/actions');
  await page
    .getByRole('button', { name: 'Xem chi tiết', exact: true })
    .last()
    .click();
  await expect(page.getByRole('dialog')).toContainText(
    'Kiểm tra truy cập bất thường',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Đóng', exact: true })
    .first()
    .click();
  await expect(page.locator('main')).not.toContainText('3.955.000');
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
}
test(
  'U107 U108 U109 U111 Mod status actions require reasons and expose only safe audit records',
  moderation,
);

/** Confirm profile/password edits and a reasoned alert decision through role-specific controls. @param context Browser fixture. @returns Persisted profile and resolved alert. */
async function profileAndAlerts({ page }: { page: Page }): Promise<void> {
  await login(page, '/account');
  await page
    .getByRole('button', { name: 'Chỉnh sửa hồ sơ', exact: true })
    .click();
  await page
    .getByLabel('Tên hiển thị', { exact: true })
    .fill('Kim Hữu kiểm thử');
  await page.getByRole('button', { name: 'Lưu hồ sơ', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Kim Hữu kiểm thử', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Đổi mật khẩu', exact: true }).click();
  await page
    .getByLabel('Mật khẩu hiện tại', { exact: true })
    .fill('PumoDemo!2026');
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('Changed!2026');
  await page
    .getByLabel('Nhập lại mật khẩu mới', { exact: true })
    .fill('Changed!2026');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Lưu|Xác nhận|Đổi mật khẩu/ })
    .click();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await page.goto('./#/mod/login');
  await page.getByLabel('Email', { exact: true }).fill('mod@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('PumoMod!2026');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  // The post-login redirect must finish first, or it overrides the next navigation.
  await expect(page.getByLabel('Tìm theo tên hoặc email')).toBeVisible();
  await page.goto('./#/mod/alerts');
  await page
    .getByRole('button', { name: 'Bỏ qua cảnh báo', exact: true })
    .click();
  await page
    .getByLabel('Lý do', { exact: true })
    .fill('Đã đối chiếu hoạt động đăng nhập');
  await page.getByRole('button', { name: 'Xem lại', exact: true }).click();
  await page
    .getByRole('button', { name: 'Xác nhận bỏ qua cảnh báo', exact: true })
    .click();
  await expect(page.getByText('Đã bỏ qua', { exact: false })).toBeVisible();
  expect((await readIdentities(page)).alerts[0]?.status).toBe('dismissed');
}
test(
  'U105 U106 U110 profile, password and alert decisions persist through their confirmation flows',
  profileAndAlerts,
);

/** Refuse/cancel Google without accounts, then link an existing identity without duplication. @param context Browser fixture. @returns One linked existing account and preserved ledger. */
async function googleIdentity({ page }: { page: Page }): Promise<void> {
  await page.goto('./#/login');
  await page
    .getByRole('button', { name: 'Tiếp tục với Google', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Hủy', exact: true })
    .click();
  expect((await readIdentities(page)).accounts).toHaveLength(3);
  await page
    .getByRole('button', { name: 'Tiếp tục với Google', exact: true })
    .click();
  await page
    .getByLabel('Tài khoản Google', { exact: true })
    .fill('kimhuu@example.com');
  await page
    .getByRole('button', { name: 'Xác nhận Google', exact: true })
    .click();
  await expect(page.locator('.account-button')).toBeVisible();
  expect((await readIdentities(page)).accounts).toHaveLength(3);
  expect((await readIdentities(page)).accounts[0]?.google).toBe(true);
  await page.goto('./#/mod/users');
  await expect(
    page.getByRole('heading', { name: 'Không có quyền truy cập', exact: true }),
  ).toBeVisible();
}
test(
  'U102 Google confirmation reuses an existing account and User cannot enter Mod',
  googleIdentity,
);

test(
  'Google account sets a password with its own locked email and is sent back to login',
  /** Verify signed-in recovery uses the account email, then ends the session without looping. @param context Isolated browser fixture. @returns Verified OTP password setup. */ async ({
    page,
  }) => {
    await page.goto('./#/account');
    await page
      .getByRole('button', { name: 'Tiếp tục với Google', exact: true })
      .click();
    await page
      .getByLabel('Tài khoản Google', { exact: true })
      .fill('newgoogle@example.com');
    await page
      .getByRole('button', { name: 'Xác nhận Google', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Đặt mật khẩu qua OTP', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Khôi phục mật khẩu', exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel('Mã xác minh', { exact: true })).toBeVisible();
    await page.getByLabel('Mã xác minh', { exact: true }).fill('246810');
    await page.getByLabel('Mật khẩu mới', { exact: true }).fill('Changed!2026');
    await page
      .getByLabel('Nhập lại mật khẩu', { exact: true })
      .fill('Changed!2026');
    await page.getByRole('button', { name: 'Xác minh', exact: true }).click();
    await expect(page).toHaveURL(/#\/login/);
    await expect(page.getByRole('status')).toContainText(
      'Đã đặt mật khẩu, vui lòng đăng nhập lại.',
    );
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/#\/login/);
    await page
      .getByLabel('Email', { exact: true })
      .fill('newgoogle@example.com');
    await page.getByLabel('Mật khẩu', { exact: true }).fill('Changed!2026');
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    // Wait for post-login redirect to finish before navigating to #/account.
    await expect(page).toHaveURL(/#\/overview/);
    await page.goto('./#/account');
    await expect(
      page.getByRole('button', { name: 'Đổi mật khẩu', exact: true }),
    ).toBeVisible();
  },
);

for (const method of ['password', 'linked', 'google'] as const) {
  test(
    `Account security reflects ${method} sign-in credentials after reload`,
    /** Verify credential metadata through real sign-in controls without rendering private verifier fields. @param context Isolated browser fixture. @returns Verified security information and available password action. */ async ({
      page,
    }) => {
      if (method === 'password') await login(page, '/account');
      else {
        await page.goto('./#/account');
        await page
          .getByRole('button', { name: 'Tiếp tục với Google', exact: true })
          .click();
        await page
          .getByLabel('Tài khoản Google', { exact: true })
          .fill(
            method === 'linked'
              ? 'kimhuu@example.com'
              : 'newgoogle@example.com',
          );
        await page
          .getByRole('button', { name: 'Xác nhận Google', exact: true })
          .click();
      }
      await expect(
        page.getByRole('heading', { name: 'Tài khoản', exact: true }),
      ).toBeVisible();
      await page.reload();
      await expect(
        page
          .getByText('Phương thức đăng nhập', { exact: true })
          .locator('..')
          .locator('dd'),
      ).toHaveText(
        method === 'password'
          ? 'Email/mật khẩu'
          : method === 'linked'
            ? 'Email/mật khẩu và Google'
            : 'Google',
      );
      await expect(
        page
          .getByText('Trạng thái mật khẩu', { exact: true })
          .locator('..')
          .locator('dd'),
      ).toHaveText(method === 'google' ? 'Chưa thiết lập' : 'Đã thiết lập');
      await expect(
        page.getByText('Ngôn ngữ', { exact: true }).locator('..').locator('dd'),
      ).toHaveText('Tiếng Việt');
      await expect(
        page.getByText('Tiền tệ', { exact: true }).locator('..').locator('dd'),
      ).toHaveText('VND');
      await expect(
        page.getByRole('button', {
          name: method === 'google' ? 'Đặt mật khẩu qua OTP' : 'Đổi mật khẩu',
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByRole('main')).not.toContainText(
        /verifier|salt|token/i,
      );
    },
  );
}

test(
  'closing the password modal clears its validation error from the account page',
  /** Verify a mismatch error does not outlive the dismissed modal. @param context Browser fixture. @returns Completion. */ async ({
    page,
  }) => {
    await login(page, '/account');
    await page
      .getByRole('button', { name: 'Đổi mật khẩu', exact: true })
      .click();
    const dialog = page.getByRole('dialog');
    await dialog
      .getByLabel('Mật khẩu hiện tại', { exact: true })
      .fill('PumoDemo!2026');
    await dialog
      .getByLabel('Mật khẩu mới', { exact: true })
      .fill('Changed!2026');
    await dialog
      .getByLabel('Nhập lại mật khẩu mới', { exact: true })
      .fill('Different!2026');
    await dialog
      .getByRole('button', { name: /Lưu|Xác nhận|Đổi mật khẩu/ })
      .click();
    await expect(dialog.getByRole('alert')).toContainText(
      'Mật khẩu xác nhận không khớp.',
    );
    await dialog
      .getByRole('button', { name: 'Đóng', exact: true })
      .first()
      .click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('alert')).toHaveCount(0);
  },
);
