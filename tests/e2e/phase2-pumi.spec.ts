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
  await expect(page.locator('.pumi-streak')).toBeVisible();
  await expect(page.locator('.pumi-streak')).toContainText(/Chuỗi \d+ ngày/);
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
  await expect(
    page.locator('.pumi-answer').last().locator('.pumi-suggestion-card'),
  ).toBeVisible();
  await expect(
    page
      .locator('.pumi-answer')
      .last()
      .locator('.pumi-bubble-actions')
      .getByRole('button', { name: 'Mở Phân bổ để kiểm tra', exact: true }),
  ).toBeVisible();
  const saved = await readOwnerLedger(page);
  expect(saved.transactions).toEqual(before.transactions);
  expect(saved.allocations).toEqual(before.allocations);
  await page
    .getByRole('button', { name: 'Mở Phân bổ để kiểm tra', exact: true })
    .click();
  await expect(page).toHaveURL(/#\/pumi/);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByLabel('Số tiền bổ sung', { exact: true })).toHaveValue(
    '200000',
  );
  expect((await readOwnerLedger(page)).allocations).toEqual(before.allocations);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Hủy', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/pumi/);
  await page.goto(
    './#/budgets?action=allocate&purposeId=purpose-food&amount=200000',
  );
  await expect(page.getByLabel('Số tiền bổ sung', { exact: true })).toHaveValue(
    '200000',
  );
}
test(
  'U503 U504 U505 query, compare and suggest from the live ledger without automatic money writes',
  queries,
);

/** Upload recognized content and exercise capture cancellation, retake and final confirmation. @param context Isolated browser. @returns Exactly one confirmed receipt expense. */
async function receipts({ page }: { page: Page }): Promise<void> {
  await login(page, '/pumi?demoTools=1');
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

test(
  'U506 camera permission denial falls back cleanly to receipt upload',
  /** Verifies camera denial fallback opens the upload flow cleanly. @param args Playwright test fixtures. @returns Promise settling when assertions pass. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/pumi?demoTools=1');
    await page
      .getByRole('button', { name: 'Chụp hóa đơn', exact: true })
      .click();
    await page
      .getByRole('button', {
        name: 'Mô phỏng từ chối / không camera',
        exact: true,
      })
      .click();
    await expect(page.getByRole('alert')).toContainText(
      'Camera không khả dụng',
    );
    await page
      .getByRole('button', { name: 'Chuyển sang tải ảnh', exact: true })
      .click();
    await expect(page.locator('.capture-frame')).toHaveCount(0);
    expect((await readOwnerLedger(page)).transactions).toHaveLength(24);
  },
);

test(
  'U506 stops camera tracks when late getUserMedia resolves after cancel or unmount',
  /** Verifies delayed camera permission resolution stops tracks cleanly after cancel. @param args Playwright fixtures. @returns Promise settling when track stop assertions pass. */ async ({
    page,
  }) => {
    await page.addInitScript(
      /** Installs deferred getUserMedia stub tracking track.stop invocations. @returns No value. */ () => {
        const win = window as unknown as {
          __stopCount: number;
          __resolveCamera?: () => void;
          __cameraRequested?: boolean;
        };
        win.__stopCount = 0;
        const track = {
          stop: /** Counts track stop calls. @returns No value. */ () => {
            win.__stopCount += 1;
          },
        };
        const fakeDevices = {
          /** Defers camera stream resolution until test triggers it. @returns Promise of mock MediaStream. */
          getUserMedia: () => {
            win.__cameraRequested = true;
            return new Promise(
              /** Defers camera stream resolution callback. @param resolve Resolves fake stream. @returns No value. */ (
                resolve,
              ) => {
                win.__resolveCamera =
                  /** Resolves delayed camera permission promise. @returns No value. */ () => {
                    resolve({
                      getTracks:
                        /** Returns single mock track. @returns Array with track. */ () => [
                          track,
                        ],
                    });
                  };
              },
            );
          },
        };
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: fakeDevices,
        });
      },
    );
    await pinDemoClock(page);
    await login(page, '/pumi?demoTools=1');
    await page
      .getByRole('button', { name: 'Chụp hóa đơn', exact: true })
      .click();
    await page.getByRole('button', { name: 'Mở camera', exact: true }).click();
    await page.waitForFunction(
      /** Waits until getUserMedia is invoked. @returns Boolean flag. */ () =>
        Boolean(
          (window as unknown as { __cameraRequested?: boolean })
            .__cameraRequested,
        ),
    );
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();
    await page.evaluate(
      /** Resolves late getUserMedia stream after unmount. @returns No value. */ () => {
        (
          window as unknown as { __resolveCamera?: () => void }
        ).__resolveCamera?.();
      },
    );
    await expect
      .poll(
        /** Reads number of stopped camera tracks. @returns Stop call count. */ () =>
          page.evaluate(
            /** Returns __stopCount from window. @returns Count. */ () =>
              (window as unknown as { __stopCount: number }).__stopCount,
          ),
      )
      .toBe(1);
  },
);

test(
  'U506 stale toBlob callback does not stop a newly opened camera stream',
  /** Verifies slow toBlob callback from an earlier shot leaves a newly opened stream running. @param args Playwright fixtures. @returns Promise settling when new stream remains active. */ async ({
    page,
  }) => {
    await page.addInitScript(
      /** Installs controllable two-stream camera and deferred canvas.toBlob hooks. @returns No value. */ () => {
        const win = window as unknown as {
          __streamStops: number[];
          __resolveToBlob?: () => void;
        };
        win.__streamStops = [];
        let streamIndex = 0;
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: {
            /** Issues distinct mock MediaStreams per open call. @returns Promise of mock stream. */
            getUserMedia: () => {
              const idx = streamIndex++;
              win.__streamStops[idx] = 0;
              const track = {
                stop: /** Tracks stop calls for this stream instance. @returns No value. */ () => {
                  win.__streamStops[idx] += 1;
                },
              };
              const s = new MediaStream();
              s.getTracks =
                /** Returns track array. @returns Array of one mock track. */ () => [
                  track,
                ];
              return Promise.resolve(s);
            },
          },
        });
        HTMLCanvasElement.prototype.toBlob =
          /** Defers first canvas encoding until test resolves it. @param cb Blob callback. @returns No value. */ function (
            cb,
          ) {
            win.__resolveToBlob =
              /** Delivers late encoded blob for cancelled shot. @returns No value. */ () => {
                cb(new Blob(['fake'], { type: 'image/jpeg' }));
              };
          };
      },
    );
    await pinDemoClock(page);
    await login(page, '/pumi?demoTools=1');
    await page
      .getByRole('button', { name: 'Chụp hóa đơn', exact: true })
      .click();
    await page.getByRole('button', { name: 'Mở camera', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Chụp', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Chụp', exact: true }).click();
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();
    await page.getByRole('button', { name: 'Mở camera', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Chụp', exact: true }),
    ).toBeVisible();

    await page.evaluate(
      /** Resolves delayed toBlob from cancelled first capture. @returns No value. */ () => {
        (
          window as unknown as { __resolveToBlob?: () => void }
        ).__resolveToBlob?.();
      },
    );

    // Give browser microtask/callback queue a brief beat and verify stream #2 was NOT stopped
    await expect(
      page.getByRole('button', { name: 'Chụp', exact: true }),
    ).toBeVisible();
    const stops = await page.evaluate(
      /** Reads stop counters per opened stream. @returns Array of stop counts. */ () =>
        (window as unknown as { __streamStops: number[] }).__streamStops,
    );
    expect(stops[0]).toBe(1);
    expect(stops[1]).toBe(0);
  },
);
