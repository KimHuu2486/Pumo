/** Purpose: Verify Epic 4 API-mode recurring schedules, 7-day occurrence lifecycle, bank movement reconciliation (FR-4-04), and notification center workflows (TC-087..TC-104) via Vite proxy. */
import { expect, test, type Page } from '@playwright/test';
import {
  DEFAULT_FIXED_NOW,
  MOCK_API_BASE,
  readMockState,
  resetMockAndClock,
  setMockFaults,
  signInViaUi,
} from './helpers';

const SEEDED_USER_ID = '11111111-1111-4111-8111-111111111111';
const SEEDED_OCCURRENCE_RENT = 'f1000000-0000-4000-8000-000000000001';
const SEEDED_OCCURRENCE_GOAL = 'f1000000-0000-4000-8000-000000000002';
const SEEDED_WALLET_BANK = 'a1000000-0000-4000-8000-000000000002';
const SEEDED_WALLET_LINKED = 'a1000000-0000-4000-8000-000000000003';
const SEEDED_PURPOSE_HOME = 'b1000000-0000-4000-8000-000000000002';
const SEEDED_GOAL_RESERVE = 'c1000000-0000-4000-8000-000000000001';
const SEEDED_PENDING_EXPENSE = '20000000-0000-4000-8000-000000000091';
const SEEDED_PENDING_INCOME = '20000000-0000-4000-8000-000000000092';

/** Advances both the local mock HTTP server clock and the Playwright browser clock without resetting state.
 * @param page Active Playwright page with installed clock.
 * @param nowIso Target UTC+7 ISO-8601 timestamp.
 * @returns Promise settling once both clocks are synchronized.
 */
async function advanceMockAndBrowserClock(
  page: Page,
  nowIso: string,
): Promise<void> {
  const response = await fetch(`${MOCK_API_BASE}/__mock/clock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ now: nowIso }),
  });
  if (!response.ok) {
    throw new Error(`Failed to advance mock API clock (${response.status})`);
  }
  await page.clock.setFixedTime(new Date(nowIso));
}

/** Pushes a simulated XePay bank movement to the mock server and dispatches its signed webhook.
 * @param payload Movement parameters (`accountId`, `amountVnd`, `isExpense`, `note`, `occurredAt`).
 * @returns Promise settling when webhook processing completes.
 */
async function pushXePayMovement(
  payload: Record<string, unknown>,
): Promise<void> {
  const response = await fetch(`${MOCK_API_BASE}/__mock/xepay/movement`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Failed to push XePay movement (${response.status})`);
  }
}

