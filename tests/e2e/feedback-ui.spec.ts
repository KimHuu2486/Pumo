/** Purpose: Regress the reviewed wallet appearance, single Pumi review action and shared logout confirmation. */
import { test, expect, type Page } from '@playwright/test';
import {
  cardByHeading,
  openWallet,
  chooseCardAction,
  confirmPreview,
  login,
  readOwnerLedger,
  pinDemoClock,
  fillExpense,
  saveExpense,
} from './prototype-helpers';

/** Serialize the owner ledger for preservation assertions. @param page Isolated browser page. @returns Serialized owner ledger. */
async function serializedLedger(page: Page): Promise<string> {
  return JSON.stringify(await readOwnerLedger(page));
}

/** Review remains editable, balance previews stay separate and cancellation never writes money. @param context Isolated page. @returns Completed draft review. */
async function pumiReview({ page }: { page: Page }): Promise<void> {
  await login(page, '/pumi');
  const before = await serializedLedger(page);
  await page
    .getByLabel('Yêu cầu của bạn')
    .fill('Hôm nay chi 50.000 tiền mặt ăn trưa');
  await page.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Sửa nháp', exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true })
    .click();
  await page.getByLabel('Số tiền', { exact: true }).fill('60000');
  const preview = page.getByRole('dialog').locator('.expense-preview').first();
  const current = preview.getByText('Số dư hiện tại', { exact: true });
  const expected = preview.getByText('Số dư dự kiến', { exact: true });
  await expect(preview).toContainText('920.000');
  await expect(preview).toContainText('860.000');
  const a = (await current.locator('..').boundingBox())!;
  const b = (await expected.locator('..').boundingBox())!;
  expect(a.y + a.height <= b.y || a.x + a.width < b.x).toBe(true);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Hủy', exact: true })
    .click();
  await page.getByRole('button', { name: 'Hủy nháp', exact: true }).click();
  await expect(page.getByText('Đã hủy', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true }),
  ).toHaveCount(0);
  const after = JSON.parse(await serializedLedger(page));
  expect(after.transactions).toEqual(JSON.parse(before).transactions);
}
test(
  'Pumi has one editable review entry and separated live balance groups',
  pumiReview,
);

for (const scope of ['current', 'all'] as const) {
  test(
    `Account and avatar share logout controls and ${scope} preserves money`,
    /** Open both entry points and verify scope reaches the existing session command. @param context Isolated browser page. @returns Preserved ledger and expected session revocation. */ async ({
      page,
    }) => {
      await login(page, '/account');
      const before = await serializedLedger(page);
      await page
        .getByRole('button', { name: 'Đăng xuất', exact: true })
        .click();
      const dialog = page.getByRole('dialog');
      await expect(
        dialog.getByRole('checkbox', { name: 'Đăng xuất mọi phiên cục bộ' }),
      ).not.toBeChecked();
      await expect(dialog.locator('.dialog-actions button')).toHaveCount(2);
      const accountCopy = await dialog.innerText();
      await dialog.getByRole('button', { name: 'Hủy', exact: true }).click();
      await page.locator('.account-button').click();
      await page
        .locator('.account-popover')
        .getByRole('button', { name: 'Đăng xuất', exact: true })
        .click();
      await expect(dialog).toHaveText(accountCopy, { useInnerText: true });
      if (scope === 'all') await dialog.getByRole('checkbox').check();
      await dialog
        .getByRole('button', { name: 'Đăng xuất', exact: true })
        .click();
      await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
      expect(await serializedLedger(page)).toBe(before);
      const identity = await page.evaluate(
        /** Read account metadata after logout without touching finance. @returns Session generation and remaining sessions. */ () => {
          const identities = JSON.parse(
            localStorage.getItem('pumo.prototype.state.v2')!,
          ).identities;
          return {
            generation: identities.accounts.find(
              /** Select demo identity. @param account Identity row. @returns Match. */ (account: {
                id: string;
              }) => account.id === 'demo-kim-huu',
            ).sessionGeneration,
            sessions: identities.sessions.filter(
              /** Select demo sessions. @param session Session row. @returns Match. */ (session: {
                accountId: string;
              }) => session.accountId === 'demo-kim-huu',
            ).length,
          };
        },
      );
      expect(identity.sessions).toBe(0);
      expect(identity.generation).toBe(scope === 'all' ? 1 : 0);
    },
  );
}

