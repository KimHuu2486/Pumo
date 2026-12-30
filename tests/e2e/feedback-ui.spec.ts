/** Purpose: Regress the reviewed wallet appearance, single Pumi review action and shared logout confirmation. */
import { test, expect, type Page } from '@playwright/test';
import {
  cardByHeading,
  chooseCardAction,
  confirmPreview,
  login,
  readOwnerLedger,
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
      await expect(dialog.getByRole('radio')).toHaveCount(0);
      await expect(
        dialog.getByRole('button', { name: 'Phiên hiện tại', exact: true }),
      ).toBeVisible();
      await expect(
        dialog.getByRole('button', { name: 'Mọi phiên cục bộ', exact: true }),
      ).toBeVisible();
      const accountCopy = await dialog.innerText();
      await dialog.getByRole('button', { name: 'Hủy', exact: true }).click();
      await page.locator('.account-button').click();
      await page
        .locator('.account-popover')
        .getByRole('button', { name: 'Đăng xuất', exact: true })
        .click();
      await expect(dialog).toHaveText(accountCopy, { useInnerText: true });
      await dialog
        .getByRole('button', {
          name: scope === 'all' ? 'Mọi phiên cục bộ' : 'Phiên hiện tại',
          exact: true,
        })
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

/** Pausing retains a visible status across reload and resuming restores the active appearance without changing money. @param context Isolated browser page. @returns Confirmed purpose lifecycle. */
async function pausedWallet({ page }: { page: Page }): Promise<void> {
  await login(page, '/wallets/purposes');
  const before = await readOwnerLedger(page);
  const wallet = cardByHeading(page, 'Ăn uống');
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
  await expect(wallet.locator('.phase2-badge')).toHaveText('Tạm ngưng');
  const pausedBackground = await wallet.evaluate(
    /** Inspect the paused surface. @param element Wallet card. @returns Computed color. */ (
      element,
    ) => getComputedStyle(element).backgroundColor,
  );
  expect(pausedBackground).not.toBe(activeBackground);
  await chooseCardAction(wallet, 'Tùy chọn mục đích Ăn uống', 'Kích hoạt lại');
  await confirmPreview(page);
  await expect(wallet.locator('.phase2-badge')).toHaveText('Đang dùng');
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
  await dialog
    .getByRole('button', { name: 'Phiên hiện tại', exact: true })
    .click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Tài khoản', exact: true }),
  ).toBeVisible();
  expect(await serializedLedger(page)).toBe(before);
  await dialog
    .getByRole('button', { name: 'Phiên hiện tại', exact: true })
    .click();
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
    /** Verify live color/icon preview, cancellation and the confirmed appearance on the same wallet. @param context Isolated browser fixture. @returns Matched preview and saved surface, with no monetary change. */ async ({
      page,
    }) => {
      const isSource = walletName === 'Tiền mặt';
      await login(page, isSource ? '/wallets/sources' : '/wallets/purposes');
      const before = await serializedLedger(page);
      const wallet = page.locator('.phase2-grid > article').filter({
        has: page.getByRole('heading', { name: walletName, exact: true }),
      });
      await wallet
        .getByRole('button', { name: 'Đổi biểu tượng & màu sắc', exact: true })
        .click();
      const preview = page.getByRole('article', {
        name: `Xem trước ví ${walletName}`,
        exact: true,
      });
      await expect(preview).toBeVisible();
      const initial = await preview.evaluate(appearance);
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
      await wallet
        .getByRole('button', { name: 'Đổi biểu tượng & màu sắc', exact: true })
        .click();
      expect(await preview.evaluate(appearance)).toEqual(initial);
      await page.getByLabel('Màu nhận diện', { exact: true }).fill('#c02030');
      await page.getByLabel('Biểu tượng', { exact: true }).selectOption('bank');
      await page
        .getByRole('button', { name: 'Xem trước thay đổi', exact: true })
        .click();
      await confirmPreview(page);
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
