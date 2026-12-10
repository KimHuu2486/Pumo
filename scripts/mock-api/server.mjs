/** Purpose: Run the zero-dependency local Node.js mock HTTP server mirroring Pumo ASP.NET Core /api/v1/* contracts and /__mock/* test controls. */
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath, URL } from 'node:url';
import { revokeSessions } from './auth.mjs';
import {
  matchesFault,
  MockHttpError,
  readJsonBody,
  sendError,
  sendJson,
  toVietnamIso,
} from './http-helpers.mjs';
import { handleIdentityAndModRoutes } from './routes/identity-mod.mjs';
import {
  applyBankMovement,
  handleLedgerAndXePayRoutes,
} from './routes/ledger-xepay.mjs';
import { handleNotificationRoutes } from './routes/notifications.mjs';
import { handlePlanningRoutes } from './routes/planning.mjs';
import { handlePumiRoutes } from './routes/pumi.mjs';
import { handleRecurringRoutes } from './routes/recurring.mjs';
import { createMockStore } from './state.mjs';

const DEFAULT_WEBHOOK_KEY = 'pumo-local-mock-xepay-webhook-key';

/** Evaluates configured fault injection rules for an incoming request.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param pathname Normalized URL pathname.
 * @returns Whether a fault intercepted the request.
 */
function applyInjectedFault(store, req, res, pathname) {
  const method = req.method.toUpperCase();
  for (const fault of store.faults) {
    if (!matchesFault(fault, method, pathname)) {
      continue;
    }
    if (fault.remaining !== undefined) {
      fault.remaining -= 1;
    }
    if (fault.dropConnection) {
      req.socket.destroy();
      return true;
    }
    // Mirror ASP.NET 502 XePay sync side effect when configured on /xepay/links/{id}/sync
    const syncMatch = pathname.match(
      /^\/api\/v1\/xepay\/links\/([^/]+)\/sync$/,
    );
    if (fault.status === 502 && syncMatch) {
      const walletId = syncMatch[1];
      for (const [ownerId, user] of store.users.entries()) {
        const wallet = user.sourceWallets.find(
          /** Finds linked wallet affected by simulated 502 sync fault.
           * @param item Source wallet.
           * @returns Match flag.
           */
          (item) => item.id === walletId && item.provider === 'xepay',
        );
        if (wallet) {
          wallet.awaitingReconciliation = true;
          store.publishNotification(ownerId, {
            kind: 'sync-error',
            deduplicationKey: `sync-error:${wallet.id}`,
            title: `Lỗi đồng bộ ví ${wallet.name}`,
            message:
              'Kết nối tới XePay bị gián đoạn. Số dư trước đó được giữ nguyên; hãy thử đồng bộ lại.',
            targetType: 'source',
            targetId: wallet.id,
            conditionActive: true,
          });
          break;
        }
      }
    }
    const status = fault.status ?? 500;
    if (fault.body !== undefined) {
      sendJson(res, status, fault.body);
      return true;
    }
    if (status === 501) {
      sendJson(res, 501, {
        title: 'Not Implemented',
        status: 501,
        detail:
          fault.detail ?? 'Endpoint này chưa được triển khai trên máy chủ.',
      });
      return true;
    }
    if (status === 502) {
      sendJson(res, 502, {
        title: 'Bad Gateway',
        status: 502,
        detail:
          fault.detail ?? 'Không thể kết nối XePay lúc này. Vui lòng thử lại.',
      });
      return true;
    }
    if (status === 500) {
      sendJson(res, 500, {
        error: 'Internal server error',
        ...(fault.detail ? { detail: fault.detail } : {}),
      });
      return true;
    }
    sendJson(res, status, {
      title: 'Injected Fault',
      status,
      detail: fault.detail ?? `Lỗi mô phỏng (${status}).`,
    });
    return true;
  }
  return false;
}

/** Handles /__mock/* test-control endpoints outside the /api/v1/* contract surface.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param url Parsed request URL.
 * @param webhookKey Shared HMAC secret for signed webhook simulation.
 * @returns Whether this handler processed the request.
 */
