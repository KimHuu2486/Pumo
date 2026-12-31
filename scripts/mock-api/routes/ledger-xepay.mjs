/** Purpose: Handle Ledger and XePay HTTP endpoints (wallets, manual entries, transfers, bank sync and webhooks) for the mock API server. */
import crypto from 'node:crypto';
import { requireAuth } from '../auth.mjs';
import {
  domainError,
  isDateOnly,
  isUuid,
  isValidTimestamp,
  MockHttpError,
  readJsonBody,
  readRawBody,
  requireNonNegativeVnd,
  requirePositiveVnd,
  requireTrimmedText,
  sendJson,
  sendNoContent,
  toVietnamIso,
  validateOptionalColor,
  validateOptionalIcon,
  validateOptionalSourceType,
  validationError,
} from '../http-helpers.mjs';
import {
  chargeManualQuota,
  hasValidManualTarget,
  normalizeNote,
  normalizeOccurredAt,
  recordManualOrGoalEntry,
  syncUnclassifiedNotification,
  unlinkOccurrencesForTransaction,
} from '../mutations.mjs';
import {
  computeBudgetSummary,
  computeConfirmedBalance,
  evaluateFinancialNotifications,
  findCurrentPeriod,
  toEntrySummary,
  toWalletSummary,
} from '../state.mjs';

const RESTORE_WINDOW_MS = 30 * 86400000;
const ALLOWED_INSTITUTIONS = new Set([
  'techcumbank',
  'mdbank',
  'nono',
  'zolapay',
  'shopipay',
]);
const EWALLET_INSTITUTIONS = new Set(['nono', 'zolapay', 'shopipay']);

/** Releases reservations no longer backed by active funds, preserving the plan's priority and array order.
 * @param store Mock state and clock.
 * @param userId Owner account ID.
 * @returns Nothing.
 */
function rebalanceAfterArchive(store, userId) {
  const user = store.bucket(userId);
  const period = findCurrentPeriod(store, userId);
  const summary = period ? computeBudgetSummary(store, userId, period) : null;
  const today = store.todayDate();
  const plan =
    user.upcomingBudgetPlan?.effectiveFrom <= today
      ? user.upcomingBudgetPlan
      : user.budgetPlan?.effectiveFrom <= today
        ? user.budgetPlan
        : null;
  const rules = new Map(
    (plan?.items ?? []).map(
      /** Indexes plan priority and stable position. @param item Plan rule. @param index Array position. @returns Indexed priority. */
      (item, index) => [item.targetId, { priority: item.priority, index }],
    ),
  );
  const reservations = [
    ...user.goals
      .filter(
        /** Selects reserved goals. @param goal Goal record. @returns Whether funded. */
        (goal) => goal.savedVnd > 0,
      )
      .map(
        /** Projects a goal reservation. @param goal Goal record. @returns Reservation. */
        (goal) => ({ id: goal.id, amount: goal.savedVnd, goal }),
      ),
    ...(summary?.lines ?? [])
      .filter(
        /** Selects unspent budgets. @param line Budget line. @returns Whether reserved. */
        (line) => line.remainingVnd > 0,
      )
      .map(
        /** Projects a budget reservation. @param line Budget line. @returns Reservation. */
        (line) => ({
          id: line.purposeId,
          amount: line.remainingVnd,
          goal: null,
        }),
      ),
  ].sort(
    /** Preserves higher priorities, plan order and stable IDs. @param a First reservation. @param b Second reservation. @returns Reservation order. */
    (a, b) =>
      (rules.get(a.id)?.priority ?? Number.MAX_SAFE_INTEGER) -
        (rules.get(b.id)?.priority ?? Number.MAX_SAFE_INTEGER) ||
      (rules.get(a.id)?.index ?? Number.MAX_SAFE_INTEGER) -
        (rules.get(b.id)?.index ?? Number.MAX_SAFE_INTEGER) ||
      a.id.localeCompare(b.id),
  );
  let balance = computeConfirmedBalance(store, userId);
  for (const item of reservations) {
    const keep = Math.min(item.amount, Math.max(0, balance));
    balance -= keep;
    const release = item.amount - keep;
    if (!release) continue;
    if (item.goal) item.goal.savedVnd -= release;
    else
      user.allocations.push({
        id: crypto.randomUUID(),
        periodId: period.id,
        requestId: crypto.randomUUID(),
        purposeId: item.id,
        amountVnd: -release,
        createdAt: store.nowIso(),
      });
  }
}

/** Normalizes a wallet name for case-insensitive uniqueness checks.
 * @param name Raw wallet name.
 * @returns Trimmed lowercase name.
 */
function normalizeWalletName(name) {
  return name.trim().toLocaleLowerCase('vi');
}

/** Checks whether a XePay account ID is visible to a specific user (mirrors XePayClient.IsVisible).
 * @param accountId Provider account identifier.
 * @param userId Owner account UUID.
 * @returns Whether the account belongs to the user or shared catalog.
 */
function isXePayAccountVisible(accountId, userId) {
  const parts = accountId.split('-');
  if (parts.length <= 2) {
    return true;
  }
  return accountId.toLowerCase().includes(userId.toLowerCase());
}

/** Checks whether a XePay account ID is already linked to a non-deleted source wallet.
 * @param store Mock API store.
 * @param accountId Provider account identifier.
 * @returns Whether the provider account is already linked.
 */
function isProviderAccountLinked(store, accountId) {
  for (const user of store.users.values()) {
    for (const wallet of user.sourceWallets) {
      if (wallet.deletedAt === null && wallet.providerAccountId === accountId) {
        return true;
      }
    }
  }
  return false;
}

/** Enforces the NFR-07 wallet caps like the .NET API: 20 source wallets (archived included) and 100 wallets combined (BUG-19).
 * @param user Owner data bucket.
 * @param source Whether a source wallet (true) or a purpose wallet (false) is being created.
 * @returns Nothing; throws a domain error when a cap is reached.
 */
function assertWalletQuota(user, source) {
  const sourceCount = user.sourceWallets.filter(
    /** Counts source wallets that are not permanently deleted.
     * @param item Source wallet.
     * @returns Whether the wallet still counts toward the cap.
     */
    (item) => item.deletedAt === null,
  ).length;
  const purposeCount = user.purposeWallets.length;
  if ((source && sourceCount >= 20) || sourceCount + purposeCount >= 100) {
    throw domainError('Đã đạt hạn mức ví.');
  }
}

/** Checks whether a ledger entry is confirmed for a recurring occurrence (BUG-19).
 * @param user Owner data bucket.
 * @param entryId Ledger entry identifier.
 * @returns Whether a recurring occurrence references the entry.
 */
function hasLinkedOccurrence(user, entryId) {
  return (user.occurrences ?? []).some(
    /** Matches an occurrence confirmed with the entry.
     * @param occurrence Recurring occurrence.
     * @returns Whether the occurrence references the entry.
     */
    (occurrence) => occurrence.transactionId === entryId,
  );
}

/** Applies a single XePay bank movement to a linked wallet and ledger if not already recorded.
 * @param store Mock API store.
 * @param userId Owner account UUID.
 * @param wallet Linked source wallet record.
 * @param movement Bank movement payload.
 * @returns Whether a new ledger entry was recorded.
 */
export function applyBankMovement(store, userId, wallet, movement) {
  const user = store.bucket(userId);
  if (wallet.archivedAt || wallet.deletedAt || !wallet.provider) {
    return false;
  }
  const occurredMs = Date.parse(movement.occurredAt);
  const linkedMs = wallet.linkedAt ? Date.parse(wallet.linkedAt) : 0;
  if (occurredMs <= linkedMs) {
    return false;
  }
  const exists = user.entries.some(
    /** Checks for duplicate providerEventId on the wallet.
     * @param entry Ledger entry.
     * @returns Whether event was already imported.
     */
    (entry) =>
      entry.sourceWalletId === wallet.id &&
      entry.providerEventId === movement.id,
  );
  if (exists) {
    return false;
  }

  user.entries.push({
    id: crypto.randomUUID(),
    sourceWalletId: wallet.id,
    purposeWalletId: null,
    amountVnd: movement.amountVnd,
    isExpense: movement.isExpense,
    occurredAt: toVietnamIso(occurredMs),
    note: movement.note ?? null,
    providerEventId: movement.id,
    isClassified: false,
    transferId: null,
    goalId: null,
    isDeleted: false,
  });

  const confirmedMs = wallet.balanceConfirmedAt
    ? Date.parse(wallet.balanceConfirmedAt)
    : 0;
  if (
    movement.balanceAfterVnd === 0 ||
    (occurredMs === confirmedMs &&
      movement.balanceAfterVnd !== wallet.balanceVnd)
  ) {
    wallet.awaitingReconciliation = true;
  } else if (!wallet.awaitingReconciliation && occurredMs > confirmedMs) {
    wallet.balanceVnd = movement.balanceAfterVnd;
    wallet.balanceConfirmedAt = toVietnamIso(occurredMs);
  }
  syncUnclassifiedNotification(store, userId);
  evaluateFinancialNotifications(store, userId);
  return true;
}

