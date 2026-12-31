/** Purpose: Maintain stateful per-user mock data, deterministic scenarios, UTC+7 clock and cross-module invariants. */
import crypto from 'node:crypto';
import {
  addMonthsDateOnly,
  domainError,
  hashPayload,
  shiftDateOnly,
  toVietnamIso,
} from './http-helpers.mjs';

export const NOTIFICATION_KINDS = [
  'upcoming',
  'due',
  'overdue',
  'budget-near',
  'budget-exceeded',
  'allocation-shortfall',
  'funds-shortfall',
  'sync-error',
  'unclassified',
  'password-changed',
  'new-device',
  'forecast-overspend',
  'runway-low',
];

export const SEED_IDS = {
  userId: '11111111-1111-4111-8111-111111111111',
  emptyUserId: '22222222-2222-4222-8222-222222222222',
  lockedUserId: '33333333-3333-4333-8333-333333333333',
  modId: '99999999-9999-4999-8999-999999999999',
  walletCash: 'a1000000-0000-4000-8000-000000000001',
  walletBank: 'a1000000-0000-4000-8000-000000000002',
  walletLinked: 'a1000000-0000-4000-8000-000000000003',
  purposeFood: 'b1000000-0000-4000-8000-000000000001',
  purposeHome: 'b1000000-0000-4000-8000-000000000002',
  purposeTravel: 'b1000000-0000-4000-8000-000000000003',
  goalReserve: 'c1000000-0000-4000-8000-000000000001',
  periodCurrent: 'd1000000-0000-4000-8000-000000000001',
  scheduleRent: 'e1000000-0000-4000-8000-000000000001',
  scheduleInternet: 'e1000000-0000-4000-8000-000000000002',
  occurrenceRent: 'f1000000-0000-4000-8000-000000000001',
  occurrenceInternet: 'f1000000-0000-4000-8000-000000000002',
};

/** Creates an empty user financial state bucket.
 * @returns Fresh per-user module state.
 */
export function createEmptyUserBucket() {
  const preferences = new Map();
  for (const kind of NOTIFICATION_KINDS) {
    preferences.set(kind, false);
  }
  return {
    sourceWallets: [],
    purposeWallets: [],
    entries: [],
    budgetPlan: null,
    upcomingBudgetPlan: null,
    periods: [],
    allocations: [],
    automaticGrants: [],
    goals: [],
    goalExpenses: new Map(),
    schedules: [],
    occurrences: [],
    notifications: [],
    notificationPreferences: preferences,
    emailDeliveries: [],
    pumiDrafts: [],
    pumiInteractions: [],
    idempotency: new Map(),
    dailyManualCounts: new Map(),
  };
}

/** Cancels pending or sending email deliveries matching one notification ID or a set of IDs.
 * @param user Owner mock state bucket.
 * @param notificationIds Single notification UUID or Set of notification UUIDs.
 * @returns Nothing.
 */
export function cancelPendingDeliveries(user, notificationIds) {
  const isSet = notificationIds instanceof Set;
  for (const delivery of user.emailDeliveries) {
    const matched = isSet
      ? notificationIds.has(delivery.notificationId)
      : delivery.notificationId === notificationIds;
    if (
      matched &&
      (delivery.status === 'pending' || delivery.status === 'sending')
    ) {
      delivery.status = 'cancelled';
    }
  }
}

/** Creates and initializes the mock API state container.
 * @param initialScenario Initial scenario name.
 * @param fixedNowIso Optional fixed ISO timestamp for deterministic tests.
 * @returns Stateful mock store with helper methods.
 */