async function handleMockControlRoutes(store, req, res, url, webhookKey) {
  const { pathname } = url;
  const method = req.method.toUpperCase();

  if (method === 'POST' && pathname === '/__mock/reset') {
    const body = await readJsonBody(req, true);
    const scenario =
      typeof body.scenario === 'string' && body.scenario.trim()
        ? body.scenario.trim()
        : 'seeded';
    const now =
      typeof body.now === 'string' && body.now.trim() ? body.now : null;
    const summary = store.reset(scenario, now);
    const extraUsers = Math.max(0, Math.trunc(Number(body.extraUsers ?? 0)));
    for (let i = 1; i <= extraUsers; i += 1) {
      const suffix = String(i).padStart(3, '0');
      const id = `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`;
      store.accounts.set(id, {
        id,
        email: `bulk-${suffix}@example.com`,
        name: `Người dùng ${suffix}`,
        password: 'PumoDemo!2026',
        role: 'User',
        locked: false,
      });
      store.bucket(id);
    }
    sendJson(res, 200, summary);
    return true;
  }

  if (method === 'POST' && pathname === '/__mock/clock') {
    const body = await readJsonBody(req, true);
    const parsedMs =
      typeof body.now === 'string' && body.now.trim()
        ? Date.parse(body.now)
        : Number.NaN;
    if (!Number.isFinite(parsedMs)) {
      throw new MockHttpError(400, 'Thời gian giả lập không hợp lệ.');
    }
    store.fixedNowMs = parsedMs;
    sendJson(res, 200, { now: store.nowIso(), today: store.todayDate() });
    return true;
  }

  if (method === 'POST' && pathname === '/__mock/faults') {
    const body = await readJsonBody(req, true);
    if (body.clear) {
      store.faults.length = 0;
    }
    if (Array.isArray(body.rules)) {
      for (const rule of body.rules) {
        store.faults.push({ ...rule });
      }
    } else if (body.path || body.status || body.dropConnection) {
      store.faults.push({
        method: body.method,
        path: body.path,
        status: body.status,
        detail: body.detail,
        body: body.body,
        dropConnection: Boolean(body.dropConnection),
        remaining: body.remaining ?? 1,
      });
    }
    if (body.revokeUserId) {
      revokeSessions(store, body.revokeUserId, null);
    }
    if (body.revokeAllSessions) {
      for (const session of store.sessions.values()) {
        session.revokedAt = store.nowIso();
      }
    }
    sendJson(res, 200, { activeFaults: store.faults.length });
    return true;
  }

  if (method === 'POST' && pathname === '/__mock/xepay/movement') {
    const body = await readJsonBody(req);
    const ext = store.xepayAccounts.get(body.accountId);
    if (!ext) {
      throw new MockHttpError(404, 'Không tìm thấy tài khoản XePay.');
    }
    const isExpense = Boolean(body.isExpense);
    const amountVnd = Number(body.amountVnd);
    if (!Number.isSafeInteger(amountVnd) || amountVnd <= 0) {
      throw new MockHttpError(400, 'Số tiền biến động không hợp lệ.');
    }
    const nextBalance =
      body.balanceAfterVnd !== undefined
        ? Number(body.balanceAfterVnd)
        : Math.max(ext.balanceVnd + (isExpense ? -amountVnd : amountVnd), 0);
    const occurredAt =
      typeof body.occurredAt === 'string'
        ? body.occurredAt
        : toVietnamIso(store.nowMs() + 1000);
    const movement = {
      id: body.id ?? `xepay-evt-${crypto.randomUUID().slice(0, 8)}`,
      accountId: ext.id,
      amountVnd,
      isExpense,
      balanceAfterVnd: nextBalance,
      occurredAt,
      note:
        body.note ??
        (isExpense ? 'Chi tiêu thẻ XePay' : 'Nhận chuyển khoản XePay'),
    };
    ext.balanceVnd = nextBalance;
    ext.asOf = occurredAt;
    const queue = store.xepayMovements.get(ext.id) ?? [];
    queue.push(movement);
    store.xepayMovements.set(ext.id, queue);

    let webhookDelivered = false;
    if (body.deliverWebhook !== false) {
      const signature = crypto
        .createHmac('sha256', webhookKey)
        .update(JSON.stringify(movement), 'utf8')
        .digest('hex')
        .toUpperCase();
      for (const [ownerId, user] of store.users.entries()) {
        const wallet = user.sourceWallets.find(
          /** Finds linked wallet for webhook dispatch.
           * @param item Source wallet.
           * @returns Match flag.
           */
          (item) =>
            !item.archivedAt &&
            !item.deletedAt &&
            item.provider === 'xepay' &&
            item.providerAccountId === movement.accountId,
        );
        if (wallet) {
          webhookDelivered = applyBankMovement(
            store,
            ownerId,
            wallet,
            movement,
          );
          break;
        }
      }
      sendJson(res, 200, { movement, signature, webhookDelivered });
      return true;
    }

    sendJson(res, 200, { movement, webhookDelivered });
    return true;
  }

  if (method === 'GET' && pathname === '/__mock/state') {
    const accounts = [];
    for (const acc of store.accounts.values()) {
      accounts.push({
        id: acc.id,
        email: acc.email,
        name: acc.name,
        role: acc.role,
        locked: acc.locked,
      });
    }
    const users = {};
    for (const [userId, bucket] of store.users.entries()) {
      users[userId] = {
        sourceWallets: bucket.sourceWallets,
        purposeWallets: bucket.purposeWallets,
        entries: bucket.entries,
        budgetPlan: bucket.budgetPlan,
        periods: bucket.periods,
        allocations: bucket.allocations,
        automaticGrants: bucket.automaticGrants,
        goals: bucket.goals,
        schedules: bucket.schedules,
        occurrences: bucket.occurrences,
        notifications: bucket.notifications,
        pumiDrafts: bucket.pumiDrafts,
      };
    }
    sendJson(res, 200, {
      scenario: store.scenario,
      now: store.nowIso(),
      accounts,
      users,
      xepayAccounts: [...store.xepayAccounts.values()],
      modHistory: store.modHistory,
      otpChallenges: store.otpChallenges,
      faults: store.faults,
      requestLog: store.requestLog,
    });
    return true;
  }

  return false;
}

