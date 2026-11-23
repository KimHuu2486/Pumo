/** Purpose: Provide shared reset, fault-injection, clock-sync and authentication helpers for API-mode Playwright browser specs. */
import type { Page } from '@playwright/test';

export const MOCK_API_BASE =
  process.env.PUMO_API_TARGET ?? 'http://127.0.0.1:3101';
export const DEFAULT_FIXED_NOW = '2026-11-23T10:00:00+07:00';

/** Resets the local mock HTTP server to a deterministic scenario and optionally synchronizes the browser clock.
 * @param page Active Playwright page.
 * @param scenario Named mock scenario ('seeded', 'empty', 'shortfall', 'pending-sync', 'pumi-limit').
 * @param now Optional fixed ISO-8601 timestamp with +07:00 offset.
 * @returns Promise settling when reset and clock sync finish.
 */
export async function resetMockAndClock(
  page: Page,
  scenario = 'seeded',
  now: string | null = DEFAULT_FIXED_NOW,
): Promise<void> {
  const response = await fetch(`${MOCK_API_BASE}/__mock/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario, now }),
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
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
}
