/** Purpose: Verify the floating Pumi chat panel opens in place, shares conversation state with /pumi, survives desktop navigation, prefills without sending and restores focus on Escape. */
import { expect, test, type Locator } from '@playwright/test';
import { login, pinDemoClock } from './prototype-helpers';

test.describe(
  'Floating Pumi chat panel',
  /** Groups floating Pumi chat panel E2E tests. @returns Nothing. */ () => {
    test(
      'launcher opens chat in place',
      /** Verifies tapping the floating launcher opens the Pumi dialog without navigating away from /overview on desktop. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        test.skip(
          (page.viewportSize()?.width ?? 1280) <= 900,
          'Floating Pumi launcher is desktop-only; mobile uses bottom-nav Pumi tab.',
        );
        await login(page, '/overview');
        await page
          .getByRole('button', { name: 'Mở chat với Pumi', exact: true })
          .click();
        await expect(
          page.getByRole('dialog', { name: 'Pumi', exact: true }),
        ).toBeVisible();
        await expect(page).toHaveURL(/#\/overview/);
      },
    );

    test(
      'panel and page share one conversation',
      /** Verifies a turn sent in the floating panel appears inside /pumi after clicking Open Pumi page. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        test.skip(
          (page.viewportSize()?.width ?? 1280) <= 900,
          'Floating Pumi launcher is desktop-only; mobile uses bottom-nav Pumi tab.',
        );
        await login(page, '/overview');
        await page
          .getByRole('button', { name: 'Mở chat với Pumi', exact: true })
          .click();
        const dialog = page.getByRole('dialog', { name: 'Pumi', exact: true });
        await dialog
          .getByLabel('Yêu cầu của bạn')
          .fill('Ví Tiền mặt còn bao nhiêu?');
        await dialog
          .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
          .click();
        await expect(dialog.locator('.pumi-message--assistant')).toHaveCount(1);

        await dialog
          .getByRole('button', { name: 'Mở trang Pumi', exact: true })
          .click();
        await expect(page).toHaveURL(/#\/pumi$/);
        await expect(page.locator('.pumi-thread')).toContainText(
          'Ví Tiền mặt còn bao nhiêu?',
        );
      },
    );

    test(
      'panel survives navigation',
      /** Verifies the desktop floating panel remains open with its messages when switching routes via the sidebar, and mobile keeps the conversation via the bottom-nav Pumi tab. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        const width = page.viewportSize()?.width ?? 1280;
        if (width <= 900) {
          await login(page, '/pumi');
          await page
            .getByLabel('Yêu cầu của bạn')
            .fill('Ví Tiền mặt còn bao nhiêu?');
          await page
            .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
            .click();
          await expect(page.locator('.pumi-message--assistant')).toHaveCount(1);
          await page
            .locator('.mobile-bottom-nav')
            .getByRole('link', { name: 'Ví' })
            .click();
          await expect(page).toHaveURL(/#\/wallets\/sources$/);
          await page
            .locator('.mobile-bottom-nav')
            .getByRole('link', { name: 'Pumi' })
            .click();
          await expect(page).toHaveURL(/#\/pumi$/);
          await expect(page.locator('.pumi-thread')).toContainText(
            'Ví Tiền mặt còn bao nhiêu?',
          );
          return;
        }

        await login(page, '/overview');
        await page
          .getByRole('button', { name: 'Mở chat với Pumi', exact: true })
          .click();
        const dialog = page.getByRole('dialog', { name: 'Pumi', exact: true });
        await dialog
          .getByLabel('Yêu cầu của bạn')
          .fill('Ví Tiền mặt còn bao nhiêu?');
        await dialog
          .getByRole('button', { name: 'Gửi yêu cầu', exact: true })
          .click();
        await expect(dialog.locator('.pumi-message--assistant')).toHaveCount(1);

        await page
          .locator('.sidebar')
          .getByRole('link', { name: 'Ví & Giao dịch' })
          .click();
        await expect(page).toHaveURL(/#\/wallets\/sources$/);
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('.pumi-message--user')).toContainText(
          'Ví Tiền mặt còn bao nhiêu?',
        );
      },
    );

    test(
      'overview Pumi card shows budget insight and opens receipt scan without sending',
      /** Verifies the redesigned Overview Pumi card displays the active budget insight, links to /budgets, and opens receipt scan without sending a user message. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        await pinDemoClock(page);
        await login(page, '/overview');
        const card = page.locator('.overview-pumi-card');
        await expect(
          card.getByRole('heading', { name: 'Pumi nhận thấy', exact: true }),
        ).toBeVisible();
        await expect(card).toContainText(/đã dùng \d+% hạn mức/);
        await expect(
          card.getByRole('link', { name: /Xem ngân sách/ }),
        ).toHaveAttribute('href', '#/budgets');
        await card
          .getByRole('button', { name: 'Quét hóa đơn', exact: true })
          .click();
        const dialog = page.getByRole('dialog', { name: 'Pumi', exact: true });
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('.pumi-message--user')).toHaveCount(0);
      },
    );

    test(
      'escape closes and returns focus',
      /** Verifies pressing Escape closes the floating panel and returns focus to the launcher button. @param fixtures Playwright page fixture. @returns Nothing. */ async ({
        page,
      }) => {
        test.skip(
          (page.viewportSize()?.width ?? 1280) <= 900,
          'Floating Pumi launcher is desktop-only; mobile uses bottom-nav Pumi tab.',
        );
        await login(page, '/overview');
        const launcher = page.getByRole('button', {
          name: 'Mở chat với Pumi',
          exact: true,
        });
        await launcher.click();
        const dialog = page.getByRole('dialog', { name: 'Pumi', exact: true });
        await expect(dialog).toBeVisible();

        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(launcher).toBeFocused();
      },
    );
  },
);

