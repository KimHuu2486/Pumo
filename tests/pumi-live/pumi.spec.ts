/** Purpose: Verify U501–U506 against real browser, API, database and FastAPI processes. */
import { expect, test, type APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ledgerApi } from '../e2e-api/helpers';
import { start, stop, interrupt, password, verify } from './stack';

const api = 'http://127.0.0.1:3198/api/v1/';
const local = 'http://127.0.0.1:3199/api/v1/';
const gemini = 'http://127.0.0.1:3200/api/v1/';
const mixed = 'http://127.0.0.1:3201/api/v1/';
const text = 'pumi/drafts/text';
const receipt = 'pumi/drafts/receipt';
const usage = 'pumi/usage/today';
const wallet = { name: 'Tiền mặt', openingBalanceVnd: 500000 };

/** Make a fresh recognition. @returns A request with a unique idempotency key. */
function message() {
  return { requestId: randomUUID(), text: 'Chi 50k ăn trưa' };
}

/** Prepare a verified account with a real wallet. @param request HTTP client. @param user Fixture login. @returns Session headers. */
async function prepare(request: APIRequestContext, user: string) {
  const login = await request.post(api + 'identity/login', {
    data: { email: user + '@example.com', password },
  });
  expect(login.ok()).toBeTruthy();
  const headers = {
    Authorization: 'Bearer ' + (await login.json()).accessToken,
  };
  expect(
    (
      await request.post(api + 'ledger/source-wallets', {
        headers,
        data: wallet,
      })
    ).ok(),
  ).toBeTruthy();
  return headers;
}

