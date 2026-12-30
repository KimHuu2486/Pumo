/** Purpose: Exercise local linked sync, classification and whole-counterpart pairing using real controls. */
import { test, expect, type Page } from '@playwright/test';
import type { LedgerState } from '../../apps/web/src/app/models/index';
import {
  cardByHeading,
  confirmPreview,
  login,
  readOwnerLedger,
} from './prototype-helpers';

/** Link a catalog account through its real form. @param page Browser page. @param account Account ID. @returns Completion after persistence. */
async function link(page: Page, account: string): Promise<void> {
  await page
    .getByRole('button', { name: 'Liên kết ngân hàng', exact: true })
    .click();
  await page.getByLabel('Tài khoản mẫu', { exact: true }).selectOption(account);
  await page
    .getByRole('button', { name: 'Xem trước liên kết', exact: true })
    .click();
  await confirmPreview(page);
}

/** Submit a named source's selected deterministic scenario. @param page Browser page. @param name Source name. @returns Completion after persistence. */
async function sync(page: Page, name: string): Promise<void> {
  await cardByHeading(page, name)
    .getByRole('button', { name: 'Đồng bộ mô phỏng', exact: true })
    .click();
  await confirmPreview(page);
}

/** Pair matching external rows and verify reports exclude both sides while snapshot cash remains unchanged. @param context Browser fixture. @returns Observed linked and manual money effects. */
async function linkedPairs({ page }: { page: Page }): Promise<void> {
  await login(page, '/wallets/sources');
  await link(page, 'bank-a');
  await link(page, 'bank-b');
  await sync(page, 'Ngân hàng A');
  const debit = await readOwnerLedger(page);
  expect(
    debit.sources.find(
      /** Match bank A. @param source Source. @returns Match. */ (source) =>
        source.linkedAccountId === 'bank-a',
    )?.linkedBalance,
  ).toBe(380000);
  await sync(page, 'Ngân hàng A');
  expect((await readOwnerLedger(page)).transactions).toEqual(
    debit.transactions,
  );
  await page.goto('./?demoTools=1#/wallets/sources');
  await page
    .getByLabel('Kịch bản đồng bộ mô phỏng cục bộ')
    .selectOption('income');
  await sync(page, 'Ngân hàng B');
  await page.goto('./#/wallets/pending');
  await expect(page.locator('.wallet-inbox-row')).toHaveCount(2);
  await page
    .locator('.wallet-inbox-row')
    .first()
    .getByRole('button', { name: 'Phân loại ngay' })
    .click();
  await page.getByRole('button', { name: 'Để sau', exact: true }).click();
  await expect(page.locator('.wallet-inbox-row')).toHaveCount(2);
  await page
    .locator('.wallet-inbox-row')
    .first()
    .getByRole('button', { name: 'Phân loại ngay' })
    .click();
  await page.getByLabel('Phân loại là').selectOption('linked');
  await page
    .getByLabel('Biến động đối ứng', { exact: true })
    .selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Xem trước phân loại' }).click();
  await confirmPreview(page);
  const paired = await readOwnerLedger(page);
  const internal = paired.transactions.filter(
    /** Select newly paired imports. @param row Transaction. @returns Pair membership. */ (
      row,
    ) => row.origin === 'sync' && row.internal,
  );
  expect(internal).toHaveLength(2);
  expect(internal[0]?.transferId).toBeTruthy();
  expect(internal[0]?.transferId).toBe(internal[1]?.transferId);
  expect(
    paired.transactions.filter(
      /** Select reported sync movements. @param row Transaction. @returns Report inclusion. */ (
        row,
      ) => row.origin === 'sync' && !row.internal,
    ),
  ).toHaveLength(0);
  await page.goto('./?demoTools=1#/wallets/sources');
  await page
    .getByLabel('Kịch bản đồng bộ mô phỏng cục bộ')
    .selectOption('small-expense');
  await sync(page, 'Ngân hàng A');
  const beforeMixed = await readOwnerLedger(page);
  await page.goto('./#/wallets/pending');
  await page.getByRole('button', { name: 'Phân loại ngay' }).click();
  await page.getByLabel('Phân loại là').selectOption('manual');
  await page
    .getByLabel('Ví thủ công đối ứng', { exact: true })
    .selectOption({ index: 1 });
  const manualId = await page
    .getByLabel('Ví thủ công đối ứng', { exact: true })
    .inputValue();
  await page.getByRole('button', { name: 'Xem trước phân loại' }).click();
  await page.evaluate(failNextSave);
  /** Reject one finance write to exercise the unchanged confirmation draft. @returns Nothing. */
  function failNextSave(): void {
    const original = Storage.prototype.setItem;
    let rejected = false;
    Storage.prototype.setItem = reject;
    /** Reject one ledger write, then allow the retry. @param this Browser storage receiver. @param key Storage key. @param value Serialized value. @returns Nothing. */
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
  await page
    .getByRole('button', { name: 'Xác nhận thay đổi', exact: true })
    .click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect((await readOwnerLedger(page)).transactions).toEqual(
    beforeMixed.transactions,
  );
  await confirmPreview(page);
  const mixed = await readOwnerLedger(page);
  expect(mixed.transactions).toHaveLength(beforeMixed.transactions.length + 1);
  expect(mixed.transactions.at(-1)).toMatchObject({
    sourceId: manualId,
    amount: 60000,
    type: 'income',
    internal: true,
  });
  const beforeManual = manualBalance(beforeMixed, manualId);
  expect(manualBalance(mixed, manualId)).toBe(beforeManual + 60000);
  await page.reload();
  expect(await readOwnerLedger(page)).toEqual(mixed);
  await page.goto('./?demoTools=1#/wallets/sources');
  await page
    .getByLabel('Kịch bản đồng bộ mô phỏng cục bộ')
    .selectOption('small-expense');
  await sync(page, 'Ngân hàng A');
  expect((await readOwnerLedger(page)).transactions).toEqual(
    mixed.transactions,
  );
}
test(
  'U208 U209 U210 linked sync retries, deferral, linked pairing and mixed counterpart',
  linkedPairs,
);

/** Classify a real imported expense into a purpose without changing linked cash a second time. @param context Browser fixture. @returns One classified import. */
async function classify({ page }: { page: Page }): Promise<void> {
  await login(page, '/wallets/sources');
  await link(page, 'bank-a');
  await sync(page, 'Ngân hàng A');
  const before = await readOwnerLedger(page);
  await page.goto('./#/wallets/pending');
  await page.getByRole('button', { name: 'Phân loại ngay' }).click();
  await page
    .getByLabel('Ví mục đích', { exact: true })
    .selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Xem trước phân loại' }).click();
  await confirmPreview(page);
  const after = await readOwnerLedger(page);
  expect(after.sources).toEqual(before.sources);
  expect(after.transactions).toHaveLength(before.transactions.length);
  expect(after.transactions.at(-1)?.classification).toBe('confirmed');
  await expect(
    page.getByText(/Không có giao dịch chờ phân loại/),
  ).toBeVisible();
}
test(
  'U210 classify a pending expense without debiting linked balance again',
  classify,
);

/** Derive observable manual money from its opening balance and all posted legs. @param state Persisted ledger. @param sourceId Manual source ID. @returns Manual cash balance. */
function manualBalance(state: LedgerState, sourceId: string): number {
  let balance =
    state.sources.find(
      /** Find owner source. @param source Source. @returns Identity match. */ (
        source,
      ) => source.id === sourceId,
    )?.openingBalance ?? 0;
  for (const row of state.transactions)
    if (row.sourceId === sourceId)
      balance += row.type === 'income' ? row.amount : -row.amount;
  return balance;
}

/** Open a funded goal's real expense link with that goal selected and save the entered amount. @param context Browser fixture. @returns Persisted goal expense. */
async function goalEntry({ page }: { page: Page }): Promise<void> {
  await login(page, '/goals');
  await page
    .getByRole('button', { name: '+ Tạo mục tiêu', exact: true })
    .click();
  await page
    .getByLabel('Tên mục tiêu', { exact: true })
    .fill('Quỹ sách kiểm thử');
  await page.getByLabel('Số tiền mục tiêu', { exact: true }).fill('100000');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Tạo mục tiêu', exact: true })
    .click();
  const card = cardByHeading(page, 'Quỹ sách kiểm thử');
  await card
    .getByRole('button', { name: '+ Bổ sung tiền', exact: true })
    .click();
  await page.getByLabel('Số tiền', { exact: true }).fill('100000');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Xác nhận', exact: true })
    .click();
  const before = await readOwnerLedger(page);
  const goal = before.goals.at(-1)!;
  await card
    .getByRole('button', { name: 'Chi từ mục tiêu', exact: true })
    .click();
  await expect(page).toHaveURL(/#\/goals/);
  await expect(
    page.getByLabel('Mục đích chi (tùy chọn)', {
      exact: true,
    }),
  ).toHaveValue(`goal:${goal.id}`);
  await expect(page.locator('.goal-spend-preview')).toHaveCount(0);
  await page.getByLabel('Số tiền', { exact: true }).fill('25000');
  await expect(page.locator('.goal-spend-preview dd').first()).toContainText(
    '75.000',
  );
  await expect(page.locator('.goal-spend-preview dd').last()).toContainText(
    '25.000',
  );
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const after = await readOwnerLedger(page);
  expect(after.goals.at(-1)).toMatchObject({ held: 75000, used: 25000 });
  expect(after.transactions.at(-1)).toMatchObject({
    goalId: goal.id,
    amount: 25000,
  });
}
test('U206 U307 goal expense entry preserves the chosen goal', goalEntry);

/** Persist a deterministic integration failure and retry without losing known balances or financial rows. @param context Browser fixture. @returns A resolved error fact and one accepted batch. */
async function syncFailure({ page }: { page: Page }): Promise<void> {
  await login(page, '/wallets/sources');
  await link(page, 'bank-a');
  const before = await readOwnerLedger(page);
  await page.goto('./?demoTools=1#/wallets/sources');
  await page
    .getByLabel('Kịch bản đồng bộ mô phỏng cục bộ', { exact: true })
    .selectOption('failure');
  await cardByHeading(page, 'Ngân hàng A')
    .getByRole('button', { name: 'Đồng bộ mô phỏng', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText('Chưa thể đồng bộ');
  const failed = await readOwnerLedger(page);
  expect(failed.sources).toEqual(
    before.sources.map(
      /** Mark only the failed linked source as awaiting reconciliation while preserving its balance. @param source Source wallet. @returns Expected source snapshot. */ (
        source,
      ) =>
        source.linkedAccountId === 'bank-a'
          ? { ...source, awaitingReconciliation: true }
          : source,
    ),
  );
  expect(failed.transactions).toEqual(before.transactions);
  expect(
    failed.notifications.some(
      /** Recognize an unresolved sync error. @param item Notification. @returns Match flag. */ (
        item,
      ) => item.type === 'sync-error' && item.conditionActive,
    ),
  ).toBe(true);
  await page.goto('./?demoTools=1#/wallets/sources');
  await page
    .getByLabel('Kịch bản đồng bộ mô phỏng cục bộ', { exact: true })
    .selectOption('expense');
  await sync(page, 'Ngân hàng A');
  const retried = await readOwnerLedger(page);
  expect(retried.transactions).toHaveLength(before.transactions.length + 1);
  expect(
    retried.sources.find(
      /** Locate the retried linked bank account. @param source Source wallet. @returns Match flag. */ (
        source,
      ) => source.linkedAccountId === 'bank-a',
    )?.awaitingReconciliation,
  ).toBe(false);
  expect(
    retried.notifications
      .filter(
        /** Select the earlier sync error. @param item Notification. @returns Match flag. */ (
          item,
        ) => item.type === 'sync-error',
      )
      .every(
        /** A later accepted batch resolves the error condition. @param item Notification. @returns Resolution flag. */ (
          item,
        ) => !item.conditionActive,
      ),
  ).toBe(true);
}
test(
  'U209 U407 sync failure preserves known money and a successful retry resolves its notification',
  syncFailure,
);
