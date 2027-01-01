/** Purpose: Provide shared reset, fault-injection, clock-sync and authentication helpers for API-mode Playwright browser specs. */
import { expect, type Page } from '@playwright/test';

export const MOCK_API_BASE =
  process.env.PUMO_API_TARGET ?? 'http://127.0.0.1:3101';
export const DEFAULT_FIXED_NOW = '2026-11-23T10:00:00+07:00';

/** Resets the local mock HTTP server to a deterministic scenario and optionally synchronizes the browser clock.
 * @param page Active Playwright page.
 * @param scenario Named mock scenario ('seeded', 'empty', 'shortfall', 'pending-sync', 'pumi-limit').
 * @param now Optional fixed ISO-8601 timestamp with +07:00 offset.
 * @param extraUsers Optional count of bulk User accounts seeded ahead alphabetically for >100 directory tests.
 * @returns Promise settling when reset and clock sync finish.
 */
export async function resetMockAndClock(
  page: Page,
  scenario = 'seeded',
  now: string | null = DEFAULT_FIXED_NOW,
  extraUsers = 0,
): Promise<void> {
  const response = await fetch(`${MOCK_API_BASE}/__mock/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario, now, extraUsers }),
  });
  if (!response.ok) {
    throw new Error(`Failed to reset mock API (${response.status})`);
  }
  if (now) {
    await page.clock.install({ time: new Date(now) });
  }
}

/** Configures fault injection rules on the local mock HTTP server.
 * @param payload Fault rule or session revocation payload.
 * @returns Promise settling when faults are registered.
 */
export async function setMockFaults(
  payload: Record<string, unknown>,
): Promise<void> {
  const response = await fetch(`${MOCK_API_BASE}/__mock/faults`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Failed to set mock faults (${response.status})`);
  }
}

export interface MockStateUserBucket {
  schedules: { id: string; name: string; status: string }[];
  occurrences: { id: string; scheduleId: string; name: string }[];
  transactions?: unknown[];
  entries: {
    id: string;
    amountVnd: number;
    isExpense: boolean;
    note: string | null;
  }[];
}

/** Fetches the current mock server state snapshot and HTTP request log.
 * @returns Parsed JSON state snapshot.
 */
export async function readMockState(): Promise<{
  requestLog: { method: string; path: string; query: string }[];
  users: Record<string, MockStateUserBucket>;
}> {
  const response = await fetch(`${MOCK_API_BASE}/__mock/state`);
  if (!response.ok) {
    throw new Error(`Failed to read mock state (${response.status})`);
  }
  return (await response.json()) as {
    requestLog: { method: string; path: string; query: string }[];
    users: Record<string, MockStateUserBucket>;
  };
}

/** Logs in through the real User or Mod login form over Vite proxy -> mock server.
 * @param page Active Playwright page.
 * @param email Account email address.
 * @param password Account password.
 * @param portal Target portal ('user' or 'mod').
 * @returns Promise settling after submit click.
 */
export async function signInViaUi(
  page: Page,
  email: string,
  password: string,
  portal: 'user' | 'mod' = 'user',
): Promise<void> {
  await page.goto(portal === 'mod' ? '#/mod-portal' : '#/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mật khẩu').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
}

/** Sends an authenticated request through the same Vite proxy as the UI.
 * @param page Signed-in browser page.
 * @param path API route, including query parameters.
 * @param method HTTP verb.
 * @param data Optional JSON body.
 * @param status Expected HTTP status; unexpected errors include the response body.
 * @returns Parsed response DTO.
 */