/** Keep the title, scrolling navigation and transfer target usable on narrow screens.
 * @param context Browser page.
 * @returns Verified controls and preselected destination.
 */
async function sourceControls({ page }: { page: Page }): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 });
  await login(page, '/wallets/sources');
  const tabs = page.locator('[data-page-tabs]');
  await expect(tabs.getByRole('link')).toHaveCount(3);
  expect(
    await tabs.evaluate(
      /** Check that the compact tabs fit without clipping. @param bar Wallet navigation. @returns Whether the row fits vertically. */
      (bar) => bar.scrollWidth <= bar.clientWidth && bar.clientHeight <= 48,
    ),
  ).toBe(true);
  await expect(
    page.getByRole('button', { name: '+ Tạo ví nguồn', exact: true }),
  ).toBeVisible();
  const actions = page.locator('.wallet-total-actions');
  await expect(
    actions.getByRole('button', { name: 'Liên kết ngân hàng' }),
  ).toBeVisible();
  await expect(
    actions.getByRole('button', { name: 'Chuyển giữa ví' }),
  ).toBeVisible();
  await tabs.getByRole('button', { name: 'Thêm mục' }).click();
  await tabs.getByRole('link', { name: /Lưu trữ/ }).click();
  await expect(tabs.locator('.active')).toBeInViewport();
  await tabs.getByRole('link', { name: 'Ví nguồn' }).click();
  await (
    await openWallet(page, 'Ví dự phòng')
  )
    .getByRole('button', { name: 'Chuyển tiền vào' })
    .click();
  await expect(page.getByLabel('Ví nhận', { exact: true })).toHaveValue(
    'source-reserve',
  );
  await expect(page.getByLabel('Ví chuyển', { exact: true })).not.toHaveValue(
    'source-reserve',
  );
}
test('mobile source controls and transfer destination', sourceControls);