export function createMockStore(
  initialScenario = 'seeded',
  fixedNowIso = null,
) {
  const store = {
    scenario: initialScenario,
    fixedNowMs: fixedNowIso ? Date.parse(fixedNowIso) : null,
    accounts: new Map(),
    avatars: new Map(),
    sessions: new Map(),
    otpChallenges: [],
    knownDevices: new Map(),
    modHistory: [],
    userActivities: [],
    modAlerts: [],
    googleClientId: null,
    googleTokens: new Map(),
    zaloEnabled: false,
    zaloCodes: new Map(),
    zaloStates: new Map(),
    zaloBotEnabled: false,
    zaloBotLinks: new Map(),
    zaloBotLinkCodes: new Map(),
    telegramBotEnabled: false,
    telegramBotLinks: new Map(),
    telegramBotLinkCodes: new Map(),
    users: new Map(),
    xepayAccounts: new Map(),
    xepayMovements: new Map(),
    faults: [],
    requestLog: [],

    /** Returns the active current timestamp in Unix milliseconds.
     * @returns Milliseconds since Unix epoch.
     */
    nowMs() {
      return store.fixedNowMs ?? Date.now();
    },

    /** Returns the active current timestamp formatted in UTC+7.
     * @returns ISO timestamp with +07:00 offset.
     */
    nowIso() {
      return toVietnamIso(store.nowMs());
    },

    /** Returns the active business date in YYYY-MM-DD (UTC+7).
     * @returns Business calendar date string.
     */
    todayDate() {
      return store.nowIso().slice(0, 10);
    },

    /** Ensures and returns the per-user state bucket for an owner UUID.
     * @param userId Owner account UUID.
     * @returns User module state bucket.
     */
    bucket(userId) {
      let existing = store.users.get(userId);
      if (!existing) {
        existing = createEmptyUserBucket();
        store.users.set(userId, existing);
      }
      return existing;
    },

    /** Publishes or updates a deduplicated in-app notification for a user.
     * @param userId Target account UUID.
     * @param spec Notification details.
     * @returns Created or updated notification object.
     */
    publishNotification(userId, spec) {
      const user = store.bucket(userId);
      const nextActive = spec.conditionActive ?? true;
      const nowIso = store.nowIso();

      if (nextActive) {
        if (spec.targetType === 'occurrence' && spec.targetId) {
          for (const item of user.notifications) {
            if (
              item.targetType === 'occurrence' &&
              item.targetId === spec.targetId &&
              item.kind !== spec.kind &&
              item.conditionActive
            ) {
              item.conditionActive = false;
              cancelPendingDeliveries(user, item.id);
            }
          }
        } else if (spec.targetType === 'unclassified') {
          for (const item of user.notifications) {
            if (
              item.targetType === 'unclassified' &&
              item.targetId === (spec.targetId ?? null) &&
              item.deduplicationKey !== spec.deduplicationKey &&
              item.conditionActive
            ) {
              item.conditionActive = false;
              cancelPendingDeliveries(user, item.id);
            }
          }
        }
      }

      let noticeIndex = -1;
      for (let i = 0; i < user.notifications.length; i += 1) {
        if (user.notifications[i].deduplicationKey === spec.deduplicationKey) {
          noticeIndex = i;
          break;
        }
      }
      if (noticeIndex >= 0) {
        const notice = user.notifications[noticeIndex];
        const wasActive = notice.conditionActive;
        notice.title = spec.title;
        notice.message = spec.message;
        notice.conditionActive = nextActive;
        if (!nextActive && wasActive) {
          cancelPendingDeliveries(user, notice.id);
        } else if (!wasActive && nextActive) {
          // THUC-BUG-01: Re-arming a resolved notification refreshes createdAt, clears readAt, floats it newest-first, and re-delivers email if enabled.
          notice.createdAt = nowIso;
          notice.readAt = null;
          if (noticeIndex > 0) {
            user.notifications.splice(noticeIndex, 1);
            user.notifications.unshift(notice);
          }
          if (user.notificationPreferences.get(notice.kind) === true) {
            const existingDelivery = user.emailDeliveries.find(
              /** Finds existing email delivery for the re-armed notification.
               * @param item Email delivery record.
               * @returns Whether delivery matches the notification.
               */
              (item) => item.notificationId === notice.id,
            );
            if (existingDelivery) {
              existingDelivery.status = 'sent';
              existingDelivery.attempts = 1;
              existingDelivery.nextAttemptAt = nowIso;
              existingDelivery.sentAt = nowIso;
              existingDelivery.lastError = null;
            } else {
              user.emailDeliveries.unshift({
                id: crypto.randomUUID(),
                notificationId: notice.id,
                status: 'sent',
                attempts: 1,
                nextAttemptAt: nowIso,
                sentAt: nowIso,
                lastError: null,
              });
            }
          }
        }
        return notice;
      }
      const created = {
        id: crypto.randomUUID(),
        deduplicationKey: spec.deduplicationKey,
        kind: spec.kind,
        title: spec.title,
        message: spec.message,
        targetType: spec.targetType,
        targetId: spec.targetId ?? null,
        conditionActive: nextActive,
        createdAt: nowIso,
        readAt: null,
      };
      user.notifications.unshift(created);
      if (nextActive && user.notificationPreferences.get(spec.kind) === true) {
        user.emailDeliveries.unshift({
          id: crypto.randomUUID(),
          notificationId: created.id,
          status: 'sent',
          attempts: 1,
          nextAttemptAt: nowIso,
          sentAt: nowIso,
          lastError: null,
        });
      }
      return created;
    },

    /** Marks matching active notifications as resolved (conditionActive = false).
     * @param userId Target account UUID.
     * @param targetType Notification targetType.
     * @param targetId Optional target UUID.
     * @param deduplicationKey Optional exact notification key to avoid resolving unrelated conditions.
     * @returns Nothing.
     */
    resolveNotifications(
      userId,
      targetType,
      targetId = null,
      deduplicationKey = null,
    ) {
      const user = store.bucket(userId);
      for (const notice of user.notifications) {
        if (
          notice.targetType === targetType &&
          (deduplicationKey === null ||
            notice.deduplicationKey === deduplicationKey) &&
          (targetId === null || notice.targetId === targetId) &&
          notice.conditionActive
        ) {
          notice.conditionActive = false;
          cancelPendingDeliveries(user, notice.id);
        }
      }
    },

    /** Checks or records an idempotent operation by scope and requestId.
     * @param userId Owner account UUID.
     * @param scope Operation namespace.
     * @param requestId Client-generated UUID.
     * @param payload Semantic request payload to fingerprint.
     * @returns Existing cached response or null when first seen.
     */
    checkIdempotency(userId, scope, requestId, payload) {
      const user = store.bucket(userId);
      const key = `${scope}:${requestId}`;
      const fingerprint = hashPayload(payload);
      const found = user.idempotency.get(key);
      if (!found) {
        return null;
      }
      if (found.fingerprint !== fingerprint) {
        throw domainError(
          'Mã yêu cầu đã được sử dụng với nội dung giao dịch khác.',
        );
      }
      return found.response;
    },

    /** Saves an idempotent response for future retries with the same requestId.
     * @param userId Owner account UUID.
     * @param scope Operation namespace.
     * @param requestId Client-generated UUID.
     * @param payload Semantic request payload to fingerprint.
     * @param response Serialized response object to replay.
     * @returns Nothing.
     */
    saveIdempotency(userId, scope, requestId, payload, response) {
      const user = store.bucket(userId);
      const key = `${scope}:${requestId}`;
      user.idempotency.set(key, {
        fingerprint: hashPayload(payload),
        response: JSON.parse(JSON.stringify(response)),
      });
    },

    /** Resets the entire mock store to a named deterministic scenario.
     * @param scenario Scenario identifier.
     * @param nextNowIso Optional fixed ISO timestamp (UTC+7).
     * @returns Summary of the reset state.
     */
    reset(scenario = 'seeded', nextNowIso = null) {
      store.scenario = scenario;
      store.fixedNowMs = nextNowIso ? Date.parse(nextNowIso) : null;
      store.accounts.clear();
      store.avatars.clear();
      store.sessions.clear();
      store.otpChallenges.length = 0;
      store.knownDevices.clear();
      store.modHistory.length = 0;
      store.userActivities.length = 0;
      store.modAlerts.length = 0;
      store.googleClientId = null;
      store.googleTokens.clear();
      store.zaloEnabled = false;
      store.zaloCodes.clear();
      store.zaloStates.clear();
      store.zaloBotEnabled = false;
      store.zaloBotLinks.clear();
      store.zaloBotLinkCodes.clear();
      store.telegramBotEnabled = false;
      store.telegramBotLinks.clear();
      store.telegramBotLinkCodes.clear();
      store.users.clear();
      store.xepayAccounts.clear();
      store.xepayMovements.clear();
      store.faults.length = 0;
      store.requestLog.length = 0;
      seedStore(store, scenario);
      return {
        scenario: store.scenario,
        now: store.nowIso(),
        today: store.todayDate(),
      };
    },
  };

  store.reset(initialScenario, fixedNowIso);
  return store;
}

