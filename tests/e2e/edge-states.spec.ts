/** Purpose: Verify extreme data built through the real UI: long names, huge amounts, a shortfall and a brand-new empty ledger (spec 5.8). */
import { expect, test, type Page } from '@playwright/test';
import type { LedgerState } from '../../apps/web/src/app/models/index';
import {
  allocate,
  cardByHeading,
  chooseCardAction,
  fillExpense,
  login,
  pinDemoClock,
  quickAddButton,
  readOwnerLedger,
  saveExpense,
} from './prototype-helpers';

const SELECTORS = '/Pumo/src/app/domain/phase2-selectors.ts';

/** Read ledger figures with the app's own selectors, loaded in the page through the Vite dev server. @param page Signed-in browser page. @returns Assets, free money, shortfall, food budget remaining and wallet balances. */
async function readFigures(page: Page): Promise<{
  assets: number;
  unallocated: number;
  shortfall: number;
  foodRemaining: number;
  sources: { id: string; balance: number }[];
}> {
  const ledger = await readOwnerLedger(page);
  return page.evaluate(
    /** Run the selectors against the persisted ledger. @param input Module path and ledger. @returns Figures. */ async (input: {
      path: string;
      ledger: LedgerState;
    }) => {
      const selectors = (await import(
        /* @vite-ignore */ input.path
      )) as typeof import('../../apps/web/src/app/domain/phase2-selectors');
      const summary = selectors.getLedgerSummary(input.ledger);
      return {
        assets: summary.assets,
        unallocated: summary.unallocated,
        shortfall: summary.shortfall,
        foodRemaining: selectors.getLedgerBudget(input.ledger, 'purpose-food')
          .remaining,
        sources: input.ledger.sources.map(
          /** Pair a wallet with its balance. @param item Source wallet. @returns Id and balance. */ (
            item,
          ) => ({
            id: item.id,
            balance: selectors.getLedgerSourceBalance(input.ledger, item.id),
          }),
        ),
      };
    },
    { path: SELECTORS, ledger },
  );
}

const PHONE = { width: 390, height: 844 };

