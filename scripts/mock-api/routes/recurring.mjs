/** Purpose: Handle Recurring bounded-context HTTP endpoints (schedules, occurrences, skip, confirmation and atomic record-and-confirm). */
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
  recordManualOrGoalEntry,
  syncUnclassifiedNotification,
} from '../mutations.mjs';
import { evaluateFinancialNotifications } from '../state.mjs';

const ALLOWED_FREQUENCIES = new Set(['daily', 'weekly', 'monthly', 'yearly']);

/** Advances a due date by one recurring schedule interval.
 * @param anchorDate First due date anchor for monthly/yearly clamping.
 * @param currentDue Current due date in YYYY-MM-DD format.
 * @param frequency Schedule frequency code.
 * @param interval Positive repeat multiplier.
 * @param stepCount Step index from anchorDate.
 * @returns Next due date in YYYY-MM-DD format.
 */
function advanceDueDate(
  anchorDate,
  currentDue,
  frequency,
  interval,
  stepCount,
) {
  if (frequency === 'daily') {
    return shiftDateOnly(currentDue, interval);
  }
  if (frequency === 'weekly') {
    return shiftDateOnly(currentDue, 7 * interval);
  }
  if (frequency === 'monthly') {
    return addMonthsDateOnly(anchorDate, stepCount * interval);
  }
  return addMonthsDateOnly(anchorDate, stepCount * interval * 12);
}

/** Validates a recurring schedule create/update request body.
 * @param body Raw JSON request body.
 * @returns Normalized schedule fields.
 */
