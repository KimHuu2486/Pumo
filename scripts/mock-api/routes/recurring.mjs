/** Purpose: Handle Recurring bounded-context HTTP endpoints (schedules, occurrences, skip, confirmation, classify-and-confirm, required-goal and atomic record-and-confirm). */
import crypto from 'node:crypto';
import { requireAuth } from '../auth.mjs';
import {
  addMonthsDateOnly,
  domainError,
  isDateOnly,
  isUuid,
  readJsonBody,
  requirePositiveVnd,
  requireTrimmedText,
  sendJson,
  sendNoContent,
  shiftDateOnly,
  validationError,
} from '../http-helpers.mjs';
import {
  publishOccurrenceReminderIfWithinHorizon,
  recordManualOrGoalEntry,
  reopenUnlinkedOccurrence,
  syncUnclassifiedNotification,
} from '../mutations.mjs';
import { evaluateFinancialNotifications } from '../state.mjs';

const ALLOWED_FREQUENCIES = new Set(['daily', 'weekly', 'monthly', 'yearly']);
const MAX_CATCH_UP_DAYS = 14;
const MAX_VND = 1_000_000_000_000_000;

/** Converts a YYYY-MM-DD calendar date to whole UTC days since Unix epoch.
 * @param dateOnly Calendar date in YYYY-MM-DD format.
 * @returns Integer day number.
 */
function toDayNumber(dateOnly) {
  return Math.floor(Date.parse(`${dateOnly}T00:00:00Z`) / 86_400_000);
}

/** Advances a due date by one recurring schedule interval anchored to firstDueOn.
 * @param firstDueOn First due date anchor for monthly/yearly clamping.
 * @param currentDue Current due date in YYYY-MM-DD format.
 * @param frequency Schedule frequency code.
 * @param interval Positive repeat multiplier.
 * @returns Next due date in YYYY-MM-DD format.
 */
function advanceDueDate(firstDueOn, currentDue, frequency, interval) {
  if (frequency === 'daily') {
    return shiftDateOnly(currentDue, interval);
  }
  if (frequency === 'weekly') {
    return shiftDateOnly(currentDue, 7 * interval);
  }
  const firstYear = Number(firstDueOn.slice(0, 4));
  const firstMonth = Number(firstDueOn.slice(5, 7));
  const curYear = Number(currentDue.slice(0, 4));
  const curMonth = Number(currentDue.slice(5, 7));
  if (frequency === 'monthly') {
    const elapsedMonths = (curYear - firstYear) * 12 + (curMonth - firstMonth);
    return addMonthsDateOnly(firstDueOn, elapsedMonths + interval);
  }
  const elapsedYears = curYear - firstYear;
  return addMonthsDateOnly(firstDueOn, (elapsedYears + interval) * 12);
}

/** Advances schedule.nextDueOn in O(1) arithmetic until it reaches or exceeds targetDate.
 * @param schedule Mutable schedule record.
 * @param targetDate Minimum YYYY-MM-DD date.
 * @returns Nothing.
 */
function advanceDueDateToAtLeast(schedule, targetDate) {
  if (schedule.nextDueOn >= targetDate) {
    return;
  }
  const current = schedule.nextDueOn;
  const first = schedule.firstDueOn;
  const interval = schedule.interval;
  if (schedule.frequency === 'daily') {
    const daysBehind = toDayNumber(targetDate) - toDayNumber(current);
    const jumps = Math.floor((daysBehind + interval - 1) / interval);
    schedule.nextDueOn = shiftDateOnly(current, jumps * interval);
    return;
  }
  if (schedule.frequency === 'weekly') {
    const stepDays = 7 * interval;
    const daysBehind = toDayNumber(targetDate) - toDayNumber(current);
    const jumps = Math.floor((daysBehind + stepDays - 1) / stepDays);
    schedule.nextDueOn = shiftDateOnly(current, jumps * stepDays);
    return;
  }
  const firstYear = Number(first.slice(0, 4));
  const firstMonth = Number(first.slice(5, 7));
  const curYear = Number(current.slice(0, 4));
  const curMonth = Number(current.slice(5, 7));
  const targetYear = Number(targetDate.slice(0, 4));
  const targetMonth = Number(targetDate.slice(5, 7));
  if (schedule.frequency === 'monthly') {
    const elapsedMonths = (curYear - firstYear) * 12 + (curMonth - firstMonth);
    const targetElapsedMonths =
      (targetYear - firstYear) * 12 + (targetMonth - firstMonth);
    const monthDiff = targetElapsedMonths - elapsedMonths;
    const jumps = Math.max(1, Math.trunc(monthDiff / interval));
    let candidate = addMonthsDateOnly(first, elapsedMonths + jumps * interval);
    if (candidate < targetDate) {
      candidate = addMonthsDateOnly(
        first,
        elapsedMonths + (jumps + 1) * interval,
      );
    }
    schedule.nextDueOn = candidate;
    return;
  }
  const elapsedYears = curYear - firstYear;
  const yearDiff = targetYear - curYear;
  const jumps = Math.max(1, Math.trunc(yearDiff / interval));
  let candidate = addMonthsDateOnly(
    first,
    (elapsedYears + jumps * interval) * 12,
  );
  if (candidate < targetDate) {
    candidate = addMonthsDateOnly(
      first,
      (elapsedYears + (jumps + 1) * interval) * 12,
    );
  }
  schedule.nextDueOn = candidate;
}

