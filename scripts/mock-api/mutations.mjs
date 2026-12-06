/** Purpose: Share atomic cross-module financial mutations (manual entries, goal expenses and occurrence unlinking) across mock API routes. */
import crypto from 'node:crypto';
import {
  domainError,
  isUuid,
  isValidTimestamp,
  requirePositiveVnd,
  shiftDateOnly,
  toVietnamIso,
  validationError,
} from './http-helpers.mjs';
import { evaluateFinancialNotifications } from './state.mjs';

/** Checks whether an expense or income has a valid manual target combination.
 * @param isExpense Whether the entry is an expense.
 * @param purposeWalletId Optional purpose wallet UUID.
 * @param goalId Optional savings goal UUID.
 * @returns Whether the target pairing is valid.
 */
export function hasValidManualTarget(isExpense, purposeWalletId, goalId) {
  if (isExpense) {
    return Boolean(purposeWalletId) !== Boolean(goalId);
  }
  return !purposeWalletId && !goalId;
}

/** Validates and normalizes an entry occurrence timestamp without allowing future dates.
 * @param store Mock API store.
 * @param rawValue Raw ISO timestamp string.
 * @returns Normalized UTC+7 ISO timestamp string.
 */
export function normalizeOccurredAt(store, rawValue) {
  if (!isValidTimestamp(rawValue)) {
    throw validationError('occurredAt', 'Thời gian giao dịch không hợp lệ.');
  }
  const parsedMs = Date.parse(rawValue);
  const occurredDate = toVietnamIso(parsedMs).slice(0, 10);
  if (occurredDate > store.todayDate()) {
    throw validationError(
      'occurredAt',
      'Không thể ghi giao dịch cho ngày trong tương lai.',
    );
  }
  return toVietnamIso(parsedMs);
}

/** Validates an optional transaction note string.
 * @param note Raw note value.
 * @returns Trimmed note string or null.
 */
export function normalizeNote(note) {
  if (note === undefined || note === null) {
    return null;
  }
  if (typeof note !== 'string') {
    throw validationError('note', 'Ghi chú không hợp lệ.');
  }
  const trimmed = note.trim();
  // BUG-17 (#118): match the .NET API note limit of 500 characters.
  if (trimmed.length > 500) {
    throw validationError('note', 'Ghi chú tối đa 500 ký tự.');
  }
  return trimmed || null;
}

/** Atomically records a manual income, purpose expense or goal expense into Ledger and Planning.
 * @param store Mock API store.
 * @param userId Authenticated owner UUID.
 * @param input Transaction payload fields.
 * @returns Created entry and optional goal expense split.
 */
export function recordManualOrGoalEntry(store, userId, input) {
  const user = store.bucket(userId);
  if (!isUuid(input.sourceWalletId)) {
    throw validationError('sourceWalletId', 'Chọn ví nguồn hợp lệ.');
  }
  if (typeof input.isExpense !== 'boolean') {
    throw validationError('isExpense', 'Loại thu/chi không hợp lệ.');
  }
  const amountVnd = requirePositiveVnd(input.amountVnd, 'amountVnd');
  const occurredAt = normalizeOccurredAt(store, input.occurredAt);
  const note = normalizeNote(input.note);

  const purposeWalletId = input.purposeWalletId ?? null;
  const goalId = input.goalId ?? null;
  if (purposeWalletId !== null && !isUuid(purposeWalletId)) {
    throw validationError('purposeWalletId', 'Ví mục đích không hợp lệ.');
  }
  if (goalId !== null && !isUuid(goalId)) {
    throw validationError('goalId', 'Mục tiêu không hợp lệ.');
  }
  if (!hasValidManualTarget(input.isExpense, purposeWalletId, goalId)) {
    throw domainError(
      'Khoản chi chọn đúng một ví mục đích hoặc mục tiêu; khoản thu không chọn cả hai.',
    );
  }

  const wallet = user.sourceWallets.find(
    /** Finds source wallet by ID.
     * @param item Wallet record.
     * @returns Whether wallet matches.
     */
    (item) => item.id === input.sourceWalletId,
  );
  if (!wallet || wallet.archivedAt || wallet.deletedAt || wallet.provider) {
    throw domainError('Chọn ví nguồn thủ công đang hoạt động của bạn.');
  }

  const delta = input.isExpense ? -amountVnd : amountVnd;
  if (wallet.balanceVnd + delta < 0) {
    throw domainError('Số dư sau giao dịch không hợp lệ.');
  }

  let targetGoal = null;
  if (purposeWalletId) {
    const purpose = user.purposeWallets.find(
      /** Finds purpose wallet by ID.
       * @param item Purpose record.
       * @returns Whether purpose matches.
       */
      (item) => item.id === purposeWalletId,
    );
    if (!purpose || !purpose.isActive) {
      throw domainError('Chọn ví mục đích đang hoạt động.');
    }
  } else if (goalId) {
    targetGoal = user.goals.find(
      /** Finds savings goal by ID.
       * @param item Goal record.
       * @returns Whether goal matches.
       */
      (item) => item.id === goalId,
    );
    if (!targetGoal || targetGoal.status !== 'active') {
      throw domainError('Mục tiêu không tồn tại hoặc đã đóng.');
    }
  }

  wallet.balanceVnd += delta;
  const entry = {
    id: crypto.randomUUID(),
    sourceWalletId: wallet.id,
    purposeWalletId,
    amountVnd,
    isExpense: input.isExpense,
    occurredAt,
    note,
    providerEventId: null,
    isClassified: true,
    transferId: null,
    goalId,
    isDeleted: false,
  };
  user.entries.push(entry);

  let goalExpense = null;
  if (targetGoal) {
    const fromSavedVnd = Math.min(targetGoal.savedVnd, amountVnd);
    const topupVnd = amountVnd - fromSavedVnd;
    targetGoal.savedVnd -= fromSavedVnd;
    targetGoal.spentVnd += amountVnd;
    goalExpense = {
      transactionId: entry.id,
      goalId: targetGoal.id,
      fromSavedVnd,
      topupVnd,
    };
    user.goalExpenses.set(entry.id, goalExpense);
  }

  evaluateFinancialNotifications(store, userId);
  return { entry, goalExpense };
}