function parseScheduleInput(body) {
  const name = requireTrimmedText(body.name, 'name', 100, 'Tên lịch định kỳ');
  const expectedAmountVnd = requirePositiveVnd(
    body.expectedAmountVnd,
    'expectedAmountVnd',
  );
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
  if (!isDateOnly(body.firstDueOn)) {
    throw validationError('firstDueOn', 'Ngày bắt đầu không hợp lệ.');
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

/** Generates due and upcoming occurrences for all active schedules of a user.
 * @param store Mock API store.
 * @param userId Owner account UUID.
 * @returns Nothing.
 */
function generateOccurrencesForUser(store, userId) {
  const user = store.bucket(userId);
  const today = store.todayDate();
  const horizon = shiftDateOnly(today, 3);

  for (const schedule of user.schedules) {
    if (schedule.status !== 'active') {
      continue;
    }
    let step = 1;
    let safety = 0;
    while (schedule.nextDueOn <= horizon && safety < 24) {
      safety += 1;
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
        step,
      );
      step += 1;
    }
  }

  for (const occ of user.occurrences) {
    if (occ.isSkipped || occ.transactionId) {
      continue;
    }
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
        title: `Kỳ định kỳ đến hạn hôm nay`,
        message: `${occ.name} (${occ.expectedAmountVnd.toLocaleString('vi-VN')} ₫) đến hạn hôm nay.`,
        targetType: 'occurrence',
        targetId: occ.id,
        conditionActive: true,
      });
    } else if (occ.dueOn <= horizon) {
      store.publishNotification(userId, {
        kind: 'upcoming',
        deduplicationKey: `upcoming:${occ.id}`,
        title: `Kỳ định kỳ sắp đến hạn`,
        message: `${occ.name} (${occ.expectedAmountVnd.toLocaleString('vi-VN')} ₫) sẽ đến hạn vào ${occ.dueOn}.`,
        targetType: 'occurrence',
        targetId: occ.id,
        conditionActive: true,
      });
    }
  }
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
  if (occ.isSkipped || occ.transactionId) {
    throw domainError('Kỳ đã được xử lý.');
  }
  if (occ.requiredGoalId) {
    throw domainError('Kỳ có mục tiêu bắt buộc; hãy xác nhận bằng mục tiêu.');
  }
  const user = store.bucket(userId);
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
    const auth = requireAuth(store, req, 'User');
    const active = store.bucket(auth.userId).schedules.filter(
      /** Excludes permanently deleted schedules.
       * @param item Schedule record.
       * @returns Whether schedule is visible.
       */
      (item) => item.status !== 'deleted',
    );
    sendJson(res, 200, active);
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/recurring/schedules') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const input = parseScheduleInput(await readJsonBody(req));
    const schedule = {
      id: crypto.randomUUID(),
      ...input,
      nextDueOn: input.firstDueOn,
      status: 'active',
    };
    user.schedules.push(schedule);
    sendJson(res, 201, { id: schedule.id });
    return true;
  }

  const scheduleMatch = pathname.match(
    /^\/api\/v1\/recurring\/schedules\/([^/]+)(\/status)?$/,
  );
  if (scheduleMatch && method === 'PUT') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const scheduleId = scheduleMatch[1];
    const isStatus = Boolean(scheduleMatch[2]);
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
    if (!schedule || schedule.status === 'deleted') {
      throw domainError('Không tìm thấy lịch định kỳ.');
    }

    if (isStatus) {
      const body = await readJsonBody(req);
      if (
        body.status !== 'active' &&
        body.status !== 'paused' &&
        body.status !== 'deleted'
      ) {
        throw validationError(
          'status',
          'Trạng thái lịch định kỳ không hợp lệ.',
        );
      }
      schedule.status = body.status;
      sendNoContent(res);
      return true;
    }

    const input = parseScheduleInput(await readJsonBody(req));
    schedule.name = input.name;
    schedule.expectedAmountVnd = input.expectedAmountVnd;
    schedule.isExpense = input.isExpense;
    schedule.frequency = input.frequency;
    schedule.interval = input.interval;
    schedule.expectedSourceId = input.expectedSourceId;
    schedule.firstDueOn = input.firstDueOn;
    schedule.suggestedPurposeId = input.suggestedPurposeId;
    schedule.requiredGoalId = input.requiredGoalId;
    if (schedule.nextDueOn < input.firstDueOn) {
      schedule.nextDueOn = input.firstDueOn;
    }
    sendNoContent(res);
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
    const auth = requireAuth(store, req, 'User');
    const ordered = [...store.bucket(auth.userId).occurrences].sort(
      /** Sorts occurrences newest due date first.
       * @param a First occurrence.
       * @param b Second occurrence.
       * @returns Comparator value.
       */
      (a, b) => b.dueOn.localeCompare(a.dueOn),
    );
    sendJson(res, 200, ordered);
    return true;
  }

  const occMatch = pathname.match(
    /^\/api\/v1\/recurring\/occurrences\/([^/]+)\/(skip|confirmation|record-and-confirm|classify-and-confirm|required-goal)$/,
  );
  if (occMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const occId = occMatch[1];
    const action = occMatch[2];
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
      if (occ.transactionId) {
        throw domainError('Kỳ đã xác nhận không thể bỏ qua.');
      }
      occ.isSkipped = true;
      store.resolveNotifications(auth.userId, 'occurrence', occ.id);
      sendNoContent(res);
      return true;
    }

    if (method === 'DELETE' && action === 'confirmation') {
      if (!occ.transactionId) {
        throw domainError('Kỳ chưa được xác nhận.');
      }
      occ.transactionId = null;
      sendNoContent(res);
      return true;
    }

    if (method === 'PUT' && action === 'confirmation') {
      if (occ.isSkipped || occ.transactionId) {
        throw domainError('Kỳ đã được xử lý.');
      }
      const body = await readJsonBody(req);
      if (!isUuid(body.transactionId)) {
        throw validationError('transactionId', 'Mã giao dịch không hợp lệ.');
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

      if (occ.requiredGoalId) {
        if (entry.goalId && entry.goalId !== occ.requiredGoalId) {
          throw domainError('Giao dịch không thuộc mục tiêu bắt buộc của kỳ.');
        }
        if (!entry.goalId) {
          if (
            body.assignGoalId === occ.requiredGoalId &&
            entry.providerEventId &&
            !entry.isClassified
          ) {
            const goal = user.goals.find(
              /** Finds required savings goal.
               * @param item Goal record.
               * @returns Match flag.
               */
              (item) =>
                item.id === occ.requiredGoalId && item.status === 'active',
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
          } else {
            throw domainError(
              'Kỳ định kỳ yêu cầu giao dịch thuộc mục tiêu đã chọn.',
            );
          }
        }
      }

      occ.transactionId = entry.id;
      store.resolveNotifications(auth.userId, 'occurrence', occ.id);
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, occ);
      return true;
    }

    if (method === 'POST' && action === 'record-and-confirm') {
      const body = await readJsonBody(req);
      if (!isUuid(body.requestId)) {
        throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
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
        sendJson(res, 200, replay);
        return true;
      }

      if (occ.isSkipped || occ.transactionId) {
        throw domainError('Kỳ đã được xử lý.');
      }
      if (body.isExpense !== occ.isExpense) {
        throw domainError('Loại thu/chi không khớp với kỳ định kỳ.');
      }
      if (occ.requiredGoalId && body.goalId !== occ.requiredGoalId) {
        throw domainError(
          'Kỳ định kỳ yêu cầu ghi chi vào đúng mục tiêu bắt buộc.',
        );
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
      return true;
    }

    if (method === 'POST' && action === 'classify-and-confirm') {
      const body = await readJsonBody(req);
      const updated = classifyAndConfirmOccurrenceHandler(
        store,
        auth.userId,
        occ,
        body,
      );
      sendJson(res, 200, updated);
      return true;
    }

    if (method === 'DELETE' && action === 'required-goal') {
      const updated = dropOccurrenceRequiredGoalHandler(
        store,
        auth.userId,
        occ,
      );
      sendJson(res, 200, updated);
      return true;
    }
  }

  return false;
}