export async function ledgerApi<T>(
  page: Page,
  path: string,
  method = 'GET',
  data?: unknown,
  status = 200,
): Promise<T> {
  const token = await page.evaluate(
    /** Reads the current authenticated token. @returns Session token. */ () =>
      sessionStorage.getItem('pumo.api.token') ??
      localStorage.getItem('pumo.api.token'),
  );
  const response = await page.request.fetch(`/api/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    data,
  });
  const raw = await response.text();
  expect(response.status(), `${method} ${path}: ${raw}`).toBe(status);
  return (raw ? JSON.parse(raw) : null) as T;
}

/** Starts an isolated ledger scenario with no pre-existing financial records.
 * @param page Browser page.
 * @returns Completion of reset and UI login.
 */
export async function startEmptyLedger(page: Page): Promise<void> {
  await resetMockAndClock(page, 'empty');
  await signInViaUi(page, 'empty@example.com', 'PumoDemo!2026');
  await expect(page).toHaveURL(/#\/overview/);
}

export interface LedgerTestWallet {
  id: string;
  name: string;
  balanceVnd: number;
  provider: string | null;
  awaitingReconciliation: boolean;
  archivedAt: string | null;
}

export interface LedgerTestGoal {
  id: string;
  name: string;
  targetVnd: number;
  savedVnd: number;
  spentVnd: number;
  status: string;
}

export interface LedgerTestEntry {
  id: string;
  sourceWalletId: string;
  purposeWalletId: string | null;
  amountVnd: number;
  isExpense: boolean;
  isClassified: boolean;
  transferId: string | null;
  note: string | null;
}

export interface LedgerTestBudget {
  confirmedBalanceVnd: number;
  availableVnd: number;
  shortfallVnd: number;
  lines: {
    purposeId: string;
    allocatedVnd: number;
    spentVnd: number;
    remainingVnd: number;
  }[];
}

/** Creates a manual source through the real HTTP contract.
 * @param page Signed-in page.
 * @param name Unique source name.
 * @param balance Opening balance in VND.
 * @returns Persisted source DTO.
 */
export async function createLedgerWallet(
  page: Page,
  name: string,
  balance: number,
): Promise<LedgerTestWallet> {
  return ledgerApi<LedgerTestWallet>(
    page,
    'ledger/source-wallets',
    'POST',
    { name, openingBalanceVnd: balance, sourceType: 'cash' },
    201,
  );
}

/** Creates an expense purpose through HTTP.
 * @param page Signed-in page.
 * @param name Unique purpose name.
 * @returns Persisted purpose identifier.
 */
export async function createLedgerPurpose(
  page: Page,
  name: string,
): Promise<{ id: string }> {
  return ledgerApi(page, 'ledger/purpose-wallets', 'POST', { name }, 201);
}

/** Creates the weekly budget period containing the fixed test date.
 * @param page Signed-in page.
 * @returns Persisted period identifier.
 */
export async function createLedgerPeriod(page: Page): Promise<{ id: string }> {
  return ledgerApi(
    page,
    'planning/periods',
    'POST',
    { startOn: '2026-11-23', cycle: 'weekly' },
    201,
  );
}

/** Creates a provider account and links it to a new source wallet.
 * @param page Signed-in page.
 * @param name Unique account and source name.
 * @param balance Provider opening balance.
 * @returns Linked source and provider account identifiers.
 */
export async function createXePayWallet(
  page: Page,
  name: string,
  balance: number,
): Promise<{ wallet: LedgerTestWallet; accountId: string }> {
  const account = await ledgerApi<{ id: string }>(
    page,
    'xepay/accounts',
    'POST',
    { institution: 'techcumbank', name, openingBalanceVnd: balance },
  );
  const wallet = await ledgerApi<LedgerTestWallet>(
    page,
    'xepay/links',
    'POST',
    { accountId: account.id, name, expectedProviderBalanceVnd: balance },
  );
  return { wallet, accountId: account.id };
}

/** Delivers one deterministic provider movement via the existing mock webhook hook.
 * @param page Signed-in page.
 * @param accountId XePay account identifier.
 * @param amountVnd Movement amount.
 * @param isExpense Direction flag.
 * @param note Unique movement description.
 * @returns Completion of webhook delivery.
 */
export async function pushLedgerMovement(
  page: Page,
  accountId: string,
  amountVnd: number,
  isExpense: boolean,
  note: string,
): Promise<void> {
  const response = await page.request.post(
    `${MOCK_API_BASE}/__mock/xepay/movement`,
    {
      data: {
        accountId,
        amountVnd,
        isExpense,
        note,
        occurredAt: new Date(
          Date.parse(DEFAULT_FIXED_NOW) + 1000,
        ).toISOString(),
      },
    },
  );
  expect(response.ok(), await response.text()).toBe(true);
}

/** Creates a due occurrence for transaction reconciliation boundary tests.
 * @param page Signed-in page.
 * @param name Unique schedule name.
 * @param isExpense Expected transaction direction.
 * @param amount Expected amount in VND.
 * @returns Generated occurrence identifier.
 */
export async function createLedgerOccurrence(
  page: Page,
  name: string,
  isExpense: boolean,
  amount: number,
): Promise<{ id: string }> {
  const schedule = await ledgerApi<{ id: string }>(
    page,
    'recurring/schedules',
    'POST',
    {
      name,
      expectedAmountVnd: amount,
      isExpense,
      frequency: 'monthly',
      interval: 1,
      firstDueOn: '2026-11-23',
      expectedSourceId: null,
      suggestedPurposeId: null,
      requiredGoalId: null,
    },
    201,
  );
  await ledgerApi(
    page,
    'recurring/occurrences/generate',
    'POST',
    undefined,
    204,
  );
  const occurrences = await ledgerApi<{ id: string; scheduleId: string }[]>(
    page,
    'recurring/occurrences',
  );
  const occurrence = occurrences.find(
    /** Finds the generated occurrence. @param row Occurrence DTO. @returns Match flag. */ (
      row,
    ) => row.scheduleId === schedule.id,
  );
  expect(occurrence).toBeTruthy();
  return occurrence!;
}

/** Reads the newest unused OTP code the mock server issued for an email and purpose.
 * @param email Account email address (lowercase).
 * @param purpose Challenge purpose ('register' or 'reset').
 * @returns Six-digit code.
 */
export async function readLatestOtp(
  email: string,
  purpose: 'register' | 'reset' = 'register',
): Promise<string> {
  const response = await fetch(`${MOCK_API_BASE}/__mock/state`);
  if (!response.ok) {
    throw new Error(`Failed to read mock state (${response.status})`);
  }
  const state = (await response.json()) as {
    otpChallenges?: {
      email: string;
      purpose: string;
      code?: string;
      used: boolean;
    }[];
  };
  const match = [...(state.otpChallenges ?? [])]
    .reverse()
    .find(
      /** Matches the newest unused challenge. @param c OTP challenge record. @returns Match flag. */ (
        c,
      ) => c.email === email && c.purpose === purpose && !c.used,
    );
  if (!match?.code) {
    throw new Error(`No active ${purpose} OTP for ${email}`);
  }
  return match.code;
}
