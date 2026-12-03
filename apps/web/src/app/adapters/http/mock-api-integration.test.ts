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
import { createHttpWorkspaceGateway } from './http-workspace-gateway';
import {
  deleteAvatar,
  fetchAvatarBlob,
  fetchProfile,
  uploadAvatar,
} from './identity-api';
import {
  createXePayAccount,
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

describe('Frontend HTTP gateway <-> Local Node.js Mock HTTP Server integration', /** Groups real-HTTP contract tests against the mock server over localhost TCP. @returns No value. */ () => {
  const nativeFetch = globalThis.fetch.bind(globalThis);
  let server: MockApiServerInstance;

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
    const response = await nativeFetch(`${server.baseUrl}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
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
    /** Resets mock state, localStorage and sessionStorage before each integration test. @returns Promise settling after reset. */ async () => {
      vi.stubGlobal('localStorage', createMemoryStorage());
      vi.stubGlobal('sessionStorage', createMemoryStorage());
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

  it('completes Wave 1: login, profile, 10 dashboard GETs, reload persistence, empty scenario and post-login retry isolation', /** Verifies AC-01, empty state, and post-login retry without duplicate POST /login. @returns Promise settling after assertions. */ async () => {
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
  });

  it('completes Identity registration OTP, profile update, password change revocation and Mod lock/unlock with 403 guard', /** Verifies AC-02, AC-08, 401 session revocation and 403 cross-role rejection. @returns Promise settling after assertions. */ async () => {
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
      'Kiểm tra email để lấy mã xác minh đăng ký.',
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
        code: otp!.code,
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
  });

  it('completes Ledger, Planning, Recurring, Notifications, XePay, Pumi and Partial-Success flows with reload persistence', /** Verifies AC-03 through AC-07, HMAC webhook, idempotency and write-200 + read-500 recovery. @returns Promise settling after assertions. */ async () => {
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
    expect(
      current.ledger!.transactions.filter(
        /** Counts transfer legs. @param tx Ledger transaction. @returns Internal flag. */ (
          tx,
        ) => tx.internal,
      ),
    ).toHaveLength(2);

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
      { type: 'unconfirmOccurrence', occurrenceId: SEED_IDS.occurrenceRent },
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

    // --- Pumi: recognize text -> fetch draft -> confirm -> cancel second draft -> verify daily usage ---
    expect(await fetchPumiDailyUsage(token)).toBe(0);
    const draft1 = await recognizePumiTextDraft(
      token,
      crypto.randomUUID(),
      'Chi ăn trưa cơm tấm 45k',
    );
    expect(draft1.amountVnd).toBe(45_000);
    expect(draft1.isExpense).toBe(true);
    expect((await fetchPumiDraft(token, draft1.id)).id).toBe(draft1.id);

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
  });

  it('uploads, fetches and deletes account avatar via mock HTTP API', /** Verifies PUT/GET/DELETE /api/v1/identity/profile/avatar end-to-end against mock server. @returns Promise settling after assertions. */ async () => {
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
      0x52, 0x49, 0x46, 0x46, 0x16, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x4c, 0x0a, 0x00, 0x00, 0x00, 0x2f, 0x1f, 0xc0, 0x07,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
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
    expect(new Uint8Array(await downloaded!.arrayBuffer())).toEqual(webpBytes);

    await deleteAvatar(token);
    expect(await fetchAvatarBlob(token)).toBeNull();
    expect((await fetchProfile(token)).avatarUpdatedAt).toBeNull();
  });

  it('includes unclassified synced movements in cashflow report and filters by wallet', /** Verifies FR-2-08 & FR-3-08 contract parity between mock-api and .NET 10 /api/v1/ledger/report. @returns Promise settling after report assertions. */ async () => {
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
        ) => !(group.purposeWalletId === null && group.totalVnd === 135_000),
      ),
    ).toBe(true);
  });

  it('aligns Pumi mock-api cashflow breakdown, awaitingReconciliation exclusion, inclusive periodEnd and purpose-to-purpose transfer suggestion with backend', /** Verifies PUMI-BUG-07 contract parity on scripts/mock-api/routes/pumi.mjs. @returns Promise settling after Pumi mock assertions. */ async () => {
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
    const compared = await comparePumiAssistant(token, crypto.randomUUID(), {
      firstFrom: '2026-11-01',
      firstTo: '2026-11-11',
      secondFrom: '2026-11-12',
      secondTo: '2026-11-23',
    });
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
  });

  it('supports atomic classify-and-confirm and dropping closed required-goal on mock recurring occurrences', /** Verifies spec-121 §5.2 mock API contract for classify-and-confirm and DELETE required-goal. @returns Promise settling after assertions. */ async () => {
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
      /** Finds paused purpose. @param p Purpose. @returns Match flag. */ (p) =>
        p.name === 'Ví tạm ngưng',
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
    const whRes = await nativeFetch(`${server.baseUrl}/api/v1/xepay/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-XePay-Signature': sig,
      },
      body: movement,
    });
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

    // 4. Calling again on processed occurrence -> 422 "Kỳ đã được xử lý."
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
    expect(repeatRes.status).toBe(422);
    expect((await repeatRes.json()).detail).toBe('Kỳ đã được xử lý.');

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
  });
});