/** Creates and starts a local Node.js mock HTTP server implementing Pumo /api/v1/* contracts.
 * @param options Server configuration overrides.
 * @returns Running server handle, baseUrl, store and close helper.
 */
export async function createMockApiServer(options = {}) {
  const host = options.host ?? process.env.MOCK_API_HOST ?? '127.0.0.1';
  const port =
    options.port !== undefined
      ? Number(options.port)
      : Number(
          process.env.MOCK_API_PORT ?? process.env.PUMO_MOCK_PORT ?? '3101',
        );
  const scenario =
    options.scenario ?? process.env.MOCK_API_SCENARIO ?? 'seeded';
  const now = options.now ?? process.env.MOCK_API_NOW ?? null;
  const webhookKey =
    options.webhookKey ?? process.env.XEPAY_WEBHOOK_KEY ?? DEFAULT_WEBHOOK_KEY;
  const quiet = Boolean(options.quiet);

  const store = createMockStore(scenario, now);

  const server = http.createServer(
    /** Handles every incoming HTTP request against mock routes and fault rules.
     * @param req Node IncomingMessage.
     * @param res Node ServerResponse.
     * @returns Promise settling after response ends.
     */
    async (req, res) => {
      const url = new URL(req.url ?? '/', `http://${host}`);
      const method = (req.method ?? 'GET').toUpperCase();
      const pathname = url.pathname;

      try {
        if (method === 'GET' && pathname === '/health') {
          sendJson(res, 200, { status: 'ok' });
          return;
        }

        if (pathname.startsWith('/__mock/')) {
          const handledControl = await handleMockControlRoutes(
            store,
            req,
            res,
            url,
            webhookKey,
          );
          if (!handledControl) {
            sendJson(res, 404, {
              title: 'Not Found',
              status: 404,
              detail: `Unknown mock control path: ${pathname}`,
            });
          }
          return;
        }

        store.requestLog.push({
          method,
          path: pathname,
          query: url.search,
          at: store.nowIso(),
        });
        if (store.requestLog.length > 500) {
          store.requestLog.shift();
        }

        if (applyInjectedFault(store, req, res, pathname)) {
          return;
        }

        const handled =
          (await handleIdentityAndModRoutes(store, req, res, url)) ||
          (await handleLedgerAndXePayRoutes(
            store,
            req,
            res,
            url,
            webhookKey,
          )) ||
          (await handlePlanningRoutes(store, req, res, url)) ||
          (await handleRecurringRoutes(store, req, res, url)) ||
          (await handleNotificationRoutes(store, req, res, url)) ||
          (await handlePumiRoutes(store, req, res, url));

        if (!handled) {
          sendJson(res, 404, {
            title: 'Not Found',
            status: 404,
            detail: `Không tìm thấy đường dẫn ${method} ${pathname}.`,
          });
        }
      } catch (error) {
        if (!quiet && !(error instanceof MockHttpError)) {
          console.error('[mock-api] unhandled error:', error);
        }
        if (!res.writableEnded) {
          sendError(res, error);
        }
      }
    },
  );

  await new Promise(
    /** Starts listening on the configured TCP host and port.
     * @param resolve Promise resolve callback.
     * @param reject Promise reject callback.
     * @returns Nothing.
     */
    (resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, resolve);
    },
  );

  const address = server.address();
  const actualPort =
    typeof address === 'object' && address ? address.port : port;
  const baseUrl = `http://${host}:${actualPort}`;

  return {
    server,
    store,
    host,
    port: actualPort,
    baseUrl,
    webhookKey,
    /** Closes the mock HTTP server cleanly.
     * @returns Promise settling when all sockets close.
     */
    close() {
      return new Promise(
        /** Closes underlying Node HTTP server.
         * @param resolve Promise resolve callback.
         * @param reject Promise reject callback.
         * @returns Nothing.
         */
        (resolve, reject) => {
          server.close(
            /** Receives close completion error if any.
             * @param err Optional close error.
             * @returns Nothing.
             */
            (err) => {
              if (err) reject(err);
              else resolve();
            },
          );
        },
      );
    },
  };
}

const isEntrypoint =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isEntrypoint) {
  createMockApiServer()
    .then(
      /** Logs server readiness when started directly from CLI.
       * @param instance Running mock server descriptor.
       * @returns Nothing.
       */
      (instance) => {
        console.log(
          `[pumo-mock-api] listening on ${instance.baseUrl} (scenario=${instance.store.scenario})`,
        );
      },
    )
    .catch(
      /** Logs startup failure and exits with non-zero status.
       * @param err Startup error.
       * @returns Nothing.
       */
      (err) => {
        console.error('[pumo-mock-api] failed to start:', err);
        process.exitCode = 1;
      },
    );
}
