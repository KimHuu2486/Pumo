/** Purpose: Drive the Pumo sandbox through real browser controls and inspect persisted evidence. */
import { expect, type Locator, type Page } from '@playwright/test';
import type {
  FinancialSnapshot as PrototypeState,
  IdentityState,
  LedgerAllocation,
  LedgerPurpose,
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../../apps/web/src/app/models/index';

/** Pin the browser clock to the canonical demo timestamp for tests that assert 11/11 as today. @param page Isolated browser page. @param iso ISO timestamp with explicit offset. @returns Completed clock installation. */
export async function pinDemoClock(
  page: Page,
  iso = '2026-11-11T18:00:00+07:00',
): Promise<void> {
  await page.clock.install({ time: new Date(iso) });
}

/** Sign in through the visible demo form. @param page Isolated browser page. @param destination Internal hash route. @returns Completed login. */
export async function login(
  page: Page,
  destination = '/overview',
): Promise<void> {
  await page.goto(`./#${destination}`);
  await page.getByLabel('Email', { exact: true }).fill('kimhuu@example.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('PumoDemo!2026');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('.account-button')).toBeVisible();
}

/** Read the authoritative owner ledger from localStorage without mutating it. @param page Browser page. @param ownerId Account identifier. @returns Persisted owner ledger. */
export async function readOwnerLedger(
  page: Page,
  ownerId = 'demo-kim-huu',
): Promise<LedgerState> {
  return page.evaluate(
    /** Deserialize one owner ledger from the v2 envelope. @param id Account identifier. @returns Owner ledger. */ (
      id: string,
    ) =>
      JSON.parse(localStorage.getItem('pumo.prototype.state.v2')!).ledgers[id],
    ownerId,
  );
}

/** Read the identity registry without exposing ledger details. @param page Browser page. @returns Current identity state. */
export async function readIdentities(page: Page): Promise<IdentityState> {
  return page.evaluate(
    /** Deserialize only the identities branch of the v2 envelope. @returns Identity registry. */ () =>
      JSON.parse(localStorage.getItem('pumo.prototype.state.v2')!).identities,
  );
}

/** Read the ledger projected to the phase-1 snapshot shape without altering it. @param page Browser page. @returns Persisted financial snapshot. */
export async function readLedger(page: Page): Promise<PrototypeState> {
  return page.evaluate(readSnapshot);
}

/** Deserialize browser evidence into the legacy snapshot shape for persistence assertions. @returns Current financial snapshot. */
function readSnapshot(): PrototypeState {
  const current = localStorage.getItem('pumo.prototype.state.v2');
  if (current) {
    const state = JSON.parse(current).ledgers['demo-kim-huu'] as LedgerState;
    return {
      version: 1,
      fixtureId: state.fixtureId as PrototypeState['fixtureId'],
      revision: state.revision,
      profile: state.profile as PrototypeState['profile'],
      demoNow: state.demoNow as PrototypeState['demoNow'],
      period: {
        id: state.period.id,
        start: state.period.start,
        end: state.period.end,
      } as PrototypeState['period'],
      sources: state.sources.map(source),
      purposes: state.purposes.map(purpose),
      transactions: state.transactions.map(transaction),
      allocations: state.allocations.map(allocation),
      reservedGoalAmount: state.reservedGoalAmount,
      lastSourceId: state.lastSourceId,
    };
    /** Project the retained source fields. @param item Current source. @returns Projected source view. */
    function source(item: LedgerSource): PrototypeState['sources'][number] {
      return {
        id: item.id,
        name: item.name,
        openingBalance: item.openingBalance,
        active: item.active,
        kind: 'manual',
      };
    }
    /** Project purpose identity without changing its underlying record. @param item Current purpose. @returns Projected purpose view. */
    function purpose(item: LedgerPurpose): PrototypeState['purposes'][number] {
      return {
        id: item.id,
        name: item.name,
        kind: item.kind,
        active: item.active,
        color: item.color,
      };
    }
    /** Keep immutable transaction data and operation IDs in the regression view. @param item Transaction. @returns Projected transaction fields. */
    function transaction(
      item: LedgerTransaction,
    ): PrototypeState['transactions'][number] {
      return {
        id: item.id,
        ...(item.operationId ? { operationId: item.operationId } : {}),
        amount: item.amount,
        type: item.type,
        sourceId: item.sourceId,
        purposeId: item.purposeId,
        occurredAt: item.occurredAt,
        note: item.note,
        sequence: item.sequence,
      };
    }
    /** Keep the allocation fields used by regression tests. @param item Allocation. @returns Projected allocation fields. */
    function allocation(
      item: LedgerAllocation,
    ): PrototypeState['allocations'][number] {
      return {
        id: item.id,
        ...(item.operationId ? { operationId: item.operationId } : {}),
        purposeId: item.purposeId,
        amount: item.amount,
        kind: item.kind as 'initial' | 'supplement',
        periodId: item.periodId,
        createdAt: item.createdAt,
      };
    }
  }
  return JSON.parse(
    localStorage.getItem('pumo.prototype.state.v1') ?? 'null',
  ) as PrototypeState;
}

/** Locate an article card by its exact heading text. @param page Browser page. @param name Exact heading text. @returns Card locator. */
export function cardByHeading(page: Page, name: string): Locator {
  return page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
}

/** Reveal a wallet using its named disclosure, keeping an already open wallet open.
 * @param page Wallet workspace.
 * @param name Exact wallet name.
 * @returns Wallet with available actions.
 */
export async function openWallet(page: Page, name: string): Promise<Locator> {
  const card = cardByHeading(page, name);
  const toggle = card.getByRole('button', {
    name: `Chi tiết ví ${name}`,
    exact: true,
  });
  if ((await toggle.getAttribute('aria-expanded')) === 'false')
    await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return card;
}

/** Open a card's ActionPopover overflow menu and click an action inside it. @param card Target card locator. @param menuLabel Aria-label of the popover button. @param actionLabel Exact action button label. @returns Completion after click. */
export async function chooseCardAction(
  card: Locator,
  menuLabel: string,
  actionLabel: string,
): Promise<void> {
  await card.getByRole('button', { name: menuLabel, exact: true }).click();
  await card
    .page()
    .getByRole('button', { name: actionLabel, exact: true })
    .click();
}

/** Confirm the displayed financial preview modal. @param page Browser page. @returns Completion after persistence. */
export async function confirmPreview(page: Page): Promise<void> {
  await page
    .getByRole('dialog')
    .getByRole('button', {
      name: /^(Ghép giao dịch|Liên kết ví|Đồng bộ giao dịch|Tạm ngưng|Kích hoạt lại|Lưu trữ ví|Xóa vĩnh viễn|Khôi phục ví|Xóa giao dịch)$/,
    })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Allocate additional food money through the budget form. @param page Browser page. @param amount Raw VND amount. @returns Confirmed allocation. */
export async function allocate(page: Page, amount = '200000'): Promise<void> {
  await page.goto('./#/budgets');
  await page
    .getByRole('button', { name: '+ Phân bổ ngân sách', exact: true })
    .click();
  await page.getByLabel('Số tiền bổ sung').fill(amount);
  await page
    .getByRole('button', { name: 'Xác nhận phân bổ', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Locate the visible quick-add transaction trigger for the active desktop or mobile viewport. @param page Browser page. @returns Active quick-add button locator. */
export function quickAddButton(page: Page): Locator {
  const width = page.viewportSize()?.width ?? 1280;
  return page.locator(
    width <= 767 ? '.mobile-bottom-fab' : '.header-quick-add',
  );
}

/** Open and fill a quick expense draft from the shell header. @param page Browser page. @param amount Raw VND amount. @returns Filled draft without saving. */
export async function fillExpense(page: Page, amount = '50000'): Promise<void> {
  await page.goto('./#/overview');
  await quickAddButton(page).click();
  await page.getByLabel('Số tiền', { exact: true }).fill(amount);
  await page
    .getByLabel('Mục đích chi (tùy chọn)', { exact: true })
    .selectOption('purpose:purpose-food');
  await page.getByLabel('Ghi chú (tùy chọn)', { exact: true }).fill('Ăn trưa');
}

/** Save the current expense and await persistence feedback. @param page Browser page. @returns Confirmed expense. */
export async function saveExpense(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: 'Lưu khoản chi', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(/Đã ghi khoản chi/)).toBeVisible();
}

/** Open the account popover and request sandbox reset with demoTools enabled. @param page Browser page. @returns Open reset confirmation dialog. */
export async function requestReset(page: Page): Promise<void> {
  const url = new URL(page.url());
  url.searchParams.set('demoTools', '1');
  await page.goto(url.href);
  await expect(page.locator('.account-button')).toBeVisible();
  await page.locator('.account-button').click();
  await page
    .getByRole('button', { name: 'Đặt lại dữ liệu mẫu', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

/** Open the bank dialog from desktop actions or the mobile shortcut.
 * @param page Wallet workspace.
 * @returns Completion of opening the bank form.
 */
export async function openBankLink(page: Page): Promise<void> {
  const menu = page.getByRole('button', { name: 'Thao tác ví nguồn' });
  const link = page.getByRole('button', {
    name: 'Liên kết ngân hàng',
    exact: true,
  });
  await expect(menu.or(link)).toBeVisible();
  if (await menu.isVisible()) await menu.click();
  await link.click();
}

/** Reject one finance write to exercise the unchanged confirmation draft. @returns Nothing. */
export function failNextSave(): void {
  const original = Storage.prototype.setItem;
  let rejected = false;
  Storage.prototype.setItem = reject;
  /** Reject one ledger write, then allow the retry. @param this Browser storage receiver. @param key Storage key. @param value Serialized value. @returns Nothing. */
  function reject(this: Storage, key: string, value: string): void {
    if (key === 'pumo.prototype.state.v2' && !rejected) {
      rejected = true;
      throw new DOMException(
        'Simulated storage write failure',
        'QuotaExceededError',
      );
    }
    original.call(this, key, value);
  }
}