/** Checks whether a candidate due date falls in the same recurrence cycle as an already retained occurrence date.
 * @param existingDate Retained occurrence YYYY-MM-DD date.
 * @param candidateDate Candidate next due YYYY-MM-DD date.
 * @param frequency Schedule frequency (daily, weekly, monthly or yearly).
 * @param interval Schedule repeat interval.
 * @returns Whether both dates belong to the same cycle.
 */
function isInSameCycle(existingDate, candidateDate, frequency, interval) {
  if (frequency === 'daily') {
    return (
      Math.abs(toDayNumber(candidateDate) - toDayNumber(existingDate)) * 2 <
      interval
    );
  }
  if (frequency === 'weekly') {
    return (
      Math.abs(toDayNumber(candidateDate) - toDayNumber(existingDate)) * 2 <
      7 * interval
    );
  }
  const candidateYear = Number(candidateDate.slice(0, 4));
  const existingYear = Number(existingDate.slice(0, 4));
  if (frequency === 'monthly') {
    const months =
      candidateYear * 12 +
      Number(candidateDate.slice(5, 7)) -
      (existingYear * 12 + Number(existingDate.slice(5, 7)));
    return Math.abs(months) * 2 < interval;
  }
  return Math.abs(candidateYear - existingYear) * 2 < interval;
}

/** Validates a recurring schedule create/update request body.
 * @param body Raw JSON request body.
 * @param minimumFirstDueOn Earliest allowed firstDueOn YYYY-MM-DD date.
 * @returns Normalized schedule fields.
 */
function parseScheduleInput(body, minimumFirstDueOn) {
  if (typeof body.name === 'string' && body.name.includes('\0')) {
    throw validationError('name', 'Tên lịch chứa ký tự không hợp lệ.');
  }
  const name = requireTrimmedText(body.name, 'name', 100, 'Tên lịch định kỳ');
  const expectedAmountVnd = requirePositiveVnd(
    body.expectedAmountVnd,
    'expectedAmountVnd',
  );
  if (expectedAmountVnd > MAX_VND) {
    throw validationError(
      'expectedAmountVnd',
      'Số tiền dự kiến vượt giới hạn cho phép.',
    );
  }
  if (typeof body.isExpense !== 'boolean') {
    throw validationError('isExpense', 'Loại thu/chi không hợp lệ.');
  }
  if (
    typeof body.frequency !== 'string' ||
    !ALLOWED_FREQUENCIES.has(body.frequency)
  ) {
    throw validationError('frequency', 'Chu kỳ lặp không hợp lệ.');
  }
  const interval = body.interval ?? 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) {
    throw validationError('interval', 'Hệ số lặp phải từ 1 đến 365.');
  }
  if (
    !isDateOnly(body.firstDueOn) ||
    body.firstDueOn < minimumFirstDueOn ||
    body.firstDueOn >= '9501-01-01'
  ) {
    throw validationError('firstDueOn', 'Ngày đến hạn đầu tiên không hợp lệ.');
  }
  const expectedSourceId = body.expectedSourceId ?? null;
  const suggestedPurposeId = body.suggestedPurposeId ?? null;
  const requiredGoalId = body.requiredGoalId ?? null;
  if (expectedSourceId !== null && !isUuid(expectedSourceId)) {
    throw validationError('expectedSourceId', 'Ví nguồn dự kiến không hợp lệ.');
  }
  if (suggestedPurposeId !== null && !isUuid(suggestedPurposeId)) {
    throw validationError(
      'suggestedPurposeId',
      'Ví mục đích gợi ý không hợp lệ.',
    );
  }
  if (requiredGoalId !== null && !isUuid(requiredGoalId)) {
    throw validationError('requiredGoalId', 'Mục tiêu bắt buộc không hợp lệ.');
  }
  if (suggestedPurposeId && requiredGoalId) {
    throw domainError('Chỉ chọn ví mục đích hoặc mục tiêu cho lịch chi.');
  }
  if (!body.isExpense && (suggestedPurposeId || requiredGoalId)) {
    throw domainError('Lịch thu không gắn ví mục đích hoặc mục tiêu.');
  }
  return {
    name,
    expectedAmountVnd,
    isExpense: body.isExpense,
    frequency: body.frequency,
    interval,
    expectedSourceId,
    firstDueOn: body.firstDueOn,
    suggestedPurposeId,
    requiredGoalId,
  };
}