/** Publishes or re-arms the due/overdue/upcoming reminder notification for a pending occurrence within the 7-day lookahead window.
 * @param store Mock API store.
 * @param userId Owner account UUID.
 * @param occ Occurrence record.
 * @returns Nothing.
 */
export function publishOccurrenceReminderIfWithinHorizon(store, userId, occ) {
  if (occ.isSkipped || occ.transactionId) {
    return;
  }
  const today = store.todayDate();
  const horizon = shiftDateOnly(today, 7);
  if (occ.dueOn < today) {
    store.publishNotification(userId, {
      kind: 'overdue',
      deduplicationKey: `overdue:${occ.id}`,
      title: `Kỳ định kỳ quá hạn: ${occ.name}`,
      message: `Kỳ ngày ${occ.dueOn} (${occ.expectedAmountVnd.toLocaleString('vi-VN')} ₫) đã quá hạn xác nhận.`,
      targetType: 'occurrence',
      targetId: occ.id,
      conditionActive: true,
    });
  } else if (occ.dueOn === today) {
    store.publishNotification(userId, {
      kind: 'due',
      deduplicationKey: `due:${occ.id}`,
      title: 'Kỳ định kỳ đến hạn hôm nay',
      message: `${occ.name} (${occ.expectedAmountVnd.toLocaleString('vi-VN')} ₫) đến hạn hôm nay.`,
      targetType: 'occurrence',
      targetId: occ.id,
      conditionActive: true,
    });
  } else if (occ.dueOn <= horizon) {
    store.publishNotification(userId, {
      kind: 'upcoming',
      deduplicationKey: `upcoming:${occ.id}`,
      title: 'Kỳ định kỳ sắp đến hạn',
      message: `${occ.name} (${occ.expectedAmountVnd.toLocaleString('vi-VN')} ₫) sẽ đến hạn vào ${occ.dueOn}.`,
      targetType: 'occurrence',
      targetId: occ.id,
      conditionActive: true,
    });
  }
}

/** Reopens a confirmed occurrence after undo or transaction removal, dropping future pending rows on non-active schedules.
 * @param store Mock API store.
 * @param userId Owner account UUID.
 * @param occ Occurrence record being reopened.
 * @returns Nothing.
 */
export function reopenUnlinkedOccurrence(store, userId, occ) {
  const user = store.bucket(userId);
  occ.transactionId = null;
  const today = store.todayDate();
  const schedule = user.schedules.find(
    /** Finds parent schedule for the reopened occurrence.
     * @param item Schedule record.
     * @returns Match flag.
     */
    (item) => item.id === occ.scheduleId,
  );
  if (occ.dueOn > today && schedule && schedule.status !== 'active') {
    const index = user.occurrences.indexOf(occ);
    if (index >= 0) {
      user.occurrences.splice(index, 1);
    }
    if (schedule.status === 'paused' && occ.dueOn < schedule.nextDueOn) {
      schedule.nextDueOn = occ.dueOn;
    }
    store.resolveNotifications(userId, 'occurrence', occ.id);
    return;
  }
  if (schedule?.status !== 'deleted') {
    publishOccurrenceReminderIfWithinHorizon(store, userId, occ);
  }
}

/** Unlinks any recurring occurrences referencing a soft-deleted transaction and re-arms their reminders.
 * @param storeOrUser Mock API store or per-user bucket.
 * @param userIdOrTxId Owner account UUID or transaction UUID when called with a user bucket.
 * @param maybeTxId Deleted transaction UUID when called with store and userId.
 * @returns Nothing.
 */
export function unlinkOccurrencesForTransaction(
  storeOrUser,
  userIdOrTxId,
  maybeTxId = undefined,
) {
  const hasStore = typeof storeOrUser?.bucket === 'function';
  const user = hasStore ? storeOrUser.bucket(userIdOrTxId) : storeOrUser;
  const transactionId = hasStore ? maybeTxId : userIdOrTxId;
  for (const occurrence of [...user.occurrences]) {
    if (occurrence.transactionId === transactionId && !occurrence.isSkipped) {
      if (hasStore) {
        reopenUnlinkedOccurrence(storeOrUser, userIdOrTxId, occurrence);
      } else {
        occurrence.transactionId = null;
      }
    }
  }
}

/** Resolves the daily unclassified notification when no pending synced entries remain.
 * @param store Mock API store.
 * @param userId Owner account UUID.
 * @returns Nothing.
 */
export function syncUnclassifiedNotification(store, userId) {
  const user = store.bucket(userId);
  const pendingCount = user.entries.filter(
    /** Counts remaining unclassified synced entries.
     * @param entry Ledger entry.
     * @returns Whether entry is pending classification.
     */
    (entry) => !entry.isDeleted && !entry.isClassified,
  ).length;
  if (pendingCount === 0) {
    store.resolveNotifications(userId, 'unclassified', null);
  } else {
    store.publishNotification(userId, {
      kind: 'unclassified',
      deduplicationKey: `unclassified:${store.todayDate()}`,
      title: 'Có giao dịch chờ phân loại',
      message: `Bạn có ${pendingCount} biến động đồng bộ đang chờ phân loại.`,
      targetType: 'unclassified',
      targetId: null,
      conditionActive: true,
    });
  }
}
