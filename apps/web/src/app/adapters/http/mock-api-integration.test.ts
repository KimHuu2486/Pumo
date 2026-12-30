/** Purpose: Run end-to-end real-HTTP integration tests wiring frontend HTTP adapters and gateway directly to the local Node.js mock API server. */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  ApiError,
  PostLoginHydrateError,
  PostWriteRefreshError,
} from '../../data/api-client';
import { getLedgerSourceBalance } from '../../domain/phase2-selectors';
import { createHttpWorkspaceGateway } from './http-workspace-gateway';
import {
  deleteAvatar,
  fetchAvatarBlob,
  fetchModerationActivity,
  fetchModerationAlerts,
  fetchProfile,
  uploadAvatar,
} from './identity-api';
import {
  createXePayAccount,
  fetchAllLedgerEntries,
  fetchLedgerReport,
  fetchXePayAccounts,
} from './ledger-api';
import {
  fetchNotificationPreferences,
  updateNotificationPreference,
} from './notifications-api';
import {
  cancelPumiDraft,
  comparePumiAssistant,
  confirmPumiDraft,
  fetchPumiDailyUsage,
  fetchPumiDraft,
  queryPumiAssistant,
  recognizePumiTextDraft,
} from './pumi-api';
import type {
  ApiPeriodAllocationsBundleDto,
  ApiPeriodDto,
} from './planning-api';
import {
  createMockApiServer,
  type MockApiServerInstance,
} from '../../../../../../scripts/mock-api/server.mjs';
import { SEED_IDS } from '../../../../../../scripts/mock-api/state.mjs';

/** Signs a UTF-8 webhook payload with HMAC-SHA256 uppercase hex matching XePay WebhookDispatcher.
 * @param secret Shared HMAC secret key.
 * @param payload Raw UTF-8 JSON body.
 * @returns 64-character uppercase hexadecimal signature.
 */
async function signXePayPayload(
  secret: string,
  payload: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(digest))
    .map(
      /** Converts one byte to a 2-digit uppercase hex string. @param byte Byte value. @returns Hex octet. */ (
        byte,
      ) => byte.toString(16).padStart(2, '0'),
    )
    .join('')
    .toUpperCase();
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