/** Create a receipt draft from the bundled sample inside the given conversation, cancel it and check the card. @param scope Conversation container. @returns Completion after assertions. */
async function cancelSampleDraft(scope: Locator): Promise<void> {
  const chooser = scope.page().waitForEvent('filechooser');
  await scope
    .getByRole('button', { name: 'Tải ảnh hóa đơn', exact: true })
    .click();
  await (
    await chooser
  ).setFiles('apps/web/src/assets/receipts/meal-sample.png');
  await scope
    .getByRole('button', { name: 'Nhận diện mẫu', exact: true })
    .click();
  const draft = scope.locator('.pumi-draft').last();
  await draft.getByRole('button', { name: 'Hủy nháp', exact: true }).click();
  await expect(draft.getByText('Đã hủy', { exact: true })).toBeVisible();
  await expect(
    draft.getByRole('button', { name: 'Kiểm tra và xác nhận', exact: true }),
  ).toHaveCount(0);
  await expect(
    draft.getByRole('button', { name: 'Hủy nháp', exact: true }),
  ).toHaveCount(0);
  const muted = await draft.evaluate(
    /** Compare the card text color with the muted ink token. @param node Draft card. @returns Whether the card uses the muted ink. */ (
      node,
    ) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--ink-3)';
      node.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return [...node.querySelectorAll('h2, p')].every(
        /** Check one text block. @param text Heading or paragraph. @returns Match flag. */ (
          text,
        ) => getComputedStyle(text).color === expected,
      );
    },
  );
  expect(muted).toBe(true);
}

test(
  'cancelled draft hides its actions',
  /** Cancels a sample receipt draft on the Pumi page and in the desktop floating panel. @param fixtures Playwright page fixture. @returns Completion after both surfaces. */ async ({
    page,
  }) => {
    await login(page, '/pumi');
    await cancelSampleDraft(page.locator('main'));
    if ((page.viewportSize()?.width ?? 1280) <= 900) {
      return;
    }
    await page.goto('./#/overview');
    await page
      .getByRole('button', { name: 'Mở chat với Pumi', exact: true })
      .click();
    await cancelSampleDraft(
      page.getByRole('dialog', { name: 'Pumi', exact: true }),
    );
  },
);
