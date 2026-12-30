/** Purpose: Check retained conversational turns and explicit transaction confirmation. */
import { test, expect } from '@playwright/test';
import { login, readOwnerLedger } from './prototype-helpers';

/** Fail exactly one finance-envelope write without affecting unrelated storage. @returns Nothing. */
function installFailure(): void {
  const original = Storage.prototype.setItem;
  let rejected = false;
  Storage.prototype.setItem = reject;
  /** Reject one write and allow retry. @param this Storage receiver. @param key Storage key. @param value Serialized envelope. @returns Nothing. */
  function reject(this: Storage, key: string, value: string): void {
    if (key === 'pumo.prototype.state.v2' && !rejected) {
      rejected = true;
      throw new DOMException(
        'Simulated storage write failure',
        'QuotaExceededError',
      );
    }
    original.call(this, key, value);
  }
}

test(
  'Pumi keeps multiple turns within the signed-in session',
  /** Verify retained turns survive route changes within the same session. @param context Browser fixture. @returns Completion. */ async ({
    page,
  }) => {
    await login(page, '/pumi');
    await page.getByLabel('Yêu cầu của bạn').fill('Ví Tiền mặt còn bao nhiêu?');
    await page
      .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
      .click();
    await expect(page.locator('.pumi-message--assistant')).toHaveCount(1);
    await page
      .getByLabel('Yêu cầu của bạn')
      .fill('Tổng thu chi từ 01/11 đến 11/11?');
    await page
      .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
      .click();
    await expect(page.locator('.pumi-message--assistant')).toHaveCount(2);
    await page.evaluate(
      /** Navigate within the same application. @returns Nothing. */ () => {
        location.hash = '/overview';
      },
    );
    await expect(
      page.getByRole('heading', { name: 'Tổng quan', exact: true }),
    ).toBeVisible();
    await page.evaluate(
      /** Return to the conversation. @returns Nothing. */ () => {
        location.hash = '/pumi';
      },
    );
    await expect(page.locator('.pumi-message--assistant')).toHaveCount(2);
  },
);

test(
  'Pumi draft cards require review and terminal actions cannot repeat',
  /** Verify cancel and save are terminal and conversation stays out of persisted finance. @param context Browser fixture. @returns Completion. */ async ({
    page,
  }) => {
    await login(page, '/pumi');
    await page
      .getByLabel('Yêu cầu của bạn')
      .fill('Hôm nay chi 50.000 tiền mặt ăn trưa');
    await page
      .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Hủy nháp', exact: true }).click();
    await expect(page.getByText('Đã hủy', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true }),
    ).toHaveCount(0);
    await page
      .getByLabel('Yêu cầu của bạn')
      .fill('Hôm nay chi 50.000 tiền mặt ăn trưa');
    await page
      .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true })
      .last()
      .click();
    await page
      .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
      .click();
    await expect(
      page.getByText('Đã ghi giao dịch', { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true })
        .last(),
    ).toBeDisabled();
    const state = await readOwnerLedger(page);
    expect(state.transactions).toHaveLength(25);
    expect(state.pumiUsage).toHaveLength(2);
    expect(state).not.toHaveProperty('turns');
    expect(JSON.stringify(state)).not.toContain('blob:');
    await page.reload();
    await expect(page.locator('.pumi-message--assistant')).toHaveCount(0);
  },
);

test(
  'Pumi retries failed usage and finance writes without duplicate receipts',
  /** Keep failed request retries at one accepted quota receipt and failed saves at one transaction. @param context Browser fixture. @returns Completion. */ async ({
    page,
  }) => {
    await login(page, '/pumi');
    await page.evaluate(installFailure);
    await page
      .getByLabel('Yêu cầu của bạn')
      .fill('Hôm nay chi 50.000 tiền mặt ăn trưa');
    await page
      .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Thử lại yêu cầu', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Thử lại yêu cầu', exact: true })
      .click();
    await expect(page.locator('.pumi-message--user')).toHaveCount(1);
    await page
      .getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true })
      .click();
    await page.evaluate(installFailure);
    await page
      .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
      .click();
    await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
    await page
      .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const state = await readOwnerLedger(page);
    expect(state.pumiUsage).toHaveLength(1);
    expect(state.transactions).toHaveLength(25);
  },
);