test(
  'Pumi live provider migration',
  /** Exercise one isolated deployment through provider switches. @param fixtures Browser and HTTP clients. @returns Promise resolving after persisted checks. */ async ({
    page,
    request,
  }) => {
    try {
      await start();
      await page.goto('#/login');
      await page.getByLabel('Email').fill('browser@example.com');
      await page.getByLabel('Mật khẩu').fill(password);
      await page
        .getByRole('button', { name: 'Đăng nhập', exact: true })
        .click();
      await expect(page).toHaveURL(/#\/overview/);
      const source = await ledgerApi<{ id: string }>(
        page,
        'ledger/source-wallets',
        'POST',
        wallet,
        201,
      );
      const purpose = await ledgerApi<{ id: string }>(
        page,
        'ledger/purpose-wallets',
        'POST',
        { name: 'Ăn uống' },
        201,
      );
      await page.goto('#/pumi');
      await page.getByLabel('Yêu cầu của bạn').fill('Số dư ví Tiền mặt?');
      const answer = page.waitForResponse(/pumi\/assistant\/query$/);
      await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
      expect((await (await answer).json()).answer.wallets[0].balanceVnd).toBe(
        500000,
      );
      await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();

      const open = page.getByRole('button', {
        name: 'Chụp hóa đơn',
        exact: true,
      });
      await page.context().grantPermissions([]);
      await open.click();
      await expect(
        page.getByText(/Camera không khả dụng hoặc bị từ chối/),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Chuyển sang tải ảnh' }).click();
      await page
        .getByLabel('Chọn ảnh hóa đơn')
        .setInputFiles('apps/pumi-agent/tests/fixtures/one.png');
      await expect(
        page.getByAltText('Ảnh hóa đơn vừa tải, chưa nhận diện'),
      ).toBeVisible();
      await page.context().grantPermissions(['camera']);
      await page.reload();
      await expect(page.getByText('1/15 lượt hôm nay')).toBeVisible();
      expect(
        await page.evaluate(
          /** Check Chromium's actual camera permission after reload. @returns Browser permission. */
          async () =>
            (
              await navigator.permissions.query({
                name: 'camera' as PermissionName,
              })
            ).state,
        ),
      ).toBe('granted');
      await open.click();
      const snap = page.getByRole('button', { name: 'Chụp', exact: true });
      await expect(snap).toBeEnabled();
      await page
        .getByRole('dialog', { name: 'Chụp hóa đơn' })
        .getByRole('button', { name: 'Đóng', exact: true })
        .click();
      await expect(snap).toBeHidden();
      await page.context().clearPermissions();
      await page.context().grantPermissions([]);
      await open.click();
      await expect(
        page.getByText(/Camera không khả dụng hoặc bị từ chối/),
      ).toBeVisible();
      await page.context().grantPermissions(['camera']);
      await page.getByRole('button', { name: 'Thử mở lại camera' }).click();
      await snap.click();
      await page.getByRole('button', { name: 'Chụp lại' }).click();
      await snap.click();
      expect(await ledgerApi(page, usage)).toBe(1);
      const capture = page.waitForResponse(/pumi\/drafts\/receipt$/);
      await page.getByRole('button', { name: 'Dùng ảnh', exact: true }).click();
      const photo = await (await capture).json();
      expect(photo).toMatchObject({
        amountVnd: 42000,
        merchant: 'PUMI TEST SHOP',
        receiptDate: '2026-11-21',
      });
      expect(Date.parse(photo.expiresAt) - Date.now()).toBeGreaterThan(
        23 * 3600000,
      );
      expect(await ledgerApi(page, usage)).toBe(2);

      const data = message();
      const token = await page.evaluate(
        /** Retrieve the isolated UI session. @returns Access token. */ () =>
          sessionStorage.getItem('pumo.api.token') ??
          localStorage.getItem('pumo.api.token'),
      );
      const headers = { Authorization: 'Bearer ' + token };
      // Let Kestrel commit, then drop the response before the page can receive it.
      let draft;
      await page.route(
        '**/api/v1/' + text,
        /** Drop one committed result. @param route Browser request. @returns Network abort. */ async (
          route,
        ) => {
          const response = await route.fetch();
          expect(response.status()).toBe(200);
          draft = await response.json();
          await route.abort('connectionreset');
        },
        { times: 1 },
      );
      const lost = await page.evaluate(
        /** Post from the signed-in page. @param input Request metadata. @returns Whether the connection failed. */ async (
          input,
        ) => {
          try {
            await fetch('/api/v1/' + input.text, {
              method: 'POST',
              headers: { ...input.headers, 'Content-Type': 'application/json' },
              body: JSON.stringify(input.data),
            });
            return false;
          } catch {
            return true;
          }
        },
        { headers, text, data },
      );
      expect(lost).toBe(true);
      const replay = await request.post(local + text, { headers, data });
      const saved = await replay.json();
      expect(saved).toEqual(draft);
      expect(saved.amountVnd).toBe(50000);
      const conflict = await request.post(api + text, {
        headers,
        data: { ...data, text: 'Chi 80k' },
      });
      expect(conflict.status()).toBe(422);
      const confirmation = {
        sourceWalletId: source.id,
        purposeWalletId: purpose.id,
        isExpense: true,
        amountVnd: 50000,
        occurredAt: new Date(Date.now() - 60000).toISOString(),
      };
      const path = 'pumi/drafts/' + saved.id + '/confirmation';
      const first = await request.put(local + path, {
        headers,
        data: confirmation,
      });
      expect(first.ok()).toBeTruthy();
      const repeated = await request.put(api + path, {
        headers,
        data: confirmation,
      });
      expect((await repeated.json()).transactionId).toEqual(
        (await first.json()).transactionId,
      );
      expect(await ledgerApi(page, usage)).toBe(3);
      expect(
        (
          await ledgerApi<{ balanceVnd: number }[]>(
            page,
            'ledger/source-wallets',
          )
        )[0].balanceVnd,
      ).toBe(450000);

      const other = await prepare(request, 'other');
      const denied = await request.get(api + 'pumi/drafts/' + saved.id, {
        headers: other,
      });
      expect(denied.status()).toBe(422);
      expect((await denied.json()).detail).toBe('Không tìm thấy bản nháp.');
      const png = readFileSync(
        'apps/pumi-agent/tests/fixtures/one.png',
      ).toString('base64');
      for (const origin of [api, gemini, mixed, local]) {
        const res = await request.post(origin + text, {
          headers: other,
          data: message(),
        });
        expect(await res.json()).toMatchObject({
          amountVnd: 50000,
          isExpense: true,
          expiresAt: null,
        });
        const bill = await request.post(origin + receipt, {
          headers: other,
          data: { requestId: randomUUID(), mimeType: 'image/png', image: png },
        });
        if (origin === local) expect(bill.status()).toBe(503);
        else
          expect(await bill.json()).toMatchObject({
            amountVnd: 42000,
            merchant: 'PUMI TEST SHOP',
            receiptDate: '2026-11-21',
          });
      }
      expect(
        await (await request.get(api + usage, { headers: other })).json(),
      ).toBe(7);
      for (const origin of [local, gemini, mixed]) {
        const answer = await request.post(origin + 'pumi/assistant/query', {
          headers: other,
          data: { requestId: randomUUID(), text: 'Số dư ví Tiền mặt?' },
        });
        expect((await answer.json()).answer.wallets[0].balanceVnd).toBe(500000);
      }
      const missingPurpose = await request.post(api + 'pumi/assistant/query', {
        headers: other,
        data: { requestId: randomUUID(), text: 'Gợi ý ngân sách' },
      });
      expect(await missingPurpose.json()).toMatchObject({
        kind: 'clarify',
        suggestion: null,
      });
      const created = await request.post(api + 'ledger/purpose-wallets', {
        headers: other,
        data: { name: 'Ăn uống' },
      });
      expect(created.status()).toBe(201);
      for (const query of [
        'Tổng chi tháng này',
        'So sánh chi tiêu',
        'Gợi ý ngân sách',
      ]) {
        const response = await request.post(api + 'pumi/assistant/query', {
          headers: other,
          data: { requestId: randomUUID(), text: query },
        });
        const result = await response.json();
        if (query.startsWith('Tổng'))
          expect(result).toMatchObject({
            kind: 'answer',
            answer: { totalExpenseVnd: 0 },
          });
        if (query.startsWith('So'))
          expect(result).toMatchObject({
            kind: 'compare',
            compare: { baseIsZero: true, changePercent: null },
          });
        if (query.startsWith('Gợi'))
          expect(result).toMatchObject({
            kind: 'suggestion',
            suggestion: { canApply: false, confirmedBalanceVnd: 500000 },
          });
      }
      const limited = await prepare(request, 'limit');
      const same = message();
      for (let i = 0; i < 13; i++) {
        const result = await request.post(mixed + text, {
          headers: limited,
          data: same,
        });
        expect(result.status()).toBe(i < 12 ? 200 : 429);
      }
      expect(
        await (await request.get(api + usage, { headers: limited })).json(),
      ).toBe(1);
      const quota = await prepare(request, 'quota');
      for (let i = 0; i < 14; i++) {
        expect(
          (
            await request.post(local + text, {
              headers: quota,
              data: message(),
            })
          ).ok(),
        ).toBeTruthy();
      }
      const race = await Promise.all([
        request.post(api + text, {
          headers: quota,
          data: { ...message(), text: 'Chi 50k lượt cuối' },
        }),
        request.post(mixed + text, {
          headers: quota,
          data: { ...message(), text: 'Chi 50k lượt cuối' },
        }),
      ]);
      expect(
        race
          .map(
            /** Read response status. @param r API result. @returns HTTP code. */ (
              r,
            ) => r.status(),
          )
          .sort(),
      ).toEqual([200, 422]);
      expect(
        await (await request.get(api + usage, { headers: quota })).json(),
      ).toBe(15);

      const pending = { requestId: randomUUID(), text: 'Chi 50k chờ' };
      const failure = request.post(api + text, { headers, data: pending });
      await interrupt();
      expect((await failure).status()).toBe(502);
      const offlineReplay = await request.put(api + path, {
        headers,
        data: confirmation,
      });
      expect((await offlineReplay.json()).transactionId).toBe(
        (await first.json()).transactionId,
      );
      expect(await ledgerApi(page, usage)).toBe(3);
      expect(
        (await request.post(local + text, { headers, data: pending })).ok(),
      ).toBeTruthy();
      const cancel = await request.post(
        api + 'pumi/drafts/' + photo.id + '/cancel',
        { headers },
      );
      expect(cancel.ok()).toBeTruthy();
      expect(await ledgerApi(page, usage)).toBe(4);
      const compare = await request.post(api + 'pumi/assistant/compare', {
        headers,
        data: {
          requestId: randomUUID(),
          firstFrom: '2025-01-01',
          firstTo: '2025-01-31',
          secondFrom: '2025-02-01',
          secondTo: '2025-02-28',
        },
      });
      expect(await compare.json()).toMatchObject({
        kind: 'compare',
        usageToday: 5,
        compare: { baseIsZero: true, changePercent: null },
      });
      await page.close();
      await verify();
    } finally {
      await stop();
    }
  },
);
