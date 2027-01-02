/** Purpose: Verify planning commands through real user inputs without injecting ledger state. */
import { expect, test, type Page } from '@playwright/test';
import {
  cardByHeading,
  openWallet,
  openBankLink,
  chooseCardAction,
  confirmPreview,
  login,
  pinDemoClock,
  readOwnerLedger,
} from './prototype-helpers';

/** Link an actual transaction, undo only the link, then record a different actual payment. @param context Browser fixture. @returns Verified recurring lifecycle. */
async function recurringInputs({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/recurring');
  const original = await readOwnerLedger(page);
  const internet = cardByHeading(page, 'Internet');
  await internet.getByRole('button', { name: 'Xử lý kỳ', exact: true }).click();
  const occurrence = original.occurrences.find(
    /** Find Internet expectation. @param item Occurrence. @returns Match flag. */ (
      item,
    ) => item.name === 'Internet',
  )!;
  const actual = original.transactions.find(
    /** Find an existing compatible payment. @param item Transaction. @returns Match flag. */ (
      item,
    ) =>
      item.type === occurrence.kind &&
      item.purposeId === occurrence.targetId &&
      !item.internal,
  )!;
  await page
    .getByLabel('Giao dịch thực tế', { exact: true })
    .selectOption(actual.id);
  await page
    .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await readOwnerLedger(page)).transactions).toEqual(
    original.transactions,
  );
  await page.getByRole('tab', { name: 'Lịch sử kỳ', exact: true }).click();
  await internet.getByRole('button', { name: 'Chi tiết', exact: true }).click();
  await page.getByRole('button', { name: 'Hủy xác nhận', exact: true }).click();
  await page
    .getByRole('button', { name: 'Xác nhận gỡ liên kết', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await readOwnerLedger(page)).transactions).toEqual(
    original.transactions,
  );
  await page.getByRole('tab', { name: /^Chờ xử lý/ }).click();
  await internet.getByRole('button', { name: 'Xử lý kỳ', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('tab', { name: 'Ghi giao dịch mới', exact: true })
    .click();
  await expect(internet.getByLabel('Loại giao dịch')).toHaveCount(0);
  const targets = internet.locator('select.transaction-target');
  const source = internet.getByLabel('Ví nguồn', { exact: true });
  await expect(source).toBeVisible();
  await expect(targets).toBeVisible();
  expect((await source.boundingBox())!.y).toBeCloseTo(
    (await targets.boundingBox())!.y,
    0,
  );
  await expect(targets.locator('optgroup[label="Mục đích chi"]')).toHaveCount(
    1,
  );
  await expect(
    targets.locator('optgroup[label="Quỹ mục tiêu"] option').first(),
  ).toHaveText('Quỹ dự phòng');
  await page.getByLabel('Số tiền', { exact: true }).fill('12000');
  await page
    .getByRole('button', { name: 'Lưu giao dịch', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = await readOwnerLedger(page);
  expect(saved.transactions).toHaveLength(original.transactions.length + 1);
  expect(saved.transactions.at(-1)).toMatchObject({
    amount: 12000,
    purposeId: occurrence.targetId,
  });
  expect(saved.manualUsage['2026-11-11']).toBe(1);
  await page.getByRole('tab', { name: 'Lịch sử kỳ', exact: true }).click();
  await expect(internet).toContainText('−12.000');
  await expect(internet).not.toContainText('150.000');
  await internet.getByRole('button', { name: 'Chi tiết', exact: true }).click();
  await expect(internet).toContainText('150.000');
  await page.reload();
  expect(
    (await readOwnerLedger(page)).occurrences.find(
      /** Find persisted linked occurrence. @param item Occurrence. @returns Match flag. */ (
        item,
      ) => item.id === occurrence.id,
    ),
  ).toMatchObject({
    status: 'confirmed',
    transactionId: saved.transactions.at(-1)!.id,
  });
}
test(
  'U403 U406 existing and new actual payments preserve money when unconfirmed',
  recurringInputs,
);

/** Reopen a saved plan after a target closes and a new goal appears. @param context Browser fixture. @returns Verified active target reconciliation. */
async function planTargets({ page }: { page: Page }): Promise<void> {
  await login(page, '/budgets');
  await page.getByRole('button', { name: 'Thao tác kỳ' }).click();
  await page
    .getByRole('button', { name: 'Kế hoạch tự động', exact: true })
    .click();
  await page
    .getByLabel('Số tiền cấp Quỹ dự phòng', { exact: true })
    .fill('150000');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Xác nhận', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('./#/goals');
  await chooseCardAction(
    cardByHeading(page, 'Quỹ dự phòng'),
    'Tùy chọn mục tiêu Quỹ dự phòng',
    'Đánh dấu hoàn thành',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Xác nhận', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page
    .getByRole('button', { name: '+ Tạo mục tiêu', exact: true })
    .click();
  await page.getByLabel('Tên mục tiêu', { exact: true }).fill('Kỳ nghỉ');
  await page.getByLabel('Số tiền mục tiêu', { exact: true }).fill('500000');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Tạo mục tiêu', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('./#/budgets');
  await page.getByRole('button', { name: 'Thao tác kỳ' }).click();
  await page
    .getByRole('button', { name: 'Kế hoạch tự động', exact: true })
    .click();
  await expect(
    page.getByLabel('Số tiền cấp Quỹ dự phòng', { exact: true }),
  ).toHaveCount(0);
  await page.getByLabel('Số tiền cấp Kỳ nghỉ', { exact: true }).fill('100000');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Xác nhận', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = await readOwnerLedger(page);
  expect(
    saved.budgetPlan!.items.some(
      /** Check the closed goal is omitted. @param item Plan target. @returns Match flag. */ (
        item,
      ) => item.targetId === 'goal-reserve',
    ),
  ).toBe(false);
  expect(saved.budgetPlan!.items.at(-1)).toMatchObject({
    targetType: 'goal',
    amount: 100000,
  });
  expect(saved.transactions).toHaveLength(24);
}
test(
  'U301 U305 saved plans reconcile closed and newly created targets',
  planTargets,
);

/** Classify a synced payment and confirm an occurrence together. @param context Browser fixture. @returns Verified imported transaction and linked balance invariants. */
async function linkedRecurring({ page }: { page: Page }): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/wallets/sources');
  await openBankLink(page);
  await page
    .getByLabel('Tên hiển thị ví', { exact: true })
    .fill('Ngân hàng định kỳ');
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await confirmPreview(page);
  await page.goto('./?demoTools=1#/wallets/sources');
  await page
    .getByLabel('Kịch bản đồng bộ mô phỏng cục bộ', { exact: true })
    .selectOption('expense');
  await (
    await openWallet(page, 'Ngân hàng định kỳ')
  )
    .getByRole('button', { name: 'Đồng bộ mô phỏng', exact: true })
    .click();
  await confirmPreview(page);
  const before = await readOwnerLedger(page);
  const pending = before.transactions.find(
    /** Locate the imported debit. @param item Transaction. @returns Match flag. */ (
      item,
    ) => item.classification === 'pending',
  )!;
  expect(pending).toBeDefined();
  await page.goto('./#/recurring');
  await cardByHeading(page, 'Internet')
    .getByRole('button', { name: 'Xử lý kỳ', exact: true })
    .click();
  await page
    .getByLabel('Giao dịch thực tế', { exact: true })
    .selectOption(pending.id);
  await page
    .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = await readOwnerLedger(page);
  expect(saved.transactions).toHaveLength(before.transactions.length);
  expect(saved.sources).toEqual(before.sources);
  expect(saved.manualUsage).toEqual(before.manualUsage);
  expect(
    saved.transactions.find(
      /** Locate the classified actual. @param item Transaction. @returns Match flag. */ (
        item,
      ) => item.id === pending.id,
    ),
  ).toMatchObject({
    amount: pending.amount,
    classification: 'confirmed',
    purposeId: 'purpose-home',
  });
  expect(
    saved.occurrences.find(
      /** Locate the confirmed Internet occurrence. @param item Occurrence. @returns Match flag. */ (
        item,
      ) => item.name === 'Internet',
    ),
  ).toMatchObject({ status: 'confirmed', transactionId: pending.id });
}
test(
  'U404 linked classification and occurrence confirmation keep imported balance and amount',
  linkedRecurring,
);

/** Verify suggested-purpose ranking, other-purpose acceptance, and deferred vs immediate sync classification in Sandbox. @param context Browser fixture. @returns Verified occurrence reconciliation behavior. */
async function occurrenceRankingAndClassificationChoices({
  page,
}: {
  page: Page;
}): Promise<void> {
  await pinDemoClock(page);
  await login(page, '/wallets/sources');
  await openBankLink(page);
  await page
    .getByLabel('Tên hiển thị ví', { exact: true })
    .fill('Ngân hàng lựa chọn');
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await confirmPreview(page);
  await page.goto('./?demoTools=1#/wallets/sources');
  await page
    .getByLabel('Kịch bản đồng bộ mô phỏng cục bộ', { exact: true })
    .selectOption('expense');
  await (
    await openWallet(page, 'Ngân hàng lựa chọn')
  )
    .getByRole('button', { name: 'Đồng bộ mô phỏng', exact: true })
    .click();
  await confirmPreview(page);

  const before = await readOwnerLedger(page);
  const pending = before.transactions.find(
    /** Locate the imported pending debit. @param item Transaction. @returns Match flag. */ (
      item,
    ) => item.classification === 'pending',
  )!;
  const foodExpense = before.transactions.find(
    /** Locate a confirmed expense in another purpose wallet. @param item Transaction. @returns Match flag. */ (
      item,
    ) => item.type === 'expense' && item.purposeId === 'purpose-food',
  )!;
  const homeExpense = before.transactions.find(
    /** Locate a confirmed expense in the suggested purpose wallet. @param item Transaction. @returns Match flag. */ (
      item,
    ) => item.type === 'expense' && item.purposeId === 'purpose-home',
  )!;

  // 1. Open Internet occurrence (suggestedPurpose = purpose-home): purpose-home candidates rank ahead of purpose-food
  await page.goto('./#/recurring');
  await cardByHeading(page, 'Internet')
    .getByRole('button', { name: 'Xử lý kỳ', exact: true })
    .click();
  const optionValues = await page
    .locator('#occurrence-transaction option')
    .evaluateAll(
      /** Reads non-empty option values. @param nodes Option elements. @returns Array of transaction IDs. */ (
        nodes,
      ) =>
        nodes
          .map(
            /** Reads option value attribute. @param n Option node. @returns Value string. */ (
              n,
            ) => (n as HTMLOptionElement).value,
          )
          .filter(Boolean),
    );
  expect(optionValues).toContain(foodExpense.id);
  expect(optionValues.indexOf(homeExpense.id)).toBeLessThan(
    optionValues.indexOf(foodExpense.id),
  );

  // 2. Select pending synced tx -> choose "Phân loại sau" -> confirms occurrence while keeping tx pending
  await page.locator('#occurrence-transaction').selectOption(pending.id);
  await page.getByLabel('Phân loại sau', { exact: true }).check();
  await page
    .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const afterDeferred = await readOwnerLedger(page);
  expect(
    afterDeferred.transactions.find(
      /** Finds deferred synced tx. @param item Transaction. @returns Match flag. */ (
        item,
      ) => item.id === pending.id,
    )?.classification,
  ).toBe('pending');
  expect(
    afterDeferred.occurrences.find(
      /** Finds confirmed Internet occurrence. @param item Occurrence. @returns Match flag. */ (
        item,
      ) => item.name === 'Internet',
    ),
  ).toMatchObject({ status: 'confirmed', transactionId: pending.id });

  // 3. Unconfirm and confirm again with "Phân loại ngay" -> selects purpose-food atomically
  await page.getByRole('tab', { name: 'Lịch sử kỳ', exact: true }).click();
  await cardByHeading(page, 'Internet')
    .getByRole('button', { name: 'Chi tiết', exact: true })
    .click();
  await page.getByRole('button', { name: 'Hủy xác nhận', exact: true }).click();
  await page
    .getByRole('button', { name: 'Xác nhận gỡ liên kết', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('tab', { name: /^Chờ xử lý/ }).click();
  await cardByHeading(page, 'Internet')
    .getByRole('button', { name: 'Xử lý kỳ', exact: true })
    .click();
  await page.locator('#occurrence-transaction').selectOption(pending.id);
  await page.getByLabel('Phân loại ngay', { exact: true }).check();
  await page
    .locator('#occurrence-classify-purpose')
    .selectOption('purpose-food');
  await page
    .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const afterImmediate = await readOwnerLedger(page);
  expect(
    afterImmediate.transactions.find(
      /** Finds immediately classified tx. @param item Transaction. @returns Match flag. */ (
        item,
      ) => item.id === pending.id,
    ),
  ).toMatchObject({ classification: 'confirmed', purposeId: 'purpose-food' });
}
test(
  'U401 U403 U404 occurrence confirmation prioritizes suggested purpose, accepts other purposes or no-target schedules, and supports deferred vs immediate sync classification',
  occurrenceRankingAndClassificationChoices,
);

test(
  'goal and allocation previews retain exact amounts without saving on cancel',
  /** Check the progress ring and purpose choice in the live dialog. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/goals');
    await expect(
      page.getByRole('progressbar', { name: 'Tiến độ Quỹ dự phòng' }),
    ).toHaveAttribute('aria-valuenow', '50');
    const before = await readOwnerLedger(page);
    await page.goto('./#/budgets');
    await page
      .getByRole('button', { name: '+ Phân bổ ngân sách', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Phân bổ ngân sách' });
    const recipient = dialog.getByLabel('Ví mục đích nhận');
    await recipient.selectOption({ label: 'Nhà ở & Hóa đơn' });
    await expect(recipient.locator('option:checked')).toHaveAttribute(
      'data-amount',
      /650.000/,
    );
    await dialog.getByLabel('Số tiền bổ sung').fill('150000');
    await expect(dialog.locator('.allocation-impact')).toContainText('800.000');
    await expect(dialog.locator('.allocation-impact')).toContainText(
      '1.750.000',
    );
    await dialog.getByRole('button', { name: 'Hủy', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect((await readOwnerLedger(page)).allocations).toEqual(
      before.allocations,
    );
  },
);

test(
  'row allocation targets only that wallet and records a filterable entry',
  /** Fund one wallet and inspect the resulting history entry. @param args Browser fixtures. @returns Completion. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/budgets');
    const row = page
      .locator('.budget-row')
      .filter({ hasText: 'Nhà ở & Hóa đơn' });
    const options = row.getByRole('button', {
      name: 'Tùy chọn ngân sách Nhà ở & Hóa đơn',
      exact: true,
    });
    await expect(row).toBeVisible();
    await expect(row.locator('.plan-row-usage')).toBeVisible();
    const touch = await page.evaluate(
      /** Detect coarse-pointer touch viewport. @returns Whether pointer is coarse. */ () =>
        matchMedia('(pointer: coarse)').matches,
    );
    if (!touch) {
      await row.click({ position: { x: 20, y: 20 } });
      await expect(
        row.getByRole('button', { name: 'Phân bổ', exact: true }),
      ).toBeHidden();
      await row.hover();
      await expect(options).toHaveCSS('opacity', '1');
      const icon = await row.locator('.plan-row-icon').boundingBox();
      const button = await options.boundingBox();
      expect(
        Math.abs(icon!.y + icon!.height / 2 - button!.y - button!.height / 2),
      ).toBeLessThan(3);
    }
    await expect(options).toBeVisible();
    const allocate = row.getByRole('button', { name: 'Phân bổ', exact: true });
    await expect(allocate).toBeHidden();
    if (touch) await row.tap({ position: { x: 20, y: 20 } });
    else await options.click();
    await expect(
      row.getByRole('button', { name: 'Chuyển ngân sách' }),
    ).toBeVisible();
    await expect(
      row.getByRole('button', { name: 'Thu hồi ngân sách' }),
    ).toBeVisible();
    await allocate.click();
    const dialog = page.getByRole('dialog', { name: 'Phân bổ ngân sách' });
    await expect(
      dialog.getByText('Nhà ở & Hóa đơn', { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByLabel('Ví mục đích nhận')).toHaveCount(0);
    await expect(dialog.getByLabel('Số tiền bổ sung')).toBeFocused();
    await expect(dialog).not.toContainText('Ăn uống');
    await dialog.getByLabel('Số tiền bổ sung').fill('150000');
    await dialog.getByRole('button', { name: 'Xác nhận phân bổ' }).click();
    await expect(dialog).toBeHidden();
    await page.goto('./#/budgets/history');
    await page
      .locator('#allocation-purpose')
      .selectOption({ label: 'Nhà ở & Hóa đơn' });
    await expect(page.locator('.allocation-record')).toHaveCount(2);
    const entry = page
      .locator('.allocation-record')
      .filter({ hasText: '150.000' });
    await entry.locator('summary').click();
    await expect(entry.locator('dd').first()).toContainText('Tháng 11/2026');
    await expect(entry).toContainText('Bổ sung');
  },
);
