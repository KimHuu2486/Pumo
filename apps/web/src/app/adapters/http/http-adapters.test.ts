/** Purpose: Verify HTTP error normalization and bounded-context adapter payloads against the frontend-backend contract. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, PostWriteRefreshError } from '../../data/api-client';
import { createEmptyLedger, type LocalAccount } from '../../models/index';
import { confirmOtpChallenge, requestOtpChallenge } from './identity-api';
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
  confirmPumiDraft,
  fetchPumiDailyUsage,
  fetchPumiDraft,
  recognizePumiTextDraft,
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

describe('HTTP adapters and api-client error handling', /** Groups contract tests for API client and module adapters. @returns No value. */ () => {
  afterEach(
    /** Restores mocked globals after each test. @returns No value. */ () => {
      vi.restoreAllMocks();
    },
  );

  it('extracts validation errors and formats HTTP 501 responses clearly', /** Verifies 422 ProblemDetails.errors fallback and 501 messages. @returns Promise that settles when assertions finish. */ async () => {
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
            { status: 422, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === '/api/v1/todo-en') {
          return new Response(
            JSON.stringify({
              detail: 'The method or operation is not implemented.',
            }),
            { status: 501, headers: { 'Content-Type': 'application/json' } },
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
  });

  it('sends clean OTP payloads without extra fields for registration and password reset', /** Verifies identity-api OTP request and confirmation contracts. @returns Promise that settles when assertions finish. */ async () => {
    const calls = mockFetch(
      /** Returns empty JSON 200 for OTP requests. @returns Mock HTTP response. */ () =>
        new Response(
          JSON.stringify({ email: 'a@example.com', code: '123456' }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
    );

    await requestOtpChallenge('a@example.com', 'Secret!2026');
    await requestOtpChallenge('a@example.com');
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
  });

  it('creates unprocessed budget periods using the configured cadence cycle before allocating', /** Verifies planning-api maps budgetPlan.cadence week/month to weekly/monthly. @returns Promise that settles when assertions finish. */ async () => {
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
    const ledger = createEmptyLedger(TEST_ACCOUNT, '2026-11-11T10:00:00+07:00');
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
  });

  it('rejects unsupported purpose archiving in ledger-api while routing source archiving', /** Verifies ledger-api only archives source wallets per contract. @returns Promise that settles when assertions finish. */ async () => {
    const calls = mockFetch(
      /** Returns 200 OK for valid source archive requests. @returns Mock HTTP response. */ () =>
        new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const ledger = createEmptyLedger(TEST_ACCOUNT, '2026-11-11T10:00:00+07:00');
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
    expect(calls[0]?.url).toBe('/api/v1/ledger/source-wallets/src-1/archive');
  });

  it('calls Pumi endpoints with documented payloads for text recognition, confirmation and cancel', /** Verifies pumi-api contract calls. @returns Promise that settles when assertions finish. */ async () => {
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
  });

  it('normalizes 403 Forbidden fallback, empty 200 bodies, XePay accounts, Pumi draft fetch and notification preferences', /** Verifies 403 fallback, empty 200 parsing and remaining module adapter endpoints. @returns Promise that settles when assertions finish. */ async () => {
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
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === '/api/v1/xepay/accounts') {
          return new Response(
            JSON.stringify([
              { id: 'techcumbank-001', name: 'TCB', balanceVnd: 2_500_000 },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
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
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === '/api/v1/notifications/preferences') {
          return new Response(
            JSON.stringify([{ kind: 'due', emailEnabled: false }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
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
    expect((await fetchPumiDraft('jwt', 'draft-42')).amountVnd).toBe(45_000);
    expect(await fetchNotificationPreferences('jwt')).toEqual([
      { kind: 'due', emailEnabled: false },
    ]);
    await updateNotificationPreference('jwt', 'due', true);

    expect(calls.at(-1)).toEqual({
      url: '/api/v1/notifications/preferences/due',
      method: 'PUT',
      body: { emailEnabled: true },
    });
  });

  it('surfaces PostWriteRefreshError when schedule save succeeds but occurrence generation fails', /** Verifies partial-success handling in recurring-api saveSchedule. @returns Promise that settles when assertions finish. */ async () => {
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
    const ledger = createEmptyLedger(TEST_ACCOUNT, '2026-11-11T10:00:00+07:00');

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
  });
});
