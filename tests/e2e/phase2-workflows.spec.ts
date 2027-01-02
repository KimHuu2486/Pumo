/** Purpose: Verify representative phase 2 business workflows through real controls and the shared persisted ledger. */
import { test, expect, type Page } from '@playwright/test';
import type {
  LedgerState,
  Notification,
  Occurrence,
} from '../../apps/web/src/app/models/index';
import {
  cardByHeading,
  chooseCardAction,
  failNextSave,
  login,
  pinDemoClock,
  readOwnerLedger,
} from './prototype-helpers';

/** Preserve manual quota and money across income and transfer through shared ledger views. @param context Isolated browser page. @returns Observed financial state. */
async function transactions({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/wallets/transactions');
  await page.getByRole('button', { name: /Ghi giao dịch/ }).click();
  await page.getByRole('tab', { name: 'Thu', exact: true }).click();
  await page.getByLabel('Số tiền', { exact: true }).fill('300000');
  await page.evaluate(failNextSave);
  await page
    .getByRole('button', { name: 'Lưu khoản thu', exact: true })
    .click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Số tiền', { exact: true })).toHaveValue(
    /300[., ]?000/,
  );
  await page
    .getByRole('button', { name: 'Lưu khoản thu', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await readOwnerLedger(page)).manualUsage['2026-11-11']).toBe(1);
  await page.goto('./#/wallets/sources');
  await page
    .getByRole('button', { name: 'Chuyển giữa ví', exact: true })
    .click();
  await page.getByLabel('Số tiền chuyển', { exact: true }).fill('100000');
  await expect(page.locator('.transfer-result dd')).toHaveCount(2);
  await page
    .getByRole('button', { name: 'Lưu khoản chuyển', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = await readOwnerLedger(page);
  expect(saved.manualUsage['2026-11-11']).toBe(2);
  expect(saved.transactions).toHaveLength(27);
  await page.goto('./#/reports');
  await expect(page.locator('.report-summary')).toContainText('2.750.000');
  await expect(page.locator('.report-summary')).toContainText('1.945.000');
  await page.reload();
  expect(await readOwnerLedger(page)).toEqual(saved);
}
test(
  'U207 U208 U212 U309 manual income and transfer update one shared ledger',
  transactions,
);

/** Reconstructs a manual wallet's saved balance from its opening balance and ledger rows. @param ledger Saved ledger. @param walletId Source wallet ID. @returns Balance in VND. */
function manualBalance(ledger: LedgerState, walletId: string): number {
  const wallet = ledger.sources.find(
    /** Matches either selected source wallet. @param source Source wallet. @returns Whether it is the selected wallet. */
    (source) => source.id === walletId,
  )!;
  let balance = wallet.openingBalance;
  for (const entry of ledger.transactions) {
    if (entry.sourceId === walletId)
      balance += entry.type === 'income' ? entry.amount : -entry.amount;
  }
  return balance;
}

/** Deletes a manual transfer through history and verifies both wallets regain their previous balances. @param context Isolated browser page. @returns Completion after verification. */
async function deleteManualTransfer({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/wallets/transactions');
  const before = await readOwnerLedger(page);
  await page.goto('./#/wallets/sources');
  await page
    .getByRole('button', { name: 'Chuyển giữa ví', exact: true })
    .click();
  const from = await page.getByLabel('Ví chuyển', { exact: true }).inputValue();
  const to = await page.getByLabel('Ví nhận', { exact: true }).inputValue();
  await page.getByLabel('Số tiền chuyển', { exact: true }).fill('100000');
  await page.getByLabel('Ghi chú', { exact: true }).fill('Chuyển thử để xóa');
  await expect(page.locator('.transfer-result dd')).toHaveCount(2);
  await page
    .getByRole('button', { name: 'Lưu khoản chuyển', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto('./#/wallets/transactions');
  const rows = page.getByRole('button', {
    name: /^Chi tiết Chuyển thử để xóa/,
  });
  await expect(rows).toHaveCount(2);
  await rows.first().click();
  await page
    .getByRole('button', { name: 'Xóa khoản chuyển', exact: true })
    .click();
  const confirmation = page.getByRole('dialog', {
    name: 'Xác nhận xóa khoản chuyển',
  });
  await expect(confirmation.locator('.impact-delta-row')).toHaveCount(2);
  await confirmation
    .getByRole('button', { name: 'Xóa cả hai giao dịch' })
    .click();
  await expect(rows).toHaveCount(0);
  const after = await readOwnerLedger(page);
  for (const walletId of [from, to]) {
    expect(manualBalance(after, walletId)).toBe(
      manualBalance(before, walletId),
    );
  }
}
test(
  'F2 deletes a manual transfer and restores both wallet balances',
  deleteManualTransfer,
);

/** Open and fund a goal, then complete it without changing source money. @param context Browser fixture. @returns Saved goal lifecycle and allocation effects. */
async function goals({ page }: { page: Page }): Promise<void> {
  await login(page, '/goals');
  await expect(
    page.getByRole('progressbar', {
      name: 'Tiến độ Quỹ dự phòng',
      exact: true,
    }),
  ).toHaveAttribute('aria-valuenow', '50');
  await expect(
    page
      .getByRole('progressbar', { name: 'Tiến độ Quỹ dự phòng', exact: true })
      .locator('.progress-ring-fg'),
  ).toHaveCSS('stroke', 'rgb(0, 88, 59)');
  await page
    .getByRole('button', { name: '+ Tạo mục tiêu', exact: true })
    .click();
  await page.getByLabel('Tên mục tiêu', { exact: true }).fill('Máy đọc sách');
  await page.getByLabel('Số tiền mục tiêu', { exact: true }).fill('1000000');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Tạo mục tiêu', exact: true })
    .click();
  const card = cardByHeading(page, 'Máy đọc sách');
  await card.locator('.goal-disclosure > summary').click();
  await card
    .getByRole('button', { name: '+ Bổ sung tiền', exact: true })
    .click();
  await page.getByLabel('Số tiền', { exact: true }).fill('100000');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Xác nhận', exact: true })
    .click();
  expect((await readOwnerLedger(page)).goals.at(-1)).toMatchObject({
    name: 'Máy đọc sách',
    held: 100000,
    used: 0,
  });
  await chooseCardAction(
    card,
    'Tùy chọn mục tiêu Máy đọc sách',
    'Đánh dấu hoàn thành',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Xác nhận', exact: true })
    .click();
  const saved = await readOwnerLedger(page);
  expect(saved.goals.at(-1)).toMatchObject({
    held: 0,
    used: 0,
    status: 'completed',
    auto: false,
  });
  expect(saved.transactions).toHaveLength(24);
  await page.goto('./#/budgets/history');
  await expect(
    page.locator('summary').filter({ hasText: 'Máy đọc sách' }).first(),
  ).toBeVisible();
}
test(
  'U303 U305 U306 goal funding and completion keep cash flow unchanged',
  goals,
);

/** Keep a Pumi draft out of the ledger until a real user confirms edited inputs. @param context Browser fixture. @returns One persisted Pumi-origin expense. */
async function pumi({ page }: { page: Page }): Promise<void> {
  await login(page, '/pumi');
  const before = await readOwnerLedger(page);
  await page
    .getByLabel('Yêu cầu của bạn')
    .fill('Hôm nay chi 50.000 tiền mặt ăn trưa');
  await page.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await page
    .getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true })
    .click();
  await expect(page.getByLabel('Số tiền', { exact: true })).toBeVisible();
  expect((await readOwnerLedger(page)).transactions).toEqual(
    before.transactions,
  );
  await page.getByLabel('Số tiền', { exact: true }).fill('60000');
  await page
    .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
    .click();
  const saved = await readOwnerLedger(page);
  expect(saved.transactions).toHaveLength(25);
  expect(saved.transactions.at(-1)).toMatchObject({
    amount: 60000,
    origin: 'pumi',
    purposeId: 'purpose-food',
  });
}
test(
  'U502 U503 a Pumi draft requires confirmation and uses real edited amounts',
  pumi,
);

/** Mark notifications read and skip one due occurrence without recording money. @param context Browser fixture. @returns Persisted occurrence/read states. */
async function schedules({ page }: { page: Page }): Promise<void> {
  await login(page, '/notifications');
  const before = await readOwnerLedger(page);
  await page
    .getByRole('button', { name: 'Đánh dấu tất cả đã đọc', exact: true })
    .click();
  const read = await readOwnerLedger(page);
  expect(read.notifications.every(allRead)).toBe(true);
  expect(read.transactions).toEqual(before.transactions);
  await page.goto('./#/recurring');
  await page
    .getByRole('button', { name: 'Xử lý kỳ', exact: true })
    .first()
    .click();
  await page
    .getByRole('button', { name: 'Bỏ qua kỳ này', exact: true })
    .click();
  await page.getByRole('button', { name: /Xác nhận bỏ qua/ }).click();
  const saved = await readOwnerLedger(page);
  expect(saved.occurrences.some(skipped)).toBe(true);
  expect(saved.transactions).toEqual(before.transactions);
  /** Require every notification read flag. @param item Notification. @returns Read flag. */
  function allRead(item: Notification): boolean {
    return item.read;
  }
  /** Recognize a single skipped occurrence. @param item Occurrence. @returns Skip flag. */
  function skipped(item: Occurrence): boolean {
    return item.status === 'skipped';
  }
}
test(
  'U402 U405 U407 skip and read actions do not manufacture transactions',
  schedules,
);