/** Validates cross-module wallet and goal references for a schedule create/update operation.
 * @param user Owner data bucket.
 * @param input Parsed schedule input fields.
 * @param retainedSuggestedPurposeId Existing suggestedPurposeId allowed to remain even if paused on update.
 * @returns Nothing.
 */
function validateScheduleReferences(
  user,
  input,
  retainedSuggestedPurposeId = null,
) {
  if (input.suggestedPurposeId) {
    const purpose = user.purposeWallets.find(
      /** Finds candidate purpose wallet.
       * @param item Purpose wallet record.
       * @returns Match flag.
       */
      (item) => item.id === input.suggestedPurposeId,
    );
    if (
      !purpose ||
      (!purpose.isActive && purpose.id !== retainedSuggestedPurposeId)
    ) {
      throw domainError('Chọn ví mục đích đang hoạt động hoặc để trống.');
    }
  }
  if (input.requiredGoalId) {
    const goal = user.goals.find(
      /** Finds active savings goal.
       * @param item Goal record.
       * @returns Match flag.
       */
      (item) => item.id === input.requiredGoalId && item.status === 'active',
    );
    if (!goal) {
      throw domainError('Chọn mục tiêu đang hoạt động hoặc để trống.');
    }
  }
  if (input.expectedSourceId) {
    const source = user.sourceWallets.find(
      /** Finds active owned source wallet.
       * @param item Source wallet record.
       * @returns Match flag.
       */
      (item) =>
        item.id === input.expectedSourceId &&
        !item.archivedAt &&
        !item.deletedAt,
    );
    if (!source) {
      throw domainError('Chọn ví nguồn của bạn hoặc để trống.');
    }
  }
}

/** Removes future pending occurrences (dueOn > today) for a schedule and resolves their notifications.
 * @param store Mock API store.
 * @param userId Owner account UUID.
 * @param scheduleId Target schedule UUID.
 * @param today Business YYYY-MM-DD date.
 * @returns Earliest removed due date and retained today/processed future due dates.
 */
function removeFuturePendingOccurrences(store, userId, scheduleId, today) {
  const user = store.bucket(userId);
  const retainedDates = new Set();
  const kept = [];
  let earliestRemovedDueOn = null;

  for (const occ of user.occurrences) {
    if (occ.scheduleId !== scheduleId) {
      kept.push(occ);
      continue;
    }
    if (occ.dueOn > today && !occ.transactionId && !occ.isSkipped) {
      if (earliestRemovedDueOn === null || occ.dueOn < earliestRemovedDueOn) {
        earliestRemovedDueOn = occ.dueOn;
      }
      store.resolveNotifications(userId, 'occurrence', occ.id);
      continue;
    }
    retainedDates.add(occ.dueOn);
    kept.push(occ);
  }

  user.occurrences = kept;
  return { earliestRemovedDueOn, retainedDates };
}

/** Generates due and upcoming occurrences within the 7-day lookahead window for all active schedules of a user.
 * @param store Mock API store.
 * @param userId Owner account UUID.
 * @returns Nothing.
 */
function generateOccurrencesForUser(store, userId) {
  const user = store.bucket(userId);
  const today = store.todayDate();
  const catchUpFloor = shiftDateOnly(today, -MAX_CATCH_UP_DAYS);
  const horizon = shiftDateOnly(today, 7);

  for (const schedule of user.schedules) {
    if (schedule.status !== 'active') {
      continue;
    }
    advanceDueDateToAtLeast(schedule, catchUpFloor);
    while (schedule.nextDueOn <= horizon) {
      const dueOn = schedule.nextDueOn;
      const exists = user.occurrences.some(
        /** Checks whether occurrence already exists for schedule and date.
         * @param item Occurrence record.
         * @returns Duplicate flag.
         */
        (item) => item.scheduleId === schedule.id && item.dueOn === dueOn,
      );
      if (!exists) {
        const occ = {
          id: crypto.randomUUID(),
          scheduleId: schedule.id,
          dueOn,
          isExpense: schedule.isExpense,
          expectedAmountVnd: schedule.expectedAmountVnd,
          suggestedPurposeId: schedule.suggestedPurposeId,
          requiredGoalId: schedule.requiredGoalId,
          transactionId: null,
          isSkipped: false,
          expectedSourceId: schedule.expectedSourceId,
          name: schedule.name,
        };
        user.occurrences.push(occ);
      }
      schedule.nextDueOn = advanceDueDate(
        schedule.firstDueOn,
        dueOn,
        schedule.frequency,
        schedule.interval,
      );
    }
  }

  const deletedScheduleIds = new Set(
    user.schedules
      .filter(
        /** Selects deleted schedules excluded from occurrence reminder sweeps.
         * @param item Schedule record.
         * @returns Whether schedule is deleted.
         */
        (item) => item.status === 'deleted',
      )
      .map(
        /** Extracts deleted schedule ID.
         * @param item Schedule record.
         * @returns Schedule ID.
         */
        (item) => item.id,
      ),
  );
  for (const occ of user.occurrences) {
    if (!deletedScheduleIds.has(occ.scheduleId)) {
      publishOccurrenceReminderIfWithinHorizon(store, userId, occ);
    }
  }
}

