/** Purpose: Verify critical financial edge states through the real UI: budget shortfall warning and brand-new empty ledger onboarding. */
import { expect, test, type Page } from '@playwright/test';
import type { LedgerState } from '../../apps/web/src/app/models/index';
import {
  allocate,
  fillExpense,
  login,
  pinDemoClock,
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

test(
  'shortfall sentence',
  /** Allocates all free money then overspends the food budget so reserved money exceeds assets. @param context Isolated page. @returns Completion. */ async ({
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
  },
);

test(
  'empty ledger',
  /** Registers a new account and checks the overview shows one empty line with one action and no empty strip. @param context Isolated page. @returns Completion. */ async ({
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
  },
);