/** Reclaims any unused current-period budget when a purpose wallet is paused.
 * @param store Mock API store.
 * @param userId Owner account UUID.
 * @param purposeId Paused purpose wallet UUID.
 * @returns Nothing.
 */
function reclaimRemainingBudgetForPausedPurpose(store, userId, purposeId) {
  const period = findCurrentPeriod(store, userId);
  if (!period) {
    return;
  }
  const summary = computeBudgetSummary(store, userId, period);
  const line = summary.lines.find(
    /** Finds budget line for the paused purpose wallet.
     * @param item Budget line.
     * @returns Match flag.
     */
    (item) => item.purposeId === purposeId,
  );
  if (line && line.remainingVnd > 0) {
    const user = store.bucket(userId);
    user.allocations.push({
      id: crypto.randomUUID(),
      periodId: period.id,
      requestId: crypto.randomUUID(),
      purposeId,
      amountVnd: -line.remainingVnd,
      createdAt: store.nowIso(),
    });
  }
}

/** Routes Ledger and XePay API requests.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param url Parsed request URL.
 * @param webhookKey HMAC-SHA256 secret for XePay webhook signatures.
 * @returns Whether this router handled the request.
 */
export async function handleLedgerAndXePayRoutes(
  store,
  req,
  res,
  url,
  webhookKey,
) {
  const { pathname } = url;
  const method = req.method.toUpperCase();

  // --- XePay Webhook (HMAC-SHA256 authenticated) ---
  if (method === 'POST' && pathname === '/api/v1/xepay/webhook') {
    const raw = await readRawBody(req);
    const sigHeader = req.headers['x-xepay-signature'];
    const actualSig = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
    const expectedSig = crypto
      .createHmac('sha256', webhookKey)
      .update(raw, 'utf8')
      .digest('hex')
      .toUpperCase();
    if (
      typeof actualSig !== 'string' ||
      actualSig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(
        Buffer.from(actualSig, 'utf8'),
        Buffer.from(expectedSig, 'utf8'),
      )
    ) {
      throw new MockHttpError(401, '');
    }

    let movement;
    try {
      movement = JSON.parse(raw);
    } catch {
      throw new MockHttpError(400, 'JSON webhook không hợp lệ.');
    }
    if (
      !movement ||
      typeof movement !== 'object' ||
      typeof movement.id !== 'string' ||
      typeof movement.accountId !== 'string' ||
      typeof movement.amountVnd !== 'number' ||
      movement.amountVnd <= 0 ||
      typeof movement.isExpense !== 'boolean' ||
      typeof movement.balanceAfterVnd !== 'number' ||
      movement.balanceAfterVnd < 0 ||
      !isValidTimestamp(movement.occurredAt)
    ) {
      throw new MockHttpError(400, 'Dữ liệu biến động XePay không hợp lệ.');
    }

    const ext = store.xepayAccounts.get(movement.accountId);
    if (ext) {
      ext.balanceVnd = movement.balanceAfterVnd;
      ext.asOf = toVietnamIso(Date.parse(movement.occurredAt));
    }

    for (const [ownerId, user] of store.users.entries()) {
      const wallet = user.sourceWallets.find(
        /** Finds active linked wallet for the provider account.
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
        applyBankMovement(store, ownerId, wallet, movement);
        break;
      }
    }
    sendNoContent(res);
    return true;
  }

  // --- Source Wallets ---
  if (method === 'GET' && pathname === '/api/v1/ledger/source-wallets') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    sendJson(res, 200, user.sourceWallets.map(toWalletSummary));
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/ledger/source-wallets') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    const name = requireTrimmedText(body.name, 'name', 100, 'Tên ví nguồn');
    const openingBalanceVnd = requireNonNegativeVnd(
      body.openingBalanceVnd,
      'openingBalanceVnd',
    );
    const sourceType = validateOptionalSourceType(body.sourceType) ?? 'cash';
    const color = validateOptionalColor(body.color) ?? '#00583B';
    const icon = validateOptionalIcon(body.icon) ?? sourceType;
    assertWalletQuota(user, true);

    const normalized = normalizeWalletName(name);
    const duplicate = user.sourceWallets.some(
      /** Checks source wallet name uniqueness among non-deleted wallets.
       * @param item Wallet record.
       * @returns Whether duplicate exists.
       */
      (item) =>
        item.deletedAt === null &&
        normalizeWalletName(item.name) === normalized,
    );
    if (duplicate) {
      throw domainError('Tên ví nguồn đã tồn tại.');
    }

    const wallet = {
      id: crypto.randomUUID(),
      name,
      balanceVnd: openingBalanceVnd,
      provider: null,
      awaitingReconciliation: false,
      providerAccountId: null,
      sourceType,
      color,
      icon,
      balanceConfirmedAt: null,
      archivedAt: null,
      deletedAt: null,
      excludeBalanceUntil: null,
      linkedAt: null,
    };
    user.sourceWallets.push(wallet);
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 201, toWalletSummary(wallet));
    return true;
  }

  const sourceMatch = pathname.match(
    /^\/api\/v1\/ledger\/source-wallets\/([^/]+)(?:\/(archive|restore|unlink))?$/,
  );
  if (sourceMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const walletId = sourceMatch[1];
    const action = sourceMatch[2] ?? '';
    if (!isUuid(walletId)) {
      throw validationError('id', 'Mã ví nguồn không hợp lệ.');
    }
    const wallet = user.sourceWallets.find(
      /** Finds source wallet by ID.
       * @param item Source wallet.
       * @returns Match flag.
       */
      (item) => item.id === walletId,
    );
    if (!wallet) {
      throw domainError('Không tìm thấy ví nguồn.');
    }

    if (method === 'DELETE' && !action) {
      if (wallet.deletedAt) {
        sendNoContent(res);
        return true;
      }
      if (!wallet.archivedAt) {
        throw domainError(
          'Chỉ có thể xóa vĩnh viễn ví nguồn đang nằm trong Lưu trữ.',
        );
      }
      wallet.deletedAt = store.nowIso();
      wallet.name = 'Ví đã xóa';
      wallet.provider = null;
      wallet.providerAccountId = null;
      wallet.awaitingReconciliation = false;
      if (wallet.balanceVnd < 0) wallet.balanceVnd = 0;
      store.resolveNotifications(auth.userId, 'source', wallet.id);
      sendNoContent(res);
      return true;
    }

    if (method === 'PUT' && !action) {
      if (wallet.archivedAt || wallet.deletedAt) {
        throw domainError('Không thể sửa ví đang lưu trữ hoặc đã xóa.');
      }
      const body = await readJsonBody(req);
      if (body.name !== undefined) {
        const nextName = requireTrimmedText(
          body.name,
          'name',
          100,
          'Tên ví nguồn',
        );
        const normalized = normalizeWalletName(nextName);
        const duplicate = user.sourceWallets.some(
          /** Checks source wallet rename uniqueness.
           * @param item Source wallet.
           * @returns Whether duplicate exists.
           */
          (item) =>
            item.id !== wallet.id &&
            item.deletedAt === null &&
            normalizeWalletName(item.name) === normalized,
        );
        if (duplicate) {
          throw domainError('Tên ví nguồn đã tồn tại.');
        }
        wallet.name = nextName;
      }
      if (body.sourceType !== undefined) {
        const nextType = validateOptionalSourceType(body.sourceType);
        if (wallet.provider && nextType && nextType !== wallet.sourceType) {
          throw domainError('Không thể đổi loại ví nguồn đã liên kết.');
        }
        if (nextType) {
          wallet.sourceType = nextType;
        }
      }
      const nextColor = validateOptionalColor(body.color);
      if (nextColor) wallet.color = nextColor;
      const nextIcon = validateOptionalIcon(body.icon);
      if (nextIcon) wallet.icon = nextIcon;
      if (
        body.confirmedBalanceVnd !== undefined &&
        body.confirmedBalanceVnd !== null
      ) {
        // BUG-07 (#118): the owner's confirmed balance re-baselines a SePay wallet and clears reconciliation.
        if (wallet.provider !== 'sepay') {
          throw domainError('Chỉ xác nhận số dư cho ví SePay đã liên kết.');
        }
        const confirmed = requireNonNegativeVnd(
          body.confirmedBalanceVnd,
          'confirmedBalanceVnd',
        );
        wallet.balanceVnd = confirmed;
        wallet.balanceConfirmedAt = store.nowIso();
        wallet.awaitingReconciliation = false;
        wallet.requiresManualDeltaConfirmation = false;
        wallet.confirmedBaselineVnd = null;
        wallet.unappliedExpenseVnd = 0;
        wallet.excludeBalanceUntil = null;
        evaluateFinancialNotifications(store, auth.userId);
      }
      sendJson(res, 200, toWalletSummary(wallet));
      return true;
    }

    if (method === 'POST' && action === 'archive') {
      if (wallet.archivedAt || wallet.deletedAt) {
        throw domainError('Ví nguồn đã lưu trữ hoặc đã xóa.');
      }
      const hasHistory = user.entries.some(
        /** Checks all wallet history, including soft-deleted entries.
         * @param entry Ledger entry.
         * @returns Whether history exists.
         */
        (entry) => entry.sourceWalletId === wallet.id,
      );
      const nowIso = store.nowIso();
      const removedBalance =
        wallet.balanceVnd !== 0 &&
        (!wallet.excludeBalanceUntil ||
          Date.parse(wallet.excludeBalanceUntil) <= store.nowMs());
      if (wallet.balanceVnd === 0 && !hasHistory) {
        wallet.deletedAt = nowIso;
        wallet.name = 'Ví đã xóa';
        wallet.provider = null;
        wallet.providerAccountId = null;
      } else {
        wallet.archivedAt = nowIso;
      }
      wallet.awaitingReconciliation = false;
      store.resolveNotifications(auth.userId, 'source', wallet.id);
      if (removedBalance) rebalanceAfterArchive(store, auth.userId);
      for (const schedule of user.schedules) {
        if (schedule.expectedSourceId === wallet.id) {
          schedule.expectedSourceId = null;
        }
      }
      // THUC-BUG-03: Clear expectedSourceId on all unresolved occurrences (including overdue), preserving processed history.
      for (const occ of user.occurrences) {
        if (
          occ.expectedSourceId === wallet.id &&
          !occ.isSkipped &&
          !occ.transactionId
        ) {
          occ.expectedSourceId = null;
        }
      }
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, toWalletSummary(wallet));
      return true;
    }

    if (method === 'POST' && action === 'restore') {
      if (!wallet.archivedAt || wallet.deletedAt) {
        throw domainError('Ví nguồn không ở trạng thái lưu trữ để khôi phục.');
      }
      if (store.nowMs() - Date.parse(wallet.archivedAt) > RESTORE_WINDOW_MS) {
        throw domainError('Đã quá thời hạn 30 ngày để khôi phục ví nguồn.');
      }
      const body = await readJsonBody(req, true);
      const candidateName =
        body.name !== undefined
          ? requireTrimmedText(body.name, 'name', 100, 'Tên ví nguồn')
          : wallet.name;
      const normalized = normalizeWalletName(candidateName);
      const duplicate = user.sourceWallets.some(
        /** Checks restore name collision.
         * @param item Source wallet.
         * @returns Whether conflict exists.
         */
        (item) =>
          item.id !== wallet.id &&
          item.deletedAt === null &&
          normalizeWalletName(item.name) === normalized,
      );
      if (duplicate) {
        throw domainError('Tên ví nguồn đã tồn tại. Vui lòng chọn tên khác.');
      }
      wallet.name = candidateName;
      wallet.archivedAt = null;
      if (wallet.provider) {
        const xePayAccount =
          wallet.provider === 'xepay' && wallet.providerAccountId
            ? store.xepayAccounts.get(wallet.providerAccountId)
            : null;
        if (xePayAccount) {
          const movements = store.xepayMovements.get(xePayAccount.id) ?? [];
          for (const movement of movements) {
            applyBankMovement(store, auth.userId, wallet, movement);
          }
          wallet.balanceVnd = xePayAccount.balanceVnd;
          wallet.balanceConfirmedAt = store.nowIso();
          wallet.awaitingReconciliation = false;
          wallet.excludeBalanceUntil = null;
          store.resolveNotifications(auth.userId, 'source', wallet.id);
        } else {
          wallet.awaitingReconciliation = true;
          if (wallet.provider === 'sepay') {
            wallet.requiresManualDeltaConfirmation = true;
            wallet.confirmedBaselineVnd ??= Math.max(0, wallet.balanceVnd);
          }
          const current = findCurrentPeriod(store, auth.userId);
          const next = [...user.periods]
            .filter(
              /** Finds upcoming periods. @param period Budget period. @returns Whether future. */
              (period) => period.startOn > store.todayDate(),
            )
            .sort(
              /** Orders future periods. @param a First period. @param b Second period. @returns Chronological order. */
              (a, b) => a.startOn.localeCompare(b.startOn),
            )[0];
          const boundary = current?.endOnExclusive ?? next?.startOn;
          wallet.excludeBalanceUntil = boundary
            ? `${boundary}T00:00:00+07:00`
            : '9999-12-31T23:59:59Z';
        }
      }
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, toWalletSummary(wallet));
      return true;
    }

    if (method === 'POST' && action === 'unlink') {
      const body = await readJsonBody(req);
      if (typeof body.accountId !== 'string' || !body.accountId.trim()) {
        throw validationError('accountId', 'Thiếu mã tài khoản XePay.');
      }
      const balanceVnd = requireNonNegativeVnd(body.balanceVnd, 'balanceVnd');
      // BUG-07 (#118): a SePay wallet awaiting reconciliation unlinks with the owner's bank balance.
      const sePayReconciling =
        wallet.provider === 'sepay' && wallet.awaitingReconciliation;
      if (
        wallet.archivedAt ||
        wallet.deletedAt ||
        !wallet.provider ||
        wallet.providerAccountId !== body.accountId ||
        (wallet.awaitingReconciliation && !sePayReconciling) ||
        (!sePayReconciling && wallet.balanceVnd !== balanceVnd)
      ) {
        throw domainError(
          'Đồng bộ và kiểm tra lại ví trước khi ngắt liên kết.',
        );
      }
      if (sePayReconciling) {
        wallet.balanceVnd = balanceVnd;
      }
      wallet.provider = null;
      wallet.providerAccountId = null;
      wallet.linkedAt = null;
      wallet.balanceConfirmedAt = null;
      wallet.excludeBalanceUntil = null;
      wallet.awaitingReconciliation = false;
      wallet.requiresManualDeltaConfirmation = false;
      wallet.confirmedBaselineVnd = null;
      wallet.unappliedExpenseVnd = 0;
      store.resolveNotifications(auth.userId, 'source', wallet.id);
      // R2-MOCK-01 (#136): unlink can restore confirmed funds after reconciliation.
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, toWalletSummary(wallet));
      return true;
    }
  }

  // --- Purpose Wallets ---
  if (method === 'GET' && pathname === '/api/v1/ledger/purpose-wallets') {
    const auth = requireAuth(store, req, 'User');
    sendJson(res, 200, store.bucket(auth.userId).purposeWallets);
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/ledger/purpose-wallets') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    const name = requireTrimmedText(body.name, 'name', 100, 'Tên ví mục đích');
    const color = validateOptionalColor(body.color) ?? '#00583B';
    const icon = validateOptionalIcon(body.icon) ?? 'wallet';
    assertWalletQuota(user, false);

    const normalized = normalizeWalletName(name);
    const duplicate = user.purposeWallets.some(
      /** Checks purpose wallet name uniqueness.
       * @param item Purpose wallet.
       * @returns Whether duplicate exists.
       */
      (item) => normalizeWalletName(item.name) === normalized,
    );
    if (duplicate) {
      throw domainError('Tên ví mục đích đã tồn tại.');
    }

    const purpose = {
      id: crypto.randomUUID(),
      name,
      isActive: true,
      color,
      icon,
    };
    user.purposeWallets.push(purpose);
    sendJson(res, 201, purpose);
    return true;
  }

  const purposeMatch = pathname.match(
    /^\/api\/v1\/ledger\/purpose-wallets\/([^/]+)(\/status)?$/,
  );
  if (purposeMatch && method === 'DELETE' && !purposeMatch[2]) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const purposeId = purposeMatch[1];
    if (!isUuid(purposeId)) {
      throw validationError('id', 'Mã ví mục đích không hợp lệ.');
    }
    const idx = user.purposeWallets.findIndex(
      /** Finds purpose wallet index by ID. @param item Purpose wallet. @returns Index match. */ (
        item,
      ) => item.id === purposeId,
    );
    if (idx < 0) {
      throw domainError('Không tìm thấy ví mục đích.');
    }
    const hasEntries = user.entries.some(
      /** Checks entry reference. @param e Entry row. @returns Match flag. */ (
        e,
      ) => e.purposeWalletId === purposeId,
    );
    const hasAlloc = user.allocations.some(
      /** Checks allocation reference. @param a Allocation row. @returns Match flag. */ (
        a,
      ) => a.purposeId === purposeId,
    );
    const hasPlan = [user.budgetPlan, user.upcomingBudgetPlan]
      .filter(Boolean)
      .some(
        /** Checks plan reference. @param p Plan version. @returns Match flag. */ (
          p,
        ) =>
          (p.items ?? p.rules ?? []).some(
            /** Checks plan rule item. @param r Rule item. @returns Match flag. */ (
              r,
            ) => r.targetId === purposeId,
          ),
      );
    const hasGrant = (user.automaticGrants ?? []).some(
      /** Checks automatic grant reference. @param g Grant row. @returns Match flag. */ (
        g,
      ) => g.targetType === 'purpose' && g.targetId === purposeId,
    );
    const hasSchedule = user.schedules.some(
      /** Checks schedule reference. @param s Schedule row. @returns Match flag. */ (
        s,
      ) => s.suggestedPurposeId === purposeId,
    );
    const hasOccurrence = (user.occurrences ?? []).some(
      /** Checks occurrence reference. @param o Occurrence row. @returns Match flag. */ (
        o,
      ) => o.suggestedPurposeId === purposeId,
    );
    if (
      hasEntries ||
      hasAlloc ||
      hasPlan ||
      hasGrant ||
      hasSchedule ||
      hasOccurrence
    ) {
      throw domainError(
        'Ví mục đích đang được dùng trong giao dịch, ngân sách hoặc lịch định kỳ, chỉ có thể tạm ngưng.',
      );
    }
    user.purposeWallets.splice(idx, 1);
    if (Array.isArray(user.classificationRules)) {
      user.classificationRules = user.classificationRules.filter(
        /** Drops rules referencing deleted purpose. @param r Rule row. @returns Keep flag. */ (
          r,
        ) => r.purposeWalletId !== purposeId,
      );
    }
    sendNoContent(res);
    return true;
  }

  if (purposeMatch && method === 'PUT') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const purposeId = purposeMatch[1];
    const isStatusOnly = Boolean(purposeMatch[2]);
    if (!isUuid(purposeId)) {
      throw validationError('id', 'Mã ví mục đích không hợp lệ.');
    }
    const purpose = user.purposeWallets.find(
      /** Finds purpose wallet by ID.
       * @param item Purpose wallet.
       * @returns Match flag.
       */
      (item) => item.id === purposeId,
    );
    if (!purpose) {
      throw domainError('Không tìm thấy ví mục đích.');
    }
    const body = await readJsonBody(req);
    const wasActive = purpose.isActive;

    if (isStatusOnly) {
      if (typeof body.isActive !== 'boolean') {
        throw validationError('isActive', 'Trạng thái không hợp lệ.');
      }
      purpose.isActive = body.isActive;
    } else {
      if (body.name !== undefined) {
        const nextName = requireTrimmedText(
          body.name,
          'name',
          100,
          'Tên ví mục đích',
        );
        const normalized = normalizeWalletName(nextName);
        const duplicate = user.purposeWallets.some(
          /** Checks purpose rename uniqueness.
           * @param item Purpose wallet.
           * @returns Whether duplicate exists.
           */
          (item) =>
            item.id !== purpose.id &&
            normalizeWalletName(item.name) === normalized,
        );
        if (duplicate) {
          throw domainError('Tên ví mục đích đã tồn tại.');
        }
        purpose.name = nextName;
      }
      if (body.isActive !== undefined) {
        if (typeof body.isActive !== 'boolean') {
          throw validationError('isActive', 'Trạng thái không hợp lệ.');
        }
        purpose.isActive = body.isActive;
      }
      const nextColor = validateOptionalColor(body.color);
      if (nextColor) purpose.color = nextColor;
      const nextIcon = validateOptionalIcon(body.icon);
      if (nextIcon) purpose.icon = nextIcon;
    }

    if (wasActive && !purpose.isActive) {
      reclaimRemainingBudgetForPausedPurpose(store, auth.userId, purpose.id);
    }
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 200, purpose);
    return true;
  }

  // --- Transactions & Report ---
  if (method === 'GET' && pathname === '/api/v1/ledger/transactions') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const rawLimit = url.searchParams.get('limit');
    const rawOffset = url.searchParams.get('offset');
    // R2-WEB-02 (#136): apply classification before paginating, like the backend.
    const rawClassified = url.searchParams.get('isClassified');
    if (
      rawClassified !== null &&
      rawClassified !== 'true' &&
      rawClassified !== 'false'
    ) {
      throw new MockHttpError(
        400,
        'Tham số isClassified phải là true hoặc false.',
      );
    }
    const limit = rawLimit === null ? 50 : Number(rawLimit);
    const offset = rawOffset === null ? 0 : Number(rawOffset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new MockHttpError(
        400,
        'Tham số limit phải nằm trong khoảng 1–200.',
      );
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new MockHttpError(400, 'Tham số offset phải từ 0 trở lên.');
    }

    const visible = user.entries
      .filter(
        /** Filters out soft-deleted entries.
         * @param entry Ledger entry.
         * @returns Whether entry is visible.
         */
        (entry) =>
          !entry.isDeleted &&
          (rawClassified === null ||
            entry.isClassified === (rawClassified === 'true')),
      )
      .sort(
        /** Sorts entries descending by occurredAt then ID.
         * @param a First entry.
         * @param b Second entry.
         * @returns Sort comparator value.
         */
        (a, b) =>
          Date.parse(b.occurredAt) - Date.parse(a.occurredAt) ||
          b.id.localeCompare(a.id),
      );
    sendJson(
      res,
      200,
      visible.slice(offset, offset + limit).map(toEntrySummary),
    );
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/ledger/report') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const startOn = url.searchParams.get('startOn');
    const endOnExclusive = url.searchParams.get('endOnExclusive');
    const sourceWalletId = url.searchParams.get('sourceWalletId');
    const purposeWalletId = url.searchParams.get('purposeWalletId');
    if (
      !isDateOnly(startOn) ||
      !isDateOnly(endOnExclusive) ||
      startOn >= endOnExclusive
    ) {
      throw validationError('startOn', 'Khoảng ngày báo cáo không hợp lệ.');
    }
    const totals = new Map();
    for (const entry of user.entries) {
      if (entry.isDeleted || entry.transferId) {
        continue;
      }
      if (sourceWalletId && entry.sourceWalletId !== sourceWalletId) {
        continue;
      }
      if (purposeWalletId && entry.purposeWalletId !== purposeWalletId) {
        continue;
      }
      const day = toVietnamIso(Date.parse(entry.occurredAt)).slice(0, 10);
      if (day < startOn || day >= endOnExclusive) {
        continue;
      }
      const key = `${entry.purposeWalletId ?? ''}:${entry.goalId ?? ''}:${entry.isExpense}`;
      const existing = totals.get(key) ?? {
        purposeWalletId: entry.purposeWalletId,
        goalId: entry.goalId,
        isExpense: entry.isExpense,
        totalVnd: 0,
      };
      existing.totalVnd += entry.amountVnd;
      totals.set(key, existing);
    }
    sendJson(res, 200, [...totals.values()]);
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/ledger/transactions') {
    const auth = requireAuth(store, req, 'User');
    const body = await readJsonBody(req);
    if (!isUuid(body.requestId)) {
      throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
    }
    if (body.goalId) {
      throw domainError(
        'Khoản chi cho mục tiêu cần gửi qua đường dẫn /api/v1/planning/goals/{id}/expenses.',
      );
    }
    const fingerprintPayload = {
      sourceWalletId: body.sourceWalletId,
      purposeWalletId: body.purposeWalletId ?? null,
      isExpense: body.isExpense,
      amountVnd: body.amountVnd,
      occurredAt: body.occurredAt,
      note: body.note ?? null,
    };
    const replay = store.checkIdempotency(
      auth.userId,
      'ledger:tx',
      body.requestId,
      fingerprintPayload,
    );
    if (replay) {
      sendJson(res, 200, replay);
      return true;
    }

    const { entry } = recordManualOrGoalEntry(store, auth.userId, {
      ...body,
      goalId: null,
    });
    const summary = toEntrySummary(entry);
    store.saveIdempotency(
      auth.userId,
      'ledger:tx',
      body.requestId,
      fingerprintPayload,
      summary,
    );
    sendJson(res, 200, summary);
    return true;
  }

  const MIN_RULE_PATTERN_LENGTH = 3;
  const MAX_RULE_PATTERN_LENGTH = 100;
  const MAX_RULES_PER_USER = 100;
  const BLOCKED_RULE_PATTERNS = new Set([
    'QR',
    'CK',
    'MB',
    'VCB',
    'TCB',
    'ACB',
    'BIDV',
    'TPB',
    'VIB',
    'MSB',
    'VPB',
    'OCB',
    'GD',
    'FT',
    'IBFT',
    'NAPAS',
    'VIETQR',
    'MOMO',
    'ZALOPAY',
    'CHUYEN TIEN',
    'CHUYEN KHOAN',
    'THANH TOAN',
    'CHUYỂN TIỀN',
    'CHUYỂN KHOẢN',
    'THANH TOÁN',
  ]);

  /** Validates and normalizes a classification rule keyword to match backend domain rules.
   * @param raw Raw pattern input.
   * @returns Clean and normalized pattern strings.
   */
  function validateRulePatternMock(raw) {
    if (
      typeof raw !== 'string' ||
      !raw.trim() ||
      /[\p{Cc}\p{Cf}\0]/u.test(raw)
    ) {
      throw domainError('Từ khóa gợi ý không hợp lệ.');
    }
    const clean = raw.trim().replace(/\s+/g, ' ').normalize('NFC');
    if (
      clean.length < MIN_RULE_PATTERN_LENGTH ||
      clean.length > MAX_RULE_PATTERN_LENGTH
    ) {
      throw domainError(
        `Từ khóa gợi ý cần từ ${MIN_RULE_PATTERN_LENGTH} đến ${MAX_RULE_PATTERN_LENGTH} ký tự.`,
      );
    }
    const normalized = clean.toUpperCase();
    if (BLOCKED_RULE_PATTERNS.has(normalized)) {
      throw domainError(
        'Từ khóa quá chung chung. Hãy nhập tên cửa hàng hoặc nội dung cụ thể hơn.',
      );
    }
    return { clean, normalized };
  }

  /** Validates and upserts a suggest-only classification rule for an active expense purpose wallet.
   * @param user Mock user bucket.
   * @param rawPattern Keyword text.
   * @param isExpense Must be true (expense-only).
   * @param purposeWalletId Target purpose wallet ID.
   * @returns Created or updated rule object.
   */
  function upsertClassificationRuleMock(
    user,
    rawPattern,
    isExpense,
    purposeWalletId,
  ) {
    if (!isExpense) {
      throw domainError('Quy tắc gợi ý hiện chỉ áp dụng cho khoản chi.');
    }
    const { clean, normalized } = validateRulePatternMock(rawPattern);
    if (!isUuid(purposeWalletId)) {
      throw validationError('purposeWalletId', 'Mã ví mục đích không hợp lệ.');
    }
    const purpose = user.purposeWallets.find(
      /** Finds purpose wallet by ID. @param item Purpose wallet. @returns Match flag. */ (
        item,
      ) => item.id === purposeWalletId,
    );
    if (!purpose || !purpose.isActive) {
      throw domainError('Chọn ví mục đích đang hoạt động.');
    }
    const rules = (user.classificationRules ??= []);
    const existing = rules.find(
      /** Finds existing rule by normalized pattern. @param r Rule row. @returns Match flag. */ (
        r,
      ) =>
        r.pattern.trim().replace(/\s+/g, ' ').normalize('NFC').toUpperCase() ===
        normalized,
    );
    if (existing) {
      existing.pattern = clean;
      existing.purposeWalletId = purposeWalletId;
      return existing;
    }
    if (rules.length >= MAX_RULES_PER_USER) {
      throw domainError(`Tối đa ${MAX_RULES_PER_USER} quy tắc gợi ý.`);
    }
    const rule = {
      id: crypto.randomUUID(),
      pattern: clean,
      isExpense: true,
      purposeWalletId,
      createdAt: store.nowIso(),
    };
    rules.unshift(rule);
    return rule;
  }

  /** Validates a single classification or skip action without mutating store state.
   * @param user Mock user bucket.
   * @param item Request item with entryId, purposeWalletId, skip and optional rememberPattern.
   * @returns Validated entry and resolved fields.
   */
  function validateClassifyItemMock(user, item) {
    if (!item || typeof item !== 'object') {
      throw domainError('Danh sách giao dịch không hợp lệ.');
    }
    const entryId = item.entryId;
    if (!isUuid(entryId)) {
      throw validationError('entryId', 'Mã giao dịch không hợp lệ.');
    }
    const entry = user.entries.find(
      /** Finds transaction by ID. @param row Ledger entry. @returns Match flag. */ (
        row,
      ) => row.id === entryId && !row.isDeleted,
    );
    if (!entry) {
      throw domainError('Không tìm thấy giao dịch.');
    }
    const source = user.sourceWallets.find(
      /** Finds source wallet by ID. @param w Source wallet. @returns Match flag. */ (
        w,
      ) => w.id === entry.sourceWalletId,
    );
    if (!source || source.archivedAt || source.deletedAt) {
      throw domainError('Giao dịch thuộc ví đã lưu trữ.');
    }
    const skip = Boolean(item.skip);
    const purposeWalletId = item.purposeWalletId ?? null;
    if (purposeWalletId !== null && !isUuid(purposeWalletId)) {
      throw validationError('purposeWalletId', 'Ví mục đích không hợp lệ.');
    }
    if (
      !entry.providerEventId ||
      entry.transferId ||
      entry.goalId ||
      (skip
        ? Boolean(purposeWalletId)
        : entry.isExpense !== Boolean(purposeWalletId))
    ) {
      throw domainError('Phân loại không hợp lệ cho giao dịch này.');
    }
    const hasRemember =
      typeof item.rememberPattern === 'string' && item.rememberPattern.trim();
    if (hasRemember && (skip || !entry.isExpense || !purposeWalletId)) {
      throw domainError('Quy tắc gợi ý chỉ áp dụng khi phân loại khoản chi.');
    }
    if (entry.isClassified) {
      if (skip) {
        if (entry.purposeWalletId !== null) {
          throw domainError('Giao dịch đã được phân loại.');
        }
        return { entry, skip, purposeWalletId: null, changed: false };
      }
      if (entry.purposeWalletId !== purposeWalletId) {
        throw domainError('Giao dịch đã được phân loại.');
      }
      return { entry, skip, purposeWalletId, changed: false };
    }
    if (!skip && purposeWalletId) {
      const purpose = user.purposeWallets.find(
        /** Finds purpose wallet by ID. @param row Purpose wallet. @returns Match flag. */ (
          row,
        ) => row.id === purposeWalletId,
      );
      if (!purpose || !purpose.isActive) {
        throw domainError('Chọn ví mục đích đang hoạt động.');
      }
    }
    return { entry, skip, purposeWalletId, changed: true };
  }

  if (method === 'GET' && pathname === '/api/v1/ledger/classification-rules') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    sendJson(res, 200, user.classificationRules ?? []);
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/ledger/classification-rules') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    const rule = upsertClassificationRuleMock(
      user,
      body.pattern,
      Boolean(body.isExpense),
      body.purposeWalletId,
    );
    sendJson(res, 200, rule);
    return true;
  }

  const ruleDeleteMatch = pathname.match(
    /^\/api\/v1\/ledger\/classification-rules\/([^/]+)$/,
  );
  if (method === 'DELETE' && ruleDeleteMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const ruleId = ruleDeleteMatch[1];
    if (Array.isArray(user.classificationRules)) {
      user.classificationRules = user.classificationRules.filter(
        /** Removes rule matching ID. @param r Rule row. @returns Keep flag. */ (
          r,
        ) => r.id !== ruleId,
      );
    }
    sendNoContent(res);
    return true;
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/ledger/transactions/classify-batch'
  ) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    const items = body.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
      throw domainError('Chọn từ 1 đến 100 giao dịch hợp lệ để phân loại.');
    }
    const seen = new Set();
    const validated = items.map(
      /** Validates every item before mutating any entry. @param item Batch item. @returns Validated entry plan. */ (
        item,
      ) => {
        const result = validateClassifyItemMock(user, item);
        if (seen.has(result.entry.id)) {
          throw domainError('Danh sách giao dịch có mục bị trùng.');
        }
        seen.add(result.entry.id);
        return result;
      },
    );
    const results = [];
    let classifiedCount = 0;
    let skippedCount = 0;
    for (const plan of validated) {
      if (plan.changed) {
        plan.entry.purposeWalletId = plan.skip ? null : plan.purposeWalletId;
        plan.entry.isClassified = true;
        if (plan.skip) skippedCount += 1;
        else classifiedCount += 1;
      }
      results.push(toEntrySummary(plan.entry));
    }
    syncUnclassifiedNotification(store, auth.userId);
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 200, { classifiedCount, skippedCount, entries: results });
    return true;
  }

  const classifyMatch = pathname.match(
    /^\/api\/v1\/ledger\/transactions\/([^/]+)\/classification$/,
  );
  if (method === 'PUT' && classifyMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const entryId = classifyMatch[1];
    if (!isUuid(entryId)) {
      throw validationError('id', 'Mã giao dịch không hợp lệ.');
    }
    const body = await readJsonBody(req);
    const plan = validateClassifyItemMock(user, {
      entryId,
      purposeWalletId: body.purposeWalletId,
      skip: body.skip,
      rememberPattern: body.rememberPattern,
    });
    const hasRemember =
      typeof body.rememberPattern === 'string' && body.rememberPattern.trim();
    if (hasRemember) {
      // Validate rule before mutating entry so invalid rule keeps the request atomic.
      validateRulePatternMock(body.rememberPattern);
    }
    if (plan.changed) {
      plan.entry.purposeWalletId = plan.skip ? null : plan.purposeWalletId;
      plan.entry.isClassified = true;
    }
    if (hasRemember && plan.purposeWalletId) {
      upsertClassificationRuleMock(
        user,
        body.rememberPattern,
        true,
        plan.purposeWalletId,
      );
    }
    syncUnclassifiedNotification(store, auth.userId);
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 200, toEntrySummary(plan.entry));
    return true;
  }

  const txMatch = pathname.match(/^\/api\/v1\/ledger\/transactions\/([^/]+)$/);
  if (txMatch && (method === 'PUT' || method === 'DELETE')) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const entryId = txMatch[1];
    if (!isUuid(entryId)) {
      throw validationError('id', 'Mã giao dịch không hợp lệ.');
    }
    const entry = user.entries.find(
      /** Finds transaction by ID.
       * @param item Ledger entry.
       * @returns Match flag.
       */
      (item) => item.id === entryId,
    );
    if (!entry || entry.isDeleted) {
      throw domainError('Không tìm thấy giao dịch.');
    }
    const oldWallet = user.sourceWallets.find(
      /** Finds original source wallet.
       * @param item Source wallet.
       * @returns Match flag.
       */
      (item) => item.id === entry.sourceWalletId,
    );
    const isManualWallet = Boolean(
      oldWallet &&
      !oldWallet.archivedAt &&
      !oldWallet.deletedAt &&
      !oldWallet.provider,
    );
    if (
      !isManualWallet ||
      entry.providerEventId ||
      entry.goalId ||
      entry.transferId
    ) {
      throw domainError(
        'Giao dịch này không sửa hoặc xóa được qua luồng thu chi thủ công.',
      );
    }

    if (method === 'DELETE') {
      const oldDelta = entry.isExpense ? -entry.amountVnd : entry.amountVnd;
      if (oldWallet.balanceVnd - oldDelta < 0) {
        throw domainError('Số dư sau khi xóa giao dịch không hợp lệ.');
      }
      oldWallet.balanceVnd -= oldDelta;
      entry.isDeleted = true;
      unlinkOccurrencesForTransaction(store, auth.userId, entry.id);
      evaluateFinancialNotifications(store, auth.userId);
      sendNoContent(res);
      return true;
    }

    const body = await readJsonBody(req);
    const amountVnd = requirePositiveVnd(body.amountVnd, 'amountVnd');
    const occurredAt = normalizeOccurredAt(store, body.occurredAt);
    const note = normalizeNote(body.note);
    const purposeWalletId = body.purposeWalletId ?? null;
    if (purposeWalletId !== null && !isUuid(purposeWalletId)) {
      throw validationError('purposeWalletId', 'Ví mục đích không hợp lệ.');
    }
    if (!hasValidManualTarget(entry.isExpense, purposeWalletId, null)) {
      throw domainError('Chọn ví mục đích phù hợp với loại giao dịch.');
    }
    if (purposeWalletId) {
      const purpose = user.purposeWallets.find(
        /** Finds target purpose wallet.
         * @param item Purpose wallet.
         * @returns Match flag.
         */
        (item) => item.id === purposeWalletId,
      );
      if (
        !purpose ||
        (!purpose.isActive && purpose.id !== entry.purposeWalletId)
      ) {
        throw domainError('Chọn ví mục đích đang hoạt động.');
      }
    }

    const nextWalletId = body.sourceWalletId ?? entry.sourceWalletId;
    if (!isUuid(nextWalletId)) {
      throw validationError('sourceWalletId', 'Ví nguồn không hợp lệ.');
    }
    const nextWallet = user.sourceWallets.find(
      /** Finds destination source wallet.
       * @param item Source wallet.
       * @returns Match flag.
       */
      (item) => item.id === nextWalletId,
    );
    if (
      !nextWallet ||
      nextWallet.archivedAt ||
      nextWallet.deletedAt ||
      nextWallet.provider
    ) {
      throw domainError('Chọn ví nguồn thủ công đang hoạt động của bạn.');
    }

    const oldDelta = entry.isExpense ? -entry.amountVnd : entry.amountVnd;
    const newDelta = entry.isExpense ? -amountVnd : amountVnd;
    if (oldWallet.id === nextWallet.id) {
      if (
        oldWallet.balanceVnd - oldDelta + newDelta < 0 ||
        oldWallet.balanceVnd - oldDelta + newDelta > 1_000_000_000_000_000
      ) {
        throw domainError('Số dư sau giao dịch không hợp lệ.');
      }
      oldWallet.balanceVnd = oldWallet.balanceVnd - oldDelta + newDelta;
    } else {
      if (
        oldWallet.balanceVnd - oldDelta < 0 ||
        oldWallet.balanceVnd - oldDelta > 1_000_000_000_000_000 ||
        nextWallet.balanceVnd + newDelta < 0 ||
        nextWallet.balanceVnd + newDelta > 1_000_000_000_000_000
      ) {
        throw domainError('Số dư sau giao dịch không hợp lệ.');
      }
      oldWallet.balanceVnd -= oldDelta;
      nextWallet.balanceVnd += newDelta;
    }

    entry.sourceWalletId = nextWallet.id;
    entry.purposeWalletId = purposeWalletId;
    entry.amountVnd = amountVnd;
    entry.occurredAt = occurredAt;
    entry.note = note;
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 200, toEntrySummary(entry));
    return true;
  }

  // --- Internal Transfers ---
  const transferMatch = pathname.match(
    /^\/api\/v1\/ledger\/internal-transfers\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i,
  );
  if (method === 'DELETE' && transferMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const transferId = transferMatch[1].toLowerCase();
    const ineligible =
      'Chỉ xóa được khoản chuyển nội bộ giữa hai ví thủ công đang sử dụng.';
    const legs = user.entries.filter(
      /** Finds both stored transfer legs. @param entry Ledger entry. @returns Whether the transfer matches. */
      (entry) => entry.transferId === transferId,
    );
    if (legs.length === 0) {
      throw domainError('Không tìm thấy khoản chuyển nội bộ.');
    }

    const active = legs.filter(
      /** Keeps visible transfer legs. @param entry Ledger entry. @returns Whether the entry is active. */
      (entry) => !entry.isDeleted,
    );
    if (active.length === 0) {
      sendNoContent(res);
      return true;
    }

    const outgoing = active.find(
      /** Finds the outgoing leg. @param entry Ledger entry. @returns Whether the entry is outgoing. */
      (entry) => entry.isExpense,
    );
    const incoming = active.find(
      /** Finds the incoming leg. @param entry Ledger entry. @returns Whether the entry is incoming. */
      (entry) => !entry.isExpense,
    );
    if (
      active.length !== 2 ||
      !outgoing ||
      !incoming ||
      outgoing.amountVnd !== incoming.amountVnd ||
      outgoing.sourceWalletId === incoming.sourceWalletId
    ) {
      throw domainError(ineligible);
    }

    /** Loads the active manual wallet for an eligible transfer leg. @param entry Ledger entry. @returns The wallet to reverse. */
    function transferWallet(entry) {
      const wallet = user.sourceWallets.find(
        /** Matches the wallet for this transfer leg. @param source Source wallet. @returns Whether the wallet matches. */
        (source) => source.id === entry.sourceWalletId,
      );
      if (
        entry.providerEventId != null ||
        entry.goalId != null ||
        !wallet ||
        wallet.provider != null ||
        wallet.archivedAt ||
        wallet.deletedAt ||
        hasLinkedOccurrence(user, entry.id)
      ) {
        throw domainError(ineligible);
      }
      return wallet;
    }

    const from = transferWallet(outgoing);
    const to = transferWallet(incoming);
    const fromBalance = from.balanceVnd + outgoing.amountVnd;
    const toBalance = to.balanceVnd - incoming.amountVnd;
    if (
      fromBalance < 0 ||
      fromBalance > 1_000_000_000_000_000 ||
      toBalance < 0 ||
      toBalance > 1_000_000_000_000_000
    ) {
      throw domainError('Số dư sau giao dịch không hợp lệ.');
    }

    from.balanceVnd = fromBalance;
    to.balanceVnd = toBalance;
    outgoing.isDeleted = true;
    incoming.isDeleted = true;
    evaluateFinancialNotifications(store, auth.userId);
    sendNoContent(res);
    return true;
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/ledger/internal-transfers/manual'
  ) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    if (!isUuid(body.requestId)) {
      throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
    }
    if (!isUuid(body.fromWalletId) || !isUuid(body.toWalletId)) {
      throw validationError('fromWalletId', 'Chọn hai ví nguồn hợp lệ.');
    }
    if (body.fromWalletId === body.toWalletId) {
      throw domainError('Ví chuyển và ví nhận phải khác nhau.');
    }
    const amountVnd = requirePositiveVnd(body.amountVnd, 'amountVnd');
    const occurredAt = normalizeOccurredAt(store, body.occurredAt);
    const note = normalizeNote(body.note);

    const fingerprintPayload = {
      fromWalletId: body.fromWalletId,
      toWalletId: body.toWalletId,
      amountVnd,
      occurredAt: body.occurredAt,
      note,
    };
    const replay = store.checkIdempotency(
      auth.userId,
      'ledger:transfer',
      body.requestId,
      fingerprintPayload,
    );
    if (replay) {
      sendJson(res, 200, replay);
      return true;
    }

    const fromWallet = user.sourceWallets.find(
      /** Finds source wallet to debit.
       * @param item Source wallet.
       * @returns Match flag.
       */
      (item) => item.id === body.fromWalletId,
    );
    const toWallet = user.sourceWallets.find(
      /** Finds destination wallet to credit.
       * @param item Source wallet.
       * @returns Match flag.
       */
      (item) => item.id === body.toWalletId,
    );
    if (
      !fromWallet ||
      !toWallet ||
      fromWallet.archivedAt ||
      fromWallet.deletedAt ||
      fromWallet.provider ||
      toWallet.archivedAt ||
      toWallet.deletedAt ||
      toWallet.provider
    ) {
      throw domainError('Cả hai ví phải là ví thủ công đang hoạt động.');
    }
    if (fromWallet.balanceVnd < amountVnd) {
      throw domainError('Số dư ví chuyển không đủ.');
    }
    if (toWallet.balanceVnd + amountVnd > 1_000_000_000_000_000) {
      throw domainError('Số dư sau giao dịch không hợp lệ.');
    }
    chargeManualQuota(store, auth.userId, 2);

    fromWallet.balanceVnd -= amountVnd;
    toWallet.balanceVnd += amountVnd;
    const transferId = crypto.randomUUID();
    user.entries.push(
      {
        id: crypto.randomUUID(),
        sourceWalletId: fromWallet.id,
        purposeWalletId: null,
        amountVnd,
        isExpense: true,
        occurredAt,
        note: note ?? `Chuyển sang ${toWallet.name}`,
        providerEventId: null,
        isClassified: true,
        transferId,
        goalId: null,
        isDeleted: false,
      },
      {
        id: crypto.randomUUID(),
        sourceWalletId: toWallet.id,
        purposeWalletId: null,
        amountVnd,
        isExpense: false,
        occurredAt,
        note: note ?? `Nhận từ ${fromWallet.name}`,
        providerEventId: null,
        isClassified: true,
        transferId,
        goalId: null,
        isDeleted: false,
      },
    );
    const result = { transferId };
    store.saveIdempotency(
      auth.userId,
      'ledger:transfer',
      body.requestId,
      fingerprintPayload,
      result,
    );
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 200, result);
    return true;
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/ledger/internal-transfers/pair'
  ) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    if (!isUuid(body.outgoingId) || !isUuid(body.incomingId)) {
      throw validationError('outgoingId', 'Chọn hai giao dịch đối ứng hợp lệ.');
    }
    const outgoing = user.entries.find(
      /** Finds outgoing ledger entry.
       * @param item Entry.
       * @returns Match flag.
       */
      (item) => item.id === body.outgoingId && !item.isDeleted,
    );
    const incoming = user.entries.find(
      /** Finds incoming ledger entry.
       * @param item Entry.
       * @returns Match flag.
       */
      (item) => item.id === body.incomingId && !item.isDeleted,
    );
    if (
      !outgoing ||
      !incoming ||
      outgoing.id === incoming.id ||
      outgoing.sourceWalletId === incoming.sourceWalletId ||
      !outgoing.isExpense ||
      incoming.isExpense ||
      outgoing.amountVnd !== incoming.amountVnd
    ) {
      throw domainError(
        'Chọn hai giao dịch ngược chiều, cùng số tiền và khác ví nguồn.',
      );
    }
    if (outgoing.transferId && incoming.transferId === outgoing.transferId) {
      sendJson(res, 200, { transferId: outgoing.transferId });
      return true;
    }
    if (
      outgoing.transferId ||
      incoming.transferId ||
      outgoing.goalId ||
      incoming.goalId ||
      (!outgoing.providerEventId && !incoming.providerEventId)
    ) {
      throw domainError(
        'Cặp phải có ít nhất một giao dịch đồng bộ và chưa thuộc cặp khác.',
      );
    }
    if (
      hasLinkedOccurrence(user, outgoing.id) ||
      hasLinkedOccurrence(user, incoming.id)
    ) {
      throw domainError('Hủy xác nhận kỳ trước khi ghép giao dịch nội bộ.');
    }
    for (const entry of [outgoing, incoming]) {
      if (entry.providerEventId && entry.isClassified) {
        throw domainError(
          'Giao dịch đồng bộ đã phân loại không thể ghép thành chuyển nội bộ.',
        );
      }
      const wallet = user.sourceWallets.find(
        /** Finds the entry's active source. @param item Source wallet. @returns Whether it owns the entry. */
        (item) => item.id === entry.sourceWalletId,
      );
      if (!wallet || wallet.archivedAt || wallet.deletedAt) {
        throw domainError('Giao dịch thuộc ví đã lưu trữ.');
      }
      if (!entry.providerEventId && wallet.provider !== null) {
        throw domainError(
          'Giao dịch thủ công của ví đã liên kết ngân hàng chỉ được xem.',
        );
      }
    }
    const transferId = crypto.randomUUID();
    outgoing.transferId = transferId;
    outgoing.purposeWalletId = null;
    outgoing.isClassified = true;
    incoming.transferId = transferId;
    incoming.purposeWalletId = null;
    incoming.isClassified = true;
    syncUnclassifiedNotification(store, auth.userId);
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 200, { transferId });
    return true;
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/ledger/internal-transfers/manual-counterpart'
  ) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    if (!isUuid(body.linkedEntryId) || !isUuid(body.manualWalletId)) {
      throw validationError(
        'linkedEntryId',
        'Thiếu giao dịch liên kết hoặc ví thủ công đối ứng.',
      );
    }
    const linked = user.entries.find(
      /** Finds linked synced entry.
       * @param item Entry.
       * @returns Match flag.
       */
      (item) => item.id === body.linkedEntryId && !item.isDeleted,
    );
    const manualWallet = user.sourceWallets.find(
      /** Finds manual counterpart wallet.
       * @param item Source wallet.
       * @returns Match flag.
       */
      (item) => item.id === body.manualWalletId,
    );
    if (
      !linked ||
      !linked.providerEventId ||
      linked.transferId ||
      linked.goalId ||
      linked.isClassified
    ) {
      throw domainError(
        'Giao dịch đồng bộ không ở trạng thái chờ phân loại để tạo đối ứng.',
      );
    }
    if (hasLinkedOccurrence(user, linked.id)) {
      throw domainError('Hủy xác nhận kỳ trước khi tạo giao dịch đối ứng.');
    }
    if (
      !manualWallet ||
      manualWallet.archivedAt ||
      manualWallet.deletedAt ||
      manualWallet.provider
    ) {
      throw domainError('Chọn ví thủ công đang hoạt động làm đối ứng.');
    }
    const counterpartIsExpense = !linked.isExpense;
    const delta = counterpartIsExpense ? -linked.amountVnd : linked.amountVnd;
    if (
      manualWallet.balanceVnd + delta < 0 ||
      manualWallet.balanceVnd + delta > 1_000_000_000_000_000
    ) {
      throw domainError('Số dư ví thủ công đối ứng không đủ.');
    }
    chargeManualQuota(store, auth.userId, 1);

    manualWallet.balanceVnd += delta;
    const transferId = crypto.randomUUID();
    linked.transferId = transferId;
    linked.purposeWalletId = null;
    linked.isClassified = true;
    user.entries.push({
      id: crypto.randomUUID(),
      sourceWalletId: manualWallet.id,
      purposeWalletId: null,
      amountVnd: linked.amountVnd,
      isExpense: counterpartIsExpense,
      occurredAt: linked.occurredAt,
      note: linked.note ?? 'Đối ứng chuyển nội bộ',
      providerEventId: null,
      isClassified: true,
      transferId,
      goalId: null,
      isDeleted: false,
    });
    syncUnclassifiedNotification(store, auth.userId);
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 200, { transferId });
    return true;
  }

  // --- SePay OAuth Status (disabled in local XePay mock server) ---
  if (method === 'GET' && pathname === '/api/v1/sepay/status') {
    requireAuth(store, req, 'User');
    sendJson(res, 200, {
      oAuthEnabled: false,
      xePayEnabled: true,
      connected: false,
      connectedAt: null,
      webhookRegistered: false,
    });
    return true;
  }

  // --- SePay webhook heal (BUG-08): no SePay connection exists in the local mock, so healing is a no-op ---
  if (method === 'POST' && pathname === '/api/v1/sepay/heal') {
    requireAuth(store, req, 'User');
    sendJson(res, 200, {
      oAuthEnabled: false,
      xePayEnabled: true,
      connected: false,
      connectedAt: null,
      webhookRegistered: false,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/sepay/webhook-secret/rotate') {
    requireAuth(store, req, 'User');
    throw new MockHttpError(409, 'Bạn chưa kết nối tài khoản SePay.');
  }

  // --- XePay Management ---
  if (method === 'GET' && pathname === '/api/v1/xepay/accounts') {
    const auth = requireAuth(store, req, 'User');
    const available = [];
    for (const ext of store.xepayAccounts.values()) {
      if (
        isXePayAccountVisible(ext.id, auth.userId) &&
        !isProviderAccountLinked(store, ext.id)
      ) {
        available.push({
          id: ext.id,
          name: ext.name,
          balanceVnd: ext.balanceVnd,
          asOf: ext.asOf,
        });
      }
    }
    sendJson(res, 200, available);
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/xepay/accounts') {
    const auth = requireAuth(store, req, 'User');
    const body = await readJsonBody(req);
    const institution =
      typeof body.institution === 'string'
        ? body.institution.trim().toLowerCase()
        : '';
    if (!ALLOWED_INSTITUTIONS.has(institution)) {
      throw validationError('institution', 'Đơn vị tài chính không hợp lệ.');
    }
    const name = requireTrimmedText(body.name, 'name', 100, 'Tên tài khoản');
    const openingBalanceVnd = requireNonNegativeVnd(
      body.openingBalanceVnd ?? 0,
      'openingBalanceVnd',
    );
    const id = `${institution}-${auth.userId}-${crypto.randomUUID().slice(0, 8)}`;
    const ext = {
      id,
      name,
      balanceVnd: openingBalanceVnd,
      asOf: store.nowIso(),
    };
    store.xepayAccounts.set(id, ext);
    store.xepayMovements.set(id, []);
    sendJson(res, 200, ext);
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/xepay/links') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    const accountId =
      typeof body.accountId === 'string' ? body.accountId.trim() : '';
    const ext = store.xepayAccounts.get(accountId);
    if (!ext || !isXePayAccountVisible(ext.id, auth.userId)) {
      throw domainError('Không tìm thấy tài khoản XePay phù hợp.');
    }
    if (isProviderAccountLinked(store, ext.id)) {
      throw domainError('Tài khoản XePay này đã được liên kết.');
    }
    if (
      body.expectedProviderBalanceVnd !== undefined &&
      body.expectedProviderBalanceVnd !== null &&
      body.expectedProviderBalanceVnd !== ext.balanceVnd
    ) {
      throw domainError(
        'Số dư từ XePay đã thay đổi. Vui lòng tải lại trước khi xác nhận liên kết.',
      );
    }

    const inst = ext.id.split('-')[0] ?? '';
    const sourceType = EWALLET_INSTITUTIONS.has(inst) ? 'ewallet' : 'bank';
    const nowIso = store.nowIso();

    if (body.existingWalletId) {
      if (!isUuid(body.existingWalletId)) {
        throw validationError(
          'existingWalletId',
          'Mã ví hiện tại không hợp lệ.',
        );
      }
      const wallet = user.sourceWallets.find(
        /** Finds existing manual wallet to convert.
         * @param item Source wallet.
         * @returns Match flag.
         */
        (item) => item.id === body.existingWalletId,
      );
      if (!wallet || wallet.archivedAt || wallet.deletedAt || wallet.provider) {
        throw domainError('Chọn ví nguồn thủ công đang hoạt động để liên kết.');
      }
      if (
        body.expectedManualBalanceVnd !== undefined &&
        body.expectedManualBalanceVnd !== null &&
        wallet.balanceVnd !== body.expectedManualBalanceVnd
      ) {
        throw domainError(
          'Số dư hiện tại của ví thủ công đã thay đổi. Vui lòng kiểm tra lại.',
        );
      }
      if (body.name) {
        const nextName = requireTrimmedText(
          body.name,
          'name',
          100,
          'Tên ví nguồn',
        );
        const normalized = normalizeWalletName(nextName);
        const duplicate = user.sourceWallets.some(
          /** Checks linked wallet rename uniqueness.
           * @param item Source wallet.
           * @returns Duplicate flag.
           */
          (item) =>
            item.id !== wallet.id &&
            item.deletedAt === null &&
            normalizeWalletName(item.name) === normalized,
        );
        if (duplicate) {
          throw domainError('Tên ví nguồn đã tồn tại.');
        }
        wallet.name = nextName;
      }
      wallet.provider = 'xepay';
      wallet.providerAccountId = ext.id;
      wallet.linkedAt = nowIso;
      wallet.sourceType = sourceType;
      wallet.balanceVnd = ext.balanceVnd;
      wallet.balanceConfirmedAt = ext.asOf;
      wallet.awaitingReconciliation = false;
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, toWalletSummary(wallet));
      return true;
    }

    const name = requireTrimmedText(
      body.name ?? ext.name,
      'name',
      100,
      'Tên ví nguồn',
    );
    const normalized = normalizeWalletName(name);
    const duplicate = user.sourceWallets.some(
      /** Checks new linked wallet name uniqueness.
       * @param item Source wallet.
       * @returns Duplicate flag.
       */
      (item) =>
        item.deletedAt === null &&
        normalizeWalletName(item.name) === normalized,
    );
    if (duplicate) {
      throw domainError('Tên ví nguồn đã tồn tại.');
    }

    assertWalletQuota(user, true);
    const wallet = {
      id: crypto.randomUUID(),
      name,
      balanceVnd: ext.balanceVnd,
      provider: 'xepay',
      awaitingReconciliation: false,
      providerAccountId: ext.id,
      sourceType,
      color: '#0F766E',
      icon: sourceType,
      balanceConfirmedAt: ext.asOf,
      archivedAt: null,
      deletedAt: null,
      excludeBalanceUntil: null,
      linkedAt: nowIso,
    };
    user.sourceWallets.push(wallet);
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 200, toWalletSummary(wallet));
    return true;
  }

  const syncMatch = pathname.match(/^\/api\/v1\/xepay\/links\/([^/]+)\/sync$/);
  if (method === 'POST' && syncMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const walletId = syncMatch[1];
    if (!isUuid(walletId)) {
      throw validationError('walletId', 'Mã ví liên kết không hợp lệ.');
    }
    const wallet = user.sourceWallets.find(
      /** Finds linked wallet by ID.
       * @param item Source wallet.
       * @returns Match flag.
       */
      (item) => item.id === walletId,
    );
    if (
      !wallet ||
      wallet.archivedAt ||
      wallet.deletedAt ||
      wallet.provider !== 'xepay' ||
      !wallet.providerAccountId
    ) {
      throw domainError('Chọn ví nguồn đã liên kết XePay đang hoạt động.');
    }

    const ext = store.xepayAccounts.get(wallet.providerAccountId);
    if (!ext) {
      wallet.awaitingReconciliation = true;
      store.publishNotification(auth.userId, {
        kind: 'sync-error',
        deduplicationKey: `sync-error:${wallet.id}`,
        title: `Lỗi đồng bộ ví ${wallet.name}`,
        message: 'Không thể kết nối tài khoản XePay. Vui lòng thử đồng bộ lại.',
        targetType: 'source',
        targetId: wallet.id,
        conditionActive: true,
      });
      throw new MockHttpError(
        502,
        'Không thể đồng bộ từ XePay lúc này. Vui lòng thử lại.',
        undefined,
        'Bad Gateway',
      );
    }

    const movements = store.xepayMovements.get(ext.id) ?? [];
    for (const movement of movements) {
      applyBankMovement(store, auth.userId, wallet, movement);
    }
    wallet.balanceVnd = ext.balanceVnd;
    wallet.balanceConfirmedAt = store.nowIso();
    wallet.awaitingReconciliation = false;
    wallet.excludeBalanceUntil = null;
    store.resolveNotifications(auth.userId, 'source', wallet.id);
    evaluateFinancialNotifications(store, auth.userId);
    sendJson(res, 200, toWalletSummary(wallet));
    return true;
  }

  return false;
}
