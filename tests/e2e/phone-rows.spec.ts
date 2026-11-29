/** Purpose: Verify wallet type phrases, scrollable tab bars and the transaction action row on narrow screens (spec 13.4 points 5, 7, 8). */
import { expect, test } from '@playwright/test';
import { login, pinDemoClock } from './prototype-helpers';

test.describe('narrow laptop', /** Groups the wallet card check at a 150% laptop width. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 1260, height: 900 },
    isMobile: false,
    hasTouch: false,
  });

  test('wallet meta never breaks inside a phrase', /** Checks each phrase of the wallet type line stays on one line, even in a narrow card. @param args Playwright fixtures. @returns Completion after every card. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/wallets/sources');
    for (const width of [1260, 1080, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const phrases = page.locator('.wallet-card-identity .meta-phrase');
      await expect(phrases).toHaveCount(8);
      const broken = await phrases.evaluateAll(
        /** Find phrases taller than one text line. @param nodes Phrase spans. @returns Their text. */ (
          nodes,
        ) =>
          nodes
            .filter(
              /** Compare a phrase's height with one line. @param node Phrase. @returns Whether it spans two lines. */ (
                node,
              ) =>
                node.getBoundingClientRect().height >
                1.5 * parseFloat(getComputedStyle(node).lineHeight),
            )
            .map(
              /** Describe a wrapped phrase. @param node Phrase. @returns Text. */ (
                node,
              ) => node.textContent,
            ),
      );
      expect(broken, `at ${width}`).toEqual([]);
    }
  });
});

test.describe('phone', /** Groups phone row checks with real phone emulation. @returns Nothing. */ () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  test('tabs scroll the active tab into view', /** Opens the last planning tab on a narrow phone and checks it is fully visible with a fade on the hidden side. @param args Playwright fixtures. @returns Completion after geometry checks. */ async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await pinDemoClock(page);
    await login(page, '/budgets/history');
    const bar = page.locator('[data-page-tabs]');
    await expect(bar).toBeVisible();
    await expect
      .poll(
        /** Read tab bar geometry once scrolled. @returns Overflow, visibility and mask facts. */ () =>
          bar.evaluate(
            /** Describe the bar and its active tab. @param node Tab bar. @returns Facts. */ (
              node,
            ) => {
              const active = node
                .querySelector('.active')!
                .getBoundingClientRect();
              const frame = node.getBoundingClientRect();
              return {
                overflowing: node.scrollWidth > node.clientWidth + 1,
                activeInside:
                  active.left >= frame.left - 0.5 &&
                  active.right <= frame.right + 0.5,
                fade: node.getAttribute('data-fade'),
                masked: getComputedStyle(node).maskImage !== 'none',
              };
            },
          ),
      )
      .toEqual({
        overflowing: true,
        activeInside: true,
        fade: 'left',
        masked: true,
      });
    await bar.evaluate(
      /** Scroll back to the first tab. @param node Tab bar. @returns Nothing. */ (
        node,
      ) => {
        node.scrollLeft = 0;
      },
    );
    await expect(bar).toHaveAttribute('data-fade', 'right');
    await expect(
      page.getByRole('link', { name: 'Lịch sử phân bổ' }),
    ).toHaveText('Lịch sử phân bổ');

    await page.setViewportSize({ width: 768, height: 900 });
    await expect(bar).toHaveAttribute('data-fade', 'none');
    await expect(bar).toHaveCSS('mask-image', 'none');
  });

  test('transaction actions sit in one row', /** Checks the phone history actions share one equal-width row with the quota chip on its own line below. @param args Playwright fixtures. @returns Completion after geometry checks. */ async ({
    page,
  }) => {
    await pinDemoClock(page);
    await login(page, '/wallets/transactions');
    const row = page.locator('.page-actions-mobile');
    const income = (await row
      .getByRole('button', { name: '+ Ghi thu', exact: true })
      .boundingBox())!;
    const transfer = (await row
      .getByRole('button', { name: 'Chuyển giữa ví', exact: true })
      .boundingBox())!;
    const chip = (await row.getByText('thao tác hôm nay').boundingBox())!;
    const list = (await page.locator('.history-card').boundingBox())!;
    expect(Math.abs(income.y - transfer.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(income.width - transfer.width)).toBeLessThanOrEqual(1);
    const frame = (await row.boundingBox())!;
    expect(transfer.x + transfer.width - income.x).toBeGreaterThanOrEqual(
      frame.width - 1,
    );
    expect(chip.y).toBeGreaterThanOrEqual(income.y + income.height);
    expect(chip.y + chip.height).toBeLessThanOrEqual(list.y);
    expect(Math.abs(chip.x - income.x)).toBeLessThanOrEqual(1);
    expect(chip.width).toBeLessThan(frame.width / 1.5);
  });
});