/** Checks whether the owner has an active, non-archived, non-deleted source wallet with the given ID.
 * @param user Owner data bucket.
 * @param sourceWalletId Source wallet UUID.
 * @returns Whether the source wallet is active.
 */
function hasActiveSourceWallet(user, sourceWalletId) {
  return user.sourceWallets.some(
    /** Matches active owned source wallet.
     * @param item Source wallet record.
     * @returns Match flag.
     */
    (item) => item.id === sourceWalletId && !item.archivedAt && !item.deletedAt,
  );
}

/** Contract A (`POST /api/v1/recurring/occurrences/{id}/classify-and-confirm`, Role: User):
 * Atomically classifies an unclassified synced transaction and confirms a pending occurrence without a required goal.
 * Body: `{ transactionId: UUID, purposeWalletId: UUID | null }`.
 * 200: `OccurrenceSummary` (same shape as `PUT /confirmation`).
 * 422 ProblemDetails:
 * - `"Kỳ đã được xử lý."`
 * - `"Kỳ có mục tiêu bắt buộc; hãy xác nhận bằng mục tiêu."`
 * - `"Giao dịch không phù hợp để phân loại cho kỳ này."`
 * - `"Chọn ví mục đích đang hoạt động."`
 * - `"Giao dịch này đã được dùng để xác nhận kỳ khác."`
 * @param store Mock API store.
 * @param userId Authenticated User UUID.
 * @param occ Pending occurrence record.
 * @param body Parsed JSON body.
 * @returns Updated OccurrenceSummary.
 */
function classifyAndConfirmOccurrenceHandler(store, userId, occ, body) {
  if (!isUuid(body.transactionId)) {
    throw validationError('transactionId', 'Mã giao dịch không hợp lệ.');
  }
  const purposeWalletId = body.purposeWalletId ?? null;
  if (purposeWalletId !== null && !isUuid(purposeWalletId)) {
    throw validationError('purposeWalletId', 'Ví mục đích không hợp lệ.');
  }
  if (occ.isSkipped) {
    throw domainError('Kỳ đã được xử lý.');
  }
  const user = store.bucket(userId);
  if (occ.transactionId) {
    if (occ.transactionId === body.transactionId && !occ.requiredGoalId) {
      const confirmedEntry = user.entries.find(
        /** Finds already-linked non-deleted entry for idempotent retry check.
         * @param item Ledger entry.
         * @returns Match flag.
         */
        (item) => item.id === body.transactionId && !item.isDeleted,
      );
      if (
        confirmedEntry &&
        confirmedEntry.providerEventId &&
        confirmedEntry.isClassified &&
        !confirmedEntry.transferId &&
        !confirmedEntry.goalId &&
        confirmedEntry.isExpense === occ.isExpense &&
        (confirmedEntry.purposeWalletId ?? null) === purposeWalletId
      ) {
        return occ;
      }
    }
    throw domainError('Kỳ đã được xử lý.');
  }
  if (occ.requiredGoalId) {
    throw domainError('Kỳ có mục tiêu bắt buộc; hãy xác nhận bằng mục tiêu.');
  }
  const entry = user.entries.find(
    /** Finds non-deleted candidate entry.
     * @param item Ledger entry.
     * @returns Match flag.
     */
    (item) => item.id === body.transactionId && !item.isDeleted,
  );
  if (
    !entry ||
    !entry.providerEventId ||
    entry.isClassified ||
    entry.transferId ||
    entry.goalId ||
    entry.isExpense !== occ.isExpense
  ) {
    throw domainError('Giao dịch không phù hợp để phân loại cho kỳ này.');
  }
  if (!hasActiveSourceWallet(user, entry.sourceWalletId)) {
    throw domainError('Giao dịch thuộc ví đã lưu trữ hoặc đã xóa.');
  }
  const alreadyLinked = user.occurrences.some(
    /** Checks whether transaction already confirms another occurrence.
     * @param item Occurrence record.
     * @returns Conflict flag.
     */
    (item) => item.transactionId === entry.id,
  );
  if (alreadyLinked) {
    throw domainError('Giao dịch này đã được dùng để xác nhận kỳ khác.');
  }
  if (occ.isExpense) {
    if (!purposeWalletId) {
      throw domainError('Chọn ví mục đích đang hoạt động.');
    }
    const purpose = user.purposeWallets.find(
      /** Finds target purpose wallet.
       * @param item Purpose wallet record.
       * @returns Match flag.
       */
      (item) => item.id === purposeWalletId,
    );
    if (!purpose || !purpose.isActive) {
      throw domainError('Chọn ví mục đích đang hoạt động.');
    }
  } else if (purposeWalletId !== null) {
    throw domainError('Giao dịch không phù hợp để phân loại cho kỳ này.');
  }

  entry.purposeWalletId = purposeWalletId;
  entry.isClassified = true;
  occ.transactionId = entry.id;
  syncUnclassifiedNotification(store, userId);
  store.resolveNotifications(userId, 'occurrence', occ.id);
  evaluateFinancialNotifications(store, userId);
  return occ;
}