test(
  'Pumi clears the first user conversation on logout and account switch',
  /** Isolate RAM conversations when the authenticated account changes. @param context Browser fixture. @returns Completion. */ async ({
    page,
  }) => {
    await login(page, '/pumi');
    await page.getByLabel('Yêu cầu của bạn').fill('Ví Tiền mặt còn bao nhiêu?');
    await page
      .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
      .click();
    await expect(page.locator('.pumi-message--assistant')).toContainText(
      '920.000',
    );
    await page.locator('.account-button').click();
    await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Đăng xuất', exact: true })
      .click();
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    await expect(page.locator('.pumi-message')).toHaveCount(0);
    await page.getByLabel('Email', { exact: true }).fill('review@example.com');
    await page.getByLabel('Mật khẩu', { exact: true }).fill('PumoReview!2026');
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await expect(page.locator('.account-button')).toBeVisible();
    await page.evaluate(
      /** Navigate without reloading the session. @returns Nothing. */ () => {
        location.hash = '/pumi';
      },
    );
    await expect(page.locator('.pumi-empty')).toBeVisible();
    await expect(page.locator('.pumi-message')).toHaveCount(0);
    await expect(page.getByRole('main')).not.toContainText('920.000');
    await page.getByLabel('Yêu cầu của bạn').fill('Ví Tiền mặt còn bao nhiêu?');
    await page
      .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
      .click();
    await expect(page.locator('.pumi-message--assistant')).toHaveCount(1);
    await expect(page.locator('.pumi-message--assistant')).not.toContainText(
      '920.000',
    );
  },
);

test(
  'Pumi retains two independent comparisons with unique input labels',
  /** Retain independently edited comparisons and unique label targets across route changes. @param context Browser fixture. @returns Completion. */ async ({
    page,
  }) => {
    await login(page, '/pumi');
    for (let index = 0; index < 2; index++) {
      await page
        .getByLabel('Yêu cầu của bạn')
        .fill('So sánh chi 01–05/11 và 06–11/11');
      await page
        .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
        .click();
      await expect(page.locator('.pumi-message--assistant')).toHaveCount(
        index + 1,
      );
    }
    const first = page.locator('.pumi-message--assistant').first();
    const second = page.locator('.pumi-message--assistant').last();
    await first.getByLabel('Kỳ đầu từ', { exact: true }).fill('2026-11-02');
    await first.getByRole('button', { name: 'So sánh', exact: true }).click();
    await second.getByLabel('Kỳ đầu từ', { exact: true }).fill('2026-11-03');
    await second.getByRole('button', { name: 'So sánh', exact: true }).click();
    const firstResult = await first.innerText();
    const secondResult = await second.innerText();
    const ids = await page
      .locator('.pumi-thread input, .pumi-thread select')
      .evaluateAll(
        /** Inspect accessible targets for retained turns. @param nodes Form controls. @returns Control IDs. */ (
          nodes,
        ) =>
          nodes.map(
            /** Read one control identity. @param node Control. @returns DOM identity. */ (
              node,
            ) => node.id,
          ),
      );
    expect(new Set(ids).size).toBe(ids.length);
    await page.evaluate(
      /** Leave the conversation route. @returns Nothing. */ () => {
        location.hash = '/overview';
      },
    );
    await expect(
      page.getByRole('heading', { name: 'Tổng quan', exact: true }),
    ).toBeVisible();
    await page.evaluate(
      /** Return without reloading RAM state. @returns Nothing. */ () => {
        location.hash = '/pumi';
      },
    );
    await expect(first.getByLabel('Kỳ đầu từ', { exact: true })).toHaveValue(
      '2026-11-02',
    );
    await expect(second.getByLabel('Kỳ đầu từ', { exact: true })).toHaveValue(
      '2026-11-03',
    );
    await expect(first).toHaveText(firstResult, { useInnerText: true });
    await expect(second).toHaveText(secondResult, { useInnerText: true });
  },
);