/** Computes total confirmed balance across active eligible source wallets.
 * @param store Mock store.
 * @param userId Owner UUID.
 * @returns Confirmed balance in VND.
 */
export function computeConfirmedBalance(store, userId) {
  const user = store.bucket(userId);
  const nowMs = store.nowMs();
  let total = 0;
  for (const wallet of user.sourceWallets) {
    if (wallet.archivedAt || wallet.deletedAt) {
      continue;
    }
    if (
      wallet.excludeBalanceUntil &&
      Date.parse(wallet.excludeBalanceUntil) > nowMs
    ) {
      continue;
    }
    total += confirmedWalletBalance(wallet);
  }
  return total;
}

/** Projects confirmed delta funds without counting unconfirmed income or unpaid imported expenses.
 * @param wallet Source wallet with optional SePay reconciliation baseline.
 * @returns Confirmed spendable balance in VND.
 */
export function confirmedWalletBalance(wallet) {
  return wallet.provider?.toLowerCase() === 'sepay' &&
    (wallet.requiresManualDeltaConfirmation || wallet.awaitingReconciliation)
    ? Math.max(
        0,
        Math.min(
          wallet.balanceVnd,
          wallet.confirmedBaselineVnd ?? wallet.balanceVnd,
        ) - (wallet.unappliedExpenseVnd ?? 0),
      )
    : wallet.balanceVnd;
}

/** Computes total reserved funds held across active savings goals.
 * @param store Mock store.
 * @param userId Owner UUID.
 * @returns Reserved goal balance in VND.
 */