describe(
  'Frontend HTTP gateway <-> Local Node.js Mock HTTP Server integration',
  /** Groups real-HTTP contract tests against the mock server over localhost TCP. @returns No value. */ () => {
    const nativeFetch = globalThis.fetch.bind(globalThis);
    let server: MockApiServerInstance;
    let mockNowMs = Date.parse('2026-11-23T10:00:00+07:00');

    /** Calls a /__mock/* control endpoint on the running mock server.
     * @param path Control route path.
     * @param method HTTP verb.
     * @param body Optional JSON request payload.
     * @returns Parsed JSON response body.
     */
    async function mockControl<T = unknown>(
      path: string,
      method = 'POST',
      body?: unknown,
    ): Promise<T> {
      if (
        body &&
        typeof body === 'object' &&
        'now' in body &&
        typeof (body as { now?: unknown }).now === 'string'
      ) {
        const parsed = Date.parse((body as { now: string }).now);
        if (Number.isFinite(parsed)) {
          mockNowMs = parsed;
        }
      }
      const response = await nativeFetch(`${server.baseUrl}${path}`, {
        method,
        headers:
          body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(response.ok).toBe(true);
      return (await response.json()) as T;
    }

    beforeAll(
      /** Starts an isolated ephemeral-port mock HTTP server and routes relative /api/* fetch calls to it. @returns Promise settling when server listens. */ async () => {
        server = await createMockApiServer({
          host: '127.0.0.1',
          port: 0,
          scenario: 'seeded',
          now: '2026-11-23T10:00:00+07:00',
          quiet: true,
        });
        vi.stubGlobal(
          'fetch',
          /** Proxies relative /api/* paths to the live local mock HTTP server just like Vite proxy. @param input Target URL. @param init Request options. @returns Real HTTP Response. */ (
            input: RequestInfo | URL,
            init?: RequestInit,
          ) => {
            const url = String(input);
            const resolved = url.startsWith('/')
              ? `${server.baseUrl}${url}`
              : url;
            return nativeFetch(resolved, init);
          },
        );
      },
    );

    beforeEach(
      /** Resets mock state, localStorage, sessionStorage and synchronized Date.now before each integration test. @returns Promise settling after reset. */ async () => {
        vi.stubGlobal('localStorage', createMemoryStorage());
        vi.stubGlobal('sessionStorage', createMemoryStorage());
        mockNowMs = Date.parse('2026-11-23T10:00:00+07:00');
        vi.spyOn(Date, 'now').mockImplementation(
          /** Returns synchronized mock business timestamp. @returns Current mock epoch ms. */ () =>
            mockNowMs,
        );
        await mockControl('/__mock/reset', 'POST', {
          scenario: 'seeded',
          now: '2026-11-23T10:00:00+07:00',
        });
      },
    );

    afterAll(
      /** Shuts down the ephemeral mock server and restores global fetch. @returns Promise settling when server closes. */ async () => {
        vi.restoreAllMocks();
        await server.close();
      },
    );

    it.each([0, 1_000_000_000_000_000, 1_000_000_000_000_001])(
      'enforces the API ceiling for an opening balance of %s',
      /** Verifies accepted bounds and the existing 422 field error contract over HTTP.
       * @param openingBalanceVnd Requested opening balance.
       * @returns Promise settling after response assertions.
       */ async (openingBalanceVnd) => {
        const gateway = createHttpWorkspaceGateway();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const response = await fetch('/api/v1/ledger/source-wallets', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${login.snapshot.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: 'Kiểm tra số dư', openingBalanceVnd }),
        });
        if (openingBalanceVnd <= 1_000_000_000_000_000) {
          expect(response.status).toBe(201);
        } else {
          expect(response.status).toBe(422);
          expect(await response.json()).toMatchObject({
            errors: { openingBalanceVnd: ['Số dư ban đầu không được âm.'] },
          });
        }
      },
    );

    it.each([
      ['50,000đ', 50_000],
      ['1,250,000 vnd', 1_250_000],
      ['1.500k', 1_500_000],
    ] as const)(
      'matches .NET transaction parsing for %s in the mock',
      /** Verifies localized money, meal alias and natural date extraction. @param text Amount token. @param amountVnd Expected VND. @returns Promise settling after assertions. */ async (
        text,
        amountVnd,
      ) => {
        const gateway = createHttpWorkspaceGateway();
        const {
          snapshot: { token },
        } = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const result = await queryPumiAssistant(
          token,
          crypto.randomUUID(),
          `Chi ${text} cho ăn trưa hôm qua`,
        );
        expect(result.draft).toMatchObject({
          amountVnd,
          occurredDate: '2026-11-22',
          purposeWalletId: SEED_IDS.purposeFood,
        });
        expect(result.draft?.note).not.toContain('hôm qua');
      },
    );

    it.each([
      ['Tổng thu chi ví Tiền mặt ngày 10/11/2026', 'Tiền mặt', '2026-11-10'],
      [
        'Tổng thu chi mục đích Ăn uống từ ngày 01/11 đến 10/11',
        'Ăn uống',
        '2026-11-01',
      ],
      ['Tổng thu chi từ 01/11 đến ngày 10/11', 'Tất cả ví', '2026-11-01'],
    ])(
      'matches .NET wallet and date scope for %s in the mock',
      /** Checks historical query DTO scope and inclusive dates. @param text Natural language query. @param label Expected scope. @param from Start date. @returns Promise settling after assertions. */ async (
        text,
        label,
        from,
      ) => {
        const gateway = createHttpWorkspaceGateway();
        const {
          snapshot: { token },
        } = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const result = await queryPumiAssistant(
          token,
          crypto.randomUUID(),
          text,
        );
        expect(result.answer).toMatchObject({
          scopeLabel: expect.stringContaining(label),
          startOn: from,
          endOnInclusive: '2026-11-10',
        });
      },
    );

    it(
      'matches .NET with invalid budget dates and a single purpose balance in the mock',
      /** Checks date rejection, budget lines and purpose balance. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const {
          snapshot: { token },
        } = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const balance = await queryPumiAssistant(
          token,
          crypto.randomUUID(),
          'Ví mục đích Ăn uống còn bao nhiêu?',
        );
        expect(balance.answer?.wallets).toEqual([
          expect.objectContaining({ walletKind: 'purpose', name: 'Ăn uống' }),
        ]);
        const source = await queryPumiAssistant(
          token,
          crypto.randomUUID(),
          'Ví Tiền mặt còn bao nhiêu?',
        );
        expect(source.answer).toMatchObject({
          startOn: null,
          endOnInclusive: null,
        });
        for (const range of ['tháng 13', 'từ 20/11 đến 05/11']) {
          const suggestion = await queryPumiAssistant(
            token,
            crypto.randomUUID(),
            `Gợi ý ngân sách ${range} cho Ăn uống`,
          );
          expect(suggestion.message).toMatch(/không hợp lệ/);
          expect(suggestion.suggestion).toMatchObject({
            canApply: false,
            lines: [],
          });
        }
      },
    );

    it(
      'rejects draft request IDs already used by an interaction without spending quota twice',
      /** Verifies cross-endpoint idempotency for OCR and NLP. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const {
          snapshot: { token },
        } = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const requestId = crypto.randomUUID();
        await queryPumiAssistant(
          token,
          requestId,
          'Ví Tiền mặt còn bao nhiêu?',
        );
        await expect(
          recognizePumiTextDraft(token, requestId, 'Chi 50k mua vé'),
        ).rejects.toMatchObject({ status: 422 });
        const receipt = await fetch('/api/v1/pumi/drafts/receipt', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requestId,
            mimeType: 'image/png',
            image: 'iVBORw0KGgoB',
          }),
        });
        expect(receipt.status).toBe(422);
        expect(await fetchPumiDailyUsage(token)).toBe(1);
      },
    );

    it(
      'validates comparison scopes before spending quota in the mock',
      /** Exercises the date floor and unavailable source and purpose filters. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const {
          snapshot: { token },
        } = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const range = {
          firstFrom: '2026-11-01',
          firstTo: '2026-11-10',
          secondFrom: '2026-11-11',
          secondTo: '2026-11-20',
        };
        for (const invalid of [
          { firstFrom: '1899-12-31' },
          { sourceWalletId: crypto.randomUUID() },
          { purposeWalletId: crypto.randomUUID() },
        ]) {
          await expect(
            comparePumiAssistant(token, crypto.randomUUID(), {
              ...range,
              ...invalid,
            }),
          ).rejects.toMatchObject({ status: 422 });
        }
        expect(await fetchPumiDailyUsage(token)).toBe(0);
      },
    );

    it(
      'replays the confirmation snapshot after the linked entry is soft-deleted in the mock',
      /** Checks safe replay across Vietnamese business-date conversion. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const {
          snapshot: { token },
        } = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const draft = await recognizePumiTextDraft(
          token,
          crypto.randomUUID(),
          'Thu 50k',
        );
        const body = {
          sourceWalletId: SEED_IDS.walletCash,
          purposeWalletId: null,
          goalId: null,
          isExpense: false,
          amountVnd: 50_000,
          occurredAt: '2026-11-22T19:00:00Z',
          note: 'Thưởng',
        };
        const confirmed = await confirmPumiDraft(token, draft.id, body);
        const deleted = await fetch(
          `/api/v1/ledger/transactions/${confirmed.transactionId}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        expect(deleted.status).toBe(204);
        expect(await confirmPumiDraft(token, draft.id, body)).toMatchObject({
          transactionId: confirmed.transactionId,
          occurredDate: '2026-11-23',
        });
        await expect(
          confirmPumiDraft(token, draft.id, { ...body, amountVnd: 51_000 }),
        ).rejects.toMatchObject({ status: 422 });
      },
    );

    it(
      'completes Wave 1: login, profile, 10 dashboard GETs, reload persistence, empty scenario and post-login retry isolation',
      /** Verifies AC-01, empty state, and post-login retry without duplicate POST /login. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        expect(guest.account).toBeNull();

        // 1. Login seeded user
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        expect(login.result.error).toBeUndefined();
        expect(login.snapshot.account?.name).toBe('Trần Kim Hữu');
        expect(login.snapshot.ledger?.sources).toHaveLength(2);
        expect(login.snapshot.ledger?.transactions).toHaveLength(5);
        expect(login.snapshot.ledger?.transactions[0]?.note).toBe(
          'Cà phê sáng mới nhất',
        );

        // 2. Reload from saved token & verify active device sessions listing/revocation
        const reloaded = await gateway.load();
        expect(reloaded.account?.id).toBe(SEED_IDS.userId);
        expect(reloaded.ledger?.transactions).toHaveLength(5);

        const secondDeviceLogin = await fetch('/api/v1/identity/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            moderator: false,
            deviceLabel: 'Safari trên iPhone',
          }),
        });
        expect(secondDeviceLogin.status).toBe(200);

        const sessionsBefore = await fetch('/api/v1/identity/sessions', {
          headers: { Authorization: `Bearer ${reloaded.token}` },
        }).then(
          /** Parses JSON session list. @param res HTTP response. @returns Parsed array. */ (
            res,
          ) =>
            res.json() as Promise<
              Array<{ id: string; deviceLabel: string; isCurrent: boolean }>
            >,
        );
        expect(sessionsBefore).toHaveLength(2);
        expect(
          sessionsBefore.some(
            /** Checks for Safari on iPhone label. @param item Session DTO. @returns Match flag. */ (
              item,
            ) => item.deviceLabel === 'Safari trên iPhone' && !item.isCurrent,
          ),
        ).toBe(true);

        const revokeOther = await gateway.dispatchAccount(
          { type: 'account.revokeSession', scope: 'others' },
          reloaded,
        );
        expect(revokeOther.result.error).toBeUndefined();

        const sessionsAfter = await fetch('/api/v1/identity/sessions', {
          headers: { Authorization: `Bearer ${reloaded.token}` },
        }).then(
          /** Parses JSON session list after revocation. @param res HTTP response. @returns Parsed array. */ (
            res,
          ) =>
            res.json() as Promise<
              Array<{ id: string; deviceLabel: string; isCurrent: boolean }>
            >,
        );
        expect(sessionsAfter).toHaveLength(1);
        expect(sessionsAfter[0]?.isCurrent).toBe(true);

        // 3. Post-login hydrate fault -> retry load() never re-sends POST /identity/login
        await mockControl('/__mock/reset', 'POST', {
          scenario: 'seeded',
          now: '2026-11-23T10:00:00+07:00',
        });
        await mockControl('/__mock/faults', 'POST', {
          method: 'GET',
          path: '/api/v1/planning/goals',
          status: 500,
          remaining: 1,
        });
        await expect(
          gateway.dispatchAccount(
            {
              type: 'account.login',
              email: 'kimhuu@example.com',
              password: 'PumoDemo!2026',
              portal: 'user',
            },
            guest,
          ),
        ).rejects.toThrow(PostLoginHydrateError);

        const recovered = await gateway.load();
        expect(recovered.account?.email).toBe('kimhuu@example.com');
        const mockState = await mockControl<{
          requestLog: { method: string; path: string }[];
        }>('/__mock/state', 'GET');
        expect(
          mockState.requestLog.filter(
            /** Counts POST login requests recorded by the mock server. @param row Log row. @returns Match flag. */ (
              row,
            ) => row.method === 'POST' && row.path === '/api/v1/identity/login',
          ),
        ).toHaveLength(1);

        // 4. Empty account renders zeroed collections cleanly
        await gateway.clearSession?.();
        const emptyLogin = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        expect(emptyLogin.snapshot.ledger?.sources).toHaveLength(0);
        expect(emptyLogin.snapshot.ledger?.transactions).toHaveLength(0);
        expect(emptyLogin.snapshot.ledger?.goals).toHaveLength(0);
        expect(emptyLogin.snapshot.ledger?.notifications).toHaveLength(0);
      },
    );

    it(
      'preserves allocation shortfalls, caps goal need, stops lower priorities and retains suspended plan rules',
      /** Verifies R2-MOCK-01 and R2-WEB-03 (#136) over real HTTP with early spending and plan edits. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const headers = {
          Authorization: `Bearer ${login.snapshot.token}`,
          'Content-Type': 'application/json',
        };
        /** Sends an authenticated API request. @param path API path. @param body Optional JSON body. @param method HTTP method. @param status Expected status. @returns Parsed response. */
        async function request<T>(
          path: string,
          body?: unknown,
          method = 'POST',
          status = 200,
        ): Promise<T> {
          const response = await fetch(path, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
          });
          expect(response.status).toBe(status);
          return response.json() as Promise<T>;
        }
        const source = await request<{ id: string }>(
          '/api/v1/ledger/source-wallets',
          { name: 'Cash', openingBalanceVnd: 1000 },
          'POST',
          201,
        );
        const purposes: { id: string }[] = [];
        for (const name of ['Food', 'Home', 'Travel', 'Unused']) {
          purposes.push(
            await request<{ id: string }>(
              '/api/v1/ledger/purpose-wallets',
              { name },
              'POST',
              201,
            ),
          );
        }
        const [food, home, travel, unused] = purposes;
        const goal = await request<{ id: string }>(
          '/api/v1/planning/goals',
          { name: 'Small goal', targetVnd: 50 },
          'POST',
          201,
        );
        await gateway.dispatchFinance(
          {
            type: 'recordExpense',
            sourceId: source.id,
            purposeId: food!.id,
            amount: 800,
            date: '2026-11-23',
            time: '09:00',
            note: 'Before opening',
            operationId: crypto.randomUUID(),
          },
          await gateway.load(),
        );
        // R2-MOCK-01 (#136): a lower priority also has uncovered spending; exhausted must still grant it zero.
        await gateway.dispatchFinance(
          {
            type: 'recordExpense',
            sourceId: source.id,
            purposeId: travel!.id,
            amount: 30,
            date: '2026-11-23',
            time: '09:05',
            note: 'Lower priority before opening',
            operationId: crypto.randomUUID(),
          },
          await gateway.load(),
        );
        const plan = {
          cadence: 'month',
          effectiveFrom: '2026-11-23',
          items: [
            {
              targetType: 'purpose',
              targetId: food!.id,
              priority: 0,
              amount: 900,
              auto: true,
            },
            {
              targetType: 'goal',
              targetId: goal.id,
              priority: 1,
              amount: 500,
              auto: true,
            },
            {
              targetType: 'purpose',
              targetId: home!.id,
              priority: 2,
              amount: 100,
              auto: true,
            },
            {
              targetType: 'purpose',
              targetId: travel!.id,
              priority: 3,
              amount: 50,
              auto: true,
            },
          ],
        };
        await request('/api/v1/planning/plan', plan, 'PUT');
        const processed = await request<{ period: ApiPeriodDto }>(
          '/api/v1/planning/periods/process',
          {},
        );
        expect(processed.period).toMatchObject({
          startOn: '2026-11-23',
          endOnExclusive: '2026-12-23',
        });
        await request('/api/v1/planning/periods/process', {});
        const bundles = await request<ApiPeriodAllocationsBundleDto[]>(
          '/api/v1/planning/period-bundles',
          undefined,
          'GET',
        );
        expect(
          bundles[0]?.automaticGrants.map(
            /** Reads granted amounts in priority order. @param grant Automatic grant. @returns Granted VND. */ (
              grant,
            ) => grant.grantedVnd,
          ),
        ).toEqual([900, 50, 20, 0]);
        expect(bundles[0]?.automaticGrants[1]?.plannedVnd).toBe(50);
        const afterProcess = await gateway.load();
        expect(
          afterProcess.ledger?.periods.find(
            /** Selects the period opened by the mock clock. @param period Budget period. @returns Whether the IDs match. */ (
              period,
            ) => period.id === processed.period.id,
          )?.processed,
        ).toBe(true);
        const notices = await request<
          { kind: string; conditionActive: boolean }[]
        >('/api/v1/notifications?limit=200', undefined, 'GET');
        expect(notices).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              kind: 'allocation-shortfall',
              conditionActive: true,
            }),
          ]),
        );
        expect(notices).not.toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              kind: 'funds-shortfall',
              conditionActive: true,
            }),
          ]),
        );

        await request(
          `/api/v1/ledger/purpose-wallets/${food!.id}/status`,
          { isActive: false },
          'PUT',
        );
        const suspendedNotices = await request<
          { kind: string; targetId: string; conditionActive: boolean }[]
        >('/api/v1/notifications?limit=200', undefined, 'GET');
        expect(suspendedNotices).not.toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              targetId: food!.id,
              conditionActive: true,
              kind: expect.stringMatching(/^budget-(near|exceeded)$/),
            }),
          ]),
        );
        const nextPlan = {
          ...plan,
          effectiveFrom: processed.period.endOnExclusive,
        };
        await request('/api/v1/planning/plan', nextPlan, 'PUT');
        const retained = await request<{ plan: typeof plan }>(
          '/api/v1/planning/plan',
          undefined,
          'GET',
        );
        expect(retained.plan.items[0]).toEqual(plan.items[0]);
        await request(
          `/api/v1/ledger/purpose-wallets/${unused!.id}/status`,
          { isActive: false },
          'PUT',
        );
        await request(
          '/api/v1/planning/plan',
          {
            ...nextPlan,
            items: [
              ...nextPlan.items,
              {
                targetType: 'purpose',
                targetId: unused!.id,
                priority: 4,
                amount: 1,
                auto: true,
              },
            ],
          },
          'PUT',
          422,
        );
      },
    );

    it(
      'rejects past or overlapping budget plan dates and uses effectiveFrom for mid-month manual allocation',
      /** Verifies R2-WEB-03b (#136) plan date validation, overlap rejection and anchored mid-month period creation. @returns Promise settling after assertions. */ async () => {
        const nowSpy = vi
          .spyOn(Date, 'now')
          .mockReturnValue(Date.parse('2026-11-23T10:00:00+07:00'));
        try {
          const gateway = createHttpWorkspaceGateway();
          const login = await gateway.dispatchAccount(
            {
              type: 'account.login',
              email: 'empty@example.com',
              password: 'PumoDemo!2026',
              portal: 'user',
            },
            await gateway.load(),
          );
          const headers = {
            Authorization: `Bearer ${login.snapshot.token}`,
            'Content-Type': 'application/json',
          };
          const pastResponse = await fetch('/api/v1/planning/plan', {
            method: 'PUT',
            headers,
            body: JSON.stringify({
              cadence: 'month',
              effectiveFrom: '2026-11-01',
              items: [],
            }),
          });
          expect(pastResponse.status).toBe(422);
          expect(await pastResponse.json()).toMatchObject({
            errors: {
              effectiveFrom: [
                'Ngày hiệu lực kế hoạch không được nhỏ hơn hôm nay.',
              ],
            },
          });

          const sourceRes = await fetch('/api/v1/ledger/source-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Ví chính',
              openingBalanceVnd: 1_000_000,
            }),
          });
          expect(sourceRes.status).toBe(201);
          const purposeRes = await fetch('/api/v1/ledger/purpose-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'Ăn uống' }),
          });
          expect(purposeRes.status).toBe(201);
          const purpose = (await purposeRes.json()) as { id: string };

          const saveMidMonth = await fetch('/api/v1/planning/plan', {
            method: 'PUT',
            headers,
            body: JSON.stringify({
              cadence: 'month',
              effectiveFrom: '2026-11-23',
              items: [
                {
                  targetType: 'purpose',
                  targetId: purpose.id,
                  priority: 0,
                  amount: 500_000,
                  auto: false,
                },
              ],
            }),
          });
          expect(saveMidMonth.status).toBe(200);

          const loaded = await gateway.load();
          expect(loaded.ledger?.period.start).toBe('2026-11-23');
          expect(loaded.ledger?.period.end).toBe('2026-12-22');

          const allocated = await gateway.dispatchFinance(
            {
              type: 'allocateBudget',
              purposeId: purpose.id,
              amount: 200_000,
              operationId: crypto.randomUUID(),
            },
            loaded,
          );
          expect(allocated.ledger?.period).toMatchObject({
            persisted: true,
            start: '2026-11-23',
            end: '2026-12-22',
          });

          const overlappingOpen = await fetch('/api/v1/planning/plan', {
            method: 'PUT',
            headers,
            body: JSON.stringify({
              cadence: 'month',
              effectiveFrom: '2026-11-25',
              items: [],
            }),
          });
          expect(overlappingOpen.status).toBe(422);
          expect(await overlappingOpen.json()).toMatchObject({
            detail: 'Kế hoạch mới có hiệu lực từ kỳ tiếp theo.',
          });

          const futurePeriodRes = await fetch('/api/v1/planning/periods', {
            method: 'POST',
            headers,
            body: JSON.stringify({ startOn: '2027-01-01', cycle: 'monthly' }),
          });
          expect(futurePeriodRes.status).toBe(201);
          const overlappingFuture = await fetch('/api/v1/planning/plan', {
            method: 'PUT',
            headers,
            body: JSON.stringify({
              cadence: 'month',
              effectiveFrom: '2027-01-10',
              items: [],
            }),
          });
          expect(overlappingFuture.status).toBe(422);
          expect(await overlappingFuture.json()).toMatchObject({
            detail: 'Kế hoạch mới có hiệu lực từ kỳ tiếp theo.',
          });
        } finally {
          nowSpy.mockRestore();
        }
      },
    );

    it.each([
      ['month', '2026-10-25', '2026-10-25', '2026-11-25'],
      ['week', '2026-11-12', '2026-11-19', '2026-11-26'],
      ['month', '2026-08-31', '2026-10-31', '2026-11-30'],
    ])(
      'anchors mock %s periods to effectiveFrom %s',
      /** Verifies R2-WEB-03 (#136) uses the backend anchor rather than calendar boundaries. @param cadence Plan cadence. @param effectiveFrom Plan anchor. @param startOn Expected start. @param endOnExclusive Expected exclusive end. @returns Promise settling after assertions. */ async (
        cadence,
        effectiveFrom,
        startOn,
        endOnExclusive,
      ) => {
        const gateway = createHttpWorkspaceGateway();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const headers = {
          Authorization: `Bearer ${login.snapshot.token}`,
          'Content-Type': 'application/json',
        };
        await mockControl('/__mock/clock', 'POST', {
          now: `${effectiveFrom}T10:00:00+07:00`,
        });
        expect(
          (
            await fetch('/api/v1/planning/plan', {
              method: 'PUT',
              headers,
              body: JSON.stringify({ cadence, effectiveFrom, items: [] }),
            })
          ).status,
        ).toBe(200);
        await mockControl('/__mock/clock', 'POST', {
          now: '2026-11-23T10:00:00+07:00',
        });
        const response = await fetch('/api/v1/planning/periods/process', {
          method: 'POST',
          headers,
          body: '{}',
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          period: { startOn, endOnExclusive },
        });
        // R2-WEB-09 (#136): no grants means the API provides no evidence for the badge.
        expect((await gateway.load()).ledger?.period.processed).toBe(false);
      },
    );

    it(
      'warns existing owners without revealing a code or spending recovery attempts',
      /** Verifies decoy registration and independent recovery. @returns Completion. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const email = 'kimhuu@example.com';
        const result = await gateway.dispatchAccount(
          { type: 'account.register', email, password: 'OtherPass!2026' },
          guest,
        );
        expect(result.result.message).toBe(
          'Kiểm tra email để tiếp tục. Nếu email này đã có tài khoản, bạn sẽ nhận được hướng dẫn đăng nhập thay cho mã.',
        );
        const warning = server.store.otpChallenges.at(-1);
        expect(warning).toMatchObject({
          email,
          purpose: 'register',
          warning: true,
          used: false,
        });
        expect(warning).not.toHaveProperty('code');
        expect(warning).not.toHaveProperty('password');
        expect(warning).not.toHaveProperty('name');
        const retry = await gateway.dispatchAccount(
          { type: 'account.resendOtp', challengeId: email },
          guest,
        );
        expect(retry.result.error).toBe(
          'Bạn vừa yêu cầu gửi email cho địa chỉ này. Hãy kiểm tra hộp thư hoặc thử lại sau 15 phút.',
        );
        for (let i = 0; i < 4; i++) {
          await gateway.dispatchAccount(
            { type: 'account.requestRecovery', email },
            guest,
          );
        }
        expect(server.store.otpChallenges).toHaveLength(4);
        expect(warning?.used).toBe(false);
      },
    );

    it(
      'rejects another browser without exhausting the registration code',
      /** Checks the mock browser binding over HTTP. @returns Completion. */ async () => {
        const email = 'browser@example.com';
        /** Posts a registration step with a chosen device ID. @param step Route suffix. @param device Device header. @param fields Registration payload. @returns HTTP response. */
        const post = (
          step: string,
          device: string,
          fields: Record<string, string>,
        ) =>
          nativeFetch(
            `${server.baseUrl}/api/v1/identity/registration/${step}`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Pumo-Device': device,
              },
              body: JSON.stringify({ email, ...fields }),
            },
          );
        const credentials = { name: 'Owner', password: 'OwnerPass!2026' };
        expect((await post('request', 'owner', credentials)).status).toBe(204);
        expect((await post('request', 'other', credentials)).status).toBe(422);
        const code = server.store.otpChallenges.at(-1)!.code!;
        for (let i = 0; i < 3; i++) {
          expect((await post('confirm', 'other', { code })).status).toBe(422);
        }
        expect((await post('confirm', 'owner', { code })).status).toBe(200);
      },
    );

    it(
      'completes Identity registration OTP, profile update, password change revocation and Mod lock/unlock with 403 guard',
      /** Verifies AC-02, AC-08, 401 session revocation and 403 cross-role rejection. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();

        const reg = await gateway.dispatchAccount(
          {
            type: 'account.register',
            email: 'newuser@example.com',
            password: 'NewUser!2026',
          },
          guest,
        );
        expect(reg.result.message).toBe(
          'Kiểm tra email để tiếp tục. Nếu email này đã có tài khoản, bạn sẽ nhận được hướng dẫn đăng nhập thay cho mã.',
        );
        const otp = server.store.otpChallenges.at(-1);
        expect(otp).toMatchObject({
          email: 'newuser@example.com',
          purpose: 'register',
        });
        expect(otp?.code).toMatch(/^\d{6}$/);

        const verified = await gateway.dispatchAccount(
          {
            type: 'account.verifyRegistration',
            challengeId: 'newuser@example.com',
            code: otp!.code!,
          },
          guest,
        );
        expect(verified.result.error).toBeUndefined();

        const signedIn = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'newuser@example.com',
            password: 'NewUser!2026',
            portal: 'user',
          },
          guest,
        );
        const userToken = signedIn.snapshot.token;
        expect(signedIn.snapshot.account?.email).toBe('newuser@example.com');

        // User calling /mod/accounts receives 403 Forbidden
        const forbidden = await nativeFetch(
          `${server.baseUrl}/api/v1/mod/accounts`,
          {
            headers: { Authorization: `Bearer ${userToken}` },
          },
        );
        expect(forbidden.status).toBe(403);

        // Profile rename persists across reload
        const renamed = await gateway.dispatchAccount(
          { type: 'account.updateProfile', name: 'Nguyễn Minh An' },
          signedIn.snapshot,
        );
        expect(renamed.snapshot.account?.name).toBe('Nguyễn Minh An');
        expect((await gateway.load()).account?.name).toBe('Nguyễn Minh An');

        // Mod logs in, locks the new user, revoking their active token
        const modGateway = createHttpWorkspaceGateway();
        const modLogin = await modGateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'mod@example.com',
            password: 'PumoMod!2026',
            portal: 'mod',
          },
          guest,
        );
        expect(modLogin.snapshot.account?.role).toBe('mod');

        const notifications = await nativeFetch(
          `${server.baseUrl}/api/v1/notifications`,
          { headers: { Authorization: `Bearer ${modLogin.snapshot.token}` } },
        );
        expect(notifications.status).toBe(403);

        const locked = await modGateway.dispatchAccount(
          {
            type: 'account.setStatus',
            targetId: signedIn.snapshot.account!.id,
            status: 'locked',
            reason: 'Kiểm tra khóa tài khoản',
          },
          modLogin.snapshot,
        );
        expect(locked.result.error).toBeUndefined();
        expect(locked.snapshot.state?.identities.modActions[0]?.reason).toBe(
          'Kiểm tra khóa tài khoản',
        );

        expect(locked.snapshot.state?.identities.modActions[0]).toMatchObject({
          actorEmail: 'mod@example.com',
          targetName: 'Nguyễn Minh An',
          targetEmail: signedIn.snapshot.account!.email,
        });
        const modHistoryCountAfterLock = server.store.modHistory.length;
        const duplicateLock = await nativeFetch(
          `${server.baseUrl}/api/v1/mod/accounts/${signedIn.snapshot.account!.id}/lock`,
          {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${modLogin.snapshot.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              locked: true,
              reason: 'Khóa lặp lại cùng trạng thái',
            }),
          },
        );
        expect(duplicateLock.status).toBe(200);
        expect(server.store.modHistory).toHaveLength(modHistoryCountAfterLock);

        // Locked user token is immediately rejected with 401
        const revokedProfile = await nativeFetch(
          `${server.baseUrl}/api/v1/identity/profile`,
          { headers: { Authorization: `Bearer ${userToken}` } },
        );
        expect(revokedProfile.status).toBe(401);

        // Unlock allows login again
        await modGateway.dispatchAccount(
          {
            type: 'account.setStatus',
            targetId: signedIn.snapshot.account!.id,
            status: 'active',
            reason: 'Mở khóa sau xác minh',
          },
          locked.snapshot,
        );
        const unlockedLogin = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'newuser@example.com',
            password: 'NewUser!2026',
            portal: 'user',
          },
          guest,
        );
        expect(unlockedLogin.snapshot.account?.status).toBe('active');
      },
    );

    it(
      'requires OTP setup before changing a password on a passwordless account',
      /** Verifies passwordless accounts are rejected when attempting direct password change. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'mod@example.com',
            password: 'PumoMod!2026',
            portal: 'mod',
          },
          guest,
        );

        const account = [...server.store.accounts.values()].find(
          /** Matches the seeded moderator account by email. @param item Mock account record. @returns True when email matches. */ (
            item,
          ) => item.email === 'mod@example.com',
        );
        expect(account).toBeDefined();
        account!.password = '';

        for (const currentPassword of ['', 'Dummy!2026']) {
          const response = await fetch(
            `${server.baseUrl}/api/v1/identity/password`,
            {
              method: 'PUT',
              headers: {
                Authorization: `Bearer ${login.snapshot.token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                currentPassword,
                newPassword: 'PumoNew!2026',
              }),
            },
          );
          expect(response.status).toBe(422);
          expect(await response.text()).toContain('Quên mật khẩu');
          expect(account!.password).toBe('');
        }
      },
    );

    it(
      'enforces temporary login lockout after five failed attempts',
      /** Verifies 5 failed user logins trigger temporary 15-minute lockout. @returns Promise settling after assertions. */ async () => {
        /** Sends a user login POST request with the given password.
         * @param password Candidate password string.
         * @returns HTTP response promise.
         */
        const login = (password: string) =>
          nativeFetch(`${server.baseUrl}/api/v1/identity/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: 'kimhuu@example.com',
              password,
              moderator: false,
            }),
          });

        for (let i = 0; i < 5; i++) {
          expect((await login('WrongPassword!2026')).status).toBe(401);
        }

        const invalid = await login('WrongPassword!2026');
        expect(invalid.status).toBe(401);
        expect(await invalid.text()).toBe('');

        expect((await login('PumoDemo!2026')).status).toBe(422);
      },
    );

    it(
      'isolates a known browser from the shared login lockout',
      /** Checks device cookie and header recognition over HTTP. @returns Completion after both counters lock independently. */ async () => {
        /** Attempts sign-in from one browser.
         * @param password Candidate password.
         * @param headers Optional device header or cookie.
         * @returns Login response.
         */
        const login = (
          password: string,
          headers: Record<string, string> = {},
        ) =>
          nativeFetch(`${server.baseUrl}/api/v1/identity/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ email: 'kimhuu@example.com', password }),
          });

        const password = 'PumoDemo!2026';
        const first = await login(password);
        expect(first.status).toBe(200);
        const device = first.headers.get('X-Pumo-Device')!;
        const home = { Cookie: `pumo-device=${device}` };
        for (let i = 0; i < 5; i++) {
          expect((await login('WrongPassword!2026')).status).toBe(401);
        }
        expect((await login(password, home)).status).toBe(200);
        expect((await login(password)).status).toBe(422);

        await mockControl('/__mock/clock', 'POST', {
          now: new Date(mockNowMs + 15 * 60_000).toISOString(),
        });
        for (let i = 0; i < 5; i++) {
          expect((await login('WrongPassword!2026', home)).status).toBe(401);
        }
        expect((await login(password)).status).toBe(200);
        expect(
          (await login(password, { 'X-Pumo-Device': device })).status,
        ).toBe(422);
      },
    );

    it(
      'matches .NET for empty password, missing name, limit=0, dismissed alerts and unlock',
      /** Verifies mock parity over HTTP. @returns Promise settling after assertions. */ async () => {
        /** Sends one JSON request. @param path API path. @param method HTTP verb. @param body Payload. @param token Optional bearer token. @returns HTTP response. */
        const send = (
          path: string,
          method: string,
          body?: unknown,
          token?: string,
        ) =>
          nativeFetch(`${server.baseUrl}/api/v1/${path}`, {
            method,
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
          });
        /** Signs in the seeded User. @param password Candidate password. @returns HTTP response. */
        const login = (password: string) =>
          send('identity/login', 'POST', {
            email: 'kimhuu@example.com',
            password,
          });

        expect((await login('')).status).toBe(401);
        const register = await send('identity/registration/request', 'POST', {
          email: 'noname@example.com',
          password: 'PumoDemo!2026',
        });
        expect(register.status).toBe(422);

        for (let i = 0; i < 5; i++) await login('WrongPassword!2026');
        const gateway = createHttpWorkspaceGateway();
        const mod = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'mod@example.com',
            password: 'PumoMod!2026',
            portal: 'mod',
          },
          await gateway.load(),
        );
        const token = mod.snapshot.token;
        const [alert] = await fetchModerationAlerts(token, 'pending');
        await send(
          `mod/alerts/${alert!.id}/resolution`,
          'PUT',
          { decision: 'dismiss', reason: 'ok' },
          token,
        );
        for (const locked of [true, false]) {
          await send(
            `mod/accounts/${alert!.accountId}/lock`,
            'PUT',
            { locked, reason: 'ok' },
            token,
          );
        }

        await login('WrongPassword!2026');
        expect(await fetchModerationAlerts(token, 'pending')).toEqual([]);
        expect((await login('PumoDemo!2026')).status).toBe(200);

        const limited = await send(
          'mod/activity?limit=0',
          'GET',
          undefined,
          token,
        );
        expect(await limited.json()).toHaveLength(1);
        const invalidLimit = await send(
          'mod/activity?limit=abc',
          'GET',
          undefined,
          token,
        );
        expect((await invalidLimit.json()).length).toBeGreaterThan(0);
      },
    );

    it(
      'does not issue password reset OTPs for unknown, moderator or locked accounts and validates OTP format before account lookup',
      /** Verifies anti-enumeration behavior on password reset request and confirm endpoints. @returns Promise settling after assertions. */ async () => {
        const account = [...server.store.accounts.values()].find(
          /** Matches the seeded user account by email. @param item Mock account record. @returns True when email matches. */ (
            item,
          ) => item.email === 'kimhuu@example.com',
        );
        expect(account).toBeDefined();
        account!.locked = true;

        const before = server.store.otpChallenges.length;

        for (const email of [
          'unknown@example.com',
          'mod@example.com',
          'kimhuu@example.com',
        ]) {
          const response = await nativeFetch(
            `${server.baseUrl}/api/v1/identity/password/reset/request`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email }),
            },
          );
          expect(response.status).toBe(204);

          const confirmInvalidCode = await nativeFetch(
            `${server.baseUrl}/api/v1/identity/password/reset/confirm`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email,
                code: '12ab',
                newPassword: 'PumoNew!2026',
              }),
            },
          );
          expect(confirmInvalidCode.status).toBe(422);
          const problem = (await confirmInvalidCode.json()) as {
            errors?: Record<string, string[]>;
          };
          expect(problem.errors?.code).toBeDefined();
        }

        expect(server.store.otpChallenges).toHaveLength(before);
      },
    );

    it(
      'enforces the OTP request quota for password recovery and invalidates prior reset codes',
      /** Verifies 3-per-15-minutes reset OTP quota and invalidation of superseded challenges. @returns Promise settling after assertions. */ async () => {
        /** Sends a password reset OTP request for the seeded user account.
         * @returns HTTP response promise.
         */
        const request = () =>
          nativeFetch(
            `${server.baseUrl}/api/v1/identity/password/reset/request`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email: 'kimhuu@example.com',
              }),
            },
          );

        expect((await request()).status).toBe(204);
        const firstChallenge = server.store.otpChallenges.at(-1);
        expect(firstChallenge?.used).toBe(false);

        expect((await request()).status).toBe(204);
        expect(firstChallenge?.used).toBe(true);

        expect((await request()).status).toBe(204);
        const countAfterThree = server.store.otpChallenges.length;

        expect((await request()).status).toBe(204);
        expect(server.store.otpChallenges).toHaveLength(countAfterThree);
      },
    );

    it(
      'searches moderator accounts beyond the first 100 results',
      /** Verifies server-side moderator account search finds matches past the initial 100-row directory cap. @returns Promise settling after assertions. */ async () => {
        for (let i = 0; i < 105; i++) {
          const id = `bug04-${i}`;
          server.store.accounts.set(id, {
            id,
            email: `aaa-${String(i).padStart(3, '0')}@example.com`,
            name: `Search User ${i}`,
            password: 'PumoDemo!2026',
            role: 'User',
            locked: false,
          });
        }

        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'mod@example.com',
            password: 'PumoMod!2026',
            portal: 'mod',
          },
          guest,
        );

        const token = login.snapshot.token;
        const headers = { Authorization: `Bearer ${token}` };

        const initial = await fetch(`${server.baseUrl}/api/v1/mod/accounts`, {
          headers,
        });
        expect(initial.status).toBe(200);
        expect(await initial.json()).toHaveLength(100);

        const result = await fetch(
          `${server.baseUrl}/api/v1/mod/accounts?query=aaa-104`,
          { headers },
        );
        expect(result.status).toBe(200);
        expect(await result.json()).toEqual([
          expect.objectContaining({
            email: 'aaa-104@example.com',
          }),
        ]);

        const adapterMatches = await gateway.searchModerationAccounts!(
          token,
          'aaa-104',
        );
        expect(adapterMatches).toEqual([
          expect.objectContaining({
            email: 'aaa-104@example.com',
          }),
        ]);
      },
    );

    it(
      'returns account identity and lock state on Mod activity and alerts for users beyond the first 100',
      /** Verifies activity and alert rows carry name, email and lock state so no raw GUID is shown for the 105th user. @returns Promise settling after assertions. */ async () => {
        for (let i = 0; i < 105; i++) {
          const id = `ident-${i}`;
          server.store.accounts.set(id, {
            id,
            email: `ident-${i}@example.com`,
            name: `Ident User ${i}`,
            password: 'PumoDemo!2026',
            role: 'User',
            locked: i === 104,
          });
        }
        const subject = 'ident-104';
        const now = new Date().toISOString();
        server.store.userActivities.unshift({
          id: crypto.randomUUID(),
          accountId: subject,
          event: 'login-failure',
          category: 'authentication',
          occurredAt: now,
          device: 'Chrome',
          ipAddress: '10.0.0.1',
        });
        server.store.modAlerts.unshift({
          id: crypto.randomUUID(),
          accountId: subject,
          kind: 'repeated-login-failure',
          count: 5,
          firstSeenAt: now,
          lastSeenAt: now,
          status: 'pending',
          resolvedByModId: null,
          resolutionReason: null,
          resolvedAt: null,
        });

        const gateway = createHttpWorkspaceGateway();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'mod@example.com',
            password: 'PumoMod!2026',
            portal: 'mod',
          },
          await gateway.load(),
        );
        const token = login.snapshot.token;

        const activity = await fetchModerationActivity(token, subject);
        expect(activity).toEqual([
          expect.objectContaining({
            accountId: subject,
            accountName: 'Ident User 104',
            accountEmail: 'ident-104@example.com',
          }),
        ]);

        const alerts = await fetchModerationAlerts(token);
        expect(
          alerts.find(
            /** Finds the seeded alert. @param alert Mapped alert. @returns Match flag. */ (
              alert,
            ) => alert.accountId === subject,
          ),
        ).toMatchObject({
          accountName: 'Ident User 104',
          accountEmail: 'ident-104@example.com',
          accountLocked: true,
        });
      },
    );

    it(
      'completes Ledger, Planning, Recurring, Notifications, XePay, Pumi and Partial-Success flows with reload persistence',
      /** Verifies AC-03 through AC-07, HMAC webhook, idempotency and write-200 + read-500 recovery. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        let current = login.snapshot;
        const token = current.token;

        // --- Ledger: expense + idempotency + partial-success write 200 / read 500 ---
        const reqId = crypto.randomUUID();
        await mockControl('/__mock/faults', 'POST', {
          method: 'GET',
          path: '/api/v1/planning/goals',
          status: 500,
          remaining: 1,
        });
        await expect(
          gateway.dispatchFinance(
            {
              type: 'recordExpense',
              operationId: reqId,
              sourceId: SEED_IDS.walletCash,
              purposeId: SEED_IDS.purposeFood,
              amount: 150_000,
              date: '2026-11-23',
              time: '09:30',
              note: 'Bữa sáng kiểm chứng partial success',
            },
            current,
          ),
        ).rejects.toThrow(PostWriteRefreshError);

        // Reloading shows the single committed entry; retrying the same requestId does not duplicate it
        current = await gateway.load();
        const matchingEntries = current.ledger!.transactions.filter(
          /** Matches the recorded breakfast note. @param tx Transaction record. @returns Match flag. */ (
            tx,
          ) => tx.note === 'Bữa sáng kiểm chứng partial success',
        );
        expect(matchingEntries).toHaveLength(1);

        // Same requestId + same payload replays idempotently without creating a 2nd row
        current = await gateway.dispatchFinance(
          {
            type: 'recordExpense',
            operationId: reqId,
            sourceId: SEED_IDS.walletCash,
            purposeId: SEED_IDS.purposeFood,
            amount: 150_000,
            date: '2026-11-23',
            time: '09:30',
            note: 'Bữa sáng kiểm chứng partial success',
          },
          current,
        );
        expect(
          current.ledger!.transactions.filter(
            /** Matches the breakfast entry note. @param tx Transaction record. @returns Match flag. */ (
              tx,
            ) => tx.note === 'Bữa sáng kiểm chứng partial success',
          ),
        ).toHaveLength(1);

        // Overspending balance returns 422 ApiError
        await expect(
          gateway.dispatchFinance(
            {
              type: 'recordExpense',
              operationId: crypto.randomUUID(),
              sourceId: SEED_IDS.walletCash,
              purposeId: SEED_IDS.purposeFood,
              amount: 99_000_000,
              date: '2026-11-23',
              time: '09:40',
              note: 'Vượt số dư',
            },
            current,
          ),
        ).rejects.toMatchObject({ status: 422 });

        // #186: an expense may skip its purpose, take one later and drop it again
        const untargetedNote = 'Chi không chọn mục đích';
        /** Reads the untargeted expense from the current snapshot. @returns Ledger transaction. */
        const untargeted = () =>
          current.ledger!.transactions.find(
            /** Matches the untargeted note. @param tx Transaction record. @returns Match flag. */ (
              tx,
            ) => tx.note === untargetedNote,
          )!;
        current = await gateway.dispatchFinance(
          {
            type: 'recordExpense',
            operationId: crypto.randomUUID(),
            sourceId: SEED_IDS.walletCash,
            amount: 10_000,
            date: '2026-11-23',
            time: '09:35',
            note: untargetedNote,
          },
          current,
        );
        expect(untargeted()).toMatchObject({
          purposeId: '',
          classification: 'confirmed',
        });
        for (const purposeId of [SEED_IDS.purposeFood, '']) {
          current = await gateway.dispatchFinance(
            {
              type: 'updateTransaction',
              transactionId: untargeted().id,
              purposeId,
            },
            current,
          );
          expect(untargeted()).toMatchObject({
            purposeId,
            classification: 'confirmed',
          });
        }
        current = await gateway.dispatchFinance(
          { type: 'deleteTransaction', transactionId: untargeted().id },
          current,
        );

        const beforeTransfer = current.ledger!;
        // Transfer between manual wallets preserves total balance
        current = await gateway.dispatchFinance(
          {
            type: 'transferSources',
            operationId: crypto.randomUUID(),
            fromSourceId: SEED_IDS.walletBank,
            toSourceId: SEED_IDS.walletCash,
            amount: 500_000,
            date: '2026-11-23',
            time: '09:45',
            note: 'Rút tiền mặt',
          },
          current,
        );
        const legs = current.ledger!.transactions.filter(
          /** Finds the manual transfer legs. @param tx Ledger transaction. @returns Internal flag. */ (
            tx,
          ) => tx.internal,
        );
        expect(legs).toHaveLength(2);
        const deletion = {
          type: 'deleteTransferSources' as const,
          transferId: legs[0]!.transferId!,
        };
        current = await gateway.dispatchFinance(deletion, current);
        current = await gateway.dispatchFinance(deletion, current);
        expect(current.ledger!.transactions).toEqual(
          beforeTransfer.transactions,
        );
        for (const walletId of [SEED_IDS.walletBank, SEED_IDS.walletCash]) {
          expect(getLedgerSourceBalance(current.ledger!, walletId)).toBe(
            getLedgerSourceBalance(beforeTransfer, walletId),
          );
        }

        // --- Planning: allocate + goal fund + goal expense + close ---
        current = await gateway.dispatchFinance(
          {
            type: 'allocateBudget',
            operationId: crypto.randomUUID(),
            purposeId: SEED_IDS.purposeFood,
            amount: 300_000,
          },
          current,
        );
        current = await gateway.dispatchFinance(
          {
            type: 'fundGoal',
            operationId: crypto.randomUUID(),
            goalId: SEED_IDS.goalReserve,
            amount: 200_000,
          },
          current,
        );
        const goalAfterFund = current.ledger!.goals.find(
          /** Finds seeded reserve goal. @param g Goal item. @returns Match flag. */ (
            g,
          ) => g.id === SEED_IDS.goalReserve,
        );
        expect(goalAfterFund?.held).toBe(1_700_000);

        current = await gateway.dispatchFinance(
          {
            type: 'recordExpense',
            operationId: crypto.randomUUID(),
            sourceId: SEED_IDS.walletBank,
            goalId: SEED_IDS.goalReserve,
            amount: 400_000,
            date: '2026-11-23',
            time: '09:50',
            note: 'Chi từ quỹ dự phòng',
          },
          current,
        );
        const goalAfterSpend = current.ledger!.goals.find(
          /** Finds seeded reserve goal. @param g Goal item. @returns Match flag. */ (
            g,
          ) => g.id === SEED_IDS.goalReserve,
        );
        expect(goalAfterSpend?.held).toBe(1_300_000);
        expect(goalAfterSpend?.used).toBe(400_000);

        // --- Recurring: record-and-confirm + unconfirm keeps ledger entry ---
        current = await gateway.dispatchRecurring(
          {
            type: 'recordOccurrence',
            occurrenceId: SEED_IDS.occurrenceRent,
            transaction: {
              type: 'recordExpense',
              operationId: crypto.randomUUID(),
              sourceId: SEED_IDS.walletBank,
              purposeId: SEED_IDS.purposeHome,
              amount: 220_000,
              date: '2026-11-23',
              time: '09:52',
              note: 'Đóng tiền mạng',
            },
          },
          current,
        );
        const confirmedOcc = current.ledger!.occurrences.find(
          /** Finds rent occurrence. @param o Occurrence item. @returns Match flag. */ (
            o,
          ) => o.id === SEED_IDS.occurrenceRent,
        );
        expect(confirmedOcc?.status).toBe('confirmed');
        const linkedTxId = confirmedOcc?.transactionId;
        expect(linkedTxId).toBeTruthy();

        current = await gateway.dispatchRecurring(
          {
            type: 'unconfirmOccurrence',
            occurrenceId: SEED_IDS.occurrenceRent,
          },
          current,
        );
        expect(
          current.ledger!.occurrences.find(
            /** Finds rent occurrence. @param o Occurrence item. @returns Match flag. */ (
              o,
            ) => o.id === SEED_IDS.occurrenceRent,
          )?.status,
        ).toBe('pending');
        expect(
          current.ledger!.transactions.some(
            /** Checks ledger entry survived unconfirm. @param tx Transaction record. @returns Match flag. */ (
              tx,
            ) => tx.id === linkedTxId,
          ),
        ).toBe(true);

        // --- Notifications: preferences + mark read ---
        await updateNotificationPreference(token, 'due', true);
        const prefs = await fetchNotificationPreferences(token);
        expect(
          prefs.find(
            /** Finds 'due' email preference. @param p Preference item. @returns Match flag. */ (
              p,
            ) => p.kind === 'due',
          )?.emailEnabled,
        ).toBe(true);
        current = await gateway.dispatchRecurring(
          { type: 'markAllNotificationsRead' },
          current,
        );
        expect(
          current.ledger!.notifications.every(
            /** Verifies all notifications marked read. @param n Notification item. @returns Read flag. */ (
              n,
            ) => n.read,
          ),
        ).toBe(true);

        // --- XePay: list/create accounts, link, signed HMAC webhook + invalid signature 401, classify, unlink ---
        const available = await fetchXePayAccounts(token);
        expect(available.length).toBeGreaterThanOrEqual(3);
        const createdXePay = await createXePayAccount(token, {
          institution: 'techcumbank',
          name: 'Techcumbank Test',
          openingBalanceVnd: 1_000_000,
        });
        current = await gateway.dispatchFinance(
          {
            type: 'linkSource',
            id: crypto.randomUUID(),
            name: 'Ví liên kết TCB',
            linkedAccountId: createdXePay.id,
            balance: createdXePay.balanceVnd,
            sourceType: 'bank',
          },
          current,
        );
        const linkedWallet = current.ledger!.sources.find(
          /** Finds newly linked XePay source wallet. @param s Source wallet. @returns Match flag. */ (
            s,
          ) => s.linkedAccountId === createdXePay.id,
        );
        expect(linkedWallet?.mode).toBe('linked');

        // Invalid webhook signature returns 401
        const badWebhook = await nativeFetch(
          `${server.baseUrl}/api/v1/xepay/webhook`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-XePay-Signature': '0'.repeat(64),
            },
            body: JSON.stringify({ id: 'evt-bad' }),
          },
        );
        expect(badWebhook.status).toBe(401);

        // Valid signed webhook creates unclassified pending entry
        const movement = {
          id: 'evt-valid-001',
          accountId: createdXePay.id,
          amountVnd: 100_000,
          isExpense: true,
          balanceAfterVnd: 900_000,
          occurredAt: '2026-11-23T10:05:00+07:00',
          note: 'Quẹt thẻ siêu thị',
        };
        const rawMovement = JSON.stringify(movement);
        const sig = await signXePayPayload(server.webhookKey, rawMovement);
        const okWebhook = await nativeFetch(
          `${server.baseUrl}/api/v1/xepay/webhook`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-XePay-Signature': sig,
            },
            body: rawMovement,
          },
        );
        expect(okWebhook.status).toBe(204);

        current = await gateway.load();
        const pendingTx = current.ledger!.transactions.find(
          /** Finds newly pushed pending XePay entry. @param tx Transaction record. @returns Match flag. */ (
            tx,
          ) => tx.externalId === 'evt-valid-001',
        );
        expect(pendingTx?.classification).toBe('pending');
        // R2-WEB-02 (#136): classification filtering precedes pagination on Mock API.
        const pendingEntries = await fetchAllLedgerEntries(token, false);
        expect(pendingEntries).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: pendingTx!.id, isClassified: false }),
          ]),
        );
        expect(
          pendingEntries.every(
            /** Checks the pending filter. @param entry API entry. @returns Whether unclassified. */ (
              entry,
            ) => !entry.isClassified,
          ),
        ).toBe(true);
        const classifiedEntries = await fetchAllLedgerEntries(token, true);
        expect(
          classifiedEntries.some(
            /** Finds the unclassified event. @param entry API entry. @returns Whether IDs match. */ (
              entry,
            ) => entry.id === pendingTx!.id,
          ),
        ).toBe(false);
        expect(
          classifiedEntries.every(
            /** Checks the classified filter. @param entry API entry. @returns Whether classified. */ (
              entry,
            ) => entry.isClassified,
          ),
        ).toBe(true);
        expect(
          (
            await fetch('/api/v1/ledger/transactions?isClassified=invalid', {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).status,
        ).toBe(400);

        current = await gateway.dispatchFinance(
          {
            type: 'classifyTransaction',
            transactionId: pendingTx!.id,
            purposeId: SEED_IDS.purposeFood,
          },
          current,
        );
        expect(
          current.ledger!.transactions.find(
            /** Finds classified XePay entry. @param tx Transaction record. @returns Match flag. */ (
              tx,
            ) => tx.id === pendingTx!.id,
          )?.classification,
        ).toBe('confirmed');

        // Sync 502 fault sets awaitingReconciliation + sync-error notification; subsequent sync recovers
        await mockControl('/__mock/faults', 'POST', {
          method: 'POST',
          path: `/api/v1/xepay/links/${linkedWallet!.id}/sync`,
          status: 502,
          remaining: 1,
        });
        await expect(
          gateway.dispatchFinance(
            {
              type: 'receiveSyncBatch',
              sourceId: linkedWallet!.id,
              batchId: '',
              balance: 900_000,
              transactions: [],
              version: 0,
            },
            current,
          ),
        ).rejects.toMatchObject({ status: 502 });

        current = await gateway.load();
        expect(
          current.ledger!.sources.find(
            /** Finds linked wallet after 502 sync fault. @param s Source wallet. @returns Match flag. */ (
              s,
            ) => s.id === linkedWallet!.id,
          )?.awaitingReconciliation,
        ).toBe(true);

        // Successful sync clears awaitingReconciliation so unlink succeeds
        current = await gateway.dispatchFinance(
          {
            type: 'receiveSyncBatch',
            sourceId: linkedWallet!.id,
            batchId: '',
            balance: 900_000,
            transactions: [],
            version: 0,
          },
          current,
        );
        const mockStore = server.store as unknown as {
          publishNotification: (
            userId: string,
            spec: {
              kind: string;
              deduplicationKey: string;
              title: string;
              message: string;
              targetType: string;
              targetId: string;
              conditionActive: boolean;
            },
          ) => unknown;
        };
        mockStore.publishNotification(SEED_IDS.userId, {
          kind: 'sync-error',
          deduplicationKey: `sync-error:${linkedWallet!.id}`,
          title: 'Cần đối soát trước khi ngắt liên kết',
          message: 'Kiểm tra số dư trước khi ngắt liên kết.',
          targetType: 'source',
          targetId: linkedWallet!.id,
          conditionActive: true,
        });
        current = await gateway.dispatchFinance(
          {
            type: 'unlinkSource',
            walletId: linkedWallet!.id,
            accountId: createdXePay.id,
            balance: 900_000,
          },
          current,
        );
        expect(
          current.ledger!.sources.find(
            /** Finds unlinked wallet. @param s Source wallet. @returns Match flag. */ (
              s,
            ) => s.id === linkedWallet!.id,
          )?.mode,
        ).toBe('manual');
        expect(
          current.ledger!.notifications.some(
            /** Checks whether any active source notification remains for the unlinked wallet. @param notice Notification record. @returns Whether still active for the wallet. */ (
              notice,
            ) =>
              notice.targetType === 'source' &&
              notice.referenceId === linkedWallet!.id &&
              notice.conditionActive,
          ),
        ).toBe(false);

        // --- Pumi: recognize text -> fetch draft -> confirm -> cancel second draft -> verify daily usage ---
        expect(await fetchPumiDailyUsage(token)).toBe(0);
        const draft1 = await recognizePumiTextDraft(
          token,
          crypto.randomUUID(),
          'Chi ăn trưa cơm tấm 45k',
        );
        expect(draft1.amountVnd).toBe(45_000);
        expect(draft1.isExpense).toBe(true);
        const loadedDraft = await fetchPumiDraft(token, draft1.id);
        expect(loadedDraft.id).toBe(draft1.id);
        expect(loadedDraft.missingFields).toContain('ví nguồn');

        const confirmedDraft = await confirmPumiDraft(token, draft1.id, {
          sourceWalletId: SEED_IDS.walletCash,
          purposeWalletId: SEED_IDS.purposeFood,
          goalId: null,
          isExpense: true,
          amountVnd: 45_000,
          occurredAt: '2026-11-23T09:55:00+07:00',
          note: 'Ăn trưa cơm tấm qua Pumi',
        });
        expect(confirmedDraft.transactionId).toBeTruthy();

        const draft2 = await recognizePumiTextDraft(
          token,
          crypto.randomUUID(),
          'Mua sách 80k',
        );
        await cancelPumiDraft(token, draft2.id);
        expect(await fetchPumiDailyUsage(token)).toBe(2);

        // Reload verifies Pumi confirmed transaction is persisted in ledger
        const finalSnapshot = await gateway.load();
        expect(
          finalSnapshot.ledger!.transactions.some(
            /** Matches Pumi confirmed transaction ID. @param tx Transaction record. @returns Match flag. */ (
              tx,
            ) => tx.id === confirmedDraft.transactionId,
          ),
        ).toBe(true);

        // Verify 501 fault formatting end-to-end
        await mockControl('/__mock/faults', 'POST', {
          method: 'GET',
          path: '/api/v1/pumi/usage/today',
          status: 501,
          detail: 'The method or operation is not implemented.',
          remaining: 1,
        });
        await expect(fetchPumiDailyUsage(token)).rejects.toThrow(ApiError);
      },
    );

    it(
      'enforces 7-day recurring lookahead, multi-month step advancement, pause/update cleanup, and idempotent confirmation parity with .NET 10',
      /** Verifies THUC-BUG-01..06 & THUC-BUG-09 Mock API parity with .NET 10 for Epic 4 schedules, occurrences, and notifications. @returns Promise settling after assertions. */ async () => {
        await mockControl('/__mock/reset', 'POST', {
          scenario: 'empty',
          now: '2026-11-23T10:00:00+07:00',
        });
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        let snap = login.snapshot;
        const token = snap.token;
        const authHeaders = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        };

        // Dead legacy route /api/v1/recurring/notifications must return 404 (THUC-BUG-09)
        const legacyRouteRes = await fetch('/api/v1/recurring/notifications', {
          headers: { Authorization: `Bearer ${token}` },
        });
        expect(legacyRouteRes.status).toBe(404);

        // Explicit boolean checks on schedule & notification preference endpoints (THUC-BUG-08)
        const missingBoolPref = await fetch(
          '/api/v1/notifications/preferences/due',
          {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({}),
          },
        );
        expect(missingBoolPref.status).toBe(422);

        const missingBoolSchedule = await fetch('/api/v1/recurring/schedules', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            name: 'Thiếu cờ thu chi',
            expectedAmountVnd: 100_000,
            frequency: 'monthly',
            firstDueOn: '2026-11-23',
          }),
        });
        expect(missingBoolSchedule.status).toBe(422);

        // Create source wallets, purpose wallets, and goal
        snap = await gateway.dispatchFinance(
          {
            type: 'createSource',
            id: crypto.randomUUID(),
            name: 'Ví chính',
            openingBalance: 5_000_000,
            sourceType: 'cash',
          },
          snap,
        );
        snap = await gateway.dispatchFinance(
          {
            type: 'createSource',
            id: crypto.randomUUID(),
            name: 'Ví phụ sắp lưu trữ',
            openingBalance: 1_000_000,
            sourceType: 'bank',
          },
          snap,
        );
        const mainWallet = snap.ledger!.sources.find(
          /** Finds primary manual wallet. @param item Source wallet. @returns Match flag. */ (
            item,
          ) => item.name === 'Ví chính',
        )!;
        const archiveWallet = snap.ledger!.sources.find(
          /** Finds secondary wallet to archive. @param item Source wallet. @returns Match flag. */ (
            item,
          ) => item.name === 'Ví phụ sắp lưu trữ',
        )!;

        snap = await gateway.dispatchFinance(
          {
            type: 'createPurpose',
            id: crypto.randomUUID(),
            name: 'Hóa đơn nhà',
            kind: 'expense',
            color: '#00583B',
          },
          snap,
        );
        snap = await gateway.dispatchFinance(
          {
            type: 'createPurpose',
            id: crypto.randomUUID(),
            name: 'Mục đích phụ',
            kind: 'expense',
            color: '#2563EB',
          },
          snap,
        );
        const homePurpose = snap.ledger!.purposes.find(
          /** Finds home bill purpose wallet. @param item Purpose wallet. @returns Match flag. */ (
            item,
          ) => item.name === 'Hóa đơn nhà',
        )!;
        const otherPausedPurpose = snap.ledger!.purposes.find(
          /** Finds secondary purpose wallet. @param item Purpose wallet. @returns Match flag. */ (
            item,
          ) => item.name === 'Mục đích phụ',
        )!;

        // 1. 7-day lookahead (today + 6 materializes; today + 8 waits) + update/pause/resume cleanup (THUC-BUG-05 & THUC-BUG-09)
        snap = await gateway.dispatchRecurring(
          {
            type: 'saveSchedule',
            schedule: {
              id: crypto.randomUUID(),
              name: 'Tiền điện 6 ngày tới',
              kind: 'expense',
              amount: 450_000,
              sourceId: archiveWallet.id,
              targetType: 'purpose',
              targetId: homePurpose.id,
              startDate: '2026-11-29',
              nextDueDate: '2026-11-29',
              unit: 'month',
              interval: 1,
              status: 'active',
            },
          },
          snap,
        );
        snap = await gateway.dispatchRecurring(
          {
            type: 'saveSchedule',
            schedule: {
              id: crypto.randomUUID(),
              name: 'Tiền nước 8 ngày tới',
              kind: 'expense',
              amount: 180_000,
              sourceId: mainWallet.id,
              targetType: 'purpose',
              targetId: homePurpose.id,
              startDate: '2026-12-01',
              nextDueDate: '2026-12-01',
              unit: 'month',
              interval: 1,
              status: 'active',
            },
          },
          snap,
        );

        const dayPlusSixSchedule = snap.ledger!.schedules.find(
          /** Finds schedule starting at today + 6. @param item Schedule row. @returns Match flag. */ (
            item,
          ) => item.name === 'Tiền điện 6 ngày tới',
        )!;
        expect(
          snap.ledger!.occurrences.some(
            /** Checks that today + 6 occurrence is materialized within 7-day lookahead. @param item Occurrence row. @returns Match flag. */ (
              item,
            ) =>
              item.scheduleId === dayPlusSixSchedule.id &&
              item.dueDate === '2026-11-29',
          ),
        ).toBe(true);
        expect(
          snap.ledger!.occurrences.some(
            /** Checks that today + 8 occurrence is not materialized prematurely. @param item Occurrence row. @returns Match flag. */ (
              item,
            ) => item.name === 'Tiền nước 8 ngày tới',
          ),
        ).toBe(false);

        // Pause removes future pending occurrence & resolves upcoming notification; Resume immediately re-materializes it (THUC-BUG-05)
        snap = await gateway.dispatchRecurring(
          { type: 'pauseSchedule', scheduleId: dayPlusSixSchedule.id },
          snap,
        );
        expect(
          snap.ledger!.occurrences.some(
            /** Verifies future occurrence was removed on pause. @param item Occurrence row. @returns Match flag. */ (
              item,
            ) => item.scheduleId === dayPlusSixSchedule.id,
          ),
        ).toBe(false);
        expect(
          snap.ledger!.notifications.every(
            /** Verifies occurrence notifications were resolved on pause. @param item Notification row. @returns Resolved flag. */ (
              item,
            ) => item.type !== 'due' || !item.conditionActive,
          ),
        ).toBe(true);

        snap = await gateway.dispatchRecurring(
          { type: 'resumeSchedule', scheduleId: dayPlusSixSchedule.id },
          snap,
        );
        expect(
          snap.ledger!.occurrences.some(
            /** Verifies resuming schedule immediately re-generates upcoming occurrence in 7-day window. @param item Occurrence row. @returns Match flag. */ (
              item,
            ) =>
              item.scheduleId === dayPlusSixSchedule.id &&
              item.dueDate === '2026-11-29',
          ),
        ).toBe(true);
        expect(
          snap.ledger!.notifications.some(
            /** Verifies upcoming reminder notification is active right after resume. @param item Notification row. @returns Active flag. */ (
              item,
            ) => item.type === 'due' && item.conditionActive,
          ),
        ).toBe(true);

        // THUC-BUG-03: Pause both purposes -> updating schedule while keeping its existing paused suggestedPurposeId succeeds (204), switching to another paused purpose rejects (422)
        snap = await gateway.dispatchFinance(
          {
            type: 'updatePurpose',
            purposeId: homePurpose.id,
            name: homePurpose.name,
            active: false,
          },
          snap,
        );
        snap = await gateway.dispatchFinance(
          {
            type: 'updatePurpose',
            purposeId: otherPausedPurpose.id,
            name: otherPausedPurpose.name,
            active: false,
          },
          snap,
        );
        const keepPausedRes = await fetch(
          `/api/v1/recurring/schedules/${dayPlusSixSchedule.id}`,
          {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
              name: 'Tiền điện cập nhật',
              expectedAmountVnd: 490_000,
              isExpense: true,
              frequency: 'monthly',
              interval: 1,
              expectedSourceId: archiveWallet.id,
              firstDueOn: '2026-11-29',
              suggestedPurposeId: homePurpose.id,
              requiredGoalId: null,
            }),
          },
        );
        expect(keepPausedRes.status).toBe(204);
        await fetch('/api/v1/recurring/occurrences/generate', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });

        const switchPausedRes = await fetch(
          `/api/v1/recurring/schedules/${dayPlusSixSchedule.id}`,
          {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
              name: 'Tiền điện cập nhật',
              expectedAmountVnd: 490_000,
              isExpense: true,
              frequency: 'monthly',
              interval: 1,
              expectedSourceId: archiveWallet.id,
              firstDueOn: '2026-11-29',
              suggestedPurposeId: otherPausedPurpose.id,
              requiredGoalId: null,
            }),
          },
        );
        expect(switchPausedRes.status).toBe(422);

        // Re-activate homePurpose and advance clock past 2026-11-29 so occurrence becomes overdue -> archiving archiveWallet clears expectedSourceId even on overdue occurrence (THUC-BUG-03)
        await gateway.dispatchFinance(
          {
            type: 'updatePurpose',
            purposeId: homePurpose.id,
            name: homePurpose.name,
            active: true,
          },
          snap,
        );
        await mockControl('/__mock/clock', 'POST', {
          now: '2026-12-02T10:00:00+07:00',
        });
        await fetch('/api/v1/recurring/occurrences/generate', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        const archiveRes = await fetch(
          `/api/v1/ledger/source-wallets/${archiveWallet.id}/archive`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        expect(archiveRes.status).toBe(200);
        snap = await gateway.load();
        const overdueOcc = snap.ledger!.occurrences.find(
          /** Finds the overdue 2026-11-29 occurrence. @param item Occurrence row. @returns Match flag. */ (
            item,
          ) =>
            item.scheduleId === dayPlusSixSchedule.id &&
            item.dueDate === '2026-11-29',
        )!;
        expect(overdueOcc.sourceId).toBe('');
        expect(overdueOcc.amount).toBe(490_000);

        // 2. Idempotent confirmation (200 OK), Undo & soft-delete notification re-arming with refreshed createdAt & cleared readAt (THUC-BUG-01, THUC-BUG-06, THUC-BUG-09)
        await updateNotificationPreference(token, 'overdue', true);
        snap = await gateway.dispatchFinance(
          {
            type: 'recordExpense',
            operationId: crypto.randomUUID(),
            sourceId: mainWallet.id,
            purposeId: homePurpose.id,
            amount: 490_000,
            date: '2026-12-02',
            time: '09:00',
            note: 'Thanh toán tiền điện quá hạn',
          },
          snap,
        );
        const recordedTx = snap.ledger!.transactions.find(
          /** Finds manual electricity payment. @param item Transaction row. @returns Match flag. */ (
            item,
          ) => item.note === 'Thanh toán tiền điện quá hạn',
        )!;

        const firstConfirm = await fetch(
          `/api/v1/recurring/occurrences/${overdueOcc.id}/confirmation`,
          {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({ transactionId: recordedTx.id }),
          },
        );
        expect(firstConfirm.status).toBe(200);

        // Repeat confirmation with same transactionId returns 200 OK idempotently without mutating entry even if assignGoalId is supplied
        const repeatSameTx = await fetch(
          `/api/v1/recurring/occurrences/${overdueOcc.id}/confirmation`,
          {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
              transactionId: recordedTx.id,
              assignGoalId: crypto.randomUUID(),
            }),
          },
        );
        expect(repeatSameTx.status).toBe(200);
        expect((await repeatSameTx.json()).transactionId).toBe(recordedTx.id);

        // Repeat confirmation with different transactionId returns 422
        const repeatDifferentTx = await fetch(
          `/api/v1/recurring/occurrences/${overdueOcc.id}/confirmation`,
          {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({ transactionId: crypto.randomUUID() }),
          },
        );
        expect(repeatDifferentTx.status).toBe(422);

        // Mark all notifications read, advance clock to T2, then Undo confirmation -> refreshes createdAt, clears readAt, floats to top & queues email (THUC-BUG-01 & THUC-BUG-06)
        await fetch('/api/v1/notifications/read', {
          method: 'PUT',
          headers: authHeaders,
          body: JSON.stringify({ notificationId: null }),
        });
        await mockControl('/__mock/clock', 'POST', {
          now: '2026-12-02T15:30:00+07:00',
        });
        const undoRes = await fetch(
          `/api/v1/recurring/occurrences/${overdueOcc.id}/confirmation`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        expect(undoRes.status).toBe(204);

        // Calling DELETE confirmation again when unconfirmed returns 422 (THUC-BUG-06)
        const undoUnconfirmedRes = await fetch(
          `/api/v1/recurring/occurrences/${overdueOcc.id}/confirmation`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        expect(undoUnconfirmedRes.status).toBe(422);

        const noticesAfterUndo = (await (
          await fetch('/api/v1/notifications', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json()) as Array<{
          targetId: string | null;
          kind: string;
          conditionActive: boolean;
          readAt: string | null;
          createdAt: string;
        }>;
        expect(noticesAfterUndo[0]).toMatchObject({
          targetId: overdueOcc.id,
          kind: 'overdue',
          conditionActive: true,
          readAt: null,
          createdAt: '2026-12-02T15:30:00.000+07:00',
        });

        // Re-confirm then soft-delete the linked manual transaction -> unlinks occurrence & re-arms reminder (THUC-BUG-06)
        await fetch(
          `/api/v1/recurring/occurrences/${overdueOcc.id}/confirmation`,
          {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({ transactionId: recordedTx.id }),
          },
        );
        const deleteTxRes = await fetch(
          `/api/v1/ledger/transactions/${recordedTx.id}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        expect(deleteTxRes.status).toBe(204);
        const noticesAfterTxDelete = (await (
          await fetch('/api/v1/notifications', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json()) as Array<{
          targetId: string | null;
          conditionActive: boolean;
        }>;
        expect(
          noticesAfterTxDelete.find(
            /** Finds overdue occurrence notification after linked tx deletion. @param item Notification DTO. @returns Match flag. */ (
              item,
            ) => item.targetId === overdueOcc.id,
          )?.conditionActive,
        ).toBe(true);

        // 3. Unbounded multi-month step advancement past 24 occurrences + month-end & leap-year clamping (THUC-BUG-09)
        await mockControl('/__mock/clock', 'POST', {
          now: '2027-01-31T09:00:00+07:00',
        });
        /** Signs in fresh after >30-day simulated clock jumps so the 30-day session TTL remains valid. @returns Fresh Bearer access token. */
        async function issueFreshToken(): Promise<string> {
          const res = await fetch('/api/v1/identity/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: 'empty@example.com',
              password: 'PumoDemo!2026',
              moderator: false,
            }),
          });
          expect(res.status).toBe(200);
          return ((await res.json()) as { accessToken: string }).accessToken;
        }

        let stepToken = await issueFreshToken();
        const clampCreateRes = await fetch('/api/v1/recurring/schedules', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${stepToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: 'Thuê máy chủ cuối tháng',
            expectedAmountVnd: 200_000,
            isExpense: true,
            frequency: 'monthly',
            interval: 1,
            expectedSourceId: mainWallet.id,
            firstDueOn: '2027-01-31',
            suggestedPurposeId: homePurpose.id,
            requiredGoalId: null,
          }),
        });
        expect(clampCreateRes.status).toBe(201);
        const { id: clampScheduleId } = (await clampCreateRes.json()) as {
          id: string;
        };

        for (let monthOffset = 0; monthOffset < 26; monthOffset += 1) {
          const year = 2027 + Math.floor(monthOffset / 12);
          const month = (monthOffset % 12) + 1;
          const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
          const simDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}T09:00:00+07:00`;
          await mockControl('/__mock/clock', 'POST', { now: simDate });
          stepToken = await issueFreshToken();
          const genRes = await fetch('/api/v1/recurring/occurrences/generate', {
            method: 'POST',
            headers: { Authorization: `Bearer ${stepToken}` },
          });
          expect(genRes.status).toBe(204);
        }

        const allOccs = (await (
          await fetch('/api/v1/recurring/occurrences', {
            headers: { Authorization: `Bearer ${stepToken}` },
          })
        ).json()) as Array<{ scheduleId: string; dueOn: string }>;
        const clampDates = allOccs
          .filter(
            /** Filters occurrences belonging to the month-end clamping schedule. @param item Occurrence DTO. @returns Match flag. */ (
              item,
            ) => item.scheduleId === clampScheduleId,
          )
          .map(
            /** Extracts dueOn date string. @param item Occurrence DTO. @returns Date string. */ (
              item,
            ) => item.dueOn,
          )
          .sort();
        expect(clampDates.length).toBeGreaterThanOrEqual(26);
        expect(clampDates).toContain('2027-02-28');
        expect(clampDates).toContain('2028-02-29');
        expect(clampDates).toContain('2029-01-31');
        expect(clampDates).toContain('2029-02-28');
      },
    );

    it(
      'uploads, fetches and deletes account avatar via mock HTTP API',
      /** Verifies PUT/GET/DELETE /api/v1/identity/profile/avatar end-to-end against mock server. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        const token = login.snapshot.token;
        expect(await fetchAvatarBlob(token)).toBeNull();

        // Minimal valid 32x32 lossless WebP (RIFF + WEBP + VP8L chunk with 0x2F signature and packed (31, 31) dims)
        const webpBytes = new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0x16, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42,
          0x50, 0x56, 0x50, 0x38, 0x4c, 0x0a, 0x00, 0x00, 0x00, 0x2f, 0x1f,
          0xc0, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        ]);
        const uploaded = await uploadAvatar(
          token,
          new Blob([webpBytes], { type: 'image/webp' }),
        );
        expect(uploaded.avatarUpdatedAt).toBeTruthy();

        const profile = await fetchProfile(token);
        expect(profile.avatarUpdatedAt).toBe(uploaded.avatarUpdatedAt);

        const downloaded = await fetchAvatarBlob(token);
        expect(downloaded).not.toBeNull();
        expect(new Uint8Array(await downloaded!.arrayBuffer())).toEqual(
          webpBytes,
        );

        await deleteAvatar(token);
        expect(await fetchAvatarBlob(token)).toBeNull();
        expect((await fetchProfile(token)).avatarUpdatedAt).toBeNull();
      },
    );

    it(
      'includes unclassified synced movements in cashflow report and filters by wallet',
      /** Verifies FR-2-08 & FR-3-08 contract parity between mock-api and .NET 10 /api/v1/ledger/report. @returns Promise settling after report assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        const token = login.snapshot.token;
        const createdXePay = await createXePayAccount(token, {
          institution: 'techcumbank',
          name: 'TCB Báo cáo',
          openingBalanceVnd: 1_000_000,
        });
        const afterLink = await gateway.dispatchFinance(
          {
            type: 'linkSource',
            id: crypto.randomUUID(),
            name: 'Ví TCB Báo cáo',
            linkedAccountId: createdXePay.id,
            balance: createdXePay.balanceVnd,
            sourceType: 'bank',
          },
          login.snapshot,
        );
        const linkedSource = afterLink.ledger!.sources.find(
          /** Finds newly linked XePay source wallet. @param item Source wallet. @returns Match flag. */ (
            item,
          ) => item.linkedAccountId === createdXePay.id,
        )!;
        const manualSource = afterLink.ledger!.sources.find(
          /** Finds an active manual source wallet. @param item Source wallet. @returns Match flag. */ (
            item,
          ) => item.mode === 'manual' && item.status === 'active',
        )!;

        const rawMovement = JSON.stringify({
          id: 'evt-report-pending-01',
          accountId: createdXePay.id,
          amountVnd: 135_000,
          isExpense: true,
          balanceAfterVnd: 865_000,
          occurredAt: '2026-11-23T11:00:00+07:00',
          note: 'Quẹt thẻ chưa phân loại',
        });
        const sig = await signXePayPayload(server.webhookKey, rawMovement);
        const webhookRes = await nativeFetch(
          `${server.baseUrl}/api/v1/xepay/webhook`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-XePay-Signature': sig,
            },
            body: rawMovement,
          },
        );
        expect(webhookRes.status).toBe(204);

        const allGroups = await fetchLedgerReport(
          token,
          '2026-10-01',
          '2026-12-31',
        );
        expect(
          allGroups.some(
            /** Checks for the unclassified synced expense group. @param group Aggregated group. @returns Match flag. */ (
              group,
            ) =>
              group.isExpense &&
              group.purposeWalletId === null &&
              group.goalId === null &&
              group.totalVnd === 135_000,
          ),
        ).toBe(true);

        const linkedOnly = await fetchLedgerReport(
          token,
          '2026-10-01',
          '2026-12-31',
          linkedSource.id,
        );
        expect(linkedOnly).toEqual([
          {
            purposeWalletId: null,
            goalId: null,
            isExpense: true,
            totalVnd: 135_000,
          },
        ]);

        const manualOnly = await fetchLedgerReport(
          token,
          '2026-10-01',
          '2026-12-31',
          manualSource.id,
        );
        expect(
          manualOnly.every(
            /** Ensures unclassified linked group is excluded when filtering by manual wallet. @param group Aggregated group. @returns Match flag. */ (
              group,
            ) =>
              !(group.purposeWalletId === null && group.totalVnd === 135_000),
          ),
        ).toBe(true);
      },
    );

    it(
      'aligns Pumi mock-api cashflow breakdown, awaitingReconciliation exclusion, inclusive periodEnd and purpose-to-purpose transfer suggestion with backend',
      /** Verifies PUMI-BUG-07 contract parity on scripts/mock-api/routes/pumi.mjs. @returns Promise settling after Pumi mock assertions. */ async () => {
        await mockControl('/__mock/reset', 'POST', {
          scenario: 'empty',
          now: '2026-11-23T10:00:00+07:00',
        });
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        const token = login.snapshot.token;
        let snap = login.snapshot;

        const authHeaders = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        // Create manual wallet (550k), two purpose wallets (A, B), and one goal
        const cashRes = await fetch('/api/v1/ledger/source-wallets', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            name: 'Tiền mặt',
            openingBalanceVnd: 550_000,
            sourceType: 'cash',
          }),
        });
        expect(cashRes.ok).toBe(true);
        const cashId = ((await cashRes.json()) as { id: string }).id;

        const purposeARes = await fetch('/api/v1/ledger/purpose-wallets', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ name: 'Dự phòng' }),
        });
        expect(purposeARes.ok).toBe(true);
        const purposeA = (await purposeARes.json()) as { id: string };

        const purposeBRes = await fetch('/api/v1/ledger/purpose-wallets', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ name: 'Ăn uống' }),
        });
        expect(purposeBRes.ok).toBe(true);
        const purposeB = (await purposeBRes.json()) as { id: string };

        // Create open period 2026-11-01 .. 2026-12-01 (exclusive) and allocate 300k to A, 100k to B
        const periodRes = await fetch('/api/v1/planning/periods', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            startOn: '2026-11-01',
            cycle: 'monthly',
          }),
        });
        expect(periodRes.ok).toBe(true);
        const period = (await periodRes.json()) as { id: string };

        const goalRes = await fetch('/api/v1/planning/goals', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            name: 'Mua xe',
            targetVnd: 1_000_000,
          }),
        });
        expect(goalRes.ok).toBe(true);
        const goal = (await goalRes.json()) as { id: string };

        for (const [toPurposeId, amountVnd] of [
          [purposeA.id, 300_000],
          [purposeB.id, 100_000],
        ] as const) {
          const allocRes = await fetch(
            `/api/v1/planning/periods/${period.id}/allocations`,
            {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({
                requestId: crypto.randomUUID(),
                fromPurposeId: null,
                toPurposeId,
                amountVnd,
              }),
            },
          );
          expect(allocRes.ok).toBe(true);
        }

        // Spend 200k on Ăn uống (overspent by 100k) and 50k on goal Mua xe -> cash drops 550k -> 300k, unallocated = 0
        const overSpendRes = await fetch('/api/v1/ledger/transactions', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            sourceWalletId: cashId,
            purposeWalletId: purposeB.id,
            isExpense: true,
            amountVnd: 200_000,
            occurredAt: '2026-11-10T10:00:00+07:00',
            note: 'Ăn uống vượt hạn mức',
          }),
        });
        expect(overSpendRes.ok).toBe(true);

        const goalSpendRes = await fetch(
          `/api/v1/planning/goals/${goal.id}/expenses`,
          {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              sourceWalletId: cashId,
              amountVnd: 50_000,
              occurredAt: '2026-11-12T10:00:00+07:00',
              note: 'Mua phụ kiện mục tiêu',
            }),
          },
        );
        expect(goalSpendRes.ok).toBe(true);

        // Link XePay account (2_000_000) and inject unclassified synced expense (100_000) + mismatching balanceAfter to trigger awaitingReconciliation
        const xepayAcc = await createXePayAccount(token, {
          institution: 'techcumbank',
          name: 'VCB Sync',
          openingBalanceVnd: 2_000_000,
        });
        snap = await gateway.dispatchFinance(
          {
            type: 'linkSource',
            id: crypto.randomUUID(),
            name: 'VCB Sync',
            linkedAccountId: xepayAcc.id,
            balance: xepayAcc.balanceVnd,
            sourceType: 'bank',
          },
          snap,
        );
        const mismatchMovement = JSON.stringify({
          id: 'evt-pumi-bug07-unclassified',
          accountId: xepayAcc.id,
          amountVnd: 100_000,
          isExpense: true,
          balanceAfterVnd: 1_500_000, // discrepancy triggers awaitingReconciliation = true
          occurredAt: '2026-11-23T10:05:00+07:00',
          note: 'Quẹt thẻ chưa phân loại',
        });
        const sig = await signXePayPayload(server.webhookKey, mismatchMovement);
        const webhookRes = await nativeFetch(
          `${server.baseUrl}/api/v1/xepay/webhook`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-XePay-Signature': sig,
            },
            body: mismatchMovement,
          },
        );
        expect(webhookRes.status).toBe(204);

        const linkedWallet = snap.ledger!.sources.find(
          /** Finds VCB Sync linked wallet. @param item Source wallet. @returns Match flag. */ (
            item,
          ) => item.linkedAccountId === xepayAcc.id,
        )!;
        await mockControl('/__mock/faults', 'POST', {
          method: 'POST',
          path: `/api/v1/xepay/links/${linkedWallet.id}/sync`,
          status: 502,
          remaining: 1,
        });
        const syncFaultRes = await fetch(
          `/api/v1/xepay/links/${linkedWallet.id}/sync`,
          { method: 'POST', headers: authHeaders },
        );
        expect(syncFaultRes.status).toBe(502);

        // 1. Cashflow query reports unclassifiedExpenseVnd = 100k, goalExpenseVnd = 50k, hasUnknownData = true
        const cashflow = await queryPumiAssistant(
          token,
          crypto.randomUUID(),
          'Tổng thu chi tháng này',
        );
        expect(cashflow.kind).toBe('answer');
        expect(cashflow.answer?.unclassifiedExpenseVnd).toBe(100_000);
        expect(cashflow.answer?.goalExpenseVnd).toBe(50_000);
        expect(cashflow.answer?.hasUnknownData).toBe(true);

        // 2. Compare query reports hasIncompleteData = true because VCB Sync is awaitingReconciliation
        const compared = await comparePumiAssistant(
          token,
          crypto.randomUUID(),
          {
            firstFrom: '2026-11-01',
            firstTo: '2026-11-11',
            secondFrom: '2026-11-12',
            secondTo: '2026-11-23',
          },
        );
        expect(compared.compare?.hasIncompleteData).toBe(true);

        // 3. Budget suggestion excludes awaitingReconciliation VCB Sync from confirmedBalance, uses inclusive periodEnd '2026-11-30', and suggests 'transfer' from Dự phòng -> Ăn uống
        const suggestion = await queryPumiAssistant(
          token,
          crypto.randomUUID(),
          'Gợi ý điều chỉnh ngân sách cho Ăn uống',
        );
        expect(suggestion.kind).toBe('suggestion');
        expect(suggestion.suggestion?.periodEnd).toBe('2026-11-30');
        expect(suggestion.suggestion?.confirmedBalanceVnd).toBe(300_000);
        expect(suggestion.suggestion?.actionKind).toBe('transfer');
        expect(suggestion.suggestion?.fromPurposeId).toBe(purposeA.id);
        expect(suggestion.suggestion?.targetPurposeId).toBe(purposeB.id);
      },
    );

    it(
      'rejects out-of-domain text drafts with 422 without using quota and stores occurredDate and note like the backend',
      /** Verifies mock-api parity with PumiUseCases text draft rules. @returns Promise settling after Pumi mock assertions. */ async () => {
        await mockControl('/__mock/reset', 'POST', {
          scenario: 'empty',
          now: '2026-11-23T10:00:00+07:00',
        });
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        const token = login.snapshot.token;
        const walletRes = await fetch('/api/v1/ledger/source-wallets', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            name: 'Tiền mặt',
            openingBalanceVnd: 550_000,
            sourceType: 'cash',
          }),
        });
        expect(walletRes.ok).toBe(true);

        // Internal transfer sentence is rejected with 422 and never becomes an income/expense draft
        await expect(
          recognizePumiTextDraft(
            token,
            crypto.randomUUID(),
            'Chuyển 500k từ ví Tiền mặt sang ví Vietcombank',
          ),
        ).rejects.toMatchObject({ status: 422 });

        // Sentence with neither amount nor direction is rejected with 422
        await expect(
          recognizePumiTextDraft(token, crypto.randomUUID(), 'xin chào Pumi'),
        ).rejects.toMatchObject({ status: 422 });
        expect(await fetchPumiDailyUsage(token)).toBe(0);

        // Relative date and cleaned note are stored on the draft
        const relative = await recognizePumiTextDraft(
          token,
          crypto.randomUUID(),
          'Hôm qua chi 85k ăn phở',
        );
        expect(relative.occurredDate).toBe('2026-11-22');
        expect(relative.note).toBe('ăn phở');

        // Explicit d/M date in the future is clamped to today
        const future = await recognizePumiTextDraft(
          token,
          crypto.randomUUID(),
          'Mua sách 80k ngày 30/12',
        );
        expect(future.occurredDate).toBe('2026-11-23');
        expect(future.note).toBe('sách');

        // Text without a date keeps occurredDate null
        const undated = await recognizePumiTextDraft(
          token,
          crypto.randomUUID(),
          'Chi 45k cơm tấm',
        );
        expect(undated.occurredDate).toBeNull();
        expect(await fetchPumiDailyUsage(token)).toBe(3);
      },
    );

    it(
      'hides deleted goal names while preserving historical spending in the ledger and Pumi comparisons',
      /** Verifies mock repeat deletion, ledger hydration and comparison labels for a historical goal reference. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const { snapshot: guest } = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        let snapshot = await gateway.dispatchFinance(
          {
            type: 'createSource',
            id: crypto.randomUUID(),
            name: 'Tiền mặt',
            openingBalance: 500_000,
            sourceType: 'cash',
          },
          guest,
        );
        snapshot = await gateway.dispatchFinance(
          {
            type: 'createGoal',
            id: crypto.randomUUID(),
            name: 'Mục tiêu kiểm thử',
            target: 300_000,
          },
          snapshot,
        );
        const goalId = snapshot.ledger!.goals[0]!.id;
        const sourceId = snapshot.ledger!.sources[0]!.id;
        const path = `/api/v1/planning/goals/${goalId}`;
        const headers = { Authorization: `Bearer ${snapshot.token}` };
        expect((await fetch(path, { method: 'DELETE', headers })).status).toBe(
          422,
        );

        snapshot = await gateway.dispatchFinance(
          {
            type: 'recordExpense',
            sourceId,
            goalId,
            amount: 25_000,
            date: '2026-11-23',
            time: '09:00',
            note: 'Chi cho mục tiêu',
          },
          snapshot,
        );
        const original = snapshot.ledger!.transactions[0]!;
        snapshot = await gateway.dispatchFinance(
          { type: 'cancelGoal', goalId },
          snapshot,
        );
        const range = {
          firstFrom: '2026-11-22',
          firstTo: '2026-11-22',
          secondFrom: '2026-11-23',
          secondTo: '2026-11-23',
        };
        const before = await comparePumiAssistant(
          snapshot.token,
          crypto.randomUUID(),
          range,
        );
        expect(before.compare?.contributions).toMatchObject([
          { groupKey: `goal:${goalId}`, name: 'Mục tiêu · Mục tiêu kiểm thử' },
        ]);

        snapshot = await gateway.dispatchFinance(
          { type: 'deleteGoal', goalId },
          snapshot,
        );
        expect(snapshot.ledger!.goals).toEqual([]);
        expect(snapshot.ledger!.transactions).toEqual([original]);
        expect(original.goalId).toBe(goalId);
        expect((await fetch(path, { method: 'DELETE', headers })).status).toBe(
          204,
        );

        const after = await comparePumiAssistant(
          snapshot.token,
          crypto.randomUUID(),
          range,
        );
        expect(after.compare?.contributions).toEqual([
          {
            groupKey: `goal:${goalId}`,
            name: 'Mục tiêu',
            firstPeriodVnd: 0,
            secondPeriodVnd: 25_000,
            deltaVnd: 25_000,
          },
        ]);
        expect(after.message).not.toContain('Mục tiêu kiểm thử');
      },
    );

    it(
      'supports atomic classify-and-confirm and dropping closed required-goal on mock recurring occurrences',
      /** Verifies spec-121 §5.2 mock API contract for classify-and-confirm and DELETE required-goal. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        let snap = login.snapshot;
        const token = snap.token;
        const authHeaders = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        };

        // Create active purpose, paused purpose, active goal, and XePay synced unclassified expense + classified manual expense
        snap = await gateway.dispatchFinance(
          {
            type: 'createSource',
            id: crypto.randomUUID(),
            name: 'Tiền mặt',
            openingBalance: 1_000_000,
            sourceType: 'cash',
          },
          snap,
        );
        const cashSource = snap.ledger!.sources[0]!;
        snap = await gateway.dispatchFinance(
          {
            type: 'createPurpose',
            id: crypto.randomUUID(),
            name: 'Ăn uống',
            kind: 'expense',
            color: '#d9691f',
          },
          snap,
        );
        const activePurpose = snap.ledger!.purposes.find(
          /** Finds active expense purpose. @param p Purpose. @returns Match flag. */ (
            p,
          ) => p.name === 'Ăn uống',
        )!;
        snap = await gateway.dispatchFinance(
          {
            type: 'createPurpose',
            id: crypto.randomUUID(),
            name: 'Ví tạm ngưng',
            kind: 'expense',
            color: '#666666',
          },
          snap,
        );
        const pausedPurpose = snap.ledger!.purposes.find(
          /** Finds paused purpose. @param p Purpose. @returns Match flag. */ (
            p,
          ) => p.name === 'Ví tạm ngưng',
        )!;
        snap = await gateway.dispatchFinance(
          {
            type: 'updatePurpose',
            purposeId: pausedPurpose.id,
            name: pausedPurpose.name,
            active: false,
          },
          snap,
        );

        const xepayAcc = await createXePayAccount(token, {
          institution: 'techcumbank',
          name: 'Bank Recurring',
          openingBalanceVnd: 1_000_000,
        });
        snap = await gateway.dispatchFinance(
          {
            type: 'linkSource',
            id: crypto.randomUUID(),
            name: 'Bank Recurring',
            linkedAccountId: xepayAcc.id,
            balance: xepayAcc.balanceVnd,
            sourceType: 'bank',
          },
          snap,
        );
        const movement = JSON.stringify({
          id: 'evt-recurring-unclassified-1',
          accountId: xepayAcc.id,
          amountVnd: 120_000,
          isExpense: true,
          balanceAfterVnd: 880_000,
          occurredAt: '2026-11-23T10:05:00+07:00',
          note: 'Thanh toán điện đồng bộ',
        });
        const sig = await signXePayPayload(server.webhookKey, movement);
        const whRes = await nativeFetch(
          `${server.baseUrl}/api/v1/xepay/webhook`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-XePay-Signature': sig,
            },
            body: movement,
          },
        );
        expect(whRes.status).toBe(204);

        // Record a manual classified expense too
        snap = await gateway.dispatchFinance(
          {
            type: 'recordExpense',
            operationId: crypto.randomUUID(),
            sourceId: cashSource.id,
            purposeId: activePurpose.id,
            amount: 50_000,
            date: '2026-11-23',
            note: 'Chi thủ công đã phân loại',
          },
          snap,
        );
        const pendingTx = snap.ledger!.transactions.find(
          /** Finds unclassified synced tx. @param tx Transaction. @returns Match flag. */ (
            tx,
          ) => tx.classification === 'pending',
        )!;
        const classifiedTx = snap.ledger!.transactions.find(
          /** Finds classified manual tx. @param tx Transaction. @returns Match flag. */ (
            tx,
          ) => tx.classification === 'confirmed',
        )!;

        // Create a recurring expense schedule without requiredGoalId -> generates occurrence
        snap = await gateway.dispatchRecurring(
          {
            type: 'saveSchedule',
            schedule: {
              id: crypto.randomUUID(),
              name: 'Tiền điện',
              kind: 'expense',
              amount: 120_000,
              sourceId: cashSource.id,
              targetType: 'none',
              startDate: '2026-11-23',
              nextDueDate: '2026-11-23',
              unit: 'month',
              interval: 1,
              status: 'active',
            },
          },
          snap,
        );
        const elecOcc = snap.ledger!.occurrences.find(
          /** Finds electricity occurrence. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.name === 'Tiền điện',
        )!;

        // 1. Classified transaction rejected with 422
        const classifiedRes = await fetch(
          `/api/v1/recurring/occurrences/${elecOcc.id}/classify-and-confirm`,
          {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              transactionId: classifiedTx.id,
              purposeWalletId: activePurpose.id,
            }),
          },
        );
        expect(classifiedRes.status).toBe(422);
        expect((await classifiedRes.json()).detail).toBe(
          'Giao dịch không phù hợp để phân loại cho kỳ này.',
        );

        // 2. Paused purpose rejected with 422
        const pausedRes = await fetch(
          `/api/v1/recurring/occurrences/${elecOcc.id}/classify-and-confirm`,
          {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              transactionId: pendingTx.id,
              purposeWalletId: pausedPurpose.id,
            }),
          },
        );
        expect(pausedRes.status).toBe(422);
        expect((await pausedRes.json()).detail).toBe(
          'Chọn ví mục đích đang hoạt động.',
        );

        // 3. Valid classify-and-confirm succeeds -> 200 OccurrenceSummary with transactionId
        const okRes = await fetch(
          `/api/v1/recurring/occurrences/${elecOcc.id}/classify-and-confirm`,
          {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              transactionId: pendingTx.id,
              purposeWalletId: activePurpose.id,
            }),
          },
        );
        expect(okRes.status).toBe(200);
        const okBody = await okRes.json();
        expect(okBody.transactionId).toBe(pendingTx.id);

        // 4. Calling again on processed occurrence with identical { transactionId, purposeWalletId } returns 200 idempotently, while mismatched purposeWalletId returns 422 "Kỳ đã được xử lý." (R2-BE-09)
        const repeatRes = await fetch(
          `/api/v1/recurring/occurrences/${elecOcc.id}/classify-and-confirm`,
          {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              transactionId: pendingTx.id,
              purposeWalletId: activePurpose.id,
            }),
          },
        );
        expect(repeatRes.status).toBe(200);
        expect((await repeatRes.json()).transactionId).toBe(pendingTx.id);

        const mismatchRepeatRes = await fetch(
          `/api/v1/recurring/occurrences/${elecOcc.id}/classify-and-confirm`,
          {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              transactionId: pendingTx.id,
              purposeWalletId: pausedPurpose.id,
            }),
          },
        );
        expect(mismatchRepeatRes.status).toBe(422);
        expect((await mismatchRepeatRes.json()).detail).toBe(
          'Kỳ đã được xử lý.',
        );

        // 4b. R2-BE-09 (a) & (c) on mock-api: PUT /schedules/{id} on active schedule immediately regenerates 7-day occurrence, and PUT /confirmation rejects archived source wallet entry
        const farScheduleRes = await fetch('/api/v1/recurring/schedules', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            name: 'Phí dịch vụ tòa nhà',
            expectedAmountVnd: 150_000,
            isExpense: true,
            frequency: 'monthly',
            interval: 1,
            expectedSourceId: null,
            firstDueOn: '2026-12-05',
            suggestedPurposeId: null,
            requiredGoalId: null,
          }),
        });
        expect(farScheduleRes.status).toBe(201);
        const { id: farScheduleId } = (await farScheduleRes.json()) as {
          id: string;
        };
        const moveIntoHorizonRes = await fetch(
          `/api/v1/recurring/schedules/${farScheduleId}`,
          {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
              name: 'Phí dịch vụ tòa nhà',
              expectedAmountVnd: 160_000,
              isExpense: true,
              frequency: 'monthly',
              interval: 1,
              expectedSourceId: null,
              firstDueOn: '2026-11-26',
              suggestedPurposeId: null,
              requiredGoalId: null,
            }),
          },
        );
        expect(moveIntoHorizonRes.status).toBe(204);
        const occsAfterMove = (await (
          await fetch('/api/v1/recurring/occurrences', { headers: authHeaders })
        ).json()) as Array<{ id: string; scheduleId: string; dueOn: string }>;
        const regeneratedBuildingOcc = occsAfterMove.find(
          /** Finds regenerated building-fee occurrence. @param item Occurrence DTO. @returns Match flag. */ (
            item,
          ) => item.scheduleId === farScheduleId,
        );
        expect(regeneratedBuildingOcc?.dueOn).toBe('2026-11-26');

        const archWalletRes = await fetch('/api/v1/ledger/source-wallets', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            name: 'Ví phụ sắp lưu trữ',
            openingBalanceVnd: 200_000,
            sourceType: 'cash',
          }),
        });
        const { id: archWalletId } = (await archWalletRes.json()) as {
          id: string;
        };
        const archTxRes = await fetch('/api/v1/ledger/transactions', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            sourceWalletId: archWalletId,
            purposeWalletId: activePurpose.id,
            isExpense: true,
            amountVnd: 60_000,
            occurredAt: '2026-11-23T10:15:00+07:00',
            note: 'Chi từ ví sắp lưu trữ',
          }),
        });
        const { id: archTxId } = (await archTxRes.json()) as { id: string };
        await fetch(`/api/v1/ledger/source-wallets/${archWalletId}/archive`, {
          method: 'POST',
          headers: authHeaders,
        });
        const confirmArchivedRes = await fetch(
          `/api/v1/recurring/occurrences/${regeneratedBuildingOcc!.id}/confirmation`,
          {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({ transactionId: archTxId }),
          },
        );
        expect(confirmArchivedRes.status).toBe(422);

        // 5. Required-goal occurrence: active goal rejects DELETE required-goal with 422; closed goal succeeds with requiredGoalId: null
        snap = await gateway.dispatchFinance(
          {
            type: 'createGoal',
            id: crypto.randomUUID(),
            name: 'Mục tiêu mua xe',
            target: 500_000,
            color: '#00583B',
          },
          snap,
        );
        const goal = snap.ledger!.goals.find(
          /** Finds created goal. @param g Goal. @returns Match flag. */ (g) =>
            g.name === 'Mục tiêu mua xe',
        )!;
        snap = await gateway.dispatchRecurring(
          {
            type: 'saveSchedule',
            schedule: {
              id: crypto.randomUUID(),
              name: 'Trả góp xe',
              kind: 'expense',
              amount: 100_000,
              sourceId: cashSource.id,
              targetType: 'goal',
              targetId: goal.id,
              startDate: '2026-11-23',
              nextDueDate: '2026-11-23',
              unit: 'month',
              interval: 1,
              status: 'active',
            },
          },
          snap,
        );
        const goalOcc = snap.ledger!.occurrences.find(
          /** Finds goal occurrence. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.name === 'Trả góp xe',
        )!;

        const activeDropRes = await fetch(
          `/api/v1/recurring/occurrences/${goalOcc.id}/required-goal`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        expect(activeDropRes.status).toBe(422);
        expect((await activeDropRes.json()).detail).toBe(
          'Mục tiêu của kỳ vẫn đang hoạt động.',
        );

        // Close the goal, then DELETE required-goal -> 200 with requiredGoalId: null
        await gateway.dispatchFinance(
          { type: 'cancelGoal', goalId: goal.id },
          snap,
        );
        const closedDropRes = await fetch(
          `/api/v1/recurring/occurrences/${goalOcc.id}/required-goal`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        expect(closedDropRes.status).toBe(200);
        const closedDropBody = await closedDropRes.json();
        expect(closedDropBody.requiredGoalId).toBeNull();
      },
    );

    it(
      'records sanitized User activity events, excludes Mod actions, supports server-side activity filtering and resolves alerts',
      /** Verifies FR-1-12 and FR-1-13 parity on Mock HTTP server and HTTP workspace gateway. @returns Promise settling after assertions. */ async () => {
        server.store.googleClientId = 'mock-google-client-id';
        server.store.googleTokens.set('google-cred-kimhuu', {
          subject: 'google-sub-kimhuu',
          email: 'kimhuu@example.com',
          name: 'Kim Hữu',
          emailVerified: true,
          authoritative: true,
        });

        const userGateway = createHttpWorkspaceGateway();
        const guest = await userGateway.load();

        // Moderator actions (login, profile update, logout) must NEVER pollute userActivities
        const modGateway = createHttpWorkspaceGateway();
        const modLogin = await modGateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'mod@example.com',
            password: 'PumoMod!2026',
            portal: 'mod',
          },
          guest,
        );
        const modRenamed = await modGateway.dispatchAccount(
          { type: 'account.updateProfile', name: 'Mod Kiểm Duyệt' },
          modLogin.snapshot,
        );
        await modGateway.dispatchAccount(
          { type: 'account.logout', scope: 'current' },
          modRenamed.snapshot,
        );
        expect(server.store.userActivities).toHaveLength(0);

        // User Google sign-in + profile update + password change + password reset + 5 failed logins
        const googleSignedIn = await userGateway.dispatchAccount(
          {
            type: 'account.google',
            credential: 'google-cred-kimhuu',
            email: 'kimhuu@example.com',
            outcome: 'confirm',
          },
          guest,
        );
        const userId = googleSignedIn.snapshot.account!.id;

        const profileUpdated = await userGateway.dispatchAccount(
          { type: 'account.updateProfile', name: 'Kim Hữu Mới' },
          googleSignedIn.snapshot,
        );
        const loggedOut = await userGateway.dispatchAccount(
          { type: 'account.logout', scope: 'current' },
          profileUpdated.snapshot,
        );
        const reloggedIn = await userGateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          loggedOut.snapshot,
        );
        await userGateway.dispatchAccount(
          {
            type: 'account.changePassword',
            currentPassword: 'PumoDemo!2026',
            password: 'PumoChanged!2026',
          },
          reloggedIn.snapshot,
        );

        // Request and confirm password reset via OTP
        await nativeFetch(
          `${server.baseUrl}/api/v1/identity/password/reset/request`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'kimhuu@example.com' }),
          },
        );
        const resetCode = server.store.otpChallenges.at(-1)!.code;
        const resetConfirm = await nativeFetch(
          `${server.baseUrl}/api/v1/identity/password/reset/confirm`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: 'kimhuu@example.com',
              code: resetCode,
              newPassword: 'PumoReset!2026',
            }),
          },
        );
        expect(resetConfirm.status).toBe(200);

        // 5 failed logins generate 1 coalesced pending repeated-login-failure alert
        for (let i = 0; i < 5; i++) {
          const failRes = await nativeFetch(
            `${server.baseUrl}/api/v1/identity/login`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email: 'kimhuu@example.com',
                password: 'WrongPassword!2026',
                moderator: false,
              }),
            },
          );
          expect(failRes.status).toBe(401);
        }

        // Push 105 newer synthetic rate-limited events for another user so userId's password-reset falls outside top 100
        const otherUserId = crypto.randomUUID();
        for (let i = 0; i < 105; i++) {
          server.store.userActivities.unshift({
            id: crypto.randomUUID(),
            accountId: otherUserId,
            event: 'rate-limited',
            category: 'security',
            occurredAt: server.store.nowIso(),
            device: 'Trình duyệt Web',
            ipAddress: 'unknown',
          });
        }

        const modSession = await modGateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'mod@example.com',
            password: 'PumoMod!2026',
            portal: 'mod',
          },
          guest,
        );
        expect(modSession.snapshot.state?.identities.activity).toHaveLength(
          100,
        );
        expect(modSession.snapshot.state?.identities.activity[0]?.event).toBe(
          'rate-limited',
        );

        // Server-side activity filtering retrieves userId's password-reset and profile-update beyond top 100
        const filteredReset = await modGateway.searchModerationActivity!(
          modSession.snapshot.token,
          userId,
          'password-reset',
        );
        expect(filteredReset).toHaveLength(1);
        expect(filteredReset[0]?.address.length).toBeGreaterThan(0);

        const allForUser = await modGateway.searchModerationActivity!(
          modSession.snapshot.token,
          userId,
        );
        expect(
          allForUser.map(
            /** Extracts event kind from activity entry. @param item Activity record. @returns Event kind. */ (
              item,
            ) => item.event,
          ),
        ).toEqual(
          expect.arrayContaining([
            'login-success',
            'profile-update',
            'password-change',
            'logout',
            'password-reset',
            'login-failure',
          ]),
        );

        // Resolve pending alert with dismiss and mandatory reason (up to 500 chars)
        const alerts = modSession.snapshot.state?.identities.alerts ?? [];
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toMatchObject({
          accountId: userId,
          type: 'repeated-login-failure',
          count: 5,
          status: 'pending',
        });

        const resolved = await modGateway.dispatchAccount(
          {
            type: 'account.resolveAlert',
            alertId: alerts[0]!.id,
            decision: 'dismiss',
            reason: 'Người dùng quên mật khẩu, đã xác minh qua kênh hỗ trợ.',
          },
          modSession.snapshot,
        );
        expect(resolved.result.error).toBeUndefined();
        expect(resolved.result.message).toContain('bỏ qua cảnh báo');
        expect(resolved.snapshot.state?.identities.alerts[0]?.status).toBe(
          'dismissed',
        );
      },
    );

    it(
      'drops future occurrences when unconfirming/unlinking on paused or deleted schedules and clamps notification pagination',
      /** Verifies Issue #147 mock parity for zombie future occurrence cleanup and GET /notifications limit/offset clamping. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const token = login.snapshot.token;
        const headers = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        };

        // 1. Notification pagination parity: out-of-range integers clamp [1, 200] & >= 0 while non-integers return 400
        expect(
          (
            await fetch('/api/v1/notifications?limit=500&offset=-5', {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).status,
        ).toBe(200);
        expect(
          (
            await fetch('/api/v1/notifications?limit=0&offset=-1', {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).status,
        ).toBe(200);
        expect(
          (
            await fetch('/api/v1/notifications?limit=abc', {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).status,
        ).toBe(400);
        expect(
          (
            await fetch('/api/v1/notifications?offset=1.5', {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).status,
        ).toBe(400);

        // 2. Paused schedule: confirming future occurrence, pausing, then DELETE confirmation removes future row and pulls nextDueOn back
        const pausedRes = await fetch('/api/v1/recurring/schedules', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Mock Paused Future',
            expectedAmountVnd: 100_000,
            isExpense: true,
            frequency: 'monthly',
            firstDueOn: '2026-11-26',
          }),
        });
        const pausedSchedId = (await pausedRes.json()).id as string;
        await fetch('/api/v1/recurring/occurrences/generate', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });

        let occurrences = (await (
          await fetch('/api/v1/recurring/occurrences', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json()) as Array<{
          id: string;
          scheduleId: string;
          dueOn: string;
          transactionId: string | null;
        }>;
        const pausedFutureOcc = occurrences.find(
          /** Finds occurrence for paused schedule test. @param o Occurrence row. @returns Match flag. */ (
            o,
          ) => o.scheduleId === pausedSchedId,
        )!;

        await fetch(
          `/api/v1/recurring/occurrences/${pausedFutureOcc.id}/record-and-confirm`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              sourceWalletId: SEED_IDS.walletCash,
              purposeWalletId: SEED_IDS.purposeFood,
              isExpense: true,
              amountVnd: 100_000,
              occurredAt: '2026-11-23T09:00:00+07:00',
              note: 'Trả kỳ tương lai tạm dừng',
            }),
          },
        );
        await fetch(`/api/v1/recurring/schedules/${pausedSchedId}/status`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ status: 'paused' }),
        });
        const undoPausedRes = await fetch(
          `/api/v1/recurring/occurrences/${pausedFutureOcc.id}/confirmation`,
          { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } },
        );
        expect(undoPausedRes.status).toBe(204);

        occurrences = await (
          await fetch('/api/v1/recurring/occurrences', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json();
        expect(
          occurrences.some(
            /** Checks paused future occurrence was removed. @param o Occurrence row. @returns Match flag. */ (
              o,
            ) => o.id === pausedFutureOcc.id,
          ),
        ).toBe(false);
        const schedulesAfterUndo = (await (
          await fetch('/api/v1/recurring/schedules', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json()) as Array<{ id: string; nextDueOn: string }>;
        expect(
          schedulesAfterUndo.find(
            /** Finds paused schedule. @param s Schedule row. @returns Match flag. */ (
              s,
            ) => s.id === pausedSchedId,
          )?.nextDueOn,
        ).toBe('2026-11-26');

        // 3. Deleted schedule: unlinking soft-deleted tx drops future occurrence, while due-today occurrence stays preserved without active notifications
        const deletedRes = await fetch('/api/v1/recurring/schedules', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Mock Deleted Schedule',
            expectedAmountVnd: 90_000,
            isExpense: true,
            frequency: 'daily',
            interval: 2,
            firstDueOn: '2026-11-23',
          }),
        });
        const deletedSchedId = (await deletedRes.json()).id as string;
        await fetch('/api/v1/recurring/occurrences/generate', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });

        occurrences = await (
          await fetch('/api/v1/recurring/occurrences', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json();
        const dueOcc = occurrences.find(
          /** Finds today occurrence on deleted schedule. @param o Occurrence row. @returns Match flag. */ (
            o,
          ) => o.scheduleId === deletedSchedId && o.dueOn === '2026-11-23',
        )!;
        const futureOcc = occurrences.find(
          /** Finds future occurrence on deleted schedule. @param o Occurrence row. @returns Match flag. */ (
            o,
          ) => o.scheduleId === deletedSchedId && o.dueOn === '2026-11-25',
        )!;

        const txDue = await (
          await fetch(
            `/api/v1/recurring/occurrences/${dueOcc.id}/record-and-confirm`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                requestId: crypto.randomUUID(),
                sourceWalletId: SEED_IDS.walletCash,
                purposeWalletId: SEED_IDS.purposeFood,
                isExpense: true,
                amountVnd: 90_000,
                occurredAt: '2026-11-23T09:10:00+07:00',
                note: 'Kỳ hôm nay',
              }),
            },
          )
        ).json();
        const txFuture = await (
          await fetch(
            `/api/v1/recurring/occurrences/${futureOcc.id}/record-and-confirm`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                requestId: crypto.randomUUID(),
                sourceWalletId: SEED_IDS.walletCash,
                purposeWalletId: SEED_IDS.purposeFood,
                isExpense: true,
                amountVnd: 90_000,
                occurredAt: '2026-11-23T09:15:00+07:00',
                note: 'Kỳ tương lai',
              }),
            },
          )
        ).json();

        await fetch(`/api/v1/recurring/schedules/${deletedSchedId}/status`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ status: 'deleted' }),
        });
        await fetch(`/api/v1/ledger/transactions/${txFuture.transactionId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        await fetch(`/api/v1/ledger/transactions/${txDue.transactionId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        await fetch('/api/v1/recurring/occurrences/generate', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });

        occurrences = await (
          await fetch('/api/v1/recurring/occurrences', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json();
        expect(
          occurrences.some(
            /** Checks future occurrence on deleted schedule was removed. @param o Occurrence row. @returns Match flag. */ (
              o,
            ) => o.id === futureOcc.id,
          ),
        ).toBe(false);
        const preservedDue = occurrences.find(
          /** Checks today occurrence on deleted schedule was kept intact. @param o Occurrence row. @returns Match flag. */ (
            o,
          ) => o.id === dueOcc.id,
        );
        expect(preservedDue?.transactionId).toBeNull();

        const notices = (await (
          await fetch('/api/v1/notifications', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json()) as Array<{
          targetId: string | null;
          conditionActive: boolean;
        }>;
        expect(
          notices.some(
            /** Verifies no active reminder exists for removed/deleted occurrences. @param n Notification item. @returns Active match flag. */ (
              n,
            ) =>
              (n.targetId === futureOcc.id || n.targetId === dueOcc.id) &&
              n.conditionActive,
          ),
        ).toBe(false);

        // Issue #151: record-and-confirm replay re-links occurrence after undo, and assignGoalId works on requiredGoalId=null
        const schedReplayRes = await (
          await fetch('/api/v1/recurring/schedules', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Replay & Goal',
              expectedAmountVnd: 100_000,
              isExpense: true,
              frequency: 'monthly',
              firstDueOn: '2026-11-23',
            }),
          })
        ).json();
        await fetch('/api/v1/recurring/occurrences/generate', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        const occReplay = (
          await (
            await fetch('/api/v1/recurring/occurrences', {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).json()
        ).find(
          /** Finds occurrence for replay schedule. @param o Occurrence. @returns Match flag. */ (o: {
            scheduleId: string;
          }) => o.scheduleId === schedReplayRes.id,
        );
        const replayReqId = crypto.randomUUID();
        const recordBody = JSON.stringify({
          requestId: replayReqId,
          sourceWalletId: SEED_IDS.walletCash,
          purposeWalletId: SEED_IDS.purposeFood,
          isExpense: true,
          amountVnd: 100_000,
          occurredAt: '2026-11-23T10:00:00+07:00',
          note: 'Replay record-and-confirm',
        });
        const firstRecord = await (
          await fetch(
            `/api/v1/recurring/occurrences/${occReplay.id}/record-and-confirm`,
            { method: 'POST', headers, body: recordBody },
          )
        ).json();
        await fetch(
          `/api/v1/recurring/occurrences/${occReplay.id}/confirmation`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        const replayedRecord = await (
          await fetch(
            `/api/v1/recurring/occurrences/${occReplay.id}/record-and-confirm`,
            { method: 'POST', headers, body: recordBody },
          )
        ).json();
        expect(replayedRecord.transactionId).toBe(firstRecord.transactionId);

        // BUG-NEW-03: deleting a schedule resolves retained today due notifications while pausing keeps them active
        const pauseSched = await (
          await fetch('/api/v1/recurring/schedules', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Pause Today Notice',
              expectedAmountVnd: 60_000,
              isExpense: true,
              frequency: 'monthly',
              firstDueOn: '2026-11-23',
            }),
          })
        ).json();
        const deleteSched = await (
          await fetch('/api/v1/recurring/schedules', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Delete Today Notice',
              expectedAmountVnd: 60_000,
              isExpense: true,
              frequency: 'monthly',
              firstDueOn: '2026-11-23',
            }),
          })
        ).json();
        await fetch('/api/v1/recurring/occurrences/generate', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        const allOccs = (await (
          await fetch('/api/v1/recurring/occurrences', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json()) as Array<{ id: string; scheduleId: string }>;
        const pauseTodayOcc = allOccs.find(
          /** Finds occurrence for paused schedule. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.scheduleId === pauseSched.id,
        )!;
        const deleteTodayOcc = allOccs.find(
          /** Finds occurrence for deleted schedule. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.scheduleId === deleteSched.id,
        )!;

        await fetch(`/api/v1/recurring/schedules/${pauseSched.id}/status`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ status: 'paused' }),
        });
        await fetch(`/api/v1/recurring/schedules/${deleteSched.id}/status`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ status: 'deleted' }),
        });

        const latestNotices = (await (
          await fetch('/api/v1/notifications', {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).json()) as Array<{
          targetId: string | null;
          conditionActive: boolean;
        }>;
        expect(
          latestNotices.find(
            /** Finds notification for paused today occurrence. @param n Notification. @returns Match flag. */ (
              n,
            ) => n.targetId === pauseTodayOcc.id,
          )?.conditionActive,
        ).toBe(true);
        expect(
          latestNotices.find(
            /** Finds notification for deleted today occurrence. @param n Notification. @returns Match flag. */ (
              n,
            ) => n.targetId === deleteTodayOcc.id,
          )?.conditionActive,
        ).toBe(false);
      },
    );

    it(
      'enforces B1/B4/B7 mock API parity: confirmedBalanceVnd, 10^15 ceilings, 200/day manual quota, wallet quota, SePay restore, transfer pairing and occurredAt bounds',
      /** Verifies B1 confirmedBalanceVnd, B4 ledger/xepay guards and B7.1-B7.3 mock API parity against .NET. @returns Promise settling after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const token = login.snapshot.token;
        const headers = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        };
        const MAX_VND = 1_000_000_000_000_000;

        // --- B1 + B4: SePay confirmedBalanceVnd projection and SePay restore sets awaitingReconciliation + excludeBalanceUntil ---
        interface MockTestBucket {
          sourceWallets: Record<string, unknown>[];
          dailyManualCounts: Map<string, number>;
        }
        const userBucket = (
          server.store as unknown as { bucket: (id: string) => MockTestBucket }
        ).bucket(SEED_IDS.userId);
        const sePayWalletId = crypto.randomUUID();
        userBucket.sourceWallets.push({
          id: sePayWalletId,
          name: 'SePay OCB',
          balanceVnd: 1_000_000,
          provider: 'sepay',
          awaitingReconciliation: true,
          requiresManualDeltaConfirmation: true,
          confirmedBaselineVnd: 800_000,
          unappliedExpenseVnd: 100_000,
          providerAccountId: 'sepay-ocb-01',
          sourceType: 'bank',
          color: '#00583B',
          icon: 'bank',
          balanceConfirmedAt: '2026-11-20T10:00:00+07:00',
          archivedAt: null,
          deletedAt: null,
          excludeBalanceUntil: null,
          linkedAt: '2026-11-20T10:00:00+07:00',
        });
        const walletsBefore = (await (
          await fetch('/api/v1/ledger/source-wallets', { headers })
        ).json()) as {
          id: string;
          balanceVnd: number;
          confirmedBalanceVnd: number;
        }[];
        const sePaySummary = walletsBefore.find(
          /** Matches seeded SePay wallet. @param item Wallet summary. @returns Match flag. */ (
            item,
          ) => item.id === sePayWalletId,
        )!;
        expect(sePaySummary.balanceVnd).toBe(1_000_000);
        // max(0, min(1_000_000, 800_000) - 100_000) = 700_000
        expect(sePaySummary.confirmedBalanceVnd).toBe(700_000);

        // Confirm balance clears reconciliation; archiving then restoring SePay re-enables awaitingReconciliation + excludeBalanceUntil
        const confirmRes = await fetch(
          `/api/v1/ledger/source-wallets/${sePayWalletId}`,
          {
            method: 'PUT',
            headers,
            body: JSON.stringify({ confirmedBalanceVnd: 1_000_000 }),
          },
        );
        expect(confirmRes.status).toBe(200);
        const archiveSePay = await fetch(
          `/api/v1/ledger/source-wallets/${sePayWalletId}/archive`,
          { method: 'POST', headers },
        );
        expect(archiveSePay.status).toBe(200);
        const restoreSePay = await fetch(
          `/api/v1/ledger/source-wallets/${sePayWalletId}/restore`,
          { method: 'POST', headers, body: JSON.stringify({}) },
        );
        expect(restoreSePay.status).toBe(200);
        const restoredSePay = (await restoreSePay.json()) as {
          awaitingReconciliation: boolean;
          excludeBalanceUntil: string | null;
        };
        expect(restoredSePay.awaitingReconciliation).toBe(true);
        expect(restoredSePay.excludeBalanceUntil).toBeTruthy();

        // --- B7.3: normalizeOccurredAt bounds (< 1900 and > now + 5m) ---
        const pre1900Res = await fetch('/api/v1/ledger/transactions', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            sourceWalletId: SEED_IDS.walletCash,
            purposeWalletId: null,
            isExpense: false,
            amountVnd: 10_000,
            occurredAt: '1899-12-31T23:59:59Z',
          }),
        });
        expect(pre1900Res.status).toBe(422);
        expect(JSON.stringify(await pre1900Res.json())).toContain(
          'Ngày giờ giao dịch phải từ năm 1900 và không sau thời điểm hiện tại.',
        );

        const future6mRes = await fetch('/api/v1/ledger/transactions', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            sourceWalletId: SEED_IDS.walletCash,
            purposeWalletId: null,
            isExpense: false,
            amountVnd: 10_000,
            occurredAt: '2026-11-23T10:06:00+07:00',
          }),
        });
        expect(future6mRes.status).toBe(422);
        expect(JSON.stringify(await future6mRes.json())).toContain(
          'Ngày giờ giao dịch phải từ năm 1900 và không sau thời điểm hiện tại.',
        );

        // Within 5-minute tolerance succeeds
        const within4mRes = await fetch('/api/v1/ledger/transactions', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            sourceWalletId: SEED_IDS.walletCash,
            purposeWalletId: null,
            isExpense: false,
            amountVnd: 10_000,
            occurredAt: '2026-11-23T10:04:00+07:00',
          }),
        });
        expect(within4mRes.status).toBe(200);

        // --- B4: requirePositiveVnd > 10^15, PUT transaction ceiling > 10^15, manual transfer ceiling > 10^15 ---
        const overMaxTx = await fetch('/api/v1/ledger/transactions', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            sourceWalletId: SEED_IDS.walletCash,
            purposeWalletId: null,
            isExpense: false,
            amountVnd: MAX_VND + 1,
            occurredAt: '2026-11-23T09:00:00+07:00',
          }),
        });
        expect(overMaxTx.status).toBe(422);

        const ceilingWallet = (await (
          await fetch('/api/v1/ledger/source-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Ví gần trần',
              openingBalanceVnd: MAX_VND - 1_000,
              sourceType: 'cash',
            }),
          })
        ).json()) as { id: string };
        const smallIncome = (await (
          await fetch('/api/v1/ledger/transactions', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              sourceWalletId: ceilingWallet.id,
              purposeWalletId: null,
              isExpense: false,
              amountVnd: 500,
              occurredAt: '2026-11-23T09:00:00+07:00',
            }),
          })
        ).json()) as { id: string };
        const putOverCeiling = await fetch(
          `/api/v1/ledger/transactions/${smallIncome.id}`,
          {
            method: 'PUT',
            headers,
            body: JSON.stringify({ amountVnd: 2_000 }),
          },
        );
        expect(putOverCeiling.status).toBe(422);

        const transferOverCeiling = await fetch(
          '/api/v1/ledger/internal-transfers/manual',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              fromWalletId: SEED_IDS.walletCash,
              toWalletId: ceilingWallet.id,
              amountVnd: 2_000,
              occurredAt: '2026-11-23T09:00:00+07:00',
            }),
          },
        );
        expect(transferOverCeiling.status).toBe(422);

        // --- B7.1: 0-VND wallet with soft-deleted history is archived (not deleted); funded archive rebalances reservations ---
        const historyZeroWallet = (await (
          await fetch('/api/v1/ledger/source-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Ví có lịch sử xóa',
              openingBalanceVnd: 50_000,
              sourceType: 'cash',
            }),
          })
        ).json()) as { id: string };
        const delTx = (await (
          await fetch('/api/v1/ledger/transactions', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              sourceWalletId: historyZeroWallet.id,
              purposeWalletId: SEED_IDS.purposeFood,
              isExpense: true,
              amountVnd: 50_000,
              occurredAt: '2026-11-23T09:05:00+07:00',
            }),
          })
        ).json()) as { id: string };
        // Spend another 50k after deleting first? No: delete leaves balance 50k, so zero it via delete+re-spend? Even simpler: 0-balance wallet + income + delete leaves balance 0 with soft-deleted entry!
        await fetch(`/api/v1/ledger/transactions/${delTx.id}`, {
          method: 'DELETE',
          headers,
        });
        const zeroHistoryWallet = (await (
          await fetch('/api/v1/ledger/source-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Ví 0đ từng có giao dịch',
              openingBalanceVnd: 0,
              sourceType: 'cash',
            }),
          })
        ).json()) as { id: string };
        const zeroIncome = (await (
          await fetch('/api/v1/ledger/transactions', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              sourceWalletId: zeroHistoryWallet.id,
              purposeWalletId: null,
              isExpense: false,
              amountVnd: 10_000,
              occurredAt: '2026-11-23T09:06:00+07:00',
            }),
          })
        ).json()) as { id: string };
        await fetch(`/api/v1/ledger/transactions/${zeroIncome.id}`, {
          method: 'DELETE',
          headers,
        });
        const archivedZero = (await (
          await fetch(
            `/api/v1/ledger/source-wallets/${zeroHistoryWallet.id}/archive`,
            { method: 'POST', headers },
          )
        ).json()) as { archivedAt: string | null; deletedAt: string | null };
        expect(archivedZero.archivedAt).toBeTruthy();
        expect(archivedZero.deletedAt).toBeNull();

        // --- B4 + B7.2: Pair checks & manual-counterpart ceiling + 200/day manual quota ---
        const xe1 = await createXePayAccount(token, {
          institution: 'techcumbank',
          name: 'Pair Bank 1',
          openingBalanceVnd: 1_000_000,
        });
        const xe2 = await createXePayAccount(token, {
          institution: 'mdbank',
          name: 'Pair Bank 2',
          openingBalanceVnd: 1_000_000,
        });
        const link1 = (await (
          await fetch('/api/v1/xepay/links', {
            method: 'POST',
            headers,
            body: JSON.stringify({ accountId: xe1.id, name: 'Link Pair 1' }),
          })
        ).json()) as { id: string };
        const link2 = (await (
          await fetch('/api/v1/xepay/links', {
            method: 'POST',
            headers,
            body: JSON.stringify({ accountId: xe2.id, name: 'Link Pair 2' }),
          })
        ).json()) as { id: string };

        /** Sends a signed XePay webhook event to the mock server.
         * @param payload Movement object.
         * @returns Promise settling after HTTP 204.
         */
        async function pushMovement(
          payload: Record<string, unknown>,
        ): Promise<void> {
          const raw = JSON.stringify(payload);
          const sig = await signXePayPayload(server.webhookKey, raw);
          const res = await nativeFetch(
            `${server.baseUrl}/api/v1/xepay/webhook`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-XePay-Signature': sig,
              },
              body: raw,
            },
          );
          expect(res.status).toBe(204);
        }
        await pushMovement({
          id: 'evt-pair-out-1',
          accountId: xe1.id,
          amountVnd: 50_000,
          isExpense: true,
          balanceAfterVnd: 950_000,
          occurredAt: '2026-11-23T10:01:00+07:00',
          note: 'Ra 1',
        });
        await pushMovement({
          id: 'evt-pair-in-1',
          accountId: xe2.id,
          amountVnd: 50_000,
          isExpense: false,
          balanceAfterVnd: 1_050_000,
          occurredAt: '2026-11-23T10:01:05+07:00',
          note: 'Vào 1',
        });
        await pushMovement({
          id: 'evt-pair-classified-out',
          accountId: xe1.id,
          amountVnd: 20_000,
          isExpense: true,
          balanceAfterVnd: 930_000,
          occurredAt: '2026-11-23T10:02:00+07:00',
          note: 'Đã phân loại',
        });
        await pushMovement({
          id: 'evt-pair-in-2',
          accountId: xe2.id,
          amountVnd: 20_000,
          isExpense: false,
          balanceAfterVnd: 1_070_000,
          occurredAt: '2026-11-23T10:02:05+07:00',
          note: 'Vào 2',
        });

        const entriesNow = await fetchAllLedgerEntries(token);
        const outUnclassified = entriesNow.find(
          /** Matches evt-pair-out-1. @param e Entry. @returns Match flag. */ (
            e,
          ) => e.providerEventId === 'evt-pair-out-1',
        )!;
        const inUnclassified = entriesNow.find(
          /** Matches evt-pair-in-1. @param e Entry. @returns Match flag. */ (
            e,
          ) => e.providerEventId === 'evt-pair-in-1',
        )!;
        const outClassified = entriesNow.find(
          /** Matches evt-pair-classified-out. @param e Entry. @returns Match flag. */ (
            e,
          ) => e.providerEventId === 'evt-pair-classified-out',
        )!;
        const inForClassified = entriesNow.find(
          /** Matches evt-pair-in-2. @param e Entry. @returns Match flag. */ (
            e,
          ) => e.providerEventId === 'evt-pair-in-2',
        )!;

        // Classify outClassified -> pairing classified synced entry must fail (422)
        await fetch(
          `/api/v1/ledger/transactions/${outClassified.id}/classification`,
          {
            method: 'PUT',
            headers,
            body: JSON.stringify({ purposeWalletId: SEED_IDS.purposeFood }),
          },
        );
        const pairClassifiedRes = await fetch(
          '/api/v1/ledger/internal-transfers/pair',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              outgoingId: outClassified.id,
              incomingId: inForClassified.id,
            }),
          },
        );
        expect(pairClassifiedRes.status).toBe(422);

        // Pairing two manual transactions must fail (422)
        const manualOut = (await (
          await fetch('/api/v1/ledger/transactions', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              sourceWalletId: SEED_IDS.walletCash,
              purposeWalletId: SEED_IDS.purposeFood,
              isExpense: true,
              amountVnd: 15_000,
              occurredAt: '2026-11-23T09:12:00+07:00',
            }),
          })
        ).json()) as { id: string };
        const manualIn = (await (
          await fetch('/api/v1/ledger/transactions', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              sourceWalletId: SEED_IDS.walletBank,
              purposeWalletId: null,
              isExpense: false,
              amountVnd: 15_000,
              occurredAt: '2026-11-23T09:12:05+07:00',
            }),
          })
        ).json()) as { id: string };
        const pairManualRes = await fetch(
          '/api/v1/ledger/internal-transfers/pair',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              outgoingId: manualOut.id,
              incomingId: manualIn.id,
            }),
          },
        );
        expect(pairManualRes.status).toBe(422);

        // Manual counterpart hitting 10^15 ceiling must fail (422)
        const counterpartOverCeiling = await fetch(
          '/api/v1/ledger/internal-transfers/manual-counterpart',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              linkedEntryId: outUnclassified.id,
              manualWalletId: ceilingWallet.id,
            }),
          },
        );
        expect(counterpartOverCeiling.status).toBe(422);

        // Pairing 2 unclassified synced entries succeeds and is idempotent on retry
        const pairOk = await fetch('/api/v1/ledger/internal-transfers/pair', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            outgoingId: outUnclassified.id,
            incomingId: inUnclassified.id,
          }),
        });
        expect(pairOk.status).toBe(200);
        const { transferId } = (await pairOk.json()) as { transferId: string };
        const pairReplay = await fetch(
          '/api/v1/ledger/internal-transfers/pair',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              outgoingId: outUnclassified.id,
              incomingId: inUnclassified.id,
            }),
          },
        );
        expect(pairReplay.status).toBe(200);
        expect(
          ((await pairReplay.json()) as { transferId: string }).transferId,
        ).toBe(transferId);

        // 200/day manual quota blocks both manual transfers (2 legs) and manual-counterpart (1 leg)
        userBucket.dailyManualCounts.set('2026-11-23', 199);
        const transferQuotaFail = await fetch(
          '/api/v1/ledger/internal-transfers/manual',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              fromWalletId: SEED_IDS.walletBank,
              toWalletId: SEED_IDS.walletCash,
              amountVnd: 10_000,
              occurredAt: '2026-11-23T09:20:00+07:00',
            }),
          },
        );
        expect(transferQuotaFail.status).toBe(422);

        userBucket.dailyManualCounts.set('2026-11-23', 200);
        const counterpartQuotaFail = await fetch(
          '/api/v1/ledger/internal-transfers/manual-counterpart',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              linkedEntryId: inForClassified.id,
              manualWalletId: SEED_IDS.walletCash,
            }),
          },
        );
        expect(counterpartQuotaFail.status).toBe(422);

        // Archiving link1 blocks pairing any remaining entry from link1 (422)
        await fetch(`/api/v1/ledger/source-wallets/${link1.id}/archive`, {
          method: 'POST',
          headers,
        });
        await pushMovement({
          id: 'evt-archived-out',
          accountId: xe2.id,
          amountVnd: 20_000,
          isExpense: true,
          balanceAfterVnd: 1_050_000,
          occurredAt: '2026-11-23T10:03:00+07:00',
          note: 'Ra từ link2',
        });
        const archivedWalletRes = await fetch(
          `/api/v1/ledger/source-wallets/${link2.id}/archive`,
          { method: 'POST', headers },
        );
        expect(archivedWalletRes.status).toBe(200);
        const entriesAfterArch = await fetchAllLedgerEntries(token);
        const archivedOut = entriesAfterArch.find(
          /** Matches evt-archived-out. @param e Entry. @returns Match flag. */ (
            e,
          ) => e.providerEventId === 'evt-archived-out',
        )!;
        const pairArchivedRes = await fetch(
          '/api/v1/ledger/internal-transfers/pair',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              outgoingId: archivedOut.id,
              incomingId: inForClassified.id,
            }),
          },
        );
        expect(pairArchivedRes.status).toBe(422);

        // --- B4: POST /xepay/links enforces 20-source-wallet quota ---
        while (
          userBucket.sourceWallets.filter(
            /** Counts non-deleted source wallets. @param w Wallet record. @returns Keep flag. */ (
              w: Record<string, unknown>,
            ) => !w.deletedAt,
          ).length < 20
        ) {
          const created = await fetch('/api/v1/ledger/source-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: `Quota Wallet ${crypto.randomUUID().slice(0, 6)}`,
              openingBalanceVnd: 0,
              sourceType: 'cash',
            }),
          });
          expect(created.status).toBe(201);
        }
        const xeOverflow = await createXePayAccount(token, {
          institution: 'nono',
          name: 'Overflow XePay',
          openingBalanceVnd: 100_000,
        });
        const linkQuotaRes = await fetch('/api/v1/xepay/links', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            accountId: xeOverflow.id,
            name: 'Overflow Link',
          }),
        });
        expect(linkQuotaRes.status).toBe(422);
      },
    );

    it(
      'enforces B4/B7 planning parity: upcoming plan, idempotent/plan-checked periods, future allocation block, goal savings ceiling, archive rebalance and allocation:{periodId} key',
      /** Verifies B4 planning endpoints and B7.1 rebalance, B7.4 upcoming plan, B7.5 allocation deduplication key. @returns Promise settling after assertions. */ async () => {
        await mockControl('/__mock/reset', 'POST', {
          scenario: 'empty',
          now: '2026-11-23T10:00:00+07:00',
        });
        const gateway = createHttpWorkspaceGateway();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const token = login.snapshot.token;
        const headers = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        };
        const MAX_VND = 1_000_000_000_000_000;

        const walletA = (await (
          await fetch('/api/v1/ledger/source-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Ví A',
              openingBalanceVnd: 600_000,
              sourceType: 'cash',
            }),
          })
        ).json()) as { id: string };
        const walletB = (await (
          await fetch('/api/v1/ledger/source-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Ví B',
              openingBalanceVnd: 400_000,
              sourceType: 'bank',
            }),
          })
        ).json()) as { id: string };
        const food = (await (
          await fetch('/api/v1/ledger/purpose-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'Ăn uống' }),
          })
        ).json()) as { id: string };
        const goal = (await (
          await fetch('/api/v1/planning/goals', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'Mua xe', targetVnd: 5_000_000 }),
          })
        ).json()) as { id: string };

        // B4: Goal savings ceiling (> 10^15 rejected)
        const overGoalSavings = await fetch(
          `/api/v1/planning/goals/${goal.id}/savings`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              amountVnd: MAX_VND + 1,
            }),
          },
        );
        expect(overGoalSavings.status).toBe(422);

        // B7.4: Save active plan (effective today 2026-11-23), then save upcoming plan (effective 2026-12-01) -> active plan is NOT overwritten!
        const putActive = await fetch('/api/v1/planning/plan', {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            effectiveFrom: '2026-11-23',
            cadence: 'month',
            items: [
              {
                targetId: food.id,
                targetType: 'purpose',
                amount: 800_000,
                priority: 0,
                auto: true,
              },
              {
                targetId: goal.id,
                targetType: 'goal',
                amount: 500_000,
                priority: 1,
                auto: true,
              },
            ],
          }),
        });
        expect(putActive.status).toBe(200);

        const putUpcoming = await fetch('/api/v1/planning/plan', {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            effectiveFrom: '2026-12-01',
            cadence: 'month',
            items: [
              {
                targetId: food.id,
                targetType: 'purpose',
                amount: 100_000,
                priority: 0,
                auto: true,
              },
            ],
          }),
        });
        expect(putUpcoming.status).toBe(200);

        // B4: POST /periods with mismatched date range during effective plan fails (422)
        const mismatchedPeriod = await fetch('/api/v1/planning/periods', {
          method: 'POST',
          headers,
          body: JSON.stringify({ startOn: '2026-11-01', cycle: 'monthly' }),
        });
        expect(mismatchedPeriod.status).toBe(422);

        // Processing today uses the ACTIVE plan (800k food + 500k goal) and trims endOnExclusive at upcoming 2026-12-01!
        // Total assets = 1,000,000 -> food gets 800,000, goal gets 200,000 (shortfall 300,000 -> B7.5 allocation:{period.id})
        const processedRes = await fetch('/api/v1/planning/periods/process', {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
        expect(processedRes.status).toBe(200);
        const { period: currentPeriod } = (await processedRes.json()) as {
          period: { id: string; startOn: string; endOnExclusive: string };
        };
        expect(currentPeriod.startOn).toBe('2026-11-23');
        expect(currentPeriod.endOnExclusive).toBe('2026-12-01');

        // B7.5: Allocation shortfall notification uses deduplicationKey `allocation:${period.id}` and kind `allocation-shortfall`
        const notices = (await (
          await fetch('/api/v1/notifications?limit=200', { headers })
        ).json()) as {
          kind: string;
          targetId: string | null;
          conditionActive: boolean;
        }[];
        expect(
          notices.some(
            /** Checks allocation shortfall HTTP summary. @param n Notification. @returns Match flag. */ (
              n,
            ) =>
              n.kind === 'allocation-shortfall' &&
              n.targetId === currentPeriod.id &&
              n.conditionActive,
          ),
        ).toBe(true);
        interface MockNotificationBucket {
          notifications: {
            kind: string;
            deduplicationKey: string;
            conditionActive: boolean;
          }[];
        }
        const emptyBucket = (
          server.store as unknown as {
            bucket: (id: string) => MockNotificationBucket;
          }
        ).bucket(SEED_IDS.emptyUserId);
        expect(
          emptyBucket.notifications.some(
            /** Checks allocation shortfall deduplication key in store. @param n Internal notification. @returns Match flag. */ (
              n,
            ) =>
              n.kind === 'allocation-shortfall' &&
              n.deduplicationKey === `allocation:${currentPeriod.id}` &&
              n.conditionActive,
          ),
        ).toBe(true);

        // B4: POST /periods with exact same future range is idempotent; POST /periods/{id}/allocations rejects future period
        const futureCreate1 = await fetch('/api/v1/planning/periods', {
          method: 'POST',
          headers,
          body: JSON.stringify({ startOn: '2027-01-01', cycle: 'monthly' }),
        });
        expect(futureCreate1.status).toBe(201);
        const futurePeriod1 = (await futureCreate1.json()) as { id: string };
        const futureCreate2 = await fetch('/api/v1/planning/periods', {
          method: 'POST',
          headers,
          body: JSON.stringify({ startOn: '2027-01-01', cycle: 'monthly' }),
        });
        expect(futureCreate2.status).toBe(201);
        expect(((await futureCreate2.json()) as { id: string }).id).toBe(
          futurePeriod1.id,
        );

        const allocFuture = await fetch(
          `/api/v1/planning/periods/${futurePeriod1.id}/allocations`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              fromPurposeId: null,
              toPurposeId: food.id,
              amountVnd: 50_000,
            }),
          },
        );
        expect(allocFuture.status).toBe(422);

        // B7.1: Archiving funded walletB (400k) rebalances reservations (drops 200k from lower-priority goal and 200k from food -> 0 shortfall, no active funds-shortfall notice)
        const archiveFunded = await fetch(
          `/api/v1/ledger/source-wallets/${walletB.id}/archive`,
          { method: 'POST', headers },
        );
        expect(archiveFunded.status).toBe(200);
        const summaryAfterRebalance = (await (
          await fetch(`/api/v1/planning/periods/${currentPeriod.id}`, {
            headers,
          })
        ).json()) as {
          confirmedBalanceVnd: number;
          shortfallVnd: number;
          lines: { purposeId: string; remainingVnd: number }[];
        };
        expect(summaryAfterRebalance.confirmedBalanceVnd).toBe(600_000);
        expect(summaryAfterRebalance.shortfallVnd).toBe(0);
        expect(
          summaryAfterRebalance.lines.find(
            /** Matches food budget line. @param l Budget line. @returns Match flag. */ (
              l,
            ) => l.purposeId === food.id,
          )?.remainingVnd,
        ).toBe(600_000);
        const goalsAfterRebalance = (await (
          await fetch('/api/v1/planning/goals', { headers })
        ).json()) as { id: string; savedVnd: number }[];
        expect(goalsAfterRebalance[0]?.savedVnd).toBe(0);
        const noticesAfterRebalance = (await (
          await fetch('/api/v1/notifications?limit=200', { headers })
        ).json()) as { kind: string; conditionActive: boolean }[];
        expect(
          noticesAfterRebalance.some(
            /** Checks no active funds-shortfall notice remains after full rebalance. @param n Notification. @returns Match flag. */ (
              n,
            ) => n.kind === 'funds-shortfall' && n.conditionActive,
          ),
        ).toBe(false);

        // B7.4 cont.: Advance clock to 2026-12-01 -> upcoming plan activates with 100k food grant!
        await mockControl('/__mock/clock', 'POST', {
          now: '2026-12-01T10:00:00+07:00',
        });
        const decRes = await fetch('/api/v1/planning/periods/process', {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
        expect(decRes.status).toBe(200);
        const { period: decPeriod } = (await decRes.json()) as {
          period: { id: string; startOn: string };
        };
        expect(decPeriod.startOn).toBe('2026-12-01');
        const decSummary = (await (
          await fetch(`/api/v1/planning/periods/${decPeriod.id}`, { headers })
        ).json()) as {
          lines: { purposeId: string; allocatedVnd: number }[];
        };
        expect(
          decSummary.lines.find(
            /** Matches food line in December period. @param l Line. @returns Match flag. */ (
              l,
            ) => l.purposeId === food.id,
          )?.allocatedVnd,
        ).toBe(100_000);
        // Unused walletA reference sanity check
        expect(walletA.id).toBeTruthy();
      },
    );

    it(
      'ignores future-dated budgetPlan in rebalanceAfterArchive and restores XePay wallets cleanly when account exists',
      /** Verifies mock rebalanceAfterArchive matches .NET GetPlanAsync(owner, today) and XePay restore matches RestoreAndSyncAsync. @returns Promise settling after assertions. */ async () => {
        await mockControl('/__mock/reset', 'POST', {
          scenario: 'empty',
          now: '2026-11-23T10:00:00+07:00',
        });
        const gateway = createHttpWorkspaceGateway();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          await gateway.load(),
        );
        const token = login.snapshot.token;
        const headers = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        };

        const keepWallet = (await (
          await fetch('/api/v1/ledger/source-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Ví giữ lại',
              openingBalanceVnd: 500_000,
              sourceType: 'cash',
            }),
          })
        ).json()) as { id: string };
        const archiveWallet = (await (
          await fetch('/api/v1/ledger/source-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: 'Ví lưu trữ',
              openingBalanceVnd: 500_000,
              sourceType: 'bank',
            }),
          })
        ).json()) as { id: string };
        const purposeA = (await (
          await fetch('/api/v1/ledger/purpose-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'Mục đích A' }),
          })
        ).json()) as { id: string };
        const purposeB = (await (
          await fetch('/api/v1/ledger/purpose-wallets', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'Mục đích B' }),
          })
        ).json()) as { id: string };

        // Sort by ID so we can give the lexicographically LARGER ID higher priority in a future plan.
        const [smallerId, largerId] =
          purposeA.id.localeCompare(purposeB.id) < 0
            ? [purposeA.id, purposeB.id]
            : [purposeB.id, purposeA.id];

        const periodRes = await fetch('/api/v1/planning/periods', {
          method: 'POST',
          headers,
          body: JSON.stringify({ startOn: '2026-11-01', cycle: 'monthly' }),
        });
        expect(periodRes.status).toBe(201);
        const period = (await periodRes.json()) as { id: string };

        for (const targetPurposeId of [smallerId, largerId]) {
          const allocRes = await fetch(
            `/api/v1/planning/periods/${period.id}/allocations`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                requestId: crypto.randomUUID(),
                fromPurposeId: null,
                toPurposeId: targetPurposeId,
                amountVnd: 500_000,
              }),
            },
          );
          expect(allocRes.status).toBe(200);
        }

        // Place a future-dated plan (effective 2026-12-01 > today 2026-11-23) directly on user.budgetPlan (as seedStore does),
        // preferring largerId over smallerId.
        const emptyBucket = (
          server.store as unknown as {
            bucket: (id: string) => {
              budgetPlan: {
                effectiveFrom: string;
                cadence: string;
                items: {
                  targetId: string;
                  targetType: string;
                  amount: number;
                  priority: number;
                  auto: boolean;
                }[];
              } | null;
            };
          }
        ).bucket(SEED_IDS.emptyUserId);
        emptyBucket.budgetPlan = {
          effectiveFrom: '2026-12-01',
          cadence: 'month',
          items: [
            {
              targetId: largerId,
              targetType: 'purpose',
              amount: 500_000,
              priority: 0,
              auto: true,
            },
            {
              targetId: smallerId,
              targetType: 'purpose',
              amount: 500_000,
              priority: 1,
              auto: true,
            },
          ],
        };

        // Archiving archiveWallet (500k) leaves 500k total -> future plan is NOT effective today,
        // so rebalanceAfterArchive must ignore it and preserve smallerId (ID tie-break), releasing largerId.
        const archiveRes = await fetch(
          `/api/v1/ledger/source-wallets/${archiveWallet.id}/archive`,
          { method: 'POST', headers },
        );
        expect(archiveRes.status).toBe(200);

        const summary = (await (
          await fetch(`/api/v1/planning/periods/${period.id}`, { headers })
        ).json()) as { lines: { purposeId: string; remainingVnd: number }[] };
        expect(
          summary.lines.find(
            /** Finds budget line for smaller ID purpose. @param line Budget line. @returns Match flag. */ (
              line,
            ) => line.purposeId === smallerId,
          )?.remainingVnd,
        ).toBe(500_000);
        expect(
          summary.lines.find(
            /** Finds budget line for larger ID purpose. @param line Budget line. @returns Match flag. */ (
              line,
            ) => line.purposeId === largerId,
          )?.remainingVnd,
        ).toBe(0);

        // Restore XePay wallet: when account exists in store.xepayAccounts, updates balance and clears reconciliation immediately.
        const xeAccount = await createXePayAccount(token, {
          institution: 'techcumbank',
          name: 'TCB Restore Test',
          openingBalanceVnd: 1_200_000,
        });
        const linkedRes = await fetch('/api/v1/xepay/links', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            accountId: xeAccount.id,
            name: 'Ví XePay Khôi Phục',
          }),
        });
        expect(linkedRes.status).toBe(200);
        const linkedWallet = (await linkedRes.json()) as { id: string };

        expect(
          (
            await fetch(
              `/api/v1/ledger/source-wallets/${linkedWallet.id}/archive`,
              { method: 'POST', headers },
            )
          ).status,
        ).toBe(200);

        // Mutate external XePay balance while archived to confirm restore syncs the latest balance.
        const storedAccount = (
          server.store as unknown as {
            xepayAccounts: Map<string, { balanceVnd: number }>;
          }
        ).xepayAccounts.get(xeAccount.id);
        expect(storedAccount).toBeDefined();
        storedAccount!.balanceVnd = 1_450_000;

        const restoreXePayRes = await fetch(
          `/api/v1/ledger/source-wallets/${linkedWallet.id}/restore`,
          { method: 'POST', headers, body: JSON.stringify({}) },
        );
        expect(restoreXePayRes.status).toBe(200);
        const restoredXePay = (await restoreXePayRes.json()) as {
          balanceVnd: number;
          awaitingReconciliation: boolean;
          excludeBalanceUntil: string | null;
        };
        expect(restoredXePay).toMatchObject({
          balanceVnd: 1_450_000,
          awaitingReconciliation: false,
          excludeBalanceUntil: null,
        });

        // When the XePay account is missing from store.xepayAccounts, restore keeps reconciliation lock & excludeBalanceUntil.
        expect(
          (
            await fetch(
              `/api/v1/ledger/source-wallets/${linkedWallet.id}/archive`,
              { method: 'POST', headers },
            )
          ).status,
        ).toBe(200);
        (
          server.store as unknown as { xepayAccounts: Map<string, unknown> }
        ).xepayAccounts.delete(xeAccount.id);

        const restoreMissingXePayRes = await fetch(
          `/api/v1/ledger/source-wallets/${linkedWallet.id}/restore`,
          { method: 'POST', headers, body: JSON.stringify({}) },
        );
        expect(restoreMissingXePayRes.status).toBe(200);
        const restoredMissingXePay = (await restoreMissingXePayRes.json()) as {
          awaitingReconciliation: boolean;
          excludeBalanceUntil: string | null;
        };
        expect(restoredMissingXePay.awaitingReconciliation).toBe(true);
        expect(restoredMissingXePay.excludeBalanceUntil).toBeTruthy();
        expect(keepWallet.id).toBeTruthy();
      },
    );

    it(
      'Issue #161: editing recurring schedule firstDueOn never duplicates a confirmed or pending occurrence in the same cycle',
      /** Verifies Issue #161 against the Mock API over HTTP. @returns Promise resolved after assertions. */ async () => {
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();
        const login = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'empty@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        let snap = login.snapshot;
        const token = snap.token;
        const authHeaders = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        snap = await gateway.dispatchFinance(
          {
            type: 'createSource',
            id: crypto.randomUUID(),
            name: 'Tiền mặt 161',
            openingBalance: 1_000_000,
            sourceType: 'cash',
          },
          snap,
        );
        const cashSource = snap.ledger!.sources[0]!;
        snap = await gateway.dispatchFinance(
          {
            type: 'createPurpose',
            id: crypto.randomUUID(),
            name: 'Chi tiêu 161',
            kind: 'expense',
            color: '#d9691f',
          },
          snap,
        );
        const purpose = snap.ledger!.purposes[0]!;

        const confirmedScheduleId = crypto.randomUUID();
        snap = await gateway.dispatchRecurring(
          {
            type: 'saveSchedule',
            schedule: {
              id: confirmedScheduleId,
              name: 'Lịch đã xác nhận',
              kind: 'expense',
              amount: 100_000,
              sourceId: cashSource.id,
              targetType: 'purpose',
              targetId: purpose.id,
              startDate: '2026-11-23',
              nextDueDate: '2026-11-23',
              unit: 'month',
              interval: 1,
              status: 'active',
            },
          },
          snap,
        );
        const confirmedOcc = snap.ledger!.occurrences.find(
          /** Finds today occurrence for confirmed schedule. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.name === 'Lịch đã xác nhận' && o.dueDate === '2026-11-23',
        )!;
        const resolvedConfirmedScheduleId = confirmedOcc.scheduleId;
        snap = await gateway.dispatchRecurring(
          {
            type: 'recordOccurrence',
            occurrenceId: confirmedOcc.id,
            transaction: {
              type: 'recordExpense',
              operationId: crypto.randomUUID(),
              sourceId: cashSource.id,
              purposeId: purpose.id,
              amount: 100_000,
              date: '2026-11-23',
              note: 'Đã trả kỳ hiện tại',
            },
          },
          snap,
        );

        /** Updates schedule firstDueOn via PUT and returns pending occurrences + nextDueOn.
         * @param id Schedule ID.
         * @param name Schedule name.
         * @param firstDueOn New firstDueOn ISO date.
         * @returns Pending occurrences and updated nextDueOn.
         */
        async function editFirstDueOn(
          id: string,
          name: string,
          firstDueOn: string,
        ) {
          const putRes = await fetch(`/api/v1/recurring/schedules/${id}`, {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
              name,
              expectedAmountVnd: 100_000,
              isExpense: true,
              sourceWalletId: cashSource.id,
              purposeWalletId: purpose.id,
              frequency: 'monthly',
              interval: 1,
              firstDueOn,
            }),
          });
          expect(putRes.status).toBe(204);
          const occsRes = await fetch('/api/v1/recurring/occurrences', {
            headers: authHeaders,
          });
          const occs = (await occsRes.json()) as Array<{
            scheduleId: string;
            dueOn: string;
            transactionId: string | null;
            isSkipped: boolean;
          }>;
          const schedsRes = await fetch('/api/v1/recurring/schedules', {
            headers: authHeaders,
          });
          const scheds = (await schedsRes.json()) as Array<{
            id: string;
            nextDueOn: string;
          }>;
          return {
            pending: occs.filter(
              /** Filters pending occurrences for target schedule. @param o Occurrence. @returns Match flag. */ (
                o,
              ) =>
                o.scheduleId === id &&
                o.transactionId === null &&
                o.isSkipped === false,
            ),
            nextDueOn: scheds.find(
              /** Finds target schedule. @param s Schedule. @returns Match flag. */ (
                s,
              ) => s.id === id,
            )!.nextDueOn,
          };
        }

        const afterForward = await editFirstDueOn(
          resolvedConfirmedScheduleId,
          'Lịch đã xác nhận',
          '2026-11-24',
        );
        expect(afterForward.pending).toHaveLength(0);
        expect(afterForward.nextDueOn).toBe('2026-12-24');

        const afterBackward = await editFirstDueOn(
          resolvedConfirmedScheduleId,
          'Lịch đã xác nhận',
          '2026-11-22',
        );
        expect(afterBackward.pending).toHaveLength(0);
        expect(afterBackward.nextDueOn).toBe('2026-12-22');

        const pendingScheduleId = crypto.randomUUID();
        snap = await gateway.dispatchRecurring(
          {
            type: 'saveSchedule',
            schedule: {
              id: pendingScheduleId,
              name: 'Lịch đang chờ',
              kind: 'expense',
              amount: 100_000,
              sourceId: cashSource.id,
              targetType: 'purpose',
              targetId: purpose.id,
              startDate: '2026-11-23',
              nextDueDate: '2026-11-23',
              unit: 'month',
              interval: 1,
              status: 'active',
            },
          },
          snap,
        );
        const resolvedPendingScheduleId = snap.ledger!.occurrences.find(
          /** Finds today occurrence for pending schedule. @param o Occurrence. @returns Match flag. */ (
            o,
          ) => o.name === 'Lịch đang chờ' && o.dueDate === '2026-11-23',
        )!.scheduleId;

        await editFirstDueOn(
          resolvedPendingScheduleId,
          'Lịch đang chờ',
          '2026-11-24',
        );
        const afterConsecutive = await editFirstDueOn(
          resolvedPendingScheduleId,
          'Lịch đang chờ',
          '2026-11-25',
        );
        expect(afterConsecutive.pending).toHaveLength(1);
        expect(afterConsecutive.pending[0]!.dueOn).toBe('2026-11-23');
        expect(afterConsecutive.nextDueOn).toBe('2026-12-25');
      },
    );

    it(
      'completes Zalo Login OAuth v4 (+ PKCE) sign-in, sole-method unlink guard and link/unlink for existing email users',
      /** Verifies Zalo config, start, complete, link and unlink against the local mock HTTP server. @returns Settled promise. */ async () => {
        server.store.zaloEnabled = true;
        server.store.zaloCodes.set('zalo-code-new', {
          subject: 'zalo-sub-new-1',
          name: 'Thức Zalo',
        });
        server.store.zaloCodes.set('zalo-code-link', {
          subject: 'zalo-sub-link-2',
          name: 'Kim Hữu Zalo',
        });
        const redirectUri = 'https://staging.pumo.uk/zalo-callback.html';
        const gateway = createHttpWorkspaceGateway();
        const guest = await gateway.load();

        // Start & complete Zalo login for a brand-new user.
        const loginStartRes = await nativeFetch(
          `${server.baseUrl}/api/v1/identity/zalo/start`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ redirectUri, mode: 'login' }),
          },
        );
        expect(loginStartRes.status).toBe(200);
        const loginStart = (await loginStartRes.json()) as {
          state: string;
          codeVerifier: string;
        };
        const zaloLogin = await gateway.dispatchAccount(
          {
            type: 'account.zalo',
            code: 'zalo-code-new',
            state: loginStart.state,
            redirectUri,
            codeVerifier: loginStart.codeVerifier,
          },
          guest,
        );
        expect(zaloLogin.result.error).toBeUndefined();
        expect(zaloLogin.snapshot.account?.zalo).toBe(true);
        expect(zaloLogin.snapshot.account?.email).toMatch(
          /@zalo\.pumo\.invalid$/,
        );

        // Unlinking sole login method is rejected.
        const blockedUnlink = await gateway.dispatchAccount(
          { type: 'account.unlinkZalo' },
          zaloLogin.snapshot,
        );
        expect(blockedUnlink.result.error).toContain('Cần thiết lập mật khẩu');

        // Existing email user can link and unlink Zalo.
        const emailLogin = await gateway.dispatchAccount(
          {
            type: 'account.login',
            email: 'kimhuu@example.com',
            password: 'PumoDemo!2026',
            portal: 'user',
          },
          guest,
        );
        const linkStartRes = await nativeFetch(
          `${server.baseUrl}/api/v1/identity/zalo/start`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${emailLogin.snapshot.token}`,
            },
            body: JSON.stringify({ redirectUri, mode: 'link' }),
          },
        );
        expect(linkStartRes.status).toBe(200);
        const linkStart = (await linkStartRes.json()) as {
          state: string;
          codeVerifier: string;
        };
        const linked = await gateway.dispatchAccount(
          {
            type: 'account.linkZalo',
            code: 'zalo-code-link',
            state: linkStart.state,
            redirectUri,
            codeVerifier: linkStart.codeVerifier,
          },
          emailLogin.snapshot,
        );
        expect(linked.result.error).toBeUndefined();
        expect(linked.snapshot.account?.zalo).toBe(true);

        const unlinked = await gateway.dispatchAccount(
          { type: 'account.unlinkZalo' },
          linked.snapshot,
        );
        expect(unlinked.result.error).toBeUndefined();
        expect(unlinked.snapshot.account?.zalo).toBe(false);
      },
    );
  },
);