/** Contract B (`DELETE /api/v1/recurring/occurrences/{id}/required-goal`, Role: User):
 * Clears `requiredGoalId` on a single pending occurrence when its required goal is no longer active; leaves the parent schedule unchanged.
 * 200: `OccurrenceSummary` with `requiredGoalId = null`.
 * 422 ProblemDetails when occurrence is already processed, has no required goal, or `"Mục tiêu của kỳ vẫn đang hoạt động."`.
 * @param store Mock API store.
 * @param userId Authenticated User UUID.
 * @param occ Pending occurrence record.
 * @returns Updated OccurrenceSummary with `requiredGoalId: null`.
 */
function dropOccurrenceRequiredGoalHandler(store, userId, occ) {
  if (occ.isSkipped || occ.transactionId) {
    throw domainError('Kỳ đã được xử lý.');
  }
  if (!occ.requiredGoalId) {
    throw domainError('Kỳ không có mục tiêu bắt buộc.');
  }
  const user = store.bucket(userId);
  const goal = user.goals.find(
    /** Finds the occurrence's required goal.
     * @param item Goal record.
     * @returns Match flag.
     */
    (item) => item.id === occ.requiredGoalId,
  );
  if (goal && goal.status === 'active') {
    throw domainError('Mục tiêu của kỳ vẫn đang hoạt động.');
  }
  occ.requiredGoalId = null;
  return occ;
}

/** Lists non-deleted recurring schedules owned by the authenticated user.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @returns Nothing.
 */
function listSchedulesHandler(store, req, res) {
  const auth = requireAuth(store, req, 'User');
  const active = store.bucket(auth.userId).schedules.filter(
    /** Excludes permanently deleted schedules.
     * @param item Schedule record.
     * @returns Whether schedule is visible.
     */
    (item) => item.status !== 'deleted',
  );
  sendJson(res, 200, active);
}

/** Creates a new active recurring schedule without materializing occurrences yet (AC-05).
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @returns Promise resolving when response is written.
 */
async function createScheduleHandler(store, req, res) {
  const auth = requireAuth(store, req, 'User');
  const user = store.bucket(auth.userId);
  const today = store.todayDate();
  const input = parseScheduleInput(await readJsonBody(req), today);
  validateScheduleReferences(user, input, null);
  const schedule = {
    id: crypto.randomUUID(),
    ...input,
    nextDueOn: input.firstDueOn,
    status: 'active',
  };
  advanceDueDateToAtLeast(schedule, today);
  user.schedules.push(schedule);
  sendJson(res, 201, { id: schedule.id });
}

/** Transitions a recurring schedule between active, paused, and deleted states.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param schedule Target schedule record.
 * @param userId Authenticated owner UUID.
 * @returns Promise resolving when response is written.
 */
async function updateScheduleStatusHandler(store, req, res, schedule, userId) {
  const body = await readJsonBody(req);
  if (
    body.status !== 'active' &&
    body.status !== 'paused' &&
    body.status !== 'deleted'
  ) {
    throw validationError('status', 'Trạng thái lịch định kỳ không hợp lệ.');
  }
  if (schedule.status === body.status) {
    sendNoContent(res);
    return;
  }
  if (schedule.status === 'deleted') {
    throw domainError('Lịch đã xóa.');
  }
  const today = store.todayDate();
  schedule.status = body.status;
  if (body.status === 'active') {
    advanceDueDateToAtLeast(schedule, today);
    generateOccurrencesForUser(store, userId);
  } else {
    const { earliestRemovedDueOn } = removeFuturePendingOccurrences(
      store,
      userId,
      schedule.id,
      today,
    );
    if (body.status === 'deleted') {
      for (const occ of store.bucket(userId).occurrences) {
        if (
          occ.scheduleId === schedule.id &&
          !occ.transactionId &&
          !occ.isSkipped
        ) {
          store.resolveNotifications(userId, 'occurrence', occ.id);
        }
      }
    }
    if (earliestRemovedDueOn !== null) {
      schedule.nextDueOn = earliestRemovedDueOn;
    }
  }
  sendNoContent(res);
}

/** Revises recurring schedule parameters and immediately regenerates active 7-day lookahead occurrences.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param schedule Target schedule record.
 * @param user Owner mock state bucket.
 * @param userId Authenticated owner UUID.
 * @returns Promise resolving when response is written.
 */