export function computeReservedGoals(store, userId) {
  const user = store.bucket(userId);
  let total = 0;
  for (const goal of user.goals) {
    if (goal.status === 'active') {
      total += goal.savedVnd;
    }
  }
  return total;
}

/** Computes the BudgetSummary DTO for a given budget period.
 * @param store Mock store.
 * @param userId Owner UUID.
 * @param period Period record.
 * @returns BudgetSummary matching PlanningContracts.cs.
 */
export function computeBudgetSummary(store, userId, period) {
  const user = store.bucket(userId);
  const allocatedByPurpose = new Map();
  for (const row of user.allocations) {
    if (row.periodId === period.id) {
      allocatedByPurpose.set(
        row.purposeId,
        (allocatedByPurpose.get(row.purposeId) ?? 0) + row.amountVnd,
      );
    }
  }

  const spentByPurpose = new Map();
  for (const entry of user.entries) {
    if (
      entry.isDeleted ||
      entry.transferId ||
      !entry.isExpense ||
      !entry.purposeWalletId
    ) {
      continue;
    }
    const day = toVietnamIso(Date.parse(entry.occurredAt)).slice(0, 10);
    if (day >= period.startOn && day < period.endOnExclusive) {
      spentByPurpose.set(
        entry.purposeWalletId,
        (spentByPurpose.get(entry.purposeWalletId) ?? 0) + entry.amountVnd,
      );
    }
  }

  const lines = [];
  let totalRemaining = 0;
  for (const purpose of user.purposeWallets) {
    const allocatedVnd = allocatedByPurpose.get(purpose.id) ?? 0;
    const spentVnd = spentByPurpose.get(purpose.id) ?? 0;
    const remainingVnd = Math.max(allocatedVnd - spentVnd, 0);
    totalRemaining += remainingVnd;
    lines.push({
      purposeId: purpose.id,
      allocatedVnd,
      spentVnd,
      remainingVnd,
    });
  }

  const confirmedBalanceVnd = computeConfirmedBalance(store, userId);
  const reservedGoals = computeReservedGoals(store, userId);
  const totalReserved = totalRemaining + reservedGoals;
  const availableVnd = Math.max(confirmedBalanceVnd - totalReserved, 0);
  const shortfallVnd = Math.max(totalReserved - confirmedBalanceVnd, 0);

  return {
    periodId: period.id,
    startOn: period.startOn,
    endOnExclusive: period.endOnExclusive,
    confirmedBalanceVnd,
    availableVnd,
    shortfallVnd,
    lines,
  };
}

/** Finds the active open budget period covering today's business date.
 * @param store Mock store.
 * @param userId Owner UUID.
 * @returns Active BudgetPeriod or null.
 */
export function findCurrentPeriod(store, userId) {
  const user = store.bucket(userId);
  const today = store.todayDate();
  for (const period of user.periods) {
    if (period.startOn <= today && today < period.endOnExclusive) {
      return period;
    }
  }
  return null;
}

/** Evaluates budget thresholds and shortfall alerts after any financial mutation.
 * @param store Mock store.
 * @param userId Owner UUID.
 * @returns Nothing.
 */
export function evaluateFinancialNotifications(store, userId) {
  const user = store.bucket(userId);
  const period = findCurrentPeriod(store, userId);
  if (!period) {
    return;
  }
  const summary = computeBudgetSummary(store, userId, period);
  if (summary.shortfallVnd > 0) {
    store.publishNotification(userId, {
      kind: 'funds-shortfall',
      deduplicationKey: `funds-shortfall:${period.id}`,
      title: 'Thiếu nguồn bảo đảm ngân sách',
      message: `Đang thiếu ${summary.shortfallVnd.toLocaleString('vi-VN')} ₫ để bảo đảm ngân sách và quỹ mục tiêu.`,
      targetType: 'budget-period',
      targetId: period.id,
      conditionActive: true,
    });
  } else {
    // R2-MOCK-01 (#136): resolving funds-shortfall must preserve allocation-shortfall.
    store.resolveNotifications(
      userId,
      'budget-period',
      period.id,
      `funds-shortfall:${period.id}`,
    );
  }

  for (const line of summary.lines) {
    const purpose = user.purposeWallets.find(
      /** Finds purpose wallet by ID. @param item Purpose record. @returns Match flag. */
      (item) => item.id === line.purposeId,
    );
    if (!purpose) continue;
    // R2-MOCK-01 (#136): suspended wallets cannot keep budget threshold alerts active.
    const ratio =
      purpose.isActive && line.allocatedVnd > 0
        ? line.spentVnd / line.allocatedVnd
        : 0;
    if (ratio < 1) {
      store.resolveNotifications(
        userId,
        'purpose',
        purpose.id,
        `budget-exceeded:${period.id}:${purpose.id}`,
      );
    }
    if (ratio < 0.8 || ratio >= 1) {
      store.resolveNotifications(
        userId,
        'purpose',
        purpose.id,
        `budget-near:${period.id}:${purpose.id}`,
      );
    }
    if (ratio >= 1) {
      store.publishNotification(userId, {
        kind: 'budget-exceeded',
        deduplicationKey: `budget-exceeded:${period.id}:${purpose.id}`,
        title: `Ngân sách ${purpose.name} đã chạm hoặc vượt hạn mức`,
        message: `Đã chi ${line.spentVnd.toLocaleString('vi-VN')} ₫ trên hạn mức ${line.allocatedVnd.toLocaleString('vi-VN')} ₫.`,
        targetType: 'purpose',
        targetId: purpose.id,
        conditionActive: true,
      });
    } else if (ratio >= 0.8) {
      store.publishNotification(userId, {
        kind: 'budget-near',
        deduplicationKey: `budget-near:${period.id}:${purpose.id}`,
        title: `Ngân sách ${purpose.name} sắp hết`,
        message: `Đã dùng ${Math.round(ratio * 100)}% hạn mức kỳ này.`,
        targetType: 'purpose',
        targetId: purpose.id,
        conditionActive: true,
      });
    }
  }
}

