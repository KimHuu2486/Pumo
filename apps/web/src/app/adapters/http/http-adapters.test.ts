/** Purpose: Verify HTTP error normalization and bounded-context adapter payloads against the frontend-backend contract. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  api,
  ApiError,
  isLoginEndpoint,
  PostWriteRefreshError,
} from '../../data/api-client';
import { createEmptyLedger, type LocalAccount } from '../../models/index';
import { createHttpWorkspaceGateway } from './http-workspace-gateway';
import {
  confirmOtpChallenge,
  mapApiProfile,
  requestOtpChallenge,
} from './identity-api';
import {
  createXePayAccount,
  fetchXePayAccounts,
  sendLedgerCommand,
} from './ledger-api';
import {
  fetchNotificationPreferences,
  updateNotificationPreference,
} from './notifications-api';
import { sendPlanningCommand } from './planning-api';
import {
  cancelPumiDraft,
  comparePumiAssistant,
  confirmPumiDraft,
  fetchPumiDailyUsage,
  fetchPumiDraft,
  queryPumiAssistant,
  recognizePumiTextDraft,
  recognizeReceipt,
} from './pumi-api';
import { sendRecurringCommand } from './recurring-api';

const TEST_ACCOUNT: LocalAccount = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'kimhuu@example.com',
  name: 'Kim Hữu',
  role: 'user',
  status: 'active',
  password: null,
  google: false,
  sessionGeneration: 0,
  currency: 'VND',
  locale: 'vi',
};

interface RecordedRequest {
  url: string;
  method: string;
  body: unknown;
}

/** Stubs global fetch with scripted responses and captures outgoing HTTP requests.
 * @param responder Callback returning a Response for each request.
 * @returns Captured outgoing requests in order.
 */
function mockFetch(
  responder: (url: string, init?: RequestInit) => Response,
): RecordedRequest[] {
  const calls: RecordedRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      /** Captures one fetch invocation and returns the scripted response. @param input Target URL. @param init Request options. @returns Promise resolving to a Response. */ async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        const url = String(input);
        calls.push({
          url,
          method: init?.method ?? 'GET',
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        });
        return responder(url, init);
      },
    ),
  );
  return calls;
}

