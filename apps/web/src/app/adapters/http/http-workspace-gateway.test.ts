/** Purpose: Verify HTTP workspace gateway error recovery, post-login retry isolation, 401 session cleanup and partial-success refresh behavior. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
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

describe('createHttpWorkspaceGateway', /** Groups unit tests for HTTP gateway session and error semantics. @returns No value. */ () => {
  beforeEach(
    /** Installs fresh localStorage and sessionStorage mocks before each test. @returns No value. */ () => {
      vi.stubGlobal('localStorage', createMemoryStorage());
      vi.stubGlobal('sessionStorage', createMemoryStorage());
    },
  );

  afterEach(
    /** Restores mocked globals after each test. @returns No value. */ () => {
      vi.restoreAllMocks();
    },
  );

  it('throws PostLoginHydrateError when dashboard GET fails after POST login, and retry load() never re-sends POST login', /** Verifies post-login error separation and token preservation for retry. @returns Promise settling after assertions. */ async () => {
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
              { status: 200, headers: { 'Content-Type': 'application/json' } },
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
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (url === '/api/v1/planning/goals' && failGoals) {
            return new Response(
              JSON.stringify({ error: 'Internal server error' }),
              { status: 500, headers: { 'Content-Type': 'application/json' } },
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

    expect(sessionStorage.getItem('pumo.api.token')).toBe(token);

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
  });

  it('handles immediate 401 on /profile after login safely without crashing', /** Verifies null-safe guard when post-login /profile returns 401. @returns Promise settling after assertions. */ async () => {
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
              { status: 200, headers: { 'Content-Type': 'application/json' } },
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
  });

  it('throws PostWriteRefreshError when write succeeds 200 but subsequent read fails 500', /** Verifies partial-success separation in dispatchFinance. @returns Promise settling after assertions. */ async () => {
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
              { status: 500, headers: { 'Content-Type': 'application/json' } },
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
    const ledger = createEmptyLedger(USER_ACCOUNT, '2026-11-23T10:00:00+07:00');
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
  });

  it('clears persisted token on mid-session 401 write and tolerates 401 on logout', /** Verifies 401 token revocation cleanup across write and logout commands. @returns Promise settling after assertions. */ async () => {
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
    const ledger = createEmptyLedger(USER_ACCOUNT, '2026-11-23T10:00:00+07:00');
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
  });

  it('drops the client session after a password reset confirmed while signed in', /** Verifies the revoked session is not kept, so Account cannot keep offering the OTP password setup. @returns Promise settling after assertions. */ async () => {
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
  });

  it('keeps the signed-out snapshot untouched after a password reset without a session', /** Verifies anonymous recovery keeps its existing behaviour. @returns Promise settling after assertions. */ async () => {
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
  });

  it('retries recurring occurrence generation before reloading workspace data without re-posting the schedule', /** Verifies retryPendingRecovery executes /occurrences/generate and preserves recoveryAction on repeat failure. @returns Promise settling after assertions. */ async () => {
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
              { status: 200, headers: { 'Content-Type': 'application/json' } },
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
  });

  it('pollLiveLedger returns null when state is unchanged and reloads assembled ledger when a webhook transaction arrives', /** Verifies lightweight live polling avoids redundant hydrations until wallets or entries change. @returns Promise settling after assertions. */ async () => {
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
                        provider: 'sepay',
                        providerAccountId: 'SEPPNT83528',
                        sourceType: 'bank',
                        color: '#00583b',
                        icon: 'bank',
                      },
                    ]
                  : [],
              ),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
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
                        occurredAt: '2026-11-25T19:45:00+07:00',
                        note: 'Chuyen khoan OCB',
                        providerEventId: 'sepay:991',
                        isClassified: false,
                        transferId: null,
                        goalId: null,
                      },
                    ]
                  : [],
              ),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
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
    const ledger = createEmptyLedger(USER_ACCOUNT, '2026-11-25T19:40:00+07:00');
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
  });

  it('calls POST /api/v1/sepay/heal from ensureBankWebhookHealth on session startup', /** Verifies BUG-08 (#118): webhook health uses the healing endpoint instead of the read-only status. @returns Promise settling after assertions. */ async () => {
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
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      ),
    );

    await createHttpWorkspaceGateway().ensureBankWebhookHealth?.(token);

    expect(calls).toEqual(['POST /api/v1/sepay/heal']);
  });
});