/** Projects an internal Account record to the public AccountSummary DTO.
 * @param account Internal account record.
 * @returns Public AccountSummary object.
 */
export function toAccountSummary(account) {
  return {
    id: account.id,
    email: account.email,
    name: account.name,
    role: account.role,
    locked: account.locked,
    google: Boolean(account.googleSubject),
    zalo: Boolean(account.zaloSubject),
    telegram: Boolean(account.telegramSubject),
    hasPassword: Boolean(account.password),
    avatarUpdatedAt: account.avatarUpdatedAt ?? null,
  };
}

/** Projects an internal SourceWallet record to WalletSummary DTO.
 * @param wallet Internal source wallet record.
 * @returns Public WalletSummary object.
 */
export function toWalletSummary(wallet) {
  return {
    id: wallet.id,
    name: wallet.name,
    balanceVnd: wallet.balanceVnd,
    confirmedBalanceVnd: confirmedWalletBalance(wallet),
    provider: wallet.provider,
    awaitingReconciliation: wallet.awaitingReconciliation,
    providerAccountId: wallet.providerAccountId,
    sourceType: wallet.sourceType,
    color: wallet.color,
    icon: wallet.icon,
    balanceConfirmedAt: wallet.balanceConfirmedAt,
    archivedAt: wallet.archivedAt,
    deletedAt: wallet.deletedAt,
    excludeBalanceUntil: wallet.excludeBalanceUntil,
  };
}

/** Projects an internal Entry record to EntrySummary DTO.
 * @param entry Internal ledger entry.
 * @returns Public EntrySummary object.
 */
export function toEntrySummary(entry) {
  return {
    id: entry.id,
    sourceWalletId: entry.sourceWalletId,
    purposeWalletId: entry.purposeWalletId,
    amountVnd: entry.amountVnd,
    isExpense: entry.isExpense,
    occurredAt: entry.occurredAt,
    note: entry.note,
    providerEventId: entry.providerEventId,
    isClassified: entry.isClassified,
    transferId: entry.transferId,
    goalId: entry.goalId,
  };
}

/** Projects an internal Goal record to GoalSummary DTO.
 * @param goal Internal goal record.
 * @returns Public GoalSummary object.
 */
export function toGoalSummary(goal) {
  return {
    id: goal.id,
    name: goal.name,
    targetVnd: goal.targetVnd,
    savedVnd: goal.savedVnd,
    spentVnd: goal.spentVnd,
    status: goal.status,
    color: goal.color,
    icon: goal.icon,
  };
}

/** Projects an internal Notification record to NotificationSummary DTO.
 * @param notice Internal notification record.
 * @returns Public NotificationSummary object.
 */
export function toNotificationSummary(notice) {
  return {
    id: notice.id,
    kind: notice.kind,
    title: notice.title,
    message: notice.message,
    targetType: notice.targetType,
    targetId: notice.targetId,
    conditionActive: notice.conditionActive,
    createdAt: notice.createdAt,
    readAt: notice.readAt,
  };
}

/** Seeds default accounts, XePay catalog and scenario-specific financial data.
 * @param store Mock store being initialized.
 * @param scenario Scenario name.
 * @returns Nothing.
 */
