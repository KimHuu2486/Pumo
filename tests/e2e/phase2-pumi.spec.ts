/** Purpose: Exercise deterministic Pumi integration boundaries and verify that drafts never bypass the shared ledger. */
import { test, expect, type Page } from '@playwright/test';
import { login, pinDemoClock, readOwnerLedger } from './prototype-helpers';

/** Send an editable supported request. @param page Current page. @param text Supported request. @returns Completion after a visible response. */
async function ask(page: Page, text: string): Promise<void> {
  await page.getByLabel('Yêu cầu của bạn').fill(text);
  await page.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  await expect(page.locator('.pumi-answer').last()).toBeVisible();
}

/** Query, compare and hand off a suggestion without implicitly changing money. @param context Isolated browser. @returns Verified actual answers. */
async function queries({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/pumi');
  const before = await readOwnerLedger(page);
  await ask(page, 'Ví Tiền mặt còn bao nhiêu?');
  await expect(page.locator('.pumi-answer').last()).toContainText('920.000');
  await ask(page, 'Tổng thu chi từ 01/11 đến 11/11?');
  await expect(page.locator('.pumi-answer').last()).toContainText('2.450.000');
  await expect(page.locator('.pumi-answer').last()).toContainText('1.945.000');
  await ask(page, 'So sánh chi 01–05/11 và 06–11/11');
  await page.getByRole('button', { name: 'So sánh', exact: true }).click();
  await expect(page.locator('.pumi-answer').last()).toContainText('75.000');
  await ask(page, 'Gợi ý ngân sách Ăn uống');
  const saved = await readOwnerLedger(page);
  expect(saved.transactions).toEqual(before.transactions);
  expect(saved.allocations).toEqual(before.allocations);
  await page
    .getByRole('button', { name: 'Mở Phân bổ để kiểm tra', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Kế hoạch', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Số tiền bổ sung', { exact: true })).toHaveValue(
    '200000',
  );
  expect((await readOwnerLedger(page)).allocations).toEqual(before.allocations);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Hủy', exact: true })
    .click();
}
test(
  'U503 U504 U505 query, compare and suggest from the live ledger without automatic money writes',
  queries,
);

/** Upload recognized content and exercise capture cancellation, retake and final confirmation. @param context Isolated browser. @returns Exactly one confirmed receipt expense. */
async function receipts({ page }: { page: Page }): Promise<void> {
  await login(page, '/pumi');
  await page
    .getByRole('button', { name: 'Tải ảnh hóa đơn', exact: true })
    .click();
  await page
    .getByLabel('Chọn ảnh hóa đơn')
    .setInputFiles('apps/web/src/assets/receipts/meal-sample.png');
  await page
    .getByRole('button', { name: 'Nhận diện mẫu', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true })
    .last()
    .click();
  await expect(page.getByLabel('Số tiền', { exact: true })).toHaveValue(
    '50000',
  );
  expect((await readOwnerLedger(page)).transactions).toHaveLength(24);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Hủy', exact: true })
    .click();
  expect((await readOwnerLedger(page)).transactions).toHaveLength(24);
  await page.getByRole('button', { name: 'Chụp hóa đơn', exact: true }).click();
  await page.getByRole('button', { name: 'Dùng ảnh mẫu', exact: true }).click();
  await page.getByRole('button', { name: 'Xem lại', exact: true }).click();
  await page.getByRole('button', { name: 'Chụp lại', exact: true }).click();
  await expect(page.locator('.capture-frame')).toBeVisible();
  await page.getByRole('button', { name: 'Dùng ảnh mẫu', exact: true }).click();
  await page.getByRole('button', { name: 'Xem lại', exact: true }).click();
  await page.getByRole('button', { name: 'Dùng ảnh', exact: true }).click();
  await page
    .getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true })
    .last()
    .click();
  await page.getByLabel('Số tiền', { exact: true }).fill('55000');
  await page
    .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
    .click();
  const saved = await readOwnerLedger(page);
  expect(saved.transactions).toHaveLength(25);
  expect(saved.transactions.at(-1)).toMatchObject({
    amount: 55000,
    origin: 'pumi',
    purposeId: 'purpose-food',
  });
  await page.reload();
  expect((await readOwnerLedger(page)).transactions).toEqual(
    saved.transactions,
  );
}
test(
  'U501 U506 receipt upload and simulated capture share an editable confirmation draft',
  receipts,
);

test('U506 camera permission denial falls back cleanly to receipt upload', /** Verifies camera denial fallback opens the upload flow cleanly. @param args Playwright test fixtures. @returns Promise settling when assertions pass. */ async ({
  page,
}) => {
  await pinDemoClock(page);
  await login(page, '/pumi');
  await page.getByRole('button', { name: 'Chụp hóa đơn', exact: true }).click();
  await page
    .getByRole('button', {
      name: 'Mô phỏng từ chối / không camera',
      exact: true,
    })
    .click();
  await expect(page.getByRole('alert')).toContainText('Camera không khả dụng');
  await page
    .getByRole('button', { name: 'Chuyển sang tải ảnh', exact: true })
    .click();
  await expect(page.locator('.capture-frame')).toHaveCount(0);
  expect((await readOwnerLedger(page)).transactions).toHaveLength(24);
});
