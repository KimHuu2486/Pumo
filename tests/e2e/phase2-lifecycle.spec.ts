/** Purpose: Verify wallet, manual transaction and expected schedule lifecycles through actual controls. */
import { test, expect, type Page } from '@playwright/test';
import type { LedgerState } from '../../apps/web/src/app/models/index';
import {
  cardByHeading,
  openWallet,
  chooseCardAction,
  confirmPreview,
  login,
  pinDemoClock,
  quickAddButton,
  readOwnerLedger,
} from './prototype-helpers';

/** Derive manual source money including internal legs. @param state Ledger. @param id Source identity. @returns Cash balance. */
function balance(state: LedgerState, id: string): number {
  let value = 0;
  for (const source of state.sources)
    if (source.id === id) value = source.openingBalance;
  for (const row of state.transactions)
    if (row.sourceId === id)
      value += row.type === 'income' ? row.amount : -row.amount;
  return value;
}

/** Create, edit, pause, customize, archive and restore wallets, then edit/delete a real expense. @param context Browser fixture. @returns Lifecycle and monetary evidence. */
async function wallets({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/wallets/sources');
  const initial = await readOwnerLedger(page);
  await page
    .getByRole('button', { name: '+ Tạo ví nguồn', exact: true })
    .click();
  await page.getByLabel('Tên ví', { exact: true }).fill('Ví vòng đời');
  await page.getByLabel('Số dư ban đầu').fill('200000');
  await page.getByRole('button', { name: 'Lưu ví', exact: true }).click();
  await chooseCardAction(
    await openWallet(page, 'Ví vòng đời'),
    'Tùy chọn ví Ví vòng đời',
    'Sửa ví',
  );
  await page.getByLabel('Tên ví', { exact: true }).fill('Ví vòng đời sửa');
  await page.getByLabel('Loại ví nguồn').selectOption('bank');
  await page.getByRole('button', { name: 'Lưu ví', exact: true }).click();
  await chooseCardAction(
    await openWallet(page, 'Ví vòng đời sửa'),
    'Tùy chọn ví Ví vòng đời sửa',
    'Đổi biểu tượng & màu sắc',
  );
  await page.getByLabel('Màu nhận diện', { exact: true }).fill('#123456');
  await page.getByLabel('Biểu tượng', { exact: true }).selectOption('bank');
  await page
    .getByRole('button', { name: 'Lưu giao diện', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('./#/wallets/purposes');
  await page
    .getByRole('button', { name: '+ Tạo ví mục đích', exact: true })
    .click();
  await page.getByLabel('Tên ví', { exact: true }).fill('Mục đích vòng đời');
  await page.getByRole('button', { name: 'Lưu ví', exact: true }).click();
  const newPurpose = await openWallet(page, 'Mục đích vòng đời');
  await expect(
    newPurpose.getByText('Chưa phân bổ', { exact: true }),
  ).toHaveCount(1);
  await expect(
    newPurpose.getByRole('link', { name: 'Xem giao dịch' }),
  ).toHaveCount(0);
  await expect(
    newPurpose.getByRole('link', { name: 'Phân bổ ngân sách' }),
  ).toHaveAttribute(
    'href',
    `#/budgets?action=allocate&purposeId=${encodeURIComponent((await readOwnerLedger(page)).purposes.at(-1)!.id)}`,
  );
  await expect(newPurpose.getByRole('meter')).toHaveCount(0);
  await chooseCardAction(
    newPurpose,
    'Tùy chọn mục đích Mục đích vòng đời',
    'Sửa ví',
  );
  await page.getByLabel('Tên ví', { exact: true }).fill('Mục đích sửa');
  await page.getByRole('button', { name: 'Lưu ví', exact: true }).click();
  await chooseCardAction(
    await openWallet(page, 'Mục đích sửa'),
    'Tùy chọn mục đích Mục đích sửa',
    'Tạm ngưng sử dụng',
  );
  await confirmPreview(page);
  expect((await readOwnerLedger(page)).purposes.at(-1)?.active).toBe(false);
  await chooseCardAction(
    await openWallet(page, 'Mục đích sửa'),
    'Tùy chọn mục đích Mục đích sửa',
    'Kích hoạt lại',
  );
  await confirmPreview(page);
  await chooseCardAction(
    await openWallet(page, 'Mục đích sửa'),
    'Tùy chọn mục đích Mục đích sửa',
    'Đổi biểu tượng & màu sắc',
  );
  await page.getByLabel('Màu nhận diện', { exact: true }).fill('#654321');
  await page.getByLabel('Biểu tượng', { exact: true }).selectOption('food');
  await page
    .getByRole('button', { name: 'Lưu giao diện', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const created = await readOwnerLedger(page);
  const source = created.sources.at(-1)!;
  const purpose = created.purposes.at(-1)!;
  expect(source).toMatchObject({
    name: 'Ví vòng đời sửa',
    sourceType: 'bank',
    openingBalance: 200000,
    color: '#123456',
    icon: 'bank',
  });
  expect(purpose).toMatchObject({
    active: true,
    color: '#654321',
    icon: 'food',
  });
  expect(created.transactions).toEqual(initial.transactions);
  expect(created.manualUsage).toEqual(initial.manualUsage);
  await quickAddButton(page).click();
  await page.getByLabel('Số tiền', { exact: true }).fill('30000');
  await page.getByLabel('Ví nguồn', { exact: true }).selectOption(source.id);
  await page
    .getByLabel('Mục đích chi (tùy chọn)', { exact: true })
    .selectOption(`purpose:${purpose.id}`);
  await page
    .getByLabel('Ghi chú (tùy chọn)', { exact: true })
    .fill('Khoản vòng đời');
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const recorded = await readOwnerLedger(page);
  expect(balance(recorded, source.id)).toBe(170000);
  expect(recorded.manualUsage['2026-11-11']).toBe(1);
  await page.goto('./#/wallets/transactions');
  await page.getByRole('button', { name: /^Chi tiết Khoản vòng đời,/ }).click();
  await page.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click();
  await expect(page).toHaveURL(/#\/wallets\/transactions/);
  await page.getByLabel('Số tiền', { exact: true }).fill('45000');
  await page.getByLabel('Ghi chú', { exact: true }).fill('Khoản đã sửa');
  await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const edited = await readOwnerLedger(page);
  expect(balance(edited, source.id)).toBe(155000);
  expect(edited.transactions).toHaveLength(recorded.transactions.length);
  expect(edited.manualUsage).toEqual(recorded.manualUsage);
  await page.goto('./#/wallets/sources');
  await chooseCardAction(
    await openWallet(page, 'Ví vòng đời sửa'),
    'Tùy chọn ví Ví vòng đời sửa',
    'Lưu trữ / Xóa ví',
  );
  await confirmPreview(page);
  expect((await readOwnerLedger(page)).sources.at(-1)?.status).toBe('archived');
  await page.goto('./#/wallets/purposes');
  await chooseCardAction(
    await openWallet(page, 'Mục đích sửa'),
    'Tùy chọn mục đích Mục đích sửa',
    'Lưu trữ / Xóa ví',
  );
  await confirmPreview(page);
  expect((await readOwnerLedger(page)).purposes.at(-1)?.status).toBe(
    'archived',
  );
  await page.goto('./#/wallets/archived');
  await cardByHeading(page, 'Ví vòng đời sửa')
    .getByRole('button', { name: 'Khôi phục ví', exact: true })
    .click();
  await confirmPreview(page);
  await cardByHeading(page, 'Mục đích sửa')
    .getByRole('button', { name: 'Khôi phục ví', exact: true })
    .click();
  await confirmPreview(page);
  const restored = await readOwnerLedger(page);
  expect(balance(restored, source.id)).toBe(155000);
  expect(restored.sources.at(-1)?.status).toBe('active');
  expect(restored.purposes.at(-1)?.status).toBe('active');
  await page.goto('./#/wallets/transactions');
  await page.getByRole('button', { name: /^Chi tiết Khoản đã sửa,/ }).click();
  await expect(page).toHaveURL(/#\/wallets\/transactions/);
  await page
    .getByRole('button', { name: 'Xóa giao dịch', exact: true })
    .click();
  await confirmPreview(page);
  const deleted = await readOwnerLedger(page);
  expect(balance(deleted, source.id)).toBe(200000);
  expect(deleted.transactions).toEqual(initial.transactions);
  expect(deleted.manualUsage).toEqual(recorded.manualUsage);
  await page.reload();
  expect(await readOwnerLedger(page)).toEqual(deleted);
}
test(
  'U201–205 U211 wallet lifecycle and transaction edits conserve actual money and quota',
  wallets,
);

/** Manage an expected schedule without creating actual payments. @param context Browser fixture. @returns Schedule lifecycle evidence. */
async function schedules({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/recurring');
  const initial = await readOwnerLedger(page);
  await page
    .getByRole('button', { name: '+ Tạo lịch định kỳ', exact: true })
    .click();
  await page.getByLabel('Tên lịch', { exact: true }).fill('Lịch vòng đời');
  await page.getByLabel('Số tiền dự kiến').fill('75000');
  await page
    .getByLabel('Mục đích hoặc mục tiêu', { exact: true })
    .selectOption({ index: 1 });
  await page.getByLabel('Ngày đến hạn đầu tiên').fill('2026-11-12');
  await page.getByRole('button', { name: 'Lưu lịch', exact: true }).click();
  await page.getByRole('tab', { name: /^Danh sách lịch/ }).click();
  await page
    .getByRole('button', { name: 'Tùy chọn lịch Lịch vòng đời' })
    .click();
  await cardByHeading(page, 'Lịch vòng đời')
    .getByRole('button', { name: 'Sửa lịch', exact: true })
    .click();
  await page.getByLabel('Tên lịch', { exact: true }).fill('Lịch đã sửa');
  await page.getByLabel('Số tiền dự kiến').fill('90000');
  await page.getByRole('button', { name: 'Tùy chỉnh', exact: true }).click();
  await page.getByLabel('Đơn vị', { exact: true }).selectOption('week');
  await page.getByLabel('Lặp mỗi').fill('2');
  await page.getByRole('button', { name: 'Lưu lịch', exact: true }).click();
  await cardByHeading(page, 'Lịch đã sửa')
    .getByRole('button', { name: 'Tạm dừng lặp' })
    .click();
  await expect(cardByHeading(page, 'Lịch đã sửa')).toContainText('Tạm dừng');
  expect((await readOwnerLedger(page)).schedules.at(-1)?.status).toBe('paused');
  await cardByHeading(page, 'Lịch đã sửa')
    .getByRole('button', { name: 'Tiếp tục lặp' })
    .click();
  await expect(cardByHeading(page, 'Lịch đã sửa')).toContainText('Kỳ tới');
  expect((await readOwnerLedger(page)).schedules.at(-1)).toMatchObject({
    name: 'Lịch đã sửa',
    amount: 90000,
    unit: 'week',
    interval: 2,
    status: 'active',
  });
  await cardByHeading(page, 'Lịch đã sửa')
    .getByRole('button', { name: 'Xóa lịch định kỳ' })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Xác nhận xóa', exact: true })
    .click();
  await expect(cardByHeading(page, 'Lịch đã sửa')).toHaveCount(0);
  const final = await readOwnerLedger(page);
  expect(final.schedules.at(-1)?.status).toBe('deleted');
  expect(final.transactions).toEqual(initial.transactions);
  expect(final.sources).toEqual(initial.sources);
  expect(final.manualUsage).toEqual(initial.manualUsage);
  await page.reload();
  expect(await readOwnerLedger(page)).toEqual(final);
}
test(
  'U401 schedule create edit pause resume delete remains expected-only',
  schedules,
);