/** Assert the document is not wider than the viewport. @param page Browser page. @returns Completion once the layout settles. */
async function expectNoOverflow(page: Page): Promise<void> {
  await expect
    .poll(
      /** Measure extra document width. @returns Extra pixels. */ () =>
        page.evaluate(
          /** Read document overflow. @returns Extra pixels. */ () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
    )
    .toBeLessThanOrEqual(0);
}

/** Check every visible element showing the text stays on screen and either wraps or ends with an ellipsis. @param page Browser page. @param text Long text to locate. @returns Completion after all matches are checked. */
async function expectContained(page: Page, text: string): Promise<void> {
  const matches = page.getByText(text).filter({ visible: true });
  await expect(matches.first()).toBeVisible();
  const problems = await matches.evaluateAll(
    /** Report clipped or off-screen text nodes. @param nodes Matching elements. @returns Descriptions of broken elements. */ (
      nodes,
    ) =>
      nodes
        .map(
          /** Describe one element when it is broken. @param node Element. @returns Description or empty string. */ (
            node,
          ) => {
            const box = node.getBoundingClientRect();
            const style = getComputedStyle(node);
            const offscreen =
              box.right > document.documentElement.clientWidth + 0.5;
            const hardClipped =
              node.scrollWidth > node.clientWidth + 1 &&
              node.clientWidth > 0 &&
              style.textOverflow !== 'ellipsis';
            return offscreen || hardClipped
              ? `${node.tagName}.${node.className} right=${box.right}`
              : '';
          },
        )
        .filter(Boolean),
  );
  expect(problems).toEqual([]);
}

test('long names do not overflow', /** Renames a source wallet to 40 characters and records a 120-character note, then checks phone layouts. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await pinDemoClock(page);
  await login(page, '/wallets/sources');
  const name = 'Ví tiết kiệm gia đình dùng chung rất dài';
  expect(name).toHaveLength(40);
  const note = 'Ăn trưa cùng cả nhóm sau buổi họp '.repeat(4).slice(0, 120);
  expect(note).toHaveLength(120);

  const original = (await readOwnerLedger(page)).sources[0]!;
  await chooseCardAction(
    cardByHeading(page, original.name),
    `Tùy chọn ví ${original.name}`,
    'Sửa thông tin ví',
  );
  await page.getByLabel('Tên ví', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Lưu ví', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectNoOverflow(page);
  await expectContained(page, name);

  await fillExpense(page);
  await page.getByLabel('Ghi chú (tùy chọn)', { exact: true }).fill(note);
  await page.getByLabel('Ví nguồn', { exact: true }).selectOption(original.id);
  await saveExpense(page);

  for (const route of ['/overview', '/wallets/transactions']) {
    await page.goto(`./#${route}`);
    await expectContained(page, note.trim());
    await expectNoOverflow(page);
  }
});

test('huge amount fits', /** Records a 9.999.999.999 income and checks the hero shows every digit on a phone. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await pinDemoClock(page);
  await login(page);
  const before = (await readFigures(page)).assets;

  // One sandbox transaction is capped at 999.999.999, so eleven incomes build the total.
  const incomes = [...Array<number>(10).fill(999_999_999), 9];
  for (const amount of incomes) {
    await quickAddButton(page).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Thu', { exact: true }).click();
    await page.getByLabel('Số tiền', { exact: true }).fill(String(amount));
    await dialog
      .getByRole('button', { name: 'Lưu khoản thu', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  const total = (before + 9_999_999_999).toLocaleString('vi-VN');
  const hero = page.locator('[data-money-hero] .money-hero-value');
  await expect(hero).toContainText(total);
  const fits = await hero.evaluate(
    /** Check the hero number is fully on screen. @param node Hero element. @returns Whether nothing is cut. */ (
      node,
    ) =>
      [...node.children].every(
        /** Check one part. @param part Child span. @returns Whether it is on screen. */ (
          part,
        ) =>
          part.getBoundingClientRect().right <=
          document.documentElement.clientWidth + 0.5,
      ) && node.scrollWidth <= node.clientWidth + 1,
  );
  expect(fits).toBe(true);
  await expectNoOverflow(page);
});

test('shortfall sentence', /** Allocates all free money then overspends the food budget so reserved money exceeds assets. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  await pinDemoClock(page);
  await login(page);
  const { unallocated: free } = await readFigures(page);
  expect(free).toBeGreaterThan(0);
  await allocate(page, String(free));

  const funded = await readFigures(page);
  const spend = funded.foodRemaining + 100_000;
  const source = funded.sources.find(
    /** Pick a wallet able to pay the overspend. @param item Wallet balance. @returns Match flag. */ (
      item,
    ) => item.balance >= spend,
  )!;
  await fillExpense(page, String(spend));
  await page.getByLabel('Ví nguồn', { exact: true }).selectOption(source.id);
  await saveExpense(page);

  expect((await readFigures(page)).shortfall).toBeGreaterThan(0);
  await page.goto('./#/overview');
  await expect(page.locator('.alloc-foot-shortfall')).toContainText('Thiếu');
  await expect(page.locator('.alloc-strip')).toBeVisible();
  await expect(
    page.locator('.alloc-strip [aria-label^="Chưa phân bổ"]'),
  ).toHaveCount(0);
});