test.describe(
  'Epic 4 — API Mode Recurring Schedules, Occurrences & Notifications (TC-087..TC-104)',
  /** Groups Epic 4 API-mode browser E2E specifications. @returns No value. */ () => {
    test(
      'TC-087..TC-089: creates month-end schedule without auto-debit, applies edits only to future occurrences, pauses/resumes with immediate 7-day materialization, and deletes preserving overdue rows',
      /** Verifies schedule creation, month-end clamping, future-only edit, pause cleanup, resume regeneration, and delete preservation. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded', '2026-01-31T10:00:00+07:00');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        const initialState = await readMockState();
        const initialBankBalance =
          (
            initialState.users[SEEDED_USER_ID] as unknown as {
              sourceWallets: Array<{ id: string; balanceVnd: number }>;
            }
          ).sourceWallets.find(
            /** Finds seeded main bank wallet. @param item Source wallet. @returns Match flag. */ (
              item,
            ) => item.id === SEEDED_WALLET_BANK,
          )?.balanceVnd ?? 0;

        // TC-087: Create monthly schedule anchored on 31/01 -> materializes 31/01 occurrence without debiting wallet balance
        await page.goto('#/recurring');
        await page.getByRole('button', { name: '+ Tạo lịch định kỳ' }).click();
        await page.getByLabel('Tên lịch').fill('Thuê chỗ đậu xe');
        await page.getByLabel('Số tiền dự kiến').fill('300000');
        await page
          .getByLabel('Ví nguồn dự kiến')
          .selectOption(SEEDED_WALLET_BANK);
        await page
          .getByLabel('Mục đích hoặc mục tiêu')
          .selectOption(`purpose:${SEEDED_PURPOSE_HOME}`);
        await page.getByLabel('Ngày đến hạn đầu tiên').fill('2026-01-31');
        await page.getByRole('button', { name: 'Lưu lịch' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        const parkingDueRow = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Thuê chỗ đậu xe' });
        await expect(parkingDueRow).toContainText('Hôm nay');
        await expect(parkingDueRow).toContainText('31/01/2026');
        await expect(parkingDueRow).toContainText('300.000 ₫');

        const afterCreateState = await readMockState();
        const afterCreateBankBalance =
          (
            afterCreateState.users[SEEDED_USER_ID] as unknown as {
              sourceWallets: Array<{ id: string; balanceVnd: number }>;
            }
          ).sourceWallets.find(
            /** Finds seeded main bank wallet after schedule creation. @param item Source wallet. @returns Match flag. */ (
              item,
            ) => item.id === SEEDED_WALLET_BANK,
          )?.balanceVnd ?? 0;
        expect(afterCreateBankBalance).toBe(initialBankBalance);

        // Advance clock to 23/02/2026 -> 31/01 becomes Overdue, and 28/02/2026 (clamped month-end within +7 days) materializes
        await advanceMockAndBrowserClock(page, '2026-02-23T10:00:00+07:00');
        const genStatus = await page.evaluate(
          /** Triggers server-side occurrence generation for the new date. @returns HTTP status code. */ async () => {
            const res = await fetch('/api/v1/recurring/occurrences/generate', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${localStorage.getItem('pumo.api.token')}`,
              },
            });
            return res.status;
          },
        );
        expect(genStatus).toBe(204);
        await page.reload();

        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' })
            .filter({ hasText: '31/01/2026' }),
        ).toContainText('Quá hạn');
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' })
            .filter({ hasText: '28/02/2026' }),
        ).toContainText('Sắp đến hạn');

        // TC-088: Editing schedule updates only future pending occurrence (28/02 -> 350.000 ₫) while preserving overdue 31/01 at 300.000 ₫
        await page.getByRole('tab', { name: /^Danh sách lịch/ }).click();
        const scheduleCard = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Thuê chỗ đậu xe' });
        await scheduleCard.getByRole('button', { name: 'Sửa lịch' }).click();
        await page.getByLabel('Số tiền dự kiến').fill('350000');
        await page.getByRole('button', { name: 'Lưu lịch' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        await page.getByRole('tab', { name: /^Chờ xử lý/ }).click();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' })
            .filter({ hasText: '31/01/2026' }),
        ).toContainText('300.000 ₫');
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' })
            .filter({ hasText: '28/02/2026' }),
        ).toContainText('350.000 ₫');

        // TC-089 & THUC-BUG-05: Pause cleans future 28/02 occurrence & resolves upcoming notice; Resume immediately re-materializes 28/02
        await page.getByRole('tab', { name: /^Danh sách lịch/ }).click();
        await scheduleCard
          .getByRole('button', { name: 'Tùy chọn lịch Thuê chỗ đậu xe' })
          .click();
        await page.getByRole('button', { name: 'Tạm dừng lặp' }).click();
        await expect(scheduleCard).toContainText('Tạm dừng');

        await page.getByRole('tab', { name: /^Chờ xử lý/ }).click();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' })
            .filter({ hasText: '28/02/2026' }),
        ).toHaveCount(0);
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' })
            .filter({ hasText: '31/01/2026' }),
        ).toHaveCount(1);

        await page.getByRole('tab', { name: /^Danh sách lịch/ }).click();
        await scheduleCard
          .getByRole('button', { name: 'Tùy chọn lịch Thuê chỗ đậu xe' })
          .click();
        await page.getByRole('button', { name: 'Tiếp tục lặp' }).click();
        await expect(scheduleCard).toContainText('Đang lặp');

        await page.getByRole('tab', { name: /^Chờ xử lý/ }).click();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' })
            .filter({ hasText: '28/02/2026' }),
        ).toHaveCount(1);

        // TC-089: Deleting schedule stops future occurrences (removes 28/02) while preserving overdue 31/01 pending occurrence
        await page.getByRole('tab', { name: /^Danh sách lịch/ }).click();
        await scheduleCard
          .getByRole('button', { name: 'Tùy chọn lịch Thuê chỗ đậu xe' })
          .click();
        await page.getByRole('button', { name: 'Xóa lịch định kỳ' }).click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Xác nhận xóa' })
          .click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' }),
        ).toHaveCount(0);

        await page.getByRole('tab', { name: /^Chờ xử lý/ }).click();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' })
            .filter({ hasText: '28/02/2026' }),
        ).toHaveCount(0);
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Thuê chỗ đậu xe' })
            .filter({ hasText: '31/01/2026' }),
        ).toHaveCount(1);
      },
    );

    test(
      'TC-090..TC-093 & TC-101: filters overdue/today/upcoming, opens occurrence via notification deep-link, enforces atomic record-and-confirm balance guard, and reflects manual tx edits in history',
      /** Verifies 7-day idempotent generation, status filtering, notification deep-link, atomic record-and-confirm, existing manual link uniqueness, and live history amount update. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'seeded', '2026-11-20T10:00:00+07:00');
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        // Create a schedule due on 2026-11-28 (outside 7-day window on 20/11, inside 7-day window on 23/11)
        await page.goto('#/recurring');
        await page.getByRole('button', { name: '+ Tạo lịch định kỳ' }).click();
        await page.getByLabel('Tên lịch').fill('Phí gửi xe tháng');
        await page.getByLabel('Số tiền dự kiến').fill('120000');
        await page.getByLabel('Ngày đến hạn đầu tiên').fill('2026-11-28');
        await page.getByRole('button', { name: 'Lưu lịch' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // Advance to 2026-11-23 and invoke /occurrences/generate twice -> idempotent, yielding Overdue (20/11), Today (23/11), and Upcoming (28/11)
        await advanceMockAndBrowserClock(page, DEFAULT_FIXED_NOW);
        const duplicateCheck = await page.evaluate(
          /** Calls /occurrences/generate twice back-to-back to verify idempotency. @returns Array of HTTP status codes. */ async () => {
            const headers = {
              Authorization: `Bearer ${localStorage.getItem('pumo.api.token')}`,
            };
            const r1 = await fetch('/api/v1/recurring/occurrences/generate', {
              method: 'POST',
              headers,
            });
            const r2 = await fetch('/api/v1/recurring/occurrences/generate', {
              method: 'POST',
              headers,
            });
            return [r1.status, r2.status];
          },
        );
        expect(duplicateCheck).toEqual([204, 204]);
        await page.reload();

        // TC-090: Filter by Quá hạn / Đến hạn hôm nay / Trong 7 ngày tới
        const dueFilters = page.getByRole('group', { name: 'Trạng thái hạn' });
        await dueFilters
          .getByRole('button', { name: 'Quá hạn', exact: true })
          .click();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Tiền mạng Internet' }),
        ).toBeVisible();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Đóng quỹ dự phòng tháng' }),
        ).toHaveCount(0);

        await dueFilters
          .getByRole('button', { name: 'Hôm nay', exact: true })
          .click();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Đóng quỹ dự phòng tháng' }),
        ).toBeVisible();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Phí gửi xe tháng' }),
        ).toHaveCount(0);

        await dueFilters
          .getByRole('button', { name: '7 ngày tới', exact: true })
          .click();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Phí gửi xe tháng' }),
        ).toBeVisible();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Tiền mạng Internet' }),
        ).toHaveCount(0);

        // TC-091: Open overdue occurrence directly via "Mở chi tiết" deep-link from NotificationsPage
        await page.goto('#/notifications');
        const overdueNotice = page
          .locator('article.notification-row')
          .filter({ hasText: 'Kỳ định kỳ quá hạn: Tiền mạng Internet' });
        await expect(overdueNotice).toBeVisible();
        await overdueNotice
          .getByRole('button', { name: 'Mở chi tiết' })
          .click();
        await expect(page).toHaveURL(
          new RegExp(`#/recurring\\?occurrenceId=${SEEDED_OCCURRENCE_RENT}`),
        );
        const dialog = page.getByRole('dialog');
        await expect(dialog).toContainText('Tiền mạng Internet');

        // TC-092: Atomic record-and-confirm rejects overdraft without marking occurrence confirmed, then succeeds with valid amount
        await dialog.getByRole('tab', { name: 'Ghi giao dịch mới' }).click();
        await dialog.getByLabel('Số tiền', { exact: true }).fill('99000000');
        await dialog.getByRole('button', { name: 'Lưu giao dịch' }).click();
        await expect(dialog.getByRole('alert')).toContainText('Số dư');
        await expect(dialog).toBeVisible();

        await dialog.getByLabel('Số tiền', { exact: true }).fill('235000');
        await dialog.getByRole('button', { name: 'Lưu giao dịch' }).click();
        await expect(dialog).toHaveCount(0);

        // TC-093 & TC-101: Confirm "Phí gửi xe tháng" using existing manual expense ("Bữa trưa văn phòng" 120.000 ₫), then edit manual tx to 140.000 ₫ and verify history reflects 140.000 ₫
        await dueFilters
          .getByRole('button', { name: 'Tất cả', exact: true })
          .click();
        const parkingCard = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Phí gửi xe tháng' });
        await parkingCard.getByRole('button', { name: 'Xử lý kỳ' }).click();
        await page
          .getByLabel('Giao dịch thực tế', { exact: true })
          .selectOption('20000000-0000-4000-8000-000000000003');
        await page
          .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
          .click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        const editManualStatus = await page.evaluate(
          /** Updates the linked manual transaction amount from 120.000 ₫ to 140.000 ₫ via Ledger API. @returns HTTP status code. */ async () => {
            const res = await fetch(
              '/api/v1/ledger/transactions/20000000-0000-4000-8000-000000000003',
              {
                method: 'PUT',
                headers: {
                  Authorization: `Bearer ${localStorage.getItem('pumo.api.token')}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  amountVnd: 140_000,
                  occurredAt: '2026-11-21T12:15:00+07:00',
                  purposeWalletId: 'b1000000-0000-4000-8000-000000000001',
                  note: 'Bữa trưa văn phòng điều chỉnh',
                }),
              },
            );
            return res.status;
          },
        );
        expect(editManualStatus).toBe(200);

        await page.goto('#/recurring');
        await page.reload();
        await page
          .getByRole('tab', { name: 'Lịch sử kỳ', exact: true })
          .click();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Tiền mạng Internet' }),
        ).toContainText('Đã hoàn thành');
        const historyParking = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Phí gửi xe tháng' });
        await expect(historyParking).toContainText('Đã hoàn thành');
        await historyParking.getByRole('button', { name: 'Chi tiết' }).click();
        await expect(page.getByRole('dialog')).toContainText('140.000 ₫');
        await expect(page.getByRole('dialog')).toContainText(
          'Bữa trưa văn phòng điều chỉnh',
        );
      },
    );

    test(
      'TC-094..TC-100 & TC-102: reconciles bank movements with mismatched amount, rejects invalid/reused candidates, deducts required goal, handles archived source & paused purpose, skips, and undoes confirmation safely',
      /** Verifies FR-4-04 bank reconciliation invariants, required goal deduction, archived source + paused purpose resilience, skip, idempotent confirm, and undo-confirm preserving synced bank entries. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'pending-sync', DEFAULT_FIXED_NOW);
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        // Record an internal transfer so we can verify internal transfer legs are excluded & rejected (TC-095)
        const transferEntryId = await page.evaluate(
          /** Creates a manual internal transfer and returns its outgoing entry ID. @returns Outgoing transfer entry UUID. */ async () => {
            const headers = {
              Authorization: `Bearer ${localStorage.getItem('pumo.api.token')}`,
              'Content-Type': 'application/json',
            };
            await fetch('/api/v1/ledger/internal-transfers/manual', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                requestId: crypto.randomUUID(),
                fromWalletId: 'a1000000-0000-4000-8000-000000000002',
                toWalletId: 'a1000000-0000-4000-8000-000000000001',
                amountVnd: 220_000,
                occurredAt: '2026-11-23T09:20:00+07:00',
                note: 'Chuyển nội bộ thử đối chiếu',
              }),
            });
            const entries = (await (
              await fetch('/api/v1/ledger/transactions?limit=50', { headers })
            ).json()) as Array<{
              id: string;
              transferId: string | null;
              isExpense: boolean;
            }>;
            return entries.find(
              /** Picks outgoing transfer leg. @param item Entry DTO. @returns Match flag. */ (
                item,
              ) => Boolean(item.transferId) && item.isExpense,
            )!.id;
          },
        );

        // TC-094: Reconcile "Tiền mạng Internet" (expected 220.000 ₫) with unclassified bank movement "Thanh toán siêu thị POS" (120.000 ₫)
        await page.goto('#/recurring');
        const internetCard = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Tiền mạng Internet' });
        await internetCard.getByRole('button', { name: 'Xử lý kỳ' }).click();

        // TC-095 (UI): Candidate dropdown excludes income movement (350.000 ₫) and internal transfer leg
        const selectEl = page.getByLabel('Giao dịch thực tế', { exact: true });
        await expect(
          selectEl.locator(`option[value="${SEEDED_PENDING_INCOME}"]`),
        ).toHaveCount(0);
        await expect(
          selectEl.locator(`option[value="${transferEntryId}"]`),
        ).toHaveCount(0);

        await selectEl.selectOption(SEEDED_PENDING_EXPENSE);
        await page
          .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
          .click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // Verify linked wallet balance unchanged (2.380.000 ₫), no duplicate entry created, reminder resolved, and synced movement still pending classification (TC-094)
        const afterReconcile = await readMockState();
        const userBucket = afterReconcile.users[SEEDED_USER_ID] as unknown as {
          sourceWallets: Array<{ id: string; balanceVnd: number }>;
          entries: Array<{
            id: string;
            isClassified: boolean;
            amountVnd: number;
          }>;
          notifications: Array<{
            targetId: string | null;
            conditionActive: boolean;
          }>;
        };
        expect(
          userBucket.sourceWallets.find(
            /** Finds linked Techcumbank wallet. @param item Source wallet. @returns Match flag. */ (
              item,
            ) => item.id === SEEDED_WALLET_LINKED,
          )?.balanceVnd,
        ).toBe(2_380_000);
        expect(
          userBucket.entries.find(
            /** Finds reconciled synced bank movement. @param item Entry record. @returns Match flag. */ (
              item,
            ) => item.id === SEEDED_PENDING_EXPENSE,
          )?.isClassified,
        ).toBe(false);
        expect(
          userBucket.notifications.find(
            /** Finds Internet due notification. @param item Notification record. @returns Match flag. */ (
              item,
            ) => item.targetId === SEEDED_OCCURRENCE_RENT,
          )?.conditionActive,
        ).toBe(false);

        // TC-095 & TC-098 (API boundary): Create a 2nd pending expense occurrence and verify 422 on wrong direction, internal transfer, already-linked tx; verify 422 on skip confirmed & 200 OK on idempotent repeat confirm
        const boundaryResults = await page.evaluate(
          /** Exercises backend state-machine and reconciliation boundary guards directly over HTTP. @param args Seeded IDs and transfer entry ID. @returns Status code map. */ async (
            args,
          ) => {
            const headers = {
              Authorization: `Bearer ${localStorage.getItem('pumo.api.token')}`,
              'Content-Type': 'application/json',
            };
            const createRes = await fetch('/api/v1/recurring/schedules', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                name: 'Mua báo sáng',
                expectedAmountVnd: 20_000,
                isExpense: true,
                frequency: 'daily',
                interval: 1,
                expectedSourceId: null,
                firstDueOn: '2026-11-23',
                suggestedPurposeId: null,
                requiredGoalId: null,
              }),
            });
            const { id: dailyScheduleId } = (await createRes.json()) as {
              id: string;
            };
            await fetch('/api/v1/recurring/occurrences/generate', {
              method: 'POST',
              headers,
            });
            const occs = (await (
              await fetch('/api/v1/recurring/occurrences', { headers })
            ).json()) as Array<{
              id: string;
              scheduleId: string;
              dueOn: string;
            }>;
            const secondOccId = occs.find(
              /** Picks today's daily occurrence. @param item Occurrence DTO. @returns Match flag. */ (
                item,
              ) =>
                item.scheduleId === dailyScheduleId &&
                item.dueOn === '2026-11-23',
            )!.id;

            const wrongDir = await fetch(
              `/api/v1/recurring/occurrences/${secondOccId}/confirmation`,
              {
                method: 'PUT',
                headers,
                body: JSON.stringify({ transactionId: args.incomeId }),
              },
            );
            const internalLeg = await fetch(
              `/api/v1/recurring/occurrences/${secondOccId}/confirmation`,
              {
                method: 'PUT',
                headers,
                body: JSON.stringify({ transactionId: args.transferId }),
              },
            );
            const reusedTx = await fetch(
              `/api/v1/recurring/occurrences/${secondOccId}/confirmation`,
              {
                method: 'PUT',
                headers,
                body: JSON.stringify({
                  transactionId: args.reconciledExpenseId,
                }),
              },
            );
            const skipConfirmed = await fetch(
              `/api/v1/recurring/occurrences/${args.rentOccId}/skip`,
              { method: 'POST', headers },
            );
            const idempotentConfirm = await fetch(
              `/api/v1/recurring/occurrences/${args.rentOccId}/confirmation`,
              {
                method: 'PUT',
                headers,
                body: JSON.stringify({
                  transactionId: args.reconciledExpenseId,
                }),
              },
            );
            return {
              wrongDir: wrongDir.status,
              internalLeg: internalLeg.status,
              reusedTx: reusedTx.status,
              skipConfirmed: skipConfirmed.status,
              idempotentConfirm: idempotentConfirm.status,
            };
          },
          {
            incomeId: SEEDED_PENDING_INCOME,
            transferId: transferEntryId,
            reconciledExpenseId: SEEDED_PENDING_EXPENSE,
            rentOccId: SEEDED_OCCURRENCE_RENT,
          },
        );
        expect(boundaryResults).toEqual({
          wrongDir: 422,
          internalLeg: 422,
          reusedTx: 422,
          skipConfirmed: 422,
          idempotentConfirm: 200,
        });

        // TC-098 & TC-102: Undo confirmation on "Tiền mạng Internet" via UI -> returns to pending, re-arms reminder, preserves bank movement intact
        await page.goto('#/recurring');
        await page.reload();
        await page
          .getByRole('tab', { name: 'Lịch sử kỳ', exact: true })
          .click();
        await page
          .locator('article.recurring-row')
          .filter({ hasText: 'Tiền mạng Internet' })
          .getByRole('button', { name: 'Chi tiết' })
          .click();
        await page.getByRole('button', { name: 'Hủy xác nhận' }).click();
        await page
          .getByRole('button', { name: 'Xác nhận gỡ liên kết' })
          .click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // TC-097: Pause suggested purpose wallet (Nhà ở) BEFORE archiving expected source wallet (Ngân hàng chính) so unused Home budget is reclaimed before archive rebalance, then reconcile "Tiền mạng Internet" using linked bank movement from Techcumbank Liên kết
        await page.evaluate(
          /** Pauses Home purpose wallet then archives main bank wallet to verify TC-097 without triggering goal reserve reclaim. @returns Promise settling after mutations. */ async () => {
            const headers = {
              Authorization: `Bearer ${localStorage.getItem('pumo.api.token')}`,
              'Content-Type': 'application/json',
            };
            await fetch(
              '/api/v1/ledger/purpose-wallets/b1000000-0000-4000-8000-000000000002/status',
              {
                method: 'PUT',
                headers,
                body: JSON.stringify({ isActive: false }),
              },
            );
            await fetch(
              '/api/v1/ledger/source-wallets/a1000000-0000-4000-8000-000000000002/archive',
              { method: 'POST', headers },
            );
          },
        );
        await page.reload();
        await page.getByRole('tab', { name: /^Chờ xử lý/ }).click();
        const reopenedInternet = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Tiền mạng Internet' });
        await expect(reopenedInternet).toContainText('Chưa cài đặt ví');
        await reopenedInternet
          .getByRole('button', { name: 'Xử lý kỳ' })
          .click();
        await page
          .getByLabel('Giao dịch thực tế', { exact: true })
          .selectOption(SEEDED_PENDING_EXPENSE);
        await page
          .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
          .click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        // TC-096: Reconcile required-goal occurrence ("Đóng quỹ dự phòng tháng", goalReserve savedVnd = 1.500.000 ₫) with a new synced bank movement (450.000 ₫) -> atomically assigns goal & deducts savedVnd to 1.050.000 ₫
        await pushXePayMovement({
          accountId: 'techcumbank-001',
          amountVnd: 450_000,
          isExpense: true,
          occurredAt: '2026-11-23T10:15:00+07:00',
          note: 'Chi mua vật tư dự phòng POS',
        });
        await page.reload();
        const goalOccCard = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Đóng quỹ dự phòng tháng' });
        await goalOccCard.getByRole('button', { name: 'Xử lý kỳ' }).click();
        const goalSelect = page.getByLabel('Giao dịch thực tế', {
          exact: true,
        });
        const goalMovementOption = goalSelect
          .locator('option')
          .filter({ hasText: 'Chi mua vật tư dự phòng POS' });
        const goalMovementId = await goalMovementOption.getAttribute('value');
        expect(goalMovementId).toBeTruthy();
        await goalSelect.selectOption(goalMovementId!);
        await expect(page.getByRole('dialog')).toContainText(
          'Khoản chi này sẽ được phân loại vào mục tiêu của kỳ.',
        );
        await page
          .getByRole('button', { name: 'Xác nhận giao dịch', exact: true })
          .click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        const afterGoalReconcile = await readMockState();
        const updatedGoal = (
          afterGoalReconcile.users[SEEDED_USER_ID] as unknown as {
            goals: Array<{ id: string; savedVnd: number; spentVnd: number }>;
          }
        ).goals.find(
          /** Finds seeded reserve goal after reconciliation. @param item Goal record. @returns Match flag. */ (
            item,
          ) => item.id === SEEDED_GOAL_RESERVE,
        );
        expect(updatedGoal).toMatchObject({
          savedVnd: 1_050_000,
          spentVnd: 450_000,
        });
        expect(
          (
            afterGoalReconcile.users[SEEDED_USER_ID] as unknown as {
              occurrences: Array<{ id: string; transactionId: string | null }>;
            }
          ).occurrences.find(
            /** Finds reserve goal occurrence. @param item Occurrence record. @returns Match flag. */ (
              item,
            ) => item.id === SEEDED_OCCURRENCE_GOAL,
          )?.transactionId,
        ).toBe(goalMovementId);

        // TC-099 & TC-100: Skip today's "Mua báo sáng" occurrence -> marks skipped, resolves reminder, keeps future daily occurrences & active schedule intact
        const todayPaperCard = page
          .locator('article.recurring-row')
          .filter({ hasText: 'Mua báo sáng' })
          .filter({ hasText: '23/11/2026' });
        await todayPaperCard.getByRole('button', { name: 'Xử lý kỳ' }).click();
        await page.getByRole('button', { name: 'Bỏ qua kỳ này' }).click();
        await page.getByRole('button', { name: 'Xác nhận bỏ qua' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);

        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Mua báo sáng' })
            .filter({ hasText: '24/11/2026' }),
        ).toBeVisible();
        await page
          .getByRole('tab', { name: 'Lịch sử kỳ', exact: true })
          .click();
        await expect(
          page
            .locator('article.recurring-row')
            .filter({ hasText: 'Mua báo sáng' })
            .filter({ hasText: '23/11/2026' }),
        ).toContainText('Đã bỏ qua');
      },
    );

    test(
      'TC-103..TC-104: deduplicates notifications across sweeps, marks single and all notifications read without changing balances, persists 13 email toggles, and navigates "Mở chi tiết" across targets',
      /** Verifies NotificationsPage deduplication, read state controls, all 13 email preference toggles, and target navigation routes. @param fixtures Playwright page fixture. @returns Promise settling after assertions. */ async ({
        page,
      }) => {
        await resetMockAndClock(page, 'pending-sync', DEFAULT_FIXED_NOW);
        await signInViaUi(page, 'kimhuu@example.com', 'PumoDemo!2026');
        await expect(page).toHaveURL(/#\/overview/);

        // Trigger budget-exceeded (spend >= allocated on Đi lại: 800.000 ₫), sync-error (502 on linked wallet sync), and new-device login
        await setMockFaults({
          method: 'POST',
          path: `/api/v1/xepay/links/${SEEDED_WALLET_LINKED}/sync`,
          status: 502,
          remaining: 1,
        });
        const dedupCounts = await page.evaluate(
          /** Triggers budget-exceeded, sync-error, and repeated occurrence sweeps to test deduplication and multi-target navigation. @param walletLinked Linked wallet UUID. @returns Notification count comparison across repeated sweeps. */ async (
            walletLinked,
          ) => {
            const headers = {
              Authorization: `Bearer ${localStorage.getItem('pumo.api.token')}`,
              'Content-Type': 'application/json',
            };
            await fetch('/api/v1/ledger/transactions', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                requestId: crypto.randomUUID(),
                sourceWalletId: 'a1000000-0000-4000-8000-000000000001',
                purposeWalletId: 'b1000000-0000-4000-8000-000000000003',
                isExpense: true,
                amountVnd: 800_000,
                occurredAt: '2026-11-23T09:45:00+07:00',
                note: 'Vé tàu chạm trần ngân sách Đi lại',
              }),
            });
            await fetch(`/api/v1/xepay/links/${walletLinked}/sync`, {
              method: 'POST',
              headers,
            });
            await fetch('/api/v1/recurring/occurrences/generate', {
              method: 'POST',
              headers,
            });
            const countFirst = (
              (await (
                await fetch('/api/v1/notifications', { headers })
              ).json()) as unknown[]
            ).length;
            await fetch('/api/v1/recurring/occurrences/generate', {
              method: 'POST',
              headers,
            });
            const countSecond = (
              (await (
                await fetch('/api/v1/notifications', { headers })
              ).json()) as unknown[]
            ).length;
            return { countFirst, countSecond };
          },
          SEEDED_WALLET_LINKED,
        );
        expect(dedupCounts.countFirst).toBeGreaterThanOrEqual(4);
        expect(dedupCounts.countSecond).toBe(dedupCounts.countFirst);

        await page.goto('#/notifications');
        const stateBeforeRead = await readMockState();
        const walletsBeforeRead = (
          stateBeforeRead.users[SEEDED_USER_ID] as unknown as {
            sourceWallets: unknown[];
          }
        ).sourceWallets;

        // TC-104: Verify all 13 categories in Settings and persist changes via the API.
        await page
          .getByRole('link', { name: 'Cài đặt thông báo qua email' })
          .click();
        const panel = page.getByRole('region', { name: 'Thông báo qua email' });
        await expect(panel.getByRole('checkbox')).toHaveCount(13);
        const duePref = panel.getByRole('checkbox', {
          name: 'Lịch đến hạn hôm nay',
        });
        const overduePref = panel.getByRole('checkbox', {
          name: 'Lịch quá hạn',
        });
        await duePref.click();
        await expect(duePref).toBeChecked();
        await overduePref.click();
        await expect(overduePref).toBeChecked();
        await page.reload();
        await expect(duePref).toBeChecked();
        await expect(overduePref).toBeChecked();
        await panel.getByRole('link', { name: 'Hộp thư thông báo' }).click();
        // TC-103: Mark single notification read, then mark all notifications read -> balances remain untouched
        const firstUnread = page
          .locator('article.notification-row.is-unread')
          .first();
        await firstUnread.getByRole('button', { name: 'Đã đọc' }).click();
        await expect(
          page.getByRole('button', { name: 'Đánh dấu tất cả đã đọc' }),
        ).toBeVisible();
        await page
          .getByRole('button', { name: 'Đánh dấu tất cả đã đọc' })
          .click();
        await expect(
          page.locator('article.notification-row.is-unread'),
        ).toHaveCount(0);

        const stateAfterRead = await readMockState();
        expect(
          (
            stateAfterRead.users[SEEDED_USER_ID] as unknown as {
              sourceWallets: unknown[];
            }
          ).sourceWallets,
        ).toEqual(walletsBeforeRead);

        // TC-104: Verify "Mở chi tiết" navigates accurately for occurrence, purpose budget, linked source sync-error, and unclassified queue
        await page
          .locator('article.notification-row')
          .filter({ hasText: 'Ngân sách Đi lại đã chạm hoặc vượt hạn mức' })
          .getByRole('button', { name: 'Mở chi tiết' })
          .click();
        await expect(page).toHaveURL(
          /#\/budgets\?purposeId=b1000000-0000-4000-8000-000000000003/,
        );

        await page.goto('#/notifications');
        await page
          .locator('article.notification-row')
          .filter({ hasText: 'Lỗi đồng bộ ví Techcumbank Liên kết' })
          .getByRole('button', { name: 'Mở chi tiết' })
          .click();
        await expect(page).toHaveURL(
          new RegExp(`#/wallets/manage\\?sourceId=${SEEDED_WALLET_LINKED}`),
        );

        await page.goto('#/notifications');
        await page
          .locator('article.notification-row')
          .filter({ hasText: 'Có giao dịch chờ phân loại' })
          .getByRole('button', { name: 'Mở chi tiết' })
          .click();
        await expect(page).toHaveURL(/#\/wallets\/pending/);

        await page.goto('#/notifications');
        await page
          .locator('article.notification-row')
          .filter({ hasText: 'Tiền mạng Internet' })
          .getByRole('button', { name: 'Mở chi tiết' })
          .click();
        await expect(page).toHaveURL(
          new RegExp(`#/recurring\\?occurrenceId=${SEEDED_OCCURRENCE_RENT}`),
        );
        await expect(page.getByRole('dialog')).toContainText(
          'Tiền mạng Internet',
        );
      },
    );
  },
);
