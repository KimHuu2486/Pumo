/** Purpose: Verify HTTP workspace gateway error recovery, post-login retry isolation, 401 session cleanup and partial-success refresh behavior. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  businessNow,
  PostLoginHydrateError,
  PostWriteRefreshError,
} from '../../data/api-client';
import { createEmptyLedger, type LocalAccount } from '../../models/index';
import type { WorkspaceSnapshot } from '../../ports/workspace-gateway';
import { createHttpWorkspaceGateway } from './http-workspace-gateway';

const USER_ACCOUNT: LocalAccount = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'kimhuu@example.com',
  name: 'Trần Kim Hữu',
  role: 'user',
  status: 'active',
  password: null,
  google: false,
  sessionGeneration: 0,
  currency: 'VND',
  locale: 'vi',
};

/** Encodes a JSON payload into base64url.
 * @param obj Value to encode.
 * @returns Base64url string.
 */
function encodeBase64Url(obj: unknown): string {
  return btoa(JSON.stringify(obj))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Builds a minimal valid base64url JWT with a future exp claim for unit tests.
 * @param expSeconds Unix expiration timestamp in seconds.
 * @returns Unsigned mock JWT string.
 */
function buildTestJwt(expSeconds: number): string {
  return `${encodeBase64Url({ alg: 'HS256', typ: 'JWT' })}.${encodeBase64Url({ sub: USER_ACCOUNT.id, role: 'User', exp: expSeconds })}.sig`;
}

/** Creates an in-memory Storage shim for Node Vitest environment.
 * @returns Map-backed Storage implementation.
 */
function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    /** Clears all stored keys. @returns No value. */
    clear() {
      data.clear();
    },
    /** Reads a stored key. @param key Storage key. @returns Stored value or null. */
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    /** Reads a key name by index. @param index Zero-based key position. @returns Key name or null. */
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
    /** Removes a stored key. @param key Storage key. @returns No value. */
    removeItem(key: string) {
      data.delete(key);
    },
    /** Saves a key-value pair. @param key Storage key. @param value String value. @returns No value. */
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

/** Returns standard empty JSON 200 responses for the 10 dashboard GET endpoints.
 * @param path Request path.
 * @returns HTTP Response or null if path is not one of the 10 reads.
 */
function emptyDashboardResponse(path: string): Response | null {
  if (path === '/api/v1/planning/plan') {
    return new Response(JSON.stringify({ plan: null }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const arrayPaths = new Set([
    '/api/v1/ledger/source-wallets',
    '/api/v1/ledger/purpose-wallets',
    '/api/v1/ledger/transactions?limit=200&offset=0',
    '/api/v1/ledger/transactions?limit=200&offset=0&isClassified=false',
    '/api/v1/planning/goals',
    '/api/v1/planning/periods',
    '/api/v1/planning/period-bundles',
    '/api/v1/recurring/schedules',
    '/api/v1/recurring/occurrences',
    '/api/v1/notifications?limit=200',
  ]);
  if (arrayPaths.has(path)) {
    return new Response('[]', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return null;
}

describe(
  'createHttpWorkspaceGateway',
  /** Groups unit tests for HTTP gateway session and error semantics. @returns No value. */ () => {
    beforeEach(
      /** Installs fresh storage mocks and pins the clock to the ledger fixtures. @returns No value. */ () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-11-25T19:40:00+07:00'));
        vi.stubGlobal('localStorage', createMemoryStorage());
        vi.stubGlobal('sessionStorage', createMemoryStorage());
      },
    );

    afterEach(
      /** Restores mocked globals after each test. @returns No value. */ () => {
        vi.useRealTimers();
        vi.restoreAllMocks();
      },
    );

    it(
      'reports empty Google login 401 without treating it as an expired session',
      /** Verifies Google login 401 maps to invalid credentials rather than expired session. @returns Promise settling after assertions. */ async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Returns an empty HTTP 401 response. @returns Mocked HTTP 401 response. */ async () =>
              new Response(null, { status: 401 }),
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const initial = await gateway.load();
        const outcome = await gateway.dispatchAccount(
          {
            type: 'account.google',
            credential: 'invalid-google-credential',
            email: USER_ACCOUNT.email,
            outcome: 'confirm',
          },
          initial,
        );

        expect(outcome.result.error).toContain('Thông tin đăng nhập');
        expect(outcome.result.error).not.toContain('Phiên đăng nhập');
      },
    );

    it(
      'reports empty login 401 as invalid credentials instead of an expired session',
      /** Verifies password login 401 maps to invalid credentials rather than expired session. @returns Promise settling after assertions. */ async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Returns an empty HTTP 401 response. @returns Mocked HTTP 401 response. */ async () =>
              new Response(null, { status: 401 }),
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const initial = await gateway.load();
        const outcome = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: USER_ACCOUNT.email,
            password: 'WrongPassword!2026',
            portal: 'user',
          },
          initial,
        );

        expect(outcome.result.error).toContain('Thông tin đăng nhập');
        expect(outcome.result.error).not.toContain('Phiên đăng nhập');
      },
    );

    it(
      'throws PostLoginHydrateError when dashboard GET fails after POST login, and retry load() never re-sends POST login',
      /** Verifies post-login error separation and token preservation for retry. @returns Promise settling after assertions. */ async () => {
        const token = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        let failGoals = true;
        const calls: string[] = [];

        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Handles scripted login, profile and dashboard reads. @param input URL. @param init Request options. @returns HTTP Response. */ async (
              input: RequestInfo | URL,
              init?: RequestInit,
            ) => {
              const url = String(input);
              const method = init?.method ?? 'GET';
              calls.push(`${method} ${url}`);

              if (url === '/api/v1/identity/login') {
                return new Response(
                  JSON.stringify({
                    accessToken: token,
                    expiresAt: '2026-12-23T00:00:00+07:00',
                  }),
                  {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              if (url === '/api/v1/identity/profile') {
                return new Response(
                  JSON.stringify({
                    id: USER_ACCOUNT.id,
                    email: USER_ACCOUNT.email,
                    name: USER_ACCOUNT.name,
                    role: 'User',
                    locked: false,
                  }),
                  {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              if (url === '/api/v1/planning/goals' && failGoals) {
                return new Response(
                  JSON.stringify({ error: 'Internal server error' }),
                  {
                    status: 500,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              return (
                emptyDashboardResponse(url) ??
                new Response('Not Found', { status: 404 })
              );
            },
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const initial = await gateway.load();

        await expect(
          gateway.dispatchAccount(
            {
              type: 'account.login',
              email: USER_ACCOUNT.email,
              password: 'PumoDemo!2026',
              portal: 'user',
            },
            initial,
          ),
        ).rejects.toThrow(PostLoginHydrateError);

        expect(localStorage.getItem('pumo.api.token')).toBe(token);
        expect(sessionStorage.getItem('pumo.api.token')).toBeNull();

        // Retry only via load(), simulating clicking "Thử lại"
        failGoals = false;
        const retried = await gateway.load();
        expect(retried.account?.email).toBe(USER_ACCOUNT.email);
        expect(retried.state?.identities.sessions).toHaveLength(1);
        expect(
          calls.filter(
            /** Counts POST login invocations. @param item Recorded request signature. @returns Match flag. */ (
              item,
            ) => item === 'POST /api/v1/identity/login',
          ),
        ).toHaveLength(1);
      },
    );

    it(
      'handles immediate 401 on /profile after login safely without crashing',
      /** Verifies null-safe guard when post-login /profile returns 401. @returns Promise settling after assertions. */ async () => {
        const token = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Returns 200 on login and 401 on profile. @param input URL. @returns HTTP Response. */ async (
              input: RequestInfo | URL,
            ) => {
              if (String(input) === '/api/v1/identity/login') {
                return new Response(
                  JSON.stringify({
                    accessToken: token,
                    expiresAt: '2026-12-23T00:00:00+07:00',
                  }),
                  {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              return new Response('', { status: 401 });
            },
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const initial = await gateway.load();
        const outcome = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: USER_ACCOUNT.email,
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          initial,
        );

        expect(outcome.snapshot.account).toBeNull();
        expect(outcome.snapshot.token).toBe('');
        expect(outcome.result.error).toContain('không hợp lệ');
        expect(sessionStorage.getItem('pumo.api.token')).toBeNull();
      },
    );

    it(
      'throws PostWriteRefreshError when write succeeds 200 but subsequent read fails 500',
      /** Verifies partial-success separation in dispatchFinance. @returns Promise settling after assertions. */ async () => {
        const token = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        sessionStorage.setItem('pumo.api.token', token);

        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Returns 200 for POST transaction and 500 for GET goals refresh. @param input URL. @param init Fetch options. @returns HTTP Response. */ async (
              input: RequestInfo | URL,
              init?: RequestInit,
            ) => {
              const url = String(input);
              if (
                url === '/api/v1/ledger/transactions' &&
                init?.method === 'POST'
              ) {
                return new Response(JSON.stringify({ id: 'tx-1' }), {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                });
              }
              if (url === '/api/v1/planning/goals') {
                return new Response(
                  JSON.stringify({ error: 'Internal server error' }),
                  {
                    status: 500,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              return (
                emptyDashboardResponse(url) ??
                new Response('Not Found', { status: 404 })
              );
            },
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const ledger = createEmptyLedger(
          USER_ACCOUNT,
          '2026-11-23T10:00:00+07:00',
        );
        const snapshot: WorkspaceSnapshot = {
          state: null,
          account: USER_ACCOUNT,
          ledger,
          token,
          migrationRaw: null,
        };

        await expect(
          gateway.dispatchFinance(
            {
              type: 'recordExpense',
              operationId: '00000000-0000-4000-8000-000000000123',
              sourceId: 'src-1',
              purposeId: 'pur-1',
              amount: 50_000,
              date: '2026-11-23',
              time: '10:00',
              note: 'Cà phê',
            },
            snapshot,
          ),
        ).rejects.toThrow(PostWriteRefreshError);
        expect(sessionStorage.getItem('pumo.api.token')).toBe(token);
      },
    );

    it(
      'clears persisted token on mid-session 401 write and tolerates 401 on logout',
      /** Verifies 401 token revocation cleanup across write and logout commands. @returns Promise settling after assertions. */ async () => {
        const token = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        sessionStorage.setItem('pumo.api.token', token);
        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Always responds 401 Unauthorized. @returns 401 HTTP Response. */ async () =>
              new Response('', { status: 401 }),
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const ledger = createEmptyLedger(
          USER_ACCOUNT,
          '2026-11-23T10:00:00+07:00',
        );
        const snapshot: WorkspaceSnapshot = {
          state: null,
          account: USER_ACCOUNT,
          ledger,
          token,
          migrationRaw: null,
        };

        await expect(
          gateway.dispatchFinance(
            {
              type: 'createSource',
              id: 's1',
              name: 'Tiền mặt',
              openingBalance: 100_000,
              sourceType: 'cash',
            },
            snapshot,
          ),
        ).rejects.toThrow(ApiError);
        expect(sessionStorage.getItem('pumo.api.token')).toBeNull();

        sessionStorage.setItem('pumo.api.token', token);
        const logoutOutcome = await gateway.dispatchAccount(
          { type: 'account.logout', scope: 'current' },
          snapshot,
        );
        expect(logoutOutcome.result.error).toBeUndefined();
        expect(logoutOutcome.snapshot.token).toBe('');
        expect(sessionStorage.getItem('pumo.api.token')).toBeNull();
        expect(localStorage.getItem('pumo.api.token')).toBeNull();
      },
    );

    it(
      'drops the client session after a password reset confirmed while signed in',
      /** Verifies the revoked session is not kept, so Account cannot keep offering the OTP password setup. @returns Promise settling after assertions. */ async () => {
        const token = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        sessionStorage.setItem('pumo.api.token', token);
        const calls: string[] = [];
        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Accepts the reset confirmation. @param input URL. @param init Request options. @returns 204 HTTP Response. */ async (
              input: RequestInfo | URL,
              init?: RequestInit,
            ) => {
              calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
              return new Response(null, { status: 204 });
            },
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const snapshot: WorkspaceSnapshot = {
          state: null,
          account: USER_ACCOUNT,
          ledger: createEmptyLedger(USER_ACCOUNT, '2026-11-23T10:00:00+07:00'),
          token,
          migrationRaw: null,
        };

        const outcome = await gateway.dispatchAccount(
          {
            type: 'account.resetPassword',
            challengeId: USER_ACCOUNT.email,
            code: '123456',
            password: 'Matkhau-moi-1',
          },
          snapshot,
        );

        expect(outcome.result.error).toBeUndefined();
        expect(outcome.snapshot.account).toBeNull();
        expect(outcome.snapshot.token).toBe('');
        expect(sessionStorage.getItem('pumo.api.token')).toBeNull();
        expect(calls.join('\n')).toContain('/password/reset/confirm');
      },
    );

    it(
      'keeps the signed-out snapshot untouched after a password reset without a session',
      /** Verifies anonymous recovery keeps its existing behaviour. @returns Promise settling after assertions. */ async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Accepts the reset confirmation. @returns 204 HTTP Response. */ async () =>
              new Response(null, { status: 204 }),
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const snapshot: WorkspaceSnapshot = {
          state: null,
          account: null,
          ledger: null,
          token: '',
          migrationRaw: null,
        };

        const outcome = await gateway.dispatchAccount(
          {
            type: 'account.resetPassword',
            challengeId: 'kimhuu@example.com',
            code: '123456',
            password: 'Matkhau-moi-1',
          },
          snapshot,
        );

        expect(outcome.result.error).toBeUndefined();
        expect(outcome.snapshot).toBe(snapshot);
      },
    );

    it(
      'retries recurring occurrence generation before reloading workspace data without re-posting the schedule',
      /** Verifies retryPendingRecovery executes /occurrences/generate and preserves recoveryAction on repeat failure. @returns Promise settling after assertions. */ async () => {
        const token = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        localStorage.setItem('pumo.api.token', token);
        sessionStorage.setItem('pumo.api.token', token);
        let failGenerate = true;
        const calls: string[] = [];

        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Scripts /occurrences/generate failure then success followed by dashboard hydration. @param input URL. @param init Request options. @returns HTTP Response. */ async (
              input: RequestInfo | URL,
              init?: RequestInit,
            ) => {
              const url = String(input);
              const method = init?.method ?? 'GET';
              calls.push(`${method} ${url}`);

              if (url === '/api/v1/recurring/occurrences/generate') {
                if (failGenerate) {
                  return new Response(
                    JSON.stringify({ error: 'Internal server error' }),
                    {
                      status: 500,
                      headers: { 'Content-Type': 'application/json' },
                    },
                  );
                }
                return new Response(null, { status: 204 });
              }
              if (url === '/api/v1/identity/profile') {
                return new Response(
                  JSON.stringify({
                    id: USER_ACCOUNT.id,
                    email: USER_ACCOUNT.email,
                    name: USER_ACCOUNT.name,
                    role: 'User',
                    locked: false,
                  }),
                  {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              return (
                emptyDashboardResponse(url) ??
                new Response('Not Found', { status: 404 })
              );
            },
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        await expect(
          gateway.retryPendingRecovery?.('generate-occurrences', token),
        ).rejects.toMatchObject({
          recoveryAction: 'generate-occurrences',
        });

        failGenerate = false;
        const recovered = await gateway.retryPendingRecovery?.(
          'generate-occurrences',
          token,
        );
        expect(recovered?.account?.id).toBe(USER_ACCOUNT.id);
        expect(
          calls.filter(
            /** Matches occurrence generate requests. @param entry Recorded call. @returns Match flag. */ (
              entry,
            ) => entry === 'POST /api/v1/recurring/occurrences/generate',
          ),
        ).toHaveLength(2);
        expect(
          calls.some(
            /** Ensures no duplicate schedule POST was sent during recovery. @param entry Recorded call. @returns Match flag. */ (
              entry,
            ) => entry === 'POST /api/v1/recurring/schedules',
          ),
        ).toBe(false);
      },
    );

    it(
      'pollLiveLedger returns null when state is unchanged and reloads assembled ledger when a webhook transaction arrives',
      /** Verifies lightweight live polling avoids redundant hydrations until wallets or entries change. @returns Promise settling after assertions. */ async () => {
        const token = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        let webhookArrived = false;

        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Serves empty reads initially, then returns one incoming SePay entry after webhook arrival. @param input URL. @returns HTTP Response. */ async (
              input: RequestInfo | URL,
            ) => {
              const url = String(input);
              if (url === '/api/v1/ledger/source-wallets') {
                return new Response(
                  JSON.stringify(
                    webhookArrived
                      ? [
                          {
                            id: 'src-ocb',
                            name: 'OCB',
                            balanceVnd: 10_000,
                            awaitingReconciliation: false,
                            balanceConfirmedAt: '2026-11-25T12:45:00Z',
                            excludeBalanceUntil: null,
                            provider: 'sepay',
                            providerAccountId: 'SEPPNT83528',
                            sourceType: 'bank',
                            color: '#00583b',
                            icon: 'bank',
                          },
                        ]
                      : [],
                  ),
                  {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              if (
                url === '/api/v1/ledger/transactions?limit=10&offset=0' ||
                url === '/api/v1/ledger/transactions?limit=200&offset=0'
              ) {
                return new Response(
                  JSON.stringify(
                    webhookArrived
                      ? [
                          {
                            id: 'entry-10k',
                            sourceWalletId: 'src-ocb',
                            purposeWalletId: null,
                            amountVnd: 10_000,
                            isExpense: false,
                            occurredAt: '2026-11-25T12:45:00Z',
                            note: 'Chuyen khoan OCB',
                            providerEventId: 'sepay:991',
                            isClassified: false,
                            transferId: null,
                            goalId: null,
                          },
                        ]
                      : [],
                  ),
                  {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              return (
                emptyDashboardResponse(url) ??
                new Response('Not Found', { status: 404 })
              );
            },
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const ledger = createEmptyLedger(
          USER_ACCOUNT,
          '2026-11-25T19:40:00+07:00',
        );
        const snapshot: WorkspaceSnapshot = {
          state: null,
          account: USER_ACCOUNT,
          ledger,
          token,
          migrationRaw: null,
        };

        const unchanged = await gateway.pollLiveLedger?.(token, snapshot);
        expect(unchanged).toBeNull();

        webhookArrived = true;
        const updated = await gateway.pollLiveLedger?.(token, snapshot);
        expect(updated).not.toBeNull();
        expect(updated?.sources).toHaveLength(1);
        expect(updated?.transactions).toHaveLength(1);
        expect(updated?.transactions[0]?.amount).toBe(10_000);

        snapshot.ledger = updated!;
        vi.mocked(fetch).mockClear();
        expect(await gateway.pollLiveLedger?.(token, snapshot)).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(3);

        const [entry] = updated!.transactions;
        const [source] = updated!.sources;
        for (const change of [
          { sourceId: 'other' },
          { type: 'expense' as const },
          { occurredAt: '2026-11-25T19:46:00.000+07:00' },
        ]) {
          const ledger = {
            ...updated!,
            transactions: [{ ...entry!, ...change }],
          };
          expect(
            await gateway.pollLiveLedger?.(token, { ...snapshot, ledger }),
          ).toEqual(updated);
        }
        for (const change of [
          { color: '#ffffff' },
          { icon: 'cash' },
          { sourceType: 'cash' as const },
          { excludeBalanceUntil: '2026-11-26T00:00:00Z' },
        ]) {
          const ledger = { ...updated!, sources: [{ ...source!, ...change }] };
          expect(
            await gateway.pollLiveLedger?.(token, { ...snapshot, ledger }),
          ).toEqual(updated);
        }
      },
    );

    it(
      'skips the head on forced refresh and reloads just once at Vietnam midnight',
      /** Checks full refresh request paths and the new snapshot date. @returns Promise settling after assertions. */ async () => {
        const paths: string[] = [];
        const head = '/api/v1/ledger/transactions?limit=10&offset=0';
        vi.stubGlobal(
          'fetch',
          /** Serves an empty ledger and records each request. @param input Request URL. @returns Empty response. */ async (
            input: RequestInfo | URL,
          ) => {
            const path = String(input);
            paths.push(path);
            return path === head
              ? Response.json([])
              : emptyDashboardResponse(path);
          },
        );
        const gateway = createHttpWorkspaceGateway();
        const snapshot: WorkspaceSnapshot = {
          state: null,
          account: USER_ACCOUNT,
          ledger: createEmptyLedger(USER_ACCOUNT, businessNow()),
          token: 'token',
          migrationRaw: null,
        };
        snapshot.ledger = (await gateway.pollLiveLedger?.(
          'token',
          snapshot,
          true,
        ))!;
        expect(snapshot.ledger.demoNow).toBe(businessNow());
        expect(paths).toContain('/api/v1/planning/goals');
        expect(paths).not.toContain(head);

        paths.length = 0;
        vi.setSystemTime(new Date('2026-11-25T17:00:01Z'));
        snapshot.ledger = (await gateway.pollLiveLedger?.('token', snapshot))!;
        expect(snapshot.ledger.demoNow.slice(0, 10)).toBe('2026-11-26');
        expect(paths).toContain('/api/v1/planning/goals');
        expect(paths).not.toContain(head);

        paths.length = 0;
        expect(await gateway.pollLiveLedger?.('token', snapshot)).toBeNull();
        expect(paths).toHaveLength(3);
        expect(paths).toContain(head);
      },
    );

    it(
      'pollLiveLedger compares confirmedBalanceVnd for reconciling SePay wallets and reloads only when confirmedBalanceVnd changes',
      /** Verifies pollLiveLedger avoids reload loops when confirmedBalanceVnd differs from balanceVnd and detects confirmedBalanceVnd drops. @returns Promise settling after assertions. */ async () => {
        const token = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        let confirmedBalanceVnd = 700_000;
        const requestedPaths: string[] = [];

        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Serves a reconciling SePay wallet whose confirmedBalanceVnd differs from raw balanceVnd. @param input URL. @returns HTTP Response. */ async (
              input: RequestInfo | URL,
            ) => {
              const url = String(input);
              requestedPaths.push(url);
              if (url === '/api/v1/ledger/source-wallets') {
                return new Response(
                  JSON.stringify([
                    {
                      id: 'src-sepay',
                      name: 'OCB SePay',
                      balanceVnd: 1_000_000,
                      confirmedBalanceVnd,
                      awaitingReconciliation: true,
                      balanceConfirmedAt: '2026-11-25T12:00:00Z',
                      provider: 'sepay',
                      providerAccountId: 'SEPPNT83528',
                      sourceType: 'bank',
                      color: '#00583b',
                      icon: 'bank',
                    },
                  ]),
                  {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              if (url === '/api/v1/ledger/transactions?limit=10&offset=0') {
                return new Response('[]', {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                });
              }
              return (
                emptyDashboardResponse(url) ??
                new Response('Not Found', { status: 404 })
              );
            },
          ),
        );

        const gateway = createHttpWorkspaceGateway();
        const ledger = createEmptyLedger(
          USER_ACCOUNT,
          '2026-11-25T19:40:00+07:00',
        );
        ledger.sources = [
          {
            id: 'src-sepay',
            name: 'OCB SePay',
            kind: 'manual',
            mode: 'linked',
            openingBalance: 1_000_000,
            active: true,
            status: 'active',
            sourceType: 'bank',
            color: '#00583b',
            icon: 'bank',
            linkedBalance: 700_000,
            awaitingReconciliation: true,
            provider: 'sepay',
            linkedAccountId: 'SEPPNT83528',
            syncBatchIds: [],
          },
        ];
        const snapshot: WorkspaceSnapshot = {
          state: null,
          account: USER_ACCOUNT,
          ledger,
          token,
          migrationRaw: null,
        };

        const unchanged = await gateway.pollLiveLedger?.(token, snapshot);
        expect(unchanged).toBeNull();
        expect(requestedPaths).not.toContain('/api/v1/planning/goals');

        confirmedBalanceVnd = 500_000;
        const updated = await gateway.pollLiveLedger?.(token, snapshot);
        expect(updated).not.toBeNull();
        expect(updated?.sources[0]?.linkedBalance).toBe(500_000);
        expect(requestedPaths).toContain('/api/v1/planning/goals');
      },
    );

    // BUG-08 (#118), TC-051: existing startup webhook-healing regression coverage.
    it(
      'calls POST /api/v1/sepay/heal from ensureBankWebhookHealth on session startup',
      /** Verifies BUG-08 (#118): webhook health uses the healing endpoint instead of the read-only status. @returns Promise settling after assertions. */ async () => {
        const token = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        const calls: string[] = [];
        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Records SePay requests and answers with a connection status. @param input URL. @param init Request options. @returns HTTP Response. */ async (
              input: RequestInfo | URL,
              init?: RequestInit,
            ) => {
              calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
              return new Response(
                JSON.stringify({
                  oAuthEnabled: true,
                  xePayEnabled: false,
                  connected: true,
                  connectedAt: '2026-12-03T08:00:00+07:00',
                  webhookRegistered: true,
                }),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            },
          ),
        );

        await createHttpWorkspaceGateway().ensureBankWebhookHealth?.(token);

        expect(calls).toEqual(['POST /api/v1/sepay/heal']);
      },
    );

    it(
      'preserves a newly signed-in tab token in localStorage when a stale tab receives 401 and notifies subscribeExternalChanges on token change',
      /** Verifies multi-tab 401 token preservation and storage event synchronization without reload loops. @returns Promise settling after assertions. */ async () => {
        const tokenUser1 = buildTestJwt(Math.floor(Date.now() / 1000) + 3600);
        const user2Id = '22222222-2222-4222-8222-222222222222';
        const tokenUser2 = `${encodeBase64Url({ alg: 'HS256', typ: 'JWT' })}.${encodeBase64Url({ sub: user2Id, role: 'User', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

        const mockWindow = new EventTarget();
        vi.stubGlobal('window', mockWindow);

        let user1Revoked = false;
        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Serves User 1 until revoked, and always serves User 2. @param input URL. @param init Request init. @returns HTTP Response. */ async (
              input: RequestInfo | URL,
              init?: RequestInit,
            ) => {
              const url = String(input);
              const headers = new Headers(init?.headers);
              const auth = headers.get('Authorization') ?? '';

              if (auth === `Bearer ${tokenUser1}`) {
                if (user1Revoked) {
                  return new Response('', { status: 401 });
                }
                if (url === '/api/v1/identity/profile') {
                  return new Response(
                    JSON.stringify({
                      id: USER_ACCOUNT.id,
                      email: USER_ACCOUNT.email,
                      name: USER_ACCOUNT.name,
                      role: 'User',
                      locked: false,
                    }),
                    {
                      status: 200,
                      headers: { 'Content-Type': 'application/json' },
                    },
                  );
                }
                return (
                  emptyDashboardResponse(url) ??
                  new Response('Not Found', { status: 404 })
                );
              }

              if (auth === `Bearer ${tokenUser2}`) {
                if (url === '/api/v1/identity/profile') {
                  return new Response(
                    JSON.stringify({
                      id: user2Id,
                      email: 'user2@example.com',
                      name: 'Người dùng 2',
                      role: 'User',
                      locked: false,
                    }),
                    {
                      status: 200,
                      headers: { 'Content-Type': 'application/json' },
                    },
                  );
                }
                return (
                  emptyDashboardResponse(url) ??
                  new Response('Not Found', { status: 404 })
                );
              }

              return new Response('', { status: 401 });
            },
          ),
        );

        // Part A: Stale tab B receives 401 after tab A wrote tokenUser2 -> clearSession preserves tokenUser2 and reloads user 2
        localStorage.setItem('pumo.api.token', tokenUser1);
        sessionStorage.setItem('pumo.api.token', tokenUser1);
        const gatewayFor401 = createHttpWorkspaceGateway();
        const tabBSnapshot = await gatewayFor401.load();
        expect(tabBSnapshot.account?.id).toBe(USER_ACCOUNT.id);

        // Tab A signs in with tokenUser2 while Tab B's tokenUser1 becomes revoked
        localStorage.setItem('pumo.api.token', tokenUser2);
        user1Revoked = true;

        await expect(
          gatewayFor401.pollLiveLedger?.(tokenUser1, tabBSnapshot),
        ).rejects.toThrow(ApiError);

        const recoveredSnapshot = await gatewayFor401.clearSession?.();
        expect(localStorage.getItem('pumo.api.token')).toBe(tokenUser2);
        expect(recoveredSnapshot?.account?.id).toBe(user2Id);
        expect(recoveredSnapshot?.token).toBe(tokenUser2);

        // Part B: subscribeExternalChanges reacts to new token / logout and ignores same-token events
        user1Revoked = false;
        localStorage.setItem('pumo.api.token', tokenUser1);
        sessionStorage.setItem('pumo.api.token', tokenUser1);
        const gatewayForSync = createHttpWorkspaceGateway();
        await gatewayForSync.load();

        const received: Array<{
          state: unknown;
          sessionSnapshot?: WorkspaceSnapshot;
        }> = [];
        const onError = vi.fn();
        const unsubscribe = gatewayForSync.subscribeExternalChanges?.(
          /** Collects cross-tab change notifications. @param state External state. @param sessionSnapshot Synchronized snapshot. @returns No value. */ (
            state,
            sessionSnapshot,
          ) => {
            received.push({ state, sessionSnapshot });
          },
          onError,
        );
        expect(unsubscribe).toBeTypeOf('function');

        /** Dispatches a synthetic cross-tab StorageEvent on the mocked window. @param newValue New token value or null. @param oldValue Previous token value or null. @returns No value. */
        function fireTokenStorage(
          newValue: string | null,
          oldValue: string | null,
        ): void {
          const event = Object.assign(new Event('storage'), {
            key: 'pumo.api.token',
            newValue,
            oldValue,
          });
          mockWindow.dispatchEvent(event);
        }

        // Same token -> ignored (prevents infinite reload loop)
        fireTokenStorage(tokenUser1, null);
        await vi.waitFor(
          /** Yields microtasks to confirm no callback ran. @returns No value. */ () => {
            expect(received).toHaveLength(0);
          },
        );

        // Different token -> hydrates User 2 and notifies once
        localStorage.setItem('pumo.api.token', tokenUser2);
        fireTokenStorage(tokenUser2, tokenUser1);
        await vi.waitFor(
          /** Waits for cross-tab hydration callback. @returns No value. */ () => {
            expect(received).toHaveLength(1);
          },
        );
        expect(received[0]?.sessionSnapshot?.account?.id).toBe(user2Id);
        expect(received[0]?.sessionSnapshot?.token).toBe(tokenUser2);

        // Duplicate same-token event for User 2 -> ignored
        fireTokenStorage(tokenUser2, tokenUser1);
        await new Promise(
          /** Allows pending microtasks to flush. @param resolve Resolver. @returns Timer handle. */ (
            resolve,
          ) => setTimeout(resolve, 15),
        );
        expect(received).toHaveLength(1);

        // Logout (null) -> signed-out snapshot
        localStorage.removeItem('pumo.api.token');
        fireTokenStorage(null, tokenUser2);
        await vi.waitFor(
          /** Waits for cross-tab sign-out callback. @returns No value. */ () => {
            expect(received).toHaveLength(2);
          },
        );
        expect(received[1]?.sessionSnapshot?.account).toBeNull();
        expect(received[1]?.sessionSnapshot?.token).toBe('');
        expect(onError).not.toHaveBeenCalled();

        unsubscribe?.();
      },
    );

    it(
      'signs a Mod tab out when another tab logs out',
      /** Verifies Mod role tabs synchronize sign-out via storage events without relying on user ledger polling. @returns Promise settling after assertions. */ async () => {
        const modId = '33333333-3333-4333-8333-333333333333';
        const tokenMod = `${encodeBase64Url({ alg: 'HS256', typ: 'JWT' })}.${encodeBase64Url({ sub: modId, role: 'Mod', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

        const mockWindow = new EventTarget();
        vi.stubGlobal('window', mockWindow);

        vi.stubGlobal(
          'fetch',
          vi.fn(
            /** Serves Mod profile and empty moderation directory. @param input URL. @returns HTTP Response. */ async (
              input: RequestInfo | URL,
            ) => {
              const url = String(input);
              if (url === '/api/v1/identity/profile') {
                return new Response(
                  JSON.stringify({
                    id: modId,
                    email: 'mod@example.com',
                    name: 'Kiểm duyệt viên',
                    role: 'Mod',
                    locked: false,
                  }),
                  {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                  },
                );
              }
              if (
                url === '/api/v1/mod/accounts' ||
                url === '/api/v1/mod/history' ||
                url === '/api/v1/mod/activity' ||
                url === '/api/v1/mod/alerts'
              ) {
                return new Response('[]', {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                });
              }
              return new Response('Not Found', { status: 404 });
            },
          ),
        );

        localStorage.setItem('pumo.api.token', tokenMod);
        sessionStorage.setItem('pumo.api.token', tokenMod);
        const gateway = createHttpWorkspaceGateway();
        const loaded = await gateway.load();
        expect(loaded.account?.role).toBe('mod');

        const snapshots: Array<WorkspaceSnapshot | undefined> = [];
        const unsubscribe = gateway.subscribeExternalChanges?.(
          /** Collects Mod sign-out snapshots. @param _state Unused state arg. @param sessionSnapshot Synchronized snapshot. @returns No value. */ (
            _state,
            sessionSnapshot,
          ) => {
            snapshots.push(sessionSnapshot);
          },
          vi.fn(),
        );

        localStorage.removeItem('pumo.api.token');
        mockWindow.dispatchEvent(
          Object.assign(new Event('storage'), {
            key: 'pumo.api.token',
            newValue: null,
            oldValue: tokenMod,
          }),
        );

        await vi.waitFor(
          /** Waits for Mod tab sign-out notification. @returns No value. */ () => {
            expect(snapshots).toHaveLength(1);
          },
        );
        expect(snapshots[0]?.account).toBeNull();
        expect(snapshots[0]?.token).toBe('');
        unsubscribe?.();
      },
    );
  },
);