test('empty ledger', /** Registers a new account and checks the overview shows one empty line with one action and no empty strip. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  await page.goto('./#/register');
  await page.getByLabel('Email', { exact: true }).fill('empty@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('Review!2026');
  await page
    .getByLabel('Nhập lại mật khẩu', { exact: true })
    .fill('Review!2026');
  await page
    .getByRole('button', { name: 'Gửi mã xác minh', exact: true })
    .click();
  await page.getByLabel('Mã xác minh', { exact: true }).fill('246810');
  await page.getByRole('button', { name: 'Xác minh', exact: true }).click();
  await page
    .getByRole('button', { name: 'Đến đăng nhập', exact: true })
    .click();
  await page.getByLabel('Email', { exact: true }).fill('empty@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('Review!2026');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('.account-button')).toBeVisible();
  await page.goto('./#/overview');

  const empty = page.locator('.alloc-empty');
  await expect(empty).toContainText('Chưa có số dư trên ví nguồn.');
  await expect(empty.locator('a, button')).toHaveCount(1);
  await expect(page.locator('.alloc-strip')).toHaveCount(0);
  await empty.getByRole('link', { name: 'Mở ví nguồn', exact: true }).click();
  await expect(page).toHaveURL(/#\/wallets\/sources/);
});

/** Measure how much of an element the bottom navigation or the floating Pumi button hides. @param page Browser page. @returns Largest hidden share of the focused control, or zero when focus is outside page content. */
async function coveredFocusShare(page: Page): Promise<number> {
  return page.evaluate(
    /** Intersect the focused control with the floating layers. @returns Hidden share from 0 to 1. */ () => {
      const focused = document.activeElement;
      if (!focused || !focused.closest('main')) return 0;
      const box = focused.getBoundingClientRect();
      if (!box.width || !box.height) return 0;
      return Math.max(
        0,
        ...[
          ...document.querySelectorAll('.mobile-bottom-nav, .pumi-launcher'),
        ].map(
          /** Compute the overlap with one floating layer. @param layer Floating element. @returns Overlap share. */ (
            layer,
          ) => {
            const other = layer.getBoundingClientRect();
            const width = Math.max(
              0,
              Math.min(box.right, other.right) - Math.max(box.left, other.left),
            );
            const height = Math.max(
              0,
              Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top),
            );
            return (width * height) / (box.width * box.height);
          },
        ),
      );
    },
  );
}

test('keyboard focus stays visible above the floating layers', /** Tabs through the tallest phone screens and checks no focused control is mostly hidden. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize(PHONE);
  await pinDemoClock(page);
  await login(page);
  for (const route of ['/wallets/sources', '/recurring', '/account']) {
    await page.goto(`./#${route}`);
    await expect(page.locator('[data-page-header] h1')).toBeVisible();
    for (let step = 0; step < 60; step += 1) {
      await page.keyboard.press('Tab');
      expect(
        await coveredFocusShare(page),
        `focus ${step + 1} on ${route}`,
      ).toBeLessThanOrEqual(0.5);
    }
  }
});

test('the last row stays tappable at the end of a page', /** Scrolls to the bottom of long phone screens and checks the final control is not under the floating button. @param context Isolated page. @returns Completion. */ async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await pinDemoClock(page);
  await login(page);
  for (const route of ['/wallets/sources', '/recurring', '/account']) {
    await page.goto(`./#${route}`);
    await expect(page.locator('.pumi-launcher')).toBeVisible();
    await expect
      .poll(
        /** Scroll to the end and hit-test the last visible control. @returns Whether the control receives its own tap. */ () =>
          page.evaluate(
            /** Hit-test the last control in the page content. @returns Hit result. */ () => {
              window.scrollTo(0, document.documentElement.scrollHeight);
              const controls = [
                ...document.querySelectorAll<HTMLElement>(
                  'main a[href], main button:not([disabled])',
                ),
              ].filter(
                /** Keep rendered controls. @param node Control. @returns Whether it has a box. */ (
                  node,
                ) => node.checkVisibility() && !node.closest('[popover]'),
              );
              const last = controls.at(-1);
              if (!last) return false;
              const box = last.getBoundingClientRect();
              return [0.1, 0.5, 0.9].every(
                /** Test one point across the control. @param share Horizontal position. @returns Whether the control is on top. */ (
                  share,
                ) =>
                  last.contains(
                    document.elementFromPoint(
                      box.left + box.width * share,
                      box.top + box.height / 2,
                    ),
                  ),
              );
            },
          ),
        { message: `last control on ${route}` },
      )
      .toBe(true);
  }
});