async function updateScheduleHandler(store, req, res, schedule, user, userId) {
  if (schedule.status === 'deleted') {
    throw domainError('Không tìm thấy lịch định kỳ.');
  }
  const input = parseScheduleInput(await readJsonBody(req), '1900-01-01');
  validateScheduleReferences(user, input, schedule.suggestedPurposeId);
  const today = store.todayDate();
  const { retainedDates } = removeFuturePendingOccurrences(
    store,
    userId,
    schedule.id,
    today,
  );

  schedule.name = input.name;
  schedule.expectedAmountVnd = input.expectedAmountVnd;
  schedule.isExpense = input.isExpense;
  schedule.frequency = input.frequency;
  schedule.interval = input.interval;
  schedule.expectedSourceId = input.expectedSourceId;
  schedule.firstDueOn = input.firstDueOn;
  schedule.nextDueOn = input.firstDueOn;
  schedule.suggestedPurposeId = input.suggestedPurposeId;
  schedule.requiredGoalId = input.requiredGoalId;
  advanceDueDateToAtLeast(schedule, today);
  while (
    [...retainedDates].some(
      /** Checks whether the candidate overlaps a retained cycle.
       * @param existing Retained YYYY-MM-DD date.
       * @returns Overlap flag.
       */ (existing) =>
        isInSameCycle(
          existing,
          schedule.nextDueOn,
          schedule.frequency,
          schedule.interval,
        ),
    )
  ) {
    schedule.nextDueOn = advanceDueDate(
      schedule.firstDueOn,
      schedule.nextDueOn,
      schedule.frequency,
      schedule.interval,
    );
  }
  if (schedule.status === 'active') {
    generateOccurrencesForUser(store, userId);
  }
  sendNoContent(res);
}

/** Dispatches PUT schedule detail or status mutations after validating schedule ownership.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param scheduleId Target schedule UUID segment.
 * @param isStatus Whether the route targets `/status`.
 * @returns Promise resolving when response is written.
 */
async function handleScheduleMutation(store, req, res, scheduleId, isStatus) {
  const auth = requireAuth(store, req, 'User');
  const user = store.bucket(auth.userId);
  if (!isUuid(scheduleId)) {
    throw validationError('id', 'Mã lịch định kỳ không hợp lệ.');
  }
  const schedule = user.schedules.find(
    /** Finds schedule by ID.
     * @param item Schedule record.
     * @returns Match flag.
     */
    (item) => item.id === scheduleId,
  );
  if (!schedule) {
    throw domainError('Không tìm thấy lịch định kỳ.');
  }
  if (isStatus) {
    await updateScheduleStatusHandler(store, req, res, schedule, auth.userId);
    return;
  }
  await updateScheduleHandler(store, req, res, schedule, user, auth.userId);
}

/** Lists all unresolved occurrences alongside the newest 200 processed occurrences.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @returns Nothing.
 */
function listOccurrencesHandler(store, req, res) {
  const auth = requireAuth(store, req, 'User');
  const allOccurrences = store.bucket(auth.userId).occurrences;
  const unresolved = allOccurrences
    .filter(
      /** Retains all unresolved occurrences regardless of age.
       * @param item Occurrence record.
       * @returns Whether occurrence is pending.
       */
      (item) => !item.isSkipped && !item.transactionId,
    )
    .sort(
      /** Sorts unresolved occurrences newest due date first.
       * @param a First occurrence.
       * @param b Second occurrence.
       * @returns Comparator value.
       */
      (a, b) => b.dueOn.localeCompare(a.dueOn),
    );
  const processed = allOccurrences
    .filter(
      /** Selects confirmed or skipped historical occurrences.
       * @param item Occurrence record.
       * @returns Whether occurrence is processed.
       */
      (item) => item.isSkipped || Boolean(item.transactionId),
    )
    .sort(
      /** Sorts processed occurrences newest due date first.
       * @param a First occurrence.
       * @param b Second occurrence.
       * @returns Comparator value.
       */
      (a, b) => b.dueOn.localeCompare(a.dueOn),
    )
    .slice(0, 200);
  sendJson(res, 200, [...unresolved, ...processed]);
}

/** Skips a pending occurrence and resolves its reminder notifications.
 * @param store Mock API store.
 * @param res Outgoing HTTP response.
 * @param auth Authenticated user context.
 * @param occ Target occurrence record.
 * @returns Nothing.
 */
function skipOccurrenceHandler(store, res, auth, occ) {
  if (occ.transactionId) {
    throw domainError('Kỳ đã xác nhận không thể bỏ qua.');
  }
  occ.isSkipped = true;
  store.resolveNotifications(auth.userId, 'occurrence', occ.id);
  sendNoContent(res);
}

/** Undoes an occurrence confirmation and removes future pending rows on paused or deleted schedules.
 * @param store Mock API store.
 * @param res Outgoing HTTP response.
 * @param auth Authenticated user context.
 * @param occ Target occurrence record.
 * @returns Nothing.
 */
function undoOccurrenceConfirmationHandler(store, res, auth, occ) {
  if (occ.isSkipped || !occ.transactionId) {
    throw domainError('Kỳ chưa được xác nhận.');
  }
  reopenUnlinkedOccurrence(store, auth.userId, occ);
  sendNoContent(res);
}