function seedStore(store, scenario) {
  const today = store.todayDate();
  const monthStart = `${today.slice(0, 7)}-01`;
  const nextMonthStart = addMonthsDateOnly(monthStart, 1);
  const nowIso = store.nowIso();

  const accounts = [
    {
      id: SEED_IDS.userId,
      email: 'kimhuu@example.com',
      name: 'Trần Kim Hữu',
      password: 'PumoDemo!2026',
      role: 'User',
      locked: false,
    },
    {
      id: SEED_IDS.emptyUserId,
      email: 'empty@example.com',
      name: 'Tài khoản mới',
      password: 'PumoDemo!2026',
      role: 'User',
      locked: false,
    },
    {
      id: SEED_IDS.lockedUserId,
      email: 'locked@example.com',
      name: 'Người dùng bị khóa',
      password: 'PumoDemo!2026',
      role: 'User',
      locked: true,
    },
    {
      id: SEED_IDS.modId,
      email: 'mod@example.com',
      name: 'Quản trị viên Pumo',
      password: 'PumoMod!2026',
      role: 'Mod',
      locked: false,
    },
  ];
  for (const acc of accounts) {
    store.accounts.set(acc.id, acc);
    store.bucket(acc.id);
  }

  store.modHistory.push({
    modId: SEED_IDS.modId,
    userId: SEED_IDS.lockedUserId,
    locked: true,
    reason: 'Khóa mẫu phục vụ kiểm thử Mod Portal',
    createdAt: `${shiftDateOnly(today, -2)}T09:00:00+07:00`,
  });

  // Seed provider-neutral XePay accounts visible to all users (2-segment IDs pass IsVisible).
  const initialXePay = [
    {
      id: 'techcumbank-001',
      name: 'Techcumbank Chính',
      balanceVnd: 2_500_000,
      asOf: nowIso,
    },
    {
      id: 'nono-001',
      name: 'Ví điện tử NoNo',
      balanceVnd: 850_000,
      asOf: nowIso,
    },
    {
      id: 'mdbank-001',
      name: 'Mdbank Tiết kiệm',
      balanceVnd: 1_200_000,
      asOf: nowIso,
    },
  ];
  for (const ext of initialXePay) {
    store.xepayAccounts.set(ext.id, ext);
    store.xepayMovements.set(ext.id, []);
  }

  if (scenario === 'empty') {
    return;
  }

  const user = store.bucket(SEED_IDS.userId);
  user.sourceWallets.push(
    {
      id: SEED_IDS.walletCash,
      name: 'Tiền mặt',
      balanceVnd: 2_000_000,
      provider: null,
      awaitingReconciliation: false,
      providerAccountId: null,
      sourceType: 'cash',
      color: '#00583B',
      icon: 'cash',
      balanceConfirmedAt: null,
      archivedAt: null,
      deletedAt: null,
      excludeBalanceUntil: null,
      linkedAt: null,
    },
    {
      id: SEED_IDS.walletBank,
      name: 'Ngân hàng chính',
      balanceVnd: 8_000_000,
      provider: null,
      awaitingReconciliation: false,
      providerAccountId: null,
      sourceType: 'bank',
      color: '#1D4ED8',
      icon: 'bank',
      balanceConfirmedAt: null,
      archivedAt: null,
      deletedAt: null,
      excludeBalanceUntil: null,
      linkedAt: null,
    },
  );

  user.purposeWallets.push(
    {
      id: SEED_IDS.purposeFood,
      name: 'Ăn uống',
      isActive: true,
      color: '#00583B',
      icon: 'food',
    },
    {
      id: SEED_IDS.purposeHome,
      name: 'Nhà ở',
      isActive: true,
      color: '#2563EB',
      icon: 'home',
    },
    {
      id: SEED_IDS.purposeTravel,
      name: 'Đi lại',
      isActive: true,
      color: '#D97706',
      icon: 'travel',
    },
  );

  user.periods.push({
    id: SEED_IDS.periodCurrent,
    startOn: monthStart,
    endOnExclusive: nextMonthStart,
  });

  const foodAlloc = scenario === 'shortfall' ? 7_500_000 : 2_000_000;
  const homeAlloc = scenario === 'shortfall' ? 4_000_000 : 3_000_000;
  const travelAlloc = 800_000;
  const grantTs = `${monthStart}T00:05:00+07:00`;

  const allocRows = [
    {
      requestId: '10000000-0000-4000-8000-000000000001',
      purposeId: SEED_IDS.purposeFood,
      amountVnd: foodAlloc,
      createdAt: grantTs,
    },
    {
      requestId: '10000000-0000-4000-8000-000000000002',
      purposeId: SEED_IDS.purposeHome,
      amountVnd: homeAlloc,
      createdAt: grantTs,
    },
    {
      requestId: '10000000-0000-4000-8000-000000000003',
      purposeId: SEED_IDS.purposeTravel,
      amountVnd: travelAlloc,
      createdAt: grantTs,
    },
  ];
  for (const row of allocRows) {
    user.allocations.push({
      id: crypto.randomUUID(),
      periodId: SEED_IDS.periodCurrent,
      ...row,
    });
    user.automaticGrants.push({
      id: row.requestId,
      periodId: SEED_IDS.periodCurrent,
      targetId: row.purposeId,
      targetType: 'purpose',
      plannedVnd: row.amountVnd,
      grantedVnd: row.amountVnd,
      createdAt: grantTs,
    });
  }

  user.goals.push({
    id: SEED_IDS.goalReserve,
    name: 'Quỹ dự phòng',
    targetVnd: 5_000_000,
    savedVnd: 1_500_000,
    spentVnd: 0,
    status: 'active',
    color: '#00583B',
    icon: 'target',
  });

  user.budgetPlan = {
    effectiveFrom: nextMonthStart,
    cadence: 'month',
    items: [
      {
        targetId: SEED_IDS.purposeHome,
        targetType: 'purpose',
        amount: 3_000_000,
        priority: 0,
        auto: true,
      },
      {
        targetId: SEED_IDS.purposeFood,
        targetType: 'purpose',
        amount: 2_000_000,
        priority: 1,
        auto: true,
      },
      {
        targetId: SEED_IDS.purposeTravel,
        targetType: 'purpose',
        amount: 800_000,
        priority: 2,
        auto: false,
      },
      {
        targetId: SEED_IDS.goalReserve,
        targetType: 'goal',
        amount: 1_000_000,
        priority: 3,
        auto: true,
      },
    ],
  };

  // Seed 5 chronological entries in current month so OverviewPage ordering is verifiable.
  const d0 = monthStart;
  const d1 =
    shiftDateOnly(today, -3) < monthStart
      ? monthStart
      : shiftDateOnly(today, -3);
  const d2 =
    shiftDateOnly(today, -2) < monthStart
      ? monthStart
      : shiftDateOnly(today, -2);
  const d3 =
    shiftDateOnly(today, -1) < monthStart
      ? monthStart
      : shiftDateOnly(today, -1);

  const seedEntries = [
    {
      id: '20000000-0000-4000-8000-000000000001',
      sourceWalletId: SEED_IDS.walletBank,
      purposeWalletId: null,
      amountVnd: 10_000_000,
      isExpense: false,
      occurredAt: `${d0}T08:00:00+07:00`,
      note: 'Lương đầu tháng',
      providerEventId: null,
      isClassified: true,
      transferId: null,
      goalId: null,
      isDeleted: false,
    },
    {
      id: '20000000-0000-4000-8000-000000000002',
      sourceWalletId: SEED_IDS.walletBank,
      purposeWalletId: SEED_IDS.purposeHome,
      amountVnd: 2_000_000,
      isExpense: true,
      occurredAt: `${d1}T09:30:00+07:00`,
      note: 'Tiền nhà tháng này',
      providerEventId: null,
      isClassified: true,
      transferId: null,
      goalId: null,
      isDeleted: false,
    },
    {
      id: '20000000-0000-4000-8000-000000000003',
      sourceWalletId: SEED_IDS.walletCash,
      purposeWalletId: SEED_IDS.purposeFood,
      amountVnd: 120_000,
      isExpense: true,
      occurredAt: `${d2}T12:15:00+07:00`,
      note: 'Bữa trưa văn phòng',
      providerEventId: null,
      isClassified: true,
      transferId: null,
      goalId: null,
      isDeleted: false,
    },
    {
      id: '20000000-0000-4000-8000-000000000004',
      sourceWalletId: SEED_IDS.walletCash,
      purposeWalletId: SEED_IDS.purposeTravel,
      amountVnd: 85_000,
      isExpense: true,
      occurredAt: `${d3}T17:40:00+07:00`,
      note: 'Đổ xăng xe máy',
      providerEventId: null,
      isClassified: true,
      transferId: null,
      goalId: null,
      isDeleted: false,
    },
    {
      id: '20000000-0000-4000-8000-000000000005',
      sourceWalletId: SEED_IDS.walletCash,
      purposeWalletId: SEED_IDS.purposeFood,
      amountVnd: 65_000,
      isExpense: true,
      occurredAt: `${today}T08:15:00+07:00`,
      note: 'Cà phê sáng mới nhất',
      providerEventId: null,
      isClassified: true,
      transferId: null,
      goalId: null,
      isDeleted: false,
    },
  ];
  for (const item of seedEntries) {
    user.entries.push(item);
  }

  user.schedules.push(
    {
      id: SEED_IDS.scheduleRent,
      name: 'Tiền mạng Internet',
      expectedAmountVnd: 220_000,
      isExpense: true,
      frequency: 'monthly',
      interval: 1,
      expectedSourceId: SEED_IDS.walletBank,
      firstDueOn: today,
      nextDueOn: addMonthsDateOnly(today, 1),
      suggestedPurposeId: SEED_IDS.purposeHome,
      requiredGoalId: null,
      status: 'active',
    },
    {
      id: SEED_IDS.scheduleInternet,
      name: 'Đóng quỹ dự phòng tháng',
      expectedAmountVnd: 500_000,
      isExpense: true,
      frequency: 'monthly',
      interval: 1,
      expectedSourceId: SEED_IDS.walletCash,
      firstDueOn: shiftDateOnly(today, 3),
      nextDueOn: addMonthsDateOnly(shiftDateOnly(today, 3), 1),
      suggestedPurposeId: null,
      requiredGoalId: SEED_IDS.goalReserve,
      status: 'active',
    },
  );

  user.occurrences.push(
    {
      id: SEED_IDS.occurrenceRent,
      scheduleId: SEED_IDS.scheduleRent,
      dueOn: today,
      isExpense: true,
      expectedAmountVnd: 220_000,
      suggestedPurposeId: SEED_IDS.purposeHome,
      requiredGoalId: null,
      transactionId: null,
      isSkipped: false,
      expectedSourceId: SEED_IDS.walletBank,
      name: 'Tiền mạng Internet',
    },
    {
      id: SEED_IDS.occurrenceInternet,
      scheduleId: SEED_IDS.scheduleInternet,
      dueOn: shiftDateOnly(today, 3),
      isExpense: true,
      expectedAmountVnd: 500_000,
      suggestedPurposeId: null,
      requiredGoalId: SEED_IDS.goalReserve,
      transactionId: null,
      isSkipped: false,
      expectedSourceId: SEED_IDS.walletCash,
      name: 'Đóng quỹ dự phòng tháng',
    },
  );

  store.publishNotification(SEED_IDS.userId, {
    kind: 'due',
    deduplicationKey: `due:${SEED_IDS.occurrenceRent}`,
    title: 'Kỳ định kỳ đến hạn hôm nay',
    message: 'Tiền mạng Internet (220.000 ₫) đến hạn hôm nay.',
    targetType: 'occurrence',
    targetId: SEED_IDS.occurrenceRent,
    conditionActive: true,
  });

  if (scenario === 'pending-sync') {
    const linkedAccountId = 'techcumbank-001';
    user.sourceWallets.push({
      id: SEED_IDS.walletLinked,
      name: 'Techcumbank Liên kết',
      balanceVnd: 2_380_000,
      provider: 'xepay',
      awaitingReconciliation: false,
      providerAccountId: linkedAccountId,
      sourceType: 'bank',
      color: '#0F766E',
      icon: 'bank',
      balanceConfirmedAt: nowIso,
      archivedAt: null,
      deletedAt: null,
      excludeBalanceUntil: null,
      linkedAt: `${d1}T08:00:00+07:00`,
    });
    user.entries.push(
      {
        id: '20000000-0000-4000-8000-000000000091',
        sourceWalletId: SEED_IDS.walletLinked,
        purposeWalletId: null,
        amountVnd: 120_000,
        isExpense: true,
        occurredAt: `${today}T09:00:00+07:00`,
        note: 'Thanh toán siêu thị POS',
        providerEventId: 'xepay-evt-001',
        isClassified: false,
        transferId: null,
        goalId: null,
        isDeleted: false,
      },
      {
        id: '20000000-0000-4000-8000-000000000092',
        sourceWalletId: SEED_IDS.walletLinked,
        purposeWalletId: null,
        amountVnd: 350_000,
        isExpense: false,
        occurredAt: `${today}T09:10:00+07:00`,
        note: 'Nhận chuyển khoản đồng nghiệp',
        providerEventId: 'xepay-evt-002',
        isClassified: false,
        transferId: null,
        goalId: null,
        isDeleted: false,
      },
    );
    store.publishNotification(SEED_IDS.userId, {
      kind: 'unclassified',
      deduplicationKey: `unclassified:${today}`,
      title: 'Có giao dịch chờ phân loại',
      message: 'Bạn có 2 biến động đồng bộ từ XePay đang chờ phân loại.',
      targetType: 'unclassified',
      targetId: null,
      conditionActive: true,
    });
  }

  if (scenario === 'pumi-limit') {
    for (let i = 0; i < 14; i += 1) {
      user.pumiDrafts.push({
        id: crypto.randomUUID(),
        requestId: crypto.randomUUID(),
        text: `Chi thử nghiệm ${i + 1} 10k`,
        amountVnd: 10_000,
        isExpense: true,
        businessDate: today,
        cancelled: i < 13,
        transactionId: null,
      });
    }
  }

  evaluateFinancialNotifications(store, SEED_IDS.userId);
}