describe(
  'HTTP adapters and api-client error handling',
  /** Groups contract tests for API client and module adapters. @returns No value. */ () => {
    afterEach(
      /** Restores mocked globals after each test. @returns No value. */ () => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
      },
    );

    it(
      'extracts validation errors and formats HTTP 501 responses clearly',
      /** Verifies 422 ProblemDetails.errors fallback and 501 messages. @returns Promise that settles when assertions finish. */ async () => {
        mockFetch(
          /** Returns scripted problem responses by path. @param url Request path. @returns Mock HTTP response. */ (
            url,
          ) => {
            if (url === '/api/v1/validation') {
              return new Response(
                JSON.stringify({
                  title: 'One or more validation errors occurred.',
                  errors: { email: ['Email không đúng định dạng.'] },
                }),
                {
                  status: 422,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            }
            if (url === '/api/v1/todo-en') {
              return new Response(
                JSON.stringify({
                  detail: 'The method or operation is not implemented.',
                }),
                {
                  status: 501,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            }
            return new Response(
              JSON.stringify({ detail: 'Chức năng đang khóa tạm thời.' }),
              { status: 501, headers: { 'Content-Type': 'application/json' } },
            );
          },
        );

        await expect(api('/api/v1/validation')).rejects.toMatchObject({
          status: 422,
          message: 'Email không đúng định dạng.',
        });
        await expect(api('/api/v1/todo-en')).rejects.toThrow(ApiError);
        await expect(api('/api/v1/todo-en')).rejects.toMatchObject({
          status: 501,
          message: 'Chức năng này đang chờ máy chủ triển khai (HTTP 501).',
        });
        await expect(api('/api/v1/todo-vi')).rejects.toMatchObject({
          status: 501,
          message: 'Chức năng đang khóa tạm thời.',
        });
      },
    );

    it(
      'sends clean OTP payloads without extra fields for registration and password reset',
      /** Verifies identity-api OTP request and confirmation contracts. @returns Promise that settles when assertions finish. */ async () => {
        const calls = mockFetch(
          /** Returns an empty OTP response. @returns Mock HTTP response. */ () =>
            new Response(null, { status: 204 }),
        );

        await expect(
          requestOtpChallenge('a@example.com', 'Secret!2026'),
        ).resolves.toBeUndefined();
        await expect(
          requestOtpChallenge('a@example.com'),
        ).resolves.toBeUndefined();
        await confirmOtpChallenge('a@example.com', '123456');
        await confirmOtpChallenge('a@example.com', '123456', 'Next!2026');

        expect(calls[0]).toEqual({
          url: '/api/v1/identity/registration/request',
          method: 'POST',
          body: { email: 'a@example.com', password: 'Secret!2026', name: 'a' },
        });
        expect(calls[1]).toEqual({
          url: '/api/v1/identity/password/reset/request',
          method: 'POST',
          body: { email: 'a@example.com' },
        });
        expect(calls[2]).toEqual({
          url: '/api/v1/identity/registration/confirm',
          method: 'POST',
          body: { email: 'a@example.com', code: '123456' },
        });
        expect(calls[3]).toEqual({
          url: '/api/v1/identity/password/reset/confirm',
          method: 'POST',
          body: {
            email: 'a@example.com',
            code: '123456',
            newPassword: 'Next!2026',
          },
        });
      },
    );

    it(
      'creates unprocessed budget periods using the configured cadence cycle before allocating',
      /** Verifies planning-api maps budgetPlan.cadence week/month to weekly/monthly. @returns Promise that settles when assertions finish. */ async () => {
        const calls = mockFetch(
          /** Returns created period or allocation acknowledgement. @param url Request path. @returns Mock HTTP response. */ (
            url,
          ) =>
            new Response(
              JSON.stringify(
                url.endsWith('/periods')
                  ? {
                      id: 'period-created',
                      startOn: '2026-11-09',
                      endOnExclusive: '2026-11-16',
                    }
                  : {},
              ),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
        );
        const ledger = createEmptyLedger(
          TEST_ACCOUNT,
          '2026-11-11T10:00:00+07:00',
        );
        ledger.period = {
          id: 'draft-week',
          start: '2026-11-09',
          end: '2026-11-15',
          processed: false,
          closed: false,
        };
        ledger.periods = [ledger.period];
        ledger.budgetPlan = {
          cadence: 'week',
          effectiveFrom: '2026-11-09',
          items: [],
        };

        const handled = await sendPlanningCommand('jwt', ledger, {
          type: 'allocateBudget',
          operationId: 'op-1',
          purposeId: 'pur-food',
          amount: 300_000,
        });

        expect(handled).toBe(true);
        expect(calls[0]).toEqual({
          url: '/api/v1/planning/periods',
          method: 'POST',
          body: { startOn: '2026-11-09', cycle: 'weekly' },
        });
        expect(calls[1]).toEqual({
          url: '/api/v1/planning/periods/period-created/allocations',
          method: 'POST',
          body: {
            requestId: 'op-1',
            amountVnd: 300_000,
            fromPurposeId: null,
            toPurposeId: 'pur-food',
          },
        });
        // R2-WEB-09 (#136): reuse a saved manual period even without automatic grants.
        ledger.period = {
          ...ledger.period,
          id: 'period-manual',
          persisted: true,
        };
        ledger.periods = [ledger.period];
        calls.length = 0;
        await sendPlanningCommand('jwt', ledger, {
          type: 'allocateBudget',
          operationId: 'op-2',
          purposeId: 'pur-food',
          amount: 100_000,
        });
        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe(
          '/api/v1/planning/periods/period-manual/allocations',
        );
      },
    );

    it(
      'rejects unsupported purpose archiving in ledger-api while routing source archiving',
      /** Verifies ledger-api only archives source wallets per contract. @returns Promise that settles when assertions finish. */ async () => {
        const calls = mockFetch(
          /** Returns 200 OK for valid source archive requests. @returns Mock HTTP response. */ () =>
            new Response(JSON.stringify({}), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
        );
        const ledger = createEmptyLedger(
          TEST_ACCOUNT,
          '2026-11-11T10:00:00+07:00',
        );
        ledger.sources = [
          {
            id: 'src-1',
            name: 'Tiền mặt',
            kind: 'manual',
            mode: 'manual',
            openingBalance: 0,
            active: true,
            status: 'active',
            sourceType: 'cash',
            color: '#00583b',
            icon: 'cash',
            syncBatchIds: [],
          },
        ];
        ledger.purposes = [
          {
            id: 'pur-1',
            name: 'Ăn uống',
            kind: 'expense',
            active: true,
            status: 'active',
            color: '#00583b',
            icon: 'food',
          },
        ];

        const archivedPurpose = await sendLedgerCommand('jwt', ledger, {
          type: 'archiveWallet',
          walletId: 'pur-1',
        });
        const archivedSource = await sendLedgerCommand('jwt', ledger, {
          type: 'archiveWallet',
          walletId: 'src-1',
        });

        expect(archivedPurpose).toBe(false);
        expect(archivedSource).toBe(true);
        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe(
          '/api/v1/ledger/source-wallets/src-1/archive',
        );
      },
    );

    it(
      'calls Pumi endpoints with documented payloads for text recognition, confirmation and cancel',
      /** Verifies pumi-api contract calls. @returns Promise that settles when assertions finish. */ async () => {
        const calls = mockFetch(
          /** Returns scripted Pumi DTOs by path. @param url Request path. @returns Mock HTTP response. */ (
            url,
          ) => {
            if (url.endsWith('/usage/today')) {
              return new Response('3', {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            if (url.endsWith('/cancel')) {
              return new Response(null, { status: 204 });
            }
            return new Response(
              JSON.stringify({
                id: 'draft-1',
                amountVnd: null,
                isExpense: true,
                cancelled: false,
                transactionId: null,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          },
        );

        expect(await fetchPumiDailyUsage('jwt')).toBe(3);
        const partial = await recognizePumiTextDraft('jwt', 'req-1', 'ăn trưa');
        expect(partial.id).toBe('draft-1');
        await confirmPumiDraft('jwt', 'draft-1', {
          sourceWalletId: 'src-1',
          purposeWalletId: 'pur-1',
          goalId: null,
          isExpense: true,
          amountVnd: 50_000,
          occurredAt: '2026-11-11T12:00:00+07:00',
          note: 'ăn trưa',
        });
        await cancelPumiDraft('jwt', 'draft-1');

        expect(
          calls.map(
            /** Formats method and URL for assertion. @param call Recorded HTTP call. @returns Formatted pair. */ (
              call,
            ) => `${call.method} ${call.url}`,
          ),
        ).toEqual([
          'GET /api/v1/pumi/usage/today',
          'POST /api/v1/pumi/drafts/text',
          'PUT /api/v1/pumi/drafts/draft-1/confirmation',
          'POST /api/v1/pumi/drafts/draft-1/cancel',
        ]);
      },
    );

    it(
      'normalizes 403 Forbidden fallback, empty 200 bodies, XePay accounts, Pumi draft fetch and notification preferences',
      /** Verifies 403 fallback, empty 200 parsing and remaining module adapter endpoints. @returns Promise that settles when assertions finish. */ async () => {
        const calls = mockFetch(
          /** Returns scripted responses by path. @param url Request URL. @param init Fetch options. @returns Mock HTTP response. */ (
            url,
            init,
          ) => {
            if (url === '/api/v1/forbidden') {
              return new Response('', { status: 403 });
            }
            if (url === '/api/v1/empty-ok') {
              return new Response('', { status: 200 });
            }
            if (url === '/api/v1/xepay/accounts' && init?.method === 'POST') {
              return new Response(
                JSON.stringify({
                  id: 'techcumbank-u1-1234',
                  name: 'Techcumbank Mẫu',
                  balanceVnd: 0,
                }),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            }
            if (url === '/api/v1/xepay/accounts') {
              return new Response(
                JSON.stringify([
                  { id: 'techcumbank-001', name: 'TCB', balanceVnd: 2_500_000 },
                ]),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            }
            if (url === '/api/v1/pumi/drafts/draft-42') {
              return new Response(
                JSON.stringify({
                  id: 'draft-42',
                  amountVnd: 45_000,
                  isExpense: true,
                  cancelled: false,
                  transactionId: null,
                }),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            }
            if (url === '/api/v1/notifications/preferences') {
              return new Response(
                JSON.stringify([{ kind: 'due', emailEnabled: false }]),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            }
            return new Response(null, { status: 204 });
          },
        );

        await expect(api('/api/v1/forbidden', 'jwt')).rejects.toMatchObject({
          status: 403,
          message: 'Bạn không có quyền thực hiện thao tác này.',
        });
        expect(await api('/api/v1/empty-ok', 'jwt')).toBeUndefined();
        expect(await fetchXePayAccounts('jwt')).toHaveLength(1);
        const created = await createXePayAccount('jwt', {
          institution: 'techcumbank',
          name: 'Techcumbank Mẫu',
          openingBalanceVnd: 0,
        });
        expect(created.id).toBe('techcumbank-u1-1234');
        expect((await fetchPumiDraft('jwt', 'draft-42')).amountVnd).toBe(
          45_000,
        );
        expect(await fetchNotificationPreferences('jwt')).toEqual([
          { kind: 'due', emailEnabled: false },
        ]);
        await updateNotificationPreference('jwt', 'due', true);

        expect(calls.at(-1)).toEqual({
          url: '/api/v1/notifications/preferences/due',
          method: 'PUT',
          body: { emailEnabled: true },
        });
      },
    );

    it(
      'surfaces PostWriteRefreshError when schedule save succeeds but occurrence generation fails',
      /** Verifies partial-success handling in recurring-api saveSchedule. @returns Promise that settles when assertions finish. */ async () => {
        mockFetch(
          /** Returns 201 for schedule creation and 500 for occurrence generation. @param url Request URL. @returns Mock HTTP response. */ (
            url,
          ) => {
            if (url.endsWith('/schedules')) {
              return new Response(JSON.stringify({ id: 'sched-1' }), {
                status: 201,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return new Response(
              JSON.stringify({ error: 'Internal server error' }),
              {
                status: 500,
                headers: { 'Content-Type': 'application/json' },
              },
            );
          },
        );
        const ledger = createEmptyLedger(
          TEST_ACCOUNT,
          '2026-11-11T10:00:00+07:00',
        );

        await expect(
          sendRecurringCommand('jwt', ledger, {
            type: 'saveSchedule',
            schedule: {
              id: 'sched-new',
              name: 'Tiền điện',
              kind: 'expense',
              amount: 400_000,
              sourceId: '',
              targetType: 'none',
              startDate: '2026-11-11',
              nextDueDate: '2026-11-11',
              unit: 'month',
              interval: 1,
              status: 'active',
            },
          }),
        ).rejects.toMatchObject({
          recoveryAction: 'generate-occurrences',
        });
        expect(
          new PostWriteRefreshError('msg', undefined, 'generate-occurrences')
            .recoveryAction,
        ).toBe('generate-occurrences');
      },
    );

    it(
      'calls occurrences/generate only on POST createSchedule and skips it on PUT updateSchedule',
      /** Verifies AC-05 2-step generation on POST while avoiding redundant generate calls on PUT schedule updates. @returns Promise settling after assertions. */ async () => {
        const calls = mockFetch(
          /** Returns 201 for POST schedules and 204 for PUT/generate. @param url Request URL. @param init Request options. @returns Mock HTTP response. */ (
            url,
            init,
          ) => {
            if (url.endsWith('/schedules') && init?.method === 'POST') {
              return new Response(JSON.stringify({ id: 'sched-created' }), {
                status: 201,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return new Response(null, { status: 204 });
          },
        );
        const ledger = createEmptyLedger(
          TEST_ACCOUNT,
          '2026-11-11T10:00:00+07:00',
        );
        const newSchedule = {
          id: 'sched-existing',
          name: 'Tiền mạng',
          kind: 'expense' as const,
          amount: 220_000,
          sourceId: '',
          targetType: 'none' as const,
          startDate: '2026-11-11',
          nextDueDate: '2026-11-11',
          unit: 'month' as const,
          interval: 1,
          status: 'active' as const,
        };

        await sendRecurringCommand('jwt', ledger, {
          type: 'saveSchedule',
          schedule: newSchedule,
        });
        expect(
          calls.map(
            /** Formats recorded HTTP call for assertion. @param c Recorded call entry. @returns Method and URL string. */ (
              c,
            ) => `${c.method} ${c.url}`,
          ),
        ).toEqual([
          'POST /api/v1/recurring/schedules',
          'POST /api/v1/recurring/occurrences/generate',
        ]);

        calls.length = 0;
        await sendRecurringCommand(
          'jwt',
          { ...ledger, schedules: [newSchedule] },
          {
            type: 'saveSchedule',
            schedule: { ...newSchedule, amount: 250_000 },
          },
        );
        expect(
          calls.map(
            /** Formats recorded HTTP call for assertion. @param c Recorded call entry. @returns Method and URL string. */ (
              c,
            ) => `${c.method} ${c.url}`,
          ),
        ).toEqual(['PUT /api/v1/recurring/schedules/sched-existing']);
      },
    );

    it(
      'calls Pumi assistant query, comparison and receipt upload endpoints with multipart/json payloads',
      /** Verifies U501-U506 assistant & receipt HTTP adapter calls. @returns Promise that settles when assertions finish. */ async () => {
        const calls = mockFetch(
          /** Returns scripted Pumi assistant & receipt DTOs by path. @param url Request URL. @returns Mock HTTP response. */ (
            url,
          ) => {
            if (url.endsWith('/assistant/query')) {
              return new Response(
                JSON.stringify({
                  kind: 'answer',
                  message: 'Ví Tiền mặt còn 500.000 ₫',
                  usageToday: 4,
                  answer: {
                    scopeLabel: 'Tiền mặt',
                    asOf: '2026-11-23T10:00:00+07:00',
                    hasUnknownData: false,
                    unclassifiedExpenseVnd: 0,
                    goalExpenseVnd: 0,
                    wallets: [],
                  },
                }),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            }
            if (url.endsWith('/assistant/compare')) {
              return new Response(
                JSON.stringify({
                  kind: 'compare',
                  message: 'Kỳ gốc bằng 0 nên chỉ nêu chênh lệch bằng tiền.',
                  usageToday: 5,
                  compare: {
                    firstFrom: '2026-11-01',
                    firstTo: '2026-11-05',
                    secondFrom: '2026-11-06',
                    secondTo: '2026-11-10',
                    scopeLabel: 'Tất cả ví',
                    firstExpenseVnd: 0,
                    secondExpenseVnd: 150_000,
                    differenceVnd: 150_000,
                    changePercent: null,
                    baseIsZero: true,
                    unclassifiedExpenseVnd: 0,
                    goalExpenseVnd: 0,
                    hasIncompleteData: false,
                    contributions: [],
                  },
                }),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            }
            return new Response(
              JSON.stringify({
                id: 'draft-rcpt-1',
                amountVnd: 85_000,
                isExpense: true,
                receiptDate: '2026-11-23',
                merchant: 'Quán Cơm',
                expiresAt: '2026-11-24T10:00:00+07:00',
                cancelled: false,
                transactionId: null,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          },
        );

        const answer = await queryPumiAssistant(
          'jwt',
          'req-q1',
          'Ví Tiền mặt còn bao nhiêu?',
        );
        expect(answer.kind).toBe('answer');
        expect(answer.usageToday).toBe(4);

        const compare = await comparePumiAssistant('jwt', 'req-c1', {
          firstFrom: '2026-11-01',
          firstTo: '2026-11-05',
          secondFrom: '2026-11-06',
          secondTo: '2026-11-10',
        });
        expect(compare.kind).toBe('compare');
        expect(compare.compare?.baseIsZero).toBe(true);

        vi.stubGlobal(
          'FileReader',
          class {
            result: string | null = 'data:image/png;base64,iVBORw0=';
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            /** Emulates FileReader.readAsDataURL for Node Vitest tests. @returns No value. */
            readAsDataURL(): void {
              queueMicrotask(
                /** Invokes onload callback asynchronously. @returns No value. */ () => {
                  this.onload?.();
                },
              );
            }
          },
        );

        const receipt = await recognizeReceipt(
          'jwt',
          'req-r1',
          new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
        );
        expect(receipt.id).toBe('draft-rcpt-1');
        expect(receipt.merchant).toBe('Quán Cơm');

        expect(calls[0]).toMatchObject({
          url: '/api/v1/pumi/assistant/query',
          method: 'POST',
          body: { requestId: 'req-q1', text: 'Ví Tiền mặt còn bao nhiêu?' },
        });
        expect(calls[1]).toMatchObject({
          url: '/api/v1/pumi/assistant/compare',
          method: 'POST',
        });
        expect(calls[2]).toMatchObject({
          url: '/api/v1/pumi/drafts/receipt',
          method: 'POST',
        });
      },
    );

    it(
      'maps optional avatarUpdatedAt on ApiProfileDto with null fallback',
      /** Verifies mapApiProfile preserves avatarUpdatedAt when present and defaults to null when omitted. @returns Nothing. */ () => {
        const withStamp = mapApiProfile({
          id: 'acc-1',
          email: 'user@example.com',
          name: 'User',
          role: 'User',
          locked: false,
          avatarUpdatedAt: '2026-11-29T10:00:00Z',
        });
        expect(withStamp.avatarUpdatedAt).toBe('2026-11-29T10:00:00Z');

        const withoutStamp = mapApiProfile({
          id: 'acc-1',
          email: 'user@example.com',
          name: 'User',
          role: 'User',
          locked: false,
        });
        expect(withoutStamp.avatarUpdatedAt).toBeNull();
      },
    );

    it(
      'binds registration to the device and only persists sign-in responses',
      /** Verifies X-Pumo-Device request attachment and response persistence across prefixed sign-in endpoints. @returns Promise settling after header assertions pass. */ async () => {
        const storage = new Map<string, string>();
        vi.stubGlobal('localStorage', {
          getItem:
            /** Reads one storage key. @param key Storage key. @returns Stored value or null. */ (
              key: string,
            ) => storage.get(key) ?? null,
          setItem:
            /** Writes one storage key. @param key Storage key. @param value Value to save. @returns Nothing. */ (
              key: string,
              value: string,
            ) => {
              storage.set(key, value);
            },
          removeItem:
            /** Removes one storage key. @param key Storage key. @returns Nothing. */ (
              key: string,
            ) => {
              storage.delete(key);
            },
        });

        expect(isLoginEndpoint('/api/v1/identity/login')).toBe(true);
        expect(isLoginEndpoint('/api/v1/identity/google')).toBe(true);
        expect(isLoginEndpoint('/api/v1/identity/zalo/complete')).toBe(true);
        expect(isLoginEndpoint('/api/v1/identity/telegram/complete')).toBe(
          true,
        );
        expect(isLoginEndpoint('/identity/login')).toBe(true);
        expect(isLoginEndpoint('/api/v1/identity/profile')).toBe(false);

        const serverDeviceId = '11111111222243338444555555555555';
        const capturedHeaders: Array<Record<string, string>> = [];
        mockFetch(
          /** Records outgoing request headers and returns a server-confirmed X-Pumo-Device on login. @param url Request URL. @param init Fetch options. @returns Mock HTTP response. */ (
            url,
            init,
          ) => {
            capturedHeaders.push(
              (init?.headers ?? {}) as Record<string, string>,
            );
            if (url === '/api/v1/identity/login') {
              return new Response(
                JSON.stringify({
                  accessToken: 'jwt-1',
                  expiresAt: '2026-12-31T00:00:00Z',
                }),
                {
                  status: 200,
                  headers: {
                    'Content-Type': 'application/json',
                    'X-Pumo-Device': serverDeviceId,
                  },
                },
              );
            }
            return new Response(JSON.stringify({ ok: true }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          },
        );

        await api('/api/v1/identity/login', '', 'POST', {
          email: 'a@example.com',
          password: 'Secret!2026',
        });
        expect(capturedHeaders[0]?.['X-Pumo-Device']).toMatch(
          /^[0-9a-f]{32}$/i,
        );
        expect(storage.get('pumo.device.id')).toBe(serverDeviceId);

        await api('/api/v1/identity/google', '', 'POST', {
          credential: 'google-token',
        });
        expect(capturedHeaders[1]?.['X-Pumo-Device']).toBe(serverDeviceId);

        await api('/api/v1/identity/profile', 'jwt-1', 'GET');
        expect(capturedHeaders[2]?.['X-Pumo-Device']).toBeUndefined();

        await api('/api/v1/identity/registration/request', '', 'POST');
        await api('/api/v1/identity/registration/confirm', '', 'POST');
        await api('/api/v1/identity/password/reset/request', '', 'POST');
        expect(capturedHeaders[3]?.['X-Pumo-Device']).toBe(serverDeviceId);
        expect(capturedHeaders[4]?.['X-Pumo-Device']).toBe(serverDeviceId);
        expect(capturedHeaders[5]?.['X-Pumo-Device']).toBeUndefined();
        expect(storage.get('pumo.device.id')).toBe(serverDeviceId);
      },
    );

    // BUG-07 (#118), TC-053: preserve the owner-confirmed balance across both HTTP contracts.
    it(
      'sends confirmedBalanceVnd via query string for SePay sync and body for updateSource only when provided',
      /** Verifies SePay sync query contract and updateSource confirmedBalanceVnd payload alignment with .NET 10. @returns Promise settling after contract assertions pass. */ async () => {
        const state = createEmptyLedger(TEST_ACCOUNT);
        state.sources.push(
          {
            id: 'wallet-sepay-1',
            name: 'Vietcombank',
            openingBalance: 0,
            active: true,
            kind: 'manual',
            status: 'active',
            sourceType: 'bank',
            mode: 'linked',
            provider: 'sepay',
            color: '#00583b',
            icon: 'bank',
            linkedAccountId: 'sepay-acc-1',
            linkedBalance: 1_000_000,
            syncBatchIds: [],
            awaitingReconciliation: true,
          },
          {
            id: 'wallet-xepay-1',
            name: 'XePay Bank',
            openingBalance: 0,
            active: true,
            kind: 'manual',
            status: 'active',
            sourceType: 'bank',
            mode: 'linked',
            provider: 'xepay',
            color: '#00583b',
            icon: 'bank',
            linkedAccountId: 'xepay-acc-1',
            linkedBalance: 500_000,
            syncBatchIds: [],
          },
        );
        const calls = mockFetch(
          /** Returns an empty 200 JSON response. @returns Mock HTTP response. */ () =>
            new Response(JSON.stringify({}), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
        );

        await sendLedgerCommand('jwt', state, {
          type: 'receiveSyncBatch',
          sourceId: 'wallet-sepay-1',
          batchId: '',
          version: 0,
          balance: 1_000_000,
          transactions: [],
          confirmedBalanceVnd: 1_500_000,
        });
        await sendLedgerCommand('jwt', state, {
          type: 'receiveSyncBatch',
          sourceId: 'wallet-sepay-1',
          batchId: '',
          version: 0,
          balance: 1_000_000,
          transactions: [],
        });
        await sendLedgerCommand('jwt', state, {
          type: 'receiveSyncBatch',
          sourceId: 'wallet-xepay-1',
          batchId: '',
          version: 0,
          balance: 500_000,
          transactions: [],
          confirmedBalanceVnd: 600_000,
        });
        await sendLedgerCommand('jwt', state, {
          type: 'updateSource',
          sourceId: 'wallet-sepay-1',
          name: 'Vietcombank',
          confirmedBalanceVnd: 1_500_000,
        });

        expect(calls[0]).toEqual({
          url: '/api/v1/sepay/links/wallet-sepay-1/sync?confirmedBalanceVnd=1500000',
          method: 'POST',
          body: undefined,
        });
        expect(calls[1]).toEqual({
          url: '/api/v1/sepay/links/wallet-sepay-1/sync',
          method: 'POST',
          body: undefined,
        });
        expect(calls[2]).toEqual({
          url: '/api/v1/xepay/links/wallet-xepay-1/sync',
          method: 'POST',
          body: undefined,
        });
        expect(calls[3]).toEqual({
          url: '/api/v1/ledger/source-wallets/wallet-sepay-1',
          method: 'PUT',
          body: {
            name: 'Vietcombank',
            confirmedBalanceVnd: 1_500_000,
          },
        });
      },
    );

    it(
      'refreshes only notifications after markNotificationRead and markAllNotificationsRead',
      /** Verifies markNotificationRead and markAllNotificationsRead refresh only notifications. @returns Promise settling after assertions. */ async () => {
        const calls = mockFetch(
          /** Routes notification read and list endpoints while failing if full-ledger endpoints are requested. @param url Target request URL. @returns Mock HTTP response. */ (
            url,
          ) => {
            if (url === '/api/v1/notifications/read') {
              return new Response(null, { status: 204 });
            }
            if (
              url === '/api/v1/notifications' ||
              url.startsWith('/api/v1/notifications?')
            ) {
              return new Response(
                JSON.stringify([
                  {
                    id: 'n-1',
                    kind: 'due',
                    title: 'Đến hạn',
                    message: 'Kỳ hôm nay',
                    targetType: 'occurrence',
                    targetId: null,
                    conditionActive: true,
                    createdAt: '2026-11-24T03:00:00Z',
                    readAt: '2026-11-24T04:00:00Z',
                  },
                ]),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              );
            }
            return new Response('Unexpected endpoint', { status: 500 });
          },
        );

        const gateway = createHttpWorkspaceGateway();
        const initialSnapshot = {
          status: 'ready' as const,
          mode: 'api' as const,
          token: 'jwt',
          account: TEST_ACCOUNT,
          ledger: createEmptyLedger(TEST_ACCOUNT),
          state: null,
          migrationRaw: null,
        };

        const afterSingle = await gateway.dispatchRecurring(
          { type: 'markNotificationRead', notificationId: 'n-1' },
          initialSnapshot,
        );
        const afterAll = await gateway.dispatchRecurring(
          { type: 'markAllNotificationsRead' },
          afterSingle,
        );

        expect(
          calls.map(
            /** Formats recorded method and pathname pairs. @param c Recorded request. @returns Method and path string. */ (
              c,
            ) => `${c.method} ${c.url.split('?')[0]}`,
          ),
        ).toEqual([
          'PUT /api/v1/notifications/read',
          'GET /api/v1/notifications',
          'PUT /api/v1/notifications/read',
          'GET /api/v1/notifications',
        ]);
        expect(afterAll.ledger?.notifications[0]?.read).toBe(true);
        expect(
          afterAll.state?.ledgers[TEST_ACCOUNT.id]?.notifications[0]?.read,
        ).toBe(true);
      },
    );
  },
);