/** Confirms a pending occurrence against an existing active-wallet transaction.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param auth Authenticated user context.
 * @param user Owner mock state bucket.
 * @param occ Target occurrence record.
 * @returns Promise resolving when response is written.
 */
async function confirmOccurrenceHandler(store, req, res, auth, user, occ) {
  const body = await readJsonBody(req);
  if (!isUuid(body.transactionId)) {
    throw validationError('transactionId', 'Mã giao dịch không hợp lệ.');
  }
  if (
    body.assignGoalId !== undefined &&
    body.assignGoalId !== null &&
    !isUuid(body.assignGoalId)
  ) {
    throw validationError('assignGoalId', 'Mục tiêu không hợp lệ.');
  }
  // THUC-BUG-02 & THUC-BUG-09: Enforce already-processed state and same-transactionId idempotency BEFORE cross-module mutations.
  if (occ.isSkipped) {
    throw domainError('Kỳ đã được xử lý.');
  }
  if (occ.transactionId) {
    if (occ.transactionId === body.transactionId) {
      sendJson(res, 200, occ);
      return;
    }
    throw domainError('Kỳ đã được xử lý.');
  }

  const entry = user.entries.find(
    /** Finds candidate ledger entry.
     * @param item Ledger entry.
     * @returns Match flag.
     */
    (item) => item.id === body.transactionId && !item.isDeleted,
  );
  if (!entry || entry.transferId || entry.isExpense !== occ.isExpense) {
    throw domainError('Giao dịch không phù hợp với kỳ định kỳ này.');
  }
  if (!hasActiveSourceWallet(user, entry.sourceWalletId)) {
    throw domainError('Giao dịch thuộc ví đã lưu trữ hoặc đã xóa.');
  }
  const alreadyLinked = user.occurrences.some(
    /** Checks whether transaction already confirms another occurrence.
     * @param item Occurrence record.
     * @returns Conflict flag.
     */
    (item) => item.id !== occ.id && item.transactionId === entry.id,
  );
  if (alreadyLinked) {
    throw domainError('Giao dịch này đã được dùng để xác nhận kỳ khác.');
  }

  const effectiveGoalId = body.assignGoalId ?? entry.goalId ?? null;
  if (occ.requiredGoalId && occ.requiredGoalId !== effectiveGoalId) {
    throw domainError(
      entry.goalId
        ? 'Giao dịch không thuộc mục tiêu bắt buộc của kỳ.'
        : 'Kỳ định kỳ yêu cầu giao dịch thuộc mục tiêu đã chọn.',
    );
  }
  if (body.assignGoalId && entry.goalId !== body.assignGoalId) {
    if (
      !entry.providerEventId ||
      entry.isClassified ||
      !entry.isExpense ||
      entry.goalId
    ) {
      throw domainError('Giao dịch không thể gán mục tiêu khi đối chiếu.');
    }
    const goal = user.goals.find(
      /** Finds target savings goal.
       * @param item Goal record.
       * @returns Match flag.
       */
      (item) => item.id === body.assignGoalId && item.status === 'active',
    );
    if (!goal) {
      throw domainError('Mục tiêu bắt buộc của kỳ đã đóng.');
    }
    const fromSavedVnd = Math.min(goal.savedVnd, entry.amountVnd);
    const topupVnd = entry.amountVnd - fromSavedVnd;
    goal.savedVnd -= fromSavedVnd;
    goal.spentVnd += entry.amountVnd;
    entry.goalId = goal.id;
    entry.purposeWalletId = null;
    entry.isClassified = true;
    user.goalExpenses.set(entry.id, {
      transactionId: entry.id,
      goalId: goal.id,
      fromSavedVnd,
      topupVnd,
    });
    syncUnclassifiedNotification(store, auth.userId);
  }

  occ.transactionId = entry.id;
  store.resolveNotifications(auth.userId, 'occurrence', occ.id);
  evaluateFinancialNotifications(store, auth.userId);
  sendJson(res, 200, occ);
}

/** Atomically records a manual entry and confirms the target recurring occurrence.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param auth Authenticated user context.
 * @param occ Target occurrence record.
 * @returns Promise resolving when response is written.
 */