/** Verify the two summary scopes, income, funded and overspent envelopes. @param context Isolated page. @returns Verified wallet totals. */
async function walletFigures({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/wallets/sources');
  const hero = page.locator('.wallet-summary .money-hero');
  await expect(hero).toContainText('Tổng tài sản ví nguồn');
  await expect(hero).toContainText('3.955.000');
  await page.goto('./#/wallets/purposes');
  await expect(hero).toContainText('Ngân sách còn lại');
  await expect(hero).toContainText('1.555.000');
  const food = cardByHeading(page, 'Ăn uống');
  const toggle = food.getByRole('button', { name: 'Chi tiết ví Ăn uống' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toContainText('440.000');
  await expect(food.getByRole('meter')).toHaveCount(0);
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(food.getByRole('meter')).toHaveAttribute('aria-valuenow', '63');
  await toggle.click();
  await expect(food.getByRole('meter')).toHaveCount(0);
  const group = page.getByRole('button', { name: /Đang sử dụng.*Thu gọn/ });
  await group.click();
  await expect(toggle).not.toBeVisible();
  await page.getByRole('button', { name: /Đang sử dụng.*Mở rộng/ }).click();
  const income = await openWallet(page, 'Thu nhập khác');
  await expect(income).toContainText('2.450.000');
  await expect(income).toContainText('3 khoản thu kỳ này');
  await expect(income).toContainText('10/11/2026');
  await expect(
    income.getByRole('img', { name: /Thu nhập lũy kế/ }),
  ).toBeVisible();
  await expect(income.getByRole('meter')).toHaveCount(0);
  await fillExpense(page, '500000');
  await saveExpense(page);
  await page.goto('./#/wallets/purposes');
  await expect(food).toContainText('Vượt ngân sách');
  await expect(food.locator('.wallet-card-balance')).toContainText('60.000');
  await openWallet(page, 'Ăn uống');
  await expect(food.getByRole('meter')).toHaveAttribute('aria-valuenow', '100');
  await expect(page.locator('.wallet-excess')).toContainText('60.000');
  await expect(hero).toContainText('1.115.000');
}
test(
  'wallet totals distinguish source assets and each purpose budget',
  walletFigures,
);

/** Pausing retains a visible status across reload and resuming restores the active appearance without changing money. @param context Isolated browser page. @returns Confirmed purpose lifecycle. */
async function pausedWallet({ page }: { page: Page }): Promise<void> {
  await login(page, '/wallets/purposes');
  const before = await readOwnerLedger(page);
  const wallet = await openWallet(page, 'Ăn uống');
  const activeBackground = await wallet.evaluate(
    /** Inspect visible surface rather than stored styling metadata. @param element Wallet card. @returns Computed color. */ (
      element,
    ) => getComputedStyle(element).backgroundColor,
  );
  await chooseCardAction(
    wallet,
    'Tùy chọn mục đích Ăn uống',
    'Tạm ngưng sử dụng',
  );
  await confirmPreview(page);
  await page.reload();
  await expect(wallet.locator('.wallet-row-toggle')).toContainText('Tạm ngưng');
  await openWallet(page, 'Ăn uống');
  const pausedBackground = await wallet.evaluate(
    /** Inspect the paused surface. @param element Wallet card. @returns Computed color. */ (
      element,
    ) => getComputedStyle(element).backgroundColor,
  );
  expect(pausedBackground).not.toBe(activeBackground);
  await expect(wallet.getByRole('meter')).toHaveCount(0);
  await expect(
    wallet.getByRole('link', { name: 'Xem giao dịch' }),
  ).toBeVisible();
  await wallet.getByRole('button', { name: 'Kích hoạt lại Ăn uống' }).click();
  await confirmPreview(page);
  await expect(wallet.locator('.wallet-row-toggle')).not.toContainText(
    'Tạm ngưng',
  );
  const after = await readOwnerLedger(page);
  expect(after.transactions).toEqual(before.transactions);
  expect(
    after.purposes.find(
      /** Select food purpose. @param purpose Purpose row. @returns Match. */ (
        purpose,
      ) => purpose.id === 'purpose-food',
    )?.active,
  ).toBe(true);
}
test(
  'paused wallets have a distinct surface and persistent explicit status',
  pausedWallet,
);

/** Preserve the authenticated session and money when logout storage fails; retry the same visible scope successfully. @param context Isolated page. @returns No partial logout or ledger change. */
async function logoutFailure({ page }: { page: Page }): Promise<void> {
  await login(page, '/account');
  const before = await serializedLedger(page);
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await page.evaluate(
    /** Reject only the next envelope write. @returns Nothing. */ () => {
      const original = Storage.prototype.setItem;
      let failed = false;
      Storage.prototype.setItem = rejectOnce;
      /** Reject a single identity update before allowing retry. @param this Browser storage. @param key Persisted key. @param value Serialized candidate. @returns Nothing. */
      function rejectOnce(this: Storage, key: string, value: string): void {
        if (key === 'pumo.prototype.state.v2' && !failed) {
          failed = true;
          throw new DOMException(
            'Simulated save failure',
            'QuotaExceededError',
          );
        }
        original.call(this, key, value);
      }
    },
  );
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Tài khoản', exact: true }),
  ).toBeVisible();
  expect(await serializedLedger(page)).toBe(before);
  await dialog.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  expect(await serializedLedger(page)).toBe(before);
}
test(
  'shared account logout survives a failed save and retries without deleting finance',
  logoutFailure,
);

for (const walletName of ['Tiền mặt', 'Ăn uống']) {
  test(
    `customization preview matches the saved ${walletName} surface and cancel preserves it`,
    /** Verify live color/icon preview, cancellation and the saved appearance on the same wallet. @param context Isolated browser fixture. @returns Matched preview and saved surface, with no monetary change. */ async ({
      page,
    }) => {
      const isSource = walletName === 'Tiền mặt';
      await login(page, isSource ? '/wallets/sources' : '/wallets/purposes');
      const before = await serializedLedger(page);
      const wallet = await openWallet(page, walletName);
      await chooseCardAction(
        wallet,
        isSource ? 'Tùy chọn ví Tiền mặt' : 'Tùy chọn mục đích Ăn uống',
        'Đổi biểu tượng & màu sắc',
      );
      const preview = page.getByRole('article', {
        name: `Xem trước ví ${walletName}`,
        exact: true,
      });
      await expect(preview).toBeVisible();
      const initial = await preview.evaluate(appearance);
      await expect(
        page.getByRole('button', { name: 'Lưu giao diện' }),
      ).toBeDisabled();
      await page.getByLabel('Màu nhận diện', { exact: true }).fill('#c02030');
      await page.getByLabel('Biểu tượng', { exact: true }).selectOption('bank');
      const changed = await preview.evaluate(appearance);
      expect(changed.background).not.toBe(initial.background);
      expect(changed.icon).not.toBe(initial.icon);
      expect(await serializedLedger(page)).toBe(before);
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Hủy', exact: true })
        .click();
      expect(await serializedLedger(page)).toBe(before);
      await chooseCardAction(
        wallet,
        isSource ? 'Tùy chọn ví Tiền mặt' : 'Tùy chọn mục đích Ăn uống',
        'Đổi biểu tượng & màu sắc',
      );
      expect(await preview.evaluate(appearance)).toEqual(initial);
      await page.getByLabel('Màu nhận diện', { exact: true }).fill('#c02030');
      await page.getByLabel('Biểu tượng', { exact: true }).selectOption('bank');
      await page
        .getByRole('button', { name: 'Lưu giao diện', exact: true })
        .click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.reload();
      expect(await wallet.evaluate(appearance)).toEqual(changed);
      const after = JSON.parse(await serializedLedger(page));
      expect(after.transactions).toEqual(JSON.parse(before).transactions);
      expect(after.allocations).toEqual(JSON.parse(before).allocations);
      /** Read visible wallet styling and icon content to compare preview with the real card. @param element Wallet card. @returns Surface, text, border and icon appearance. */
      function appearance(element: Element): {
        background: string;
        color: string;
        border: string;
        icon: string | null;
      } {
        const style = getComputedStyle(element);
        const iconElement = element.querySelector('.wallet-icon-pill img.icon');
        return {
          background: style.backgroundColor,
          color: style.color,
          border: style.borderTopColor,
          icon:
            iconElement?.getAttribute('src') ??
            element.querySelector('.wallet-icon-pill svg')?.innerHTML ??
            null,
        };
      }
    },
  );
}

test(
  'a corrected login submits on the first attempt at 320px',
  /** Reproduce the blur-induced button displacement on a short screen. @param context Browser page. @returns Completed login. */ async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('./#/login');
    const submit = page.getByRole('button', { name: 'Đăng nhập', exact: true });
    await submit.click();
    await expect(page.locator('#password-error')).toBeVisible();
    await page.getByLabel('Email', { exact: true }).fill('kimhuu@example.com');
    await page.getByLabel('Mật khẩu', { exact: true }).fill('PumoDemo!2026');
    await expect(page.locator('#password-error')).toHaveCount(0);
    await submit.click();
    await expect(page.locator('.account-button')).toBeVisible();
  },
);

test(
  'a new goal validates inline and preserves the draft on accidental close',
  /** Check palette, error association and dismiss behavior. @param context Browser page. @returns Completed draft interaction. */ async ({
    page,
  }) => {
    await login(page, '/goals');
    await page
      .getByRole('button', { name: '+ Tạo mục tiêu', exact: true })
      .click();
    const form = page.getByRole('dialog', { name: 'Tạo mục tiêu mới' });
    await expect(form.getByText('Nhập số tiền nguyên hợp lệ')).toHaveCount(0);
    await expect(form.locator('.field-error')).toHaveCount(0);
    await form.getByLabel('Tên mục tiêu').fill('Quỹ học phí');
    await form
      .getByRole('button', { name: 'Tạo mục tiêu', exact: true })
      .click();
    await expect(form.getByLabel('Số tiền mục tiêu')).toBeFocused();
    await expect(form.locator('#plan-amount-error')).toBeVisible();
    await form.getByLabel('Số tiền mục tiêu').fill('250000');
    await expect(form.locator('.field-error')).toHaveCount(0);
    await form.getByRole('button', { name: 'Tím' }).click();
    await expect(form.getByRole('button', { name: 'Tím' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.keyboard.press('Escape');
    const confirm = page.getByRole('dialog', { name: 'Bỏ thay đổi?' });
    await confirm.getByRole('button', { name: 'Tiếp tục nhập' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(form.getByLabel('Số tiền mục tiêu')).toHaveValue('250000');
    await form.getByRole('button', { name: 'Đóng' }).click();
    await confirm.getByRole('button', { name: 'Bỏ thay đổi' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  },
);