async function recordAndConfirmOccurrenceHandler(store, req, res, auth, occ) {
  const body = await readJsonBody(req);
  if (!isUuid(body.requestId)) {
    throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
  }
  if (typeof body.isExpense !== 'boolean') {
    throw validationError('isExpense', 'Loại thu/chi không hợp lệ.');
  }
  const fingerprintPayload = {
    occurrenceId: occ.id,
    sourceWalletId: body.sourceWalletId,
    purposeWalletId: body.purposeWalletId ?? null,
    goalId: body.goalId ?? null,
    isExpense: body.isExpense,
    amountVnd: body.amountVnd,
    occurredAt: body.occurredAt,
    note: body.note ?? null,
  };
  const replay = store.checkIdempotency(
    auth.userId,
    `recurring:record:${occ.id}`,
    body.requestId,
    fingerprintPayload,
  );
  if (replay) {
    if (!occ.isSkipped && !occ.transactionId && replay.transactionId) {
      const linkedEntry = store.bucket(auth.userId).entries.find(
        /** Finds replayed entry if still active.
         * @param item Ledger entry.
         * @returns Match flag.
         */
        (item) => item.id === replay.transactionId && !item.isDeleted,
      );
      if (linkedEntry) {
        occ.transactionId = linkedEntry.id;
        store.resolveNotifications(auth.userId, 'occurrence', occ.id);
      }
    }
    sendJson(res, 200, occ);
    return;
  }

  if (occ.isSkipped || occ.transactionId) {
    throw domainError('Kỳ đã được xử lý.');
  }
  if (body.isExpense !== occ.isExpense) {
    throw domainError('Loại thu/chi không khớp với kỳ định kỳ.');
  }
  if (occ.requiredGoalId && body.goalId !== occ.requiredGoalId) {
    throw domainError('Kỳ định kỳ yêu cầu ghi chi vào đúng mục tiêu bắt buộc.');
  }

  const { entry } = recordManualOrGoalEntry(store, auth.userId, body);
  occ.transactionId = entry.id;
  store.resolveNotifications(auth.userId, 'occurrence', occ.id);
  store.saveIdempotency(
    auth.userId,
    `recurring:record:${occ.id}`,
    body.requestId,
    fingerprintPayload,
    occ,
  );
  sendJson(res, 200, occ);
}

/** Dispatches an occurrence action after validating ownership and occurrence existence.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param occId Target occurrence UUID segment.
 * @param action Occurrence sub-resource action name.
 * @returns Promise resolving to true when handled, or false for unmatched HTTP method.
 */
async function handleOccurrenceAction(store, req, res, occId, action) {
  const method = req.method.toUpperCase();
  const auth = requireAuth(store, req, 'User');
  const user = store.bucket(auth.userId);
  if (!isUuid(occId)) {
    throw validationError('id', 'Mã kỳ định kỳ không hợp lệ.');
  }
  const occ = user.occurrences.find(
    /** Finds occurrence by ID.
     * @param item Occurrence record.
     * @returns Match flag.
     */
    (item) => item.id === occId,
  );
  if (!occ) {
    throw domainError('Không tìm thấy kỳ định kỳ.');
  }

  if (method === 'POST' && action === 'skip') {
    skipOccurrenceHandler(store, res, auth, occ);
    return true;
  }
  if (method === 'DELETE' && action === 'confirmation') {
    undoOccurrenceConfirmationHandler(store, res, auth, occ);
    return true;
  }
  if (method === 'PUT' && action === 'confirmation') {
    await confirmOccurrenceHandler(store, req, res, auth, user, occ);
    return true;
  }
  if (method === 'POST' && action === 'record-and-confirm') {
    await recordAndConfirmOccurrenceHandler(store, req, res, auth, occ);
    return true;
  }
  if (method === 'POST' && action === 'classify-and-confirm') {
    const updated = classifyAndConfirmOccurrenceHandler(
      store,
      auth.userId,
      occ,
      await readJsonBody(req),
    );
    sendJson(res, 200, updated);
    return true;
  }
  if (method === 'DELETE' && action === 'required-goal') {
    sendJson(
      res,
      200,
      dropOccurrenceRequiredGoalHandler(store, auth.userId, occ),
    );
    return true;
  }
  return false;
}

/** Routes Recurring bounded-context HTTP endpoints.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param url Parsed request URL.
 * @returns Whether this router handled the request.
 */
export async function handleRecurringRoutes(store, req, res, url) {
  const { pathname } = url;
  const method = req.method.toUpperCase();

  if (method === 'GET' && pathname === '/api/v1/recurring/schedules') {
    listSchedulesHandler(store, req, res);
    return true;
  }
  if (method === 'POST' && pathname === '/api/v1/recurring/schedules') {
    await createScheduleHandler(store, req, res);
    return true;
  }

  const scheduleMatch = pathname.match(
    /^\/api\/v1\/recurring\/schedules\/([^/]+)(\/status)?$/,
  );
  if (scheduleMatch && method === 'PUT') {
    await handleScheduleMutation(
      store,
      req,
      res,
      scheduleMatch[1],
      Boolean(scheduleMatch[2]),
    );
    return true;
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/recurring/occurrences/generate'
  ) {
    const auth = requireAuth(store, req, 'User');
    generateOccurrencesForUser(store, auth.userId);
    sendNoContent(res);
    return true;
  }
  if (method === 'GET' && pathname === '/api/v1/recurring/occurrences') {
    listOccurrencesHandler(store, req, res);
    return true;
  }

  const occMatch = pathname.match(
    /^\/api\/v1\/recurring\/occurrences\/([^/]+)\/(skip|confirmation|record-and-confirm|classify-and-confirm|required-goal)$/,
  );
  if (occMatch) {
    return handleOccurrenceAction(store, req, res, occMatch[1], occMatch[2]);
  }

  return false;
}
