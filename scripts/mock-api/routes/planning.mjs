/** Purpose: Handle Planning HTTP endpoints (budget plan, periods, allocations and savings goals) for the mock API server. */
import crypto from 'node:crypto';
import { requireAuth } from '../auth.mjs';
import {
  addMonthsDateOnly,
  domainError,
  isDateOnly,
  isUuid,
  readJsonBody,
  requireNonNegativeVnd,
  requirePositiveVnd,
  requireTrimmedText,
  sendJson,
  sendNoContent,
  shiftDateOnly,
  validateOptionalColor,
  validateOptionalIcon,
  validationError,
} from '../http-helpers.mjs';
import {
  normalizeNote,
  normalizeOccurredAt,
  recordManualOrGoalEntry,
  syncUnclassifiedNotification,
  unlinkOccurrencesForTransaction,
} from '../mutations.mjs';
import {
  computeBudgetSummary,
  computeConfirmedBalance,
  computeReservedGoals,
  evaluateFinancialNotifications,
  findCurrentPeriod,
  toGoalSummary,
} from '../state.mjs';

/** Computes available unallocated VND funds across current budgets and active goals.
 * @param store Mock API store.
 * @param userId Owner account UUID.
 * @returns Available unallocated VND amount.
 */
function computeAvailableFunds(store, userId) {
  const period = findCurrentPeriod(store, userId);
  if (period) {
    return computeBudgetSummary(store, userId, period).availableVnd;
  }
  const confirmed = computeConfirmedBalance(store, userId);
  const reservedGoals = computeReservedGoals(store, userId);
  return Math.max(confirmed - reservedGoals, 0);
}

/** Reads the currently effective plan and activates a due upcoming version.
 * @param store Mock clock.
 * @param user Owner state bucket.
 * @returns Effective plan or null.
 */
function effectivePlan(store, user) {
  if (user.upcomingBudgetPlan?.effectiveFrom <= store.todayDate()) {
    user.budgetPlan = user.upcomingBudgetPlan;
    user.upcomingBudgetPlan = null;
  }
  return user.budgetPlan;
}

/** Computes the anchored planned range without mutating financial state.
 * @param store Mock clock.
 * @param user Owner state bucket.
 * @param plan Effective plan.
 * @returns Start and exclusive end dates.
 */
function plannedPeriodRange(store, user, plan) {
  const today = store.todayDate();
  // R2-WEB-03 (#136): anchor periods to effectiveFrom, matching BudgetPlanProcessor.
  const anchor = plan.effectiveFrom;
  let offset =
    plan.cadence === 'week'
      ? Math.floor((Date.parse(today) - Date.parse(anchor)) / (7 * 86400000))
      : (Number(today.slice(0, 4)) - Number(anchor.slice(0, 4))) * 12 +
        Number(today.slice(5, 7)) -
        Number(anchor.slice(5, 7));
  if (plan.cadence === 'month' && addMonthsDateOnly(anchor, offset) > today)
    offset--;
  let startOn =
    plan.cadence === 'week'
      ? shiftDateOnly(anchor, offset * 7)
      : addMonthsDateOnly(anchor, offset);
  let endOnExclusive =
    plan.cadence === 'week'
      ? shiftDateOnly(anchor, (offset + 1) * 7)
      : addMonthsDateOnly(anchor, offset + 1);
  for (const previous of user.periods) {
    if (previous.endOnExclusive <= today && previous.endOnExclusive > startOn)
      startOn = previous.endOnExclusive;
    if (previous.startOn > today && previous.startOn < endOnExclusive)
      endOnExclusive = previous.startOn;
  }

  if (
    user.upcomingBudgetPlan &&
    user.upcomingBudgetPlan.effectiveFrom > today &&
    user.upcomingBudgetPlan.effectiveFrom < endOnExclusive
  )
    endOnExclusive = user.upcomingBudgetPlan.effectiveFrom;
  return { startOn, endOnExclusive };
}

/** Opens and funds the current planned period with the same priority rules as .NET.
 * @param store Mock API store.
 * @param userId Owner account ID.
 * @returns Existing or created period, or null without an effective plan.
 */
function processPlannedPeriod(store, userId) {
  const user = store.bucket(userId);
  const plan = effectivePlan(store, user);
  if (!plan || plan.effectiveFrom > store.todayDate()) {
    return null;
  }
  const existing = findCurrentPeriod(store, userId);
  if (existing) {
    return existing;
  }
  const { startOn, endOnExclusive } = plannedPeriodRange(store, user, plan);

  const period = {
    id: crypto.randomUUID(),
    startOn,
    endOnExclusive,
  };
  user.periods.push(period);

  const sortedRules = [...plan.items].sort(
    /** Orders budget plan rules by ascending priority.
     * @param a First rule.
     * @param b Second rule.
     * @returns Comparator value.
     */
    (a, b) => a.priority - b.priority,
  );
  const nowIso = store.nowIso();
  let hadShortfall = false;
  // R2-MOCK-01 (#136): lower priorities receive zero once a higher rule is short.
  let exhausted = false;

  for (const rule of sortedRules) {
    if (!rule.auto) {
      continue;
    }
    const summary = computeBudgetSummary(store, userId, period);
    const line = summary.lines.find(
      /** Finds spending already incurred before the automatic grant. @param item Budget line. @returns Whether this rule owns the line. */
      (item) => item.purposeId === rule.targetId,
    );
    const uncoveredSpent =
      rule.targetType === 'purpose' && line
        ? Math.max(0, line.spentVnd - line.allocatedVnd)
        : 0;
    const available = Math.max(
      0,
      summary.availableVnd - summary.shortfallVnd + uncoveredSpent,
    );
    if (rule.targetType === 'purpose') {
      const purpose = user.purposeWallets.find(
        /** Finds active purpose wallet for grant.
         * @param item Purpose wallet.
         * @returns Match flag.
         */
        (item) => item.id === rule.targetId && item.isActive,
      );
      if (!purpose) continue;
      const grantedVnd = exhausted ? 0 : Math.min(rule.amount, available);
      if (grantedVnd < rule.amount) {
        hadShortfall = true;
        exhausted = true;
      }
      const grantId = crypto.randomUUID();
      user.automaticGrants.push({
        id: grantId,
        periodId: period.id,
        targetId: purpose.id,
        targetType: 'purpose',
        plannedVnd: rule.amount,
        grantedVnd,
        createdAt: nowIso,
      });
      if (grantedVnd > 0) {
        user.allocations.push({
          id: crypto.randomUUID(),
          periodId: period.id,
          requestId: grantId,
          purposeId: purpose.id,
          amountVnd: grantedVnd,
          createdAt: nowIso,
        });
      }
    } else {
      const goal = user.goals.find(
        /** Finds active savings goal for grant.
         * @param item Goal record.
         * @returns Match flag.
         */
        (item) => item.id === rule.targetId && item.status === 'active',
      );
      if (!goal) continue;
      const plannedVnd = Math.min(
        rule.amount,
        Math.max(0, goal.targetVnd - goal.spentVnd - goal.savedVnd),
      );
      const grantedVnd = exhausted ? 0 : Math.min(plannedVnd, available);
      if (grantedVnd < plannedVnd) {
        hadShortfall = true;
        exhausted = true;
      }
      user.automaticGrants.push({
        id: crypto.randomUUID(),
        periodId: period.id,
        targetId: goal.id,
        targetType: 'goal',
        plannedVnd,
        grantedVnd,
        createdAt: nowIso,
      });
      if (grantedVnd > 0) {
        goal.savedVnd += grantedVnd;
      }
    }
  }

  if (hadShortfall) {
    store.publishNotification(userId, {
      kind: 'allocation-shortfall',
      deduplicationKey: `allocation:${period.id}`,
      title: 'Phân bổ đầu kỳ thiếu nguồn',
      message:
        'Số tiền chưa phân bổ không đủ để cấp trọn toàn bộ kế hoạch tự động.',
      targetType: 'budget-period',
      targetId: period.id,
      conditionActive: true,
    });
  }
  evaluateFinancialNotifications(store, userId);
  return period;
}

/** Routes Planning bounded-context HTTP endpoints.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param url Parsed request URL.
 * @returns Whether this router handled the request.
 */
export async function handlePlanningRoutes(store, req, res, url) {
  const { pathname } = url;
  const method = req.method.toUpperCase();

  // --- Budget Plan ---
  if (method === 'GET' && pathname === '/api/v1/planning/plan') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    effectivePlan(store, user);
    sendJson(res, 200, { plan: user.upcomingBudgetPlan ?? user.budgetPlan });
    return true;
  }

  if (method === 'PUT' && pathname === '/api/v1/planning/plan') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    if (!isDateOnly(body.effectiveFrom)) {
      throw validationError('effectiveFrom', 'Ngày hiệu lực không hợp lệ.');
    }
    const today = store.todayDate();
    if (body.effectiveFrom < today) {
      throw validationError(
        'effectiveFrom',
        'Ngày hiệu lực kế hoạch không được nhỏ hơn hôm nay.',
      );
    }
    if (body.cadence !== 'week' && body.cadence !== 'month') {
      throw validationError(
        'cadence',
        'Chu kỳ kế hoạch phải là week hoặc month.',
      );
    }
    if (!Array.isArray(body.items)) {
      throw validationError('items', 'Danh sách quy tắc phân bổ không hợp lệ.');
    }
    const seenTargets = new Set();
    const items = [];
    for (const item of body.items) {
      if (
        !item ||
        typeof item !== 'object' ||
        !isUuid(item.targetId) ||
        (item.targetType !== 'purpose' && item.targetType !== 'goal')
      ) {
        throw validationError('items', 'Mục tiêu trong kế hoạch không hợp lệ.');
      }
      const key = `${item.targetType}:${item.targetId}`;
      if (seenTargets.has(key)) {
        throw domainError(
          'Mỗi mục đích hoặc mục tiêu chỉ xuất hiện một lần trong kế hoạch.',
        );
      }
      seenTargets.add(key);
      // R2-WEB-03 (#136): preserve existing suspended rules, but reject newly added ones.
      const existingRule = (
        user.upcomingBudgetPlan ?? user.budgetPlan
      )?.items.some(
        /** Checks whether the plan already owns this rule. @param saved Saved rule. @returns Whether the target matches. */
        (saved) =>
          saved.targetType === item.targetType &&
          saved.targetId === item.targetId,
      );
      const targetExists =
        item.targetType === 'purpose'
          ? user.purposeWallets.some(
              /** Checks purpose ownership and suspension policy. @param purpose Purpose wallet. @returns Whether allowed. */
              (purpose) =>
                purpose.id === item.targetId &&
                (purpose.isActive || existingRule),
            )
          : user.goals.some(
              /** Checks active goal ownership. @param goal Savings goal. @returns Whether allowed. */
              (goal) => goal.id === item.targetId && goal.status === 'active',
            );
      if (!targetExists)
        throw domainError('Mục đích hoặc mục tiêu không còn hoạt động.');
      // BUG-11 (#118): plan items accept 0..10^15 like the .NET API (0 = not funded yet).
      const amount = requireNonNegativeVnd(item.amount, 'amount');
      if (amount > 1_000_000_000_000_000) {
        throw validationError(
          'amount',
          'Mức cấp tối đa 1.000.000.000.000.000 ₫.',
        );
      }
      const priority =
        typeof item.priority === 'number' &&
        Number.isInteger(item.priority) &&
        item.priority >= 0
          ? item.priority
          : items.length;
      items.push({
        targetId: item.targetId,
        targetType: item.targetType,
        amount,
        priority,
        auto: Boolean(item.auto),
      });
    }
    const latestStart = body.effectiveFrom > today ? body.effectiveFrom : today;
    const hasOverlappingPeriod = user.periods.some(
      /** Checks whether an open or future period overlaps the requested plan start date.
       * @param period Existing budget period.
       * @returns Whether the period overlaps the requested effective date.
       */
      (period) =>
        period.startOn <= latestStart &&
        period.endOnExclusive > body.effectiveFrom,
    );
    if (hasOverlappingPeriod) {
      throw domainError('Kế hoạch mới có hiệu lực từ kỳ tiếp theo.');
    }
    const savedPlan = {
      effectiveFrom: body.effectiveFrom,
      cadence: body.cadence,
      items,
    };
    effectivePlan(store, user);
    if (savedPlan.effectiveFrom > today) user.upcomingBudgetPlan = savedPlan;
    else {
      user.budgetPlan = savedPlan;
      user.upcomingBudgetPlan = null;
    }
    sendJson(res, 200, savedPlan);
    return true;
  }

  // --- Budget Periods ---
  if (method === 'POST' && pathname === '/api/v1/planning/periods/process') {
    const auth = requireAuth(store, req, 'User');
    await readJsonBody(req, true);
    const period = processPlannedPeriod(store, auth.userId);
    sendJson(res, 200, { period });
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/planning/periods') {
    const auth = requireAuth(store, req, 'User');
    const periods = [...store.bucket(auth.userId).periods].sort(
      /** Sorts periods descending by startOn.
       * @param a First period.
       * @param b Second period.
       * @returns Comparator value.
       */
      (a, b) => b.startOn.localeCompare(a.startOn),
    );
    sendJson(res, 200, periods);
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/planning/period-bundles') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const bundles = user.periods.map(
      /** Projects a period into its PeriodBundle DTO.
       * @param period Period record.
       * @returns PeriodBundle object.
       */
      (period) => ({
        periodId: period.id,
        allocations: user.allocations
          .filter(
            /** Selects allocations belonging to period.
             * @param row Allocation row.
             * @returns Match flag.
             */
            (row) => row.periodId === period.id,
          )
          .map(
            /** Projects allocation row to AllocationSummary.
             * @param row Allocation row.
             * @returns Public allocation DTO.
             */
            (row) => ({
              requestId: row.requestId,
              purposeId: row.purposeId,
              amountVnd: row.amountVnd,
              createdAt: row.createdAt,
            }),
          ),
        automaticGrants: user.automaticGrants
          .filter(
            /** Selects automatic grants belonging to period.
             * @param row Grant row.
             * @returns Match flag.
             */
            (row) => row.periodId === period.id,
          )
          .map(
            /** Projects automatic grant to AutomaticGrantSummary.
             * @param row Grant row.
             * @returns Public automatic grant DTO.
             */
            (row) => ({
              id: row.id,
              targetId: row.targetId,
              targetType: row.targetType,
              plannedVnd: row.plannedVnd,
              grantedVnd: row.grantedVnd,
              createdAt: row.createdAt,
            }),
          ),
      }),
    );
    sendJson(res, 200, bundles);
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/planning/periods') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    if (!isDateOnly(body.startOn)) {
      throw validationError('startOn', 'Ngày bắt đầu kỳ không hợp lệ.');
    }
    if (body.cycle !== 'weekly' && body.cycle !== 'monthly') {
      throw validationError('cycle', 'Chu kỳ phải là weekly hoặc monthly.');
    }
    const endOnExclusive =
      body.cycle === 'weekly'
        ? shiftDateOnly(body.startOn, 7)
        : addMonthsDateOnly(body.startOn, 1);

    const identical = user.periods.find(
      /** Recognizes an exact creation retry. @param item Existing period. @returns Whether both boundaries match. */
      (item) =>
        item.startOn === body.startOn && item.endOnExclusive === endOnExclusive,
    );
    if (identical) {
      sendJson(res, 201, identical);
      return true;
    }
    const overlaps = user.periods.some(
      /** Checks interval overlap with existing periods.
       * @param item Existing period.
       * @returns Overlap flag.
       */
      (item) =>
        body.startOn < item.endOnExclusive && item.startOn < endOnExclusive,
    );
    if (overlaps) {
      throw domainError(
        'Kỳ ngân sách bị trùng khoảng thời gian với kỳ hiện có.',
      );
    }
    const today = store.todayDate();
    const plan = effectivePlan(store, user);
    if (
      body.startOn <= today &&
      today < endOnExclusive &&
      plan &&
      plan.effectiveFrom <= today
    ) {
      const expected = plannedPeriodRange(store, user, plan);
      if (
        body.startOn !== expected.startOn ||
        endOnExclusive !== expected.endOnExclusive
      ) {
        throw domainError(
          'Khoảng ngày yêu cầu không khớp kế hoạch ngân sách đang hiệu lực.',
        );
      }
      sendJson(res, 201, processPlannedPeriod(store, auth.userId));
      return true;
    }
    const period = {
      id: crypto.randomUUID(),
      startOn: body.startOn,
      endOnExclusive,
    };
    user.periods.push(period);
    sendJson(res, 201, period);
    return true;
  }

  const periodMatch = pathname.match(
    /^\/api\/v1\/planning\/periods\/([^/]+)(?:\/(allocations|automatic-grants))?$/,
  );
  if (periodMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const periodId = periodMatch[1];
    const sub = periodMatch[2] ?? '';
    if (!isUuid(periodId)) {
      throw validationError('id', 'Mã kỳ ngân sách không hợp lệ.');
    }
    const period = user.periods.find(
      /** Finds budget period by ID.
       * @param item Budget period.
       * @returns Match flag.
       */
      (item) => item.id === periodId,
    );
    if (!period) {
      throw domainError('Không tìm thấy kỳ ngân sách.');
    }

    if (method === 'GET' && !sub) {
      sendJson(res, 200, computeBudgetSummary(store, auth.userId, period));
      return true;
    }

    if (method === 'GET' && sub === 'allocations') {
      const rows = user.allocations
        .filter(
          /** Selects allocations in period.
           * @param row Allocation row.
           * @returns Match flag.
           */
          (row) => row.periodId === period.id,
        )
        .map(
          /** Maps allocation row to DTO.
           * @param row Allocation row.
           * @returns AllocationSummary DTO.
           */
          (row) => ({
            requestId: row.requestId,
            purposeId: row.purposeId,
            amountVnd: row.amountVnd,
            createdAt: row.createdAt,
          }),
        );
      sendJson(res, 200, rows);
      return true;
    }

    if (method === 'GET' && sub === 'automatic-grants') {
      const rows = user.automaticGrants
        .filter(
          /** Selects automatic grants in period.
           * @param row Grant row.
           * @returns Match flag.
           */
          (row) => row.periodId === period.id,
        )
        .map(
          /** Maps automatic grant row to DTO.
           * @param row Grant row.
           * @returns AutomaticGrantSummary DTO.
           */
          (row) => ({
            id: row.id,
            targetId: row.targetId,
            targetType: row.targetType,
            plannedVnd: row.plannedVnd,
            grantedVnd: row.grantedVnd,
            createdAt: row.createdAt,
          }),
        );
      sendJson(res, 200, rows);
      return true;
    }

    if (method === 'POST' && sub === 'allocations') {
      const body = await readJsonBody(req);
      if (!isUuid(body.requestId)) {
        throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
      }
      const amountVnd = requirePositiveVnd(body.amountVnd, 'amountVnd');
      const fromPurposeId = body.fromPurposeId ?? null;
      const toPurposeId = body.toPurposeId ?? null;
      if (fromPurposeId !== null && !isUuid(fromPurposeId)) {
        throw validationError(
          'fromPurposeId',
          'Ví mục đích nguồn không hợp lệ.',
        );
      }
      if (toPurposeId !== null && !isUuid(toPurposeId)) {
        throw validationError('toPurposeId', 'Ví mục đích đích không hợp lệ.');
      }
      if ((!fromPurposeId && !toPurposeId) || fromPurposeId === toPurposeId) {
        throw domainError('Phân bổ ngân sách cần chọn nguồn và đích hợp lệ.');
      }

      const fingerprintPayload = {
        periodId: period.id,
        fromPurposeId,
        toPurposeId,
        amountVnd,
      };
      const replay = store.checkIdempotency(
        auth.userId,
        `planning:alloc:${period.id}`,
        body.requestId,
        fingerprintPayload,
      );
      if (replay) {
        sendJson(res, 200, computeBudgetSummary(store, auth.userId, period));
        return true;
      }

      if (
        period.startOn > store.todayDate() ||
        period.endOnExclusive <= store.todayDate()
      ) {
        throw domainError('Kỳ ngân sách đã đóng, không thể phân bổ thêm.');
      }
      const summary = computeBudgetSummary(store, auth.userId, period);
      const nowIso = store.nowIso();

      if (toPurposeId) {
        const toPurpose = user.purposeWallets.find(
          /** Finds target purpose wallet.
           * @param item Purpose wallet.
           * @returns Match flag.
           */
          (item) => item.id === toPurposeId,
        );
        if (!toPurpose || !toPurpose.isActive) {
          throw domainError('Ví mục đích nhận ngân sách phải đang hoạt động.');
        }
      }

      if (fromPurposeId === null) {
        if (summary.shortfallVnd > 0 || amountVnd > summary.availableVnd) {
          throw domainError(
            'Số tiền chưa phân bổ không đủ để cấp thêm ngân sách.',
          );
        }
        user.allocations.push({
          id: crypto.randomUUID(),
          periodId: period.id,
          requestId: body.requestId,
          purposeId: toPurposeId,
          amountVnd,
          createdAt: nowIso,
        });
      } else {
        const fromLine = summary.lines.find(
          /** Finds source purpose budget line.
           * @param item Budget line.
           * @returns Match flag.
           */
          (item) => item.purposeId === fromPurposeId,
        );
        if (!fromLine || fromLine.remainingVnd < amountVnd) {
          throw domainError(
            'Hạn mức còn lại của ví mục đích nguồn không đủ để thu hồi hoặc chuyển.',
          );
        }
        user.allocations.push({
          id: crypto.randomUUID(),
          periodId: period.id,
          requestId: body.requestId,
          purposeId: fromPurposeId,
          amountVnd: -amountVnd,
          createdAt: nowIso,
        });
        if (toPurposeId) {
          user.allocations.push({
            id: crypto.randomUUID(),
            periodId: period.id,
            requestId: body.requestId,
            purposeId: toPurposeId,
            amountVnd,
            createdAt: nowIso,
          });
        }
      }

      const nextSummary = computeBudgetSummary(store, auth.userId, period);
      store.saveIdempotency(
        auth.userId,
        `planning:alloc:${period.id}`,
        body.requestId,
        fingerprintPayload,
        nextSummary,
      );
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, nextSummary);
      return true;
    }
  }

  // --- Savings Goals ---
  if (method === 'GET' && pathname === '/api/v1/planning/goals') {
    const auth = requireAuth(store, req, 'User');
    const visibleGoals = store
      .bucket(auth.userId)
      .goals.filter(
        /** Exclude deleted goals from the public list. @param goal Goal record. @returns Whether the goal is visible. */ (
          goal,
        ) => !goal.deletedAt,
      );
    sendJson(res, 200, visibleGoals.map(toGoalSummary));
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/planning/goals') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    const name = requireTrimmedText(body.name, 'name', 100, 'Tên mục tiêu');
    const targetVnd = requirePositiveVnd(body.targetVnd, 'targetVnd');
    const color = validateOptionalColor(body.color) ?? '#00583B';
    const icon = validateOptionalIcon(body.icon) ?? 'target';

    const goal = {
      id: crypto.randomUUID(),
      name,
      targetVnd,
      savedVnd: 0,
      spentVnd: 0,
      status: 'active',
      color,
      icon,
    };
    user.goals.push(goal);
    sendJson(res, 201, toGoalSummary(goal));
    return true;
  }

  const goalExpenseMatch = pathname.match(
    /^\/api\/v1\/planning\/goals\/([^/]+)\/(expenses|linked-expenses)(?:\/([^/]+))?$/,
  );
  if (goalExpenseMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const goalId = goalExpenseMatch[1];
    const kind = goalExpenseMatch[2];
    const entryId = goalExpenseMatch[3] ?? '';
    if (!isUuid(goalId)) {
      throw validationError('id', 'Mã mục tiêu không hợp lệ.');
    }
    const goal = user.goals.find(
      /** Finds savings goal by ID.
       * @param item Goal record.
       * @returns Match flag.
       */
      (item) => item.id === goalId && !item.deletedAt,
    );
    if (!goal) {
      throw domainError('Không tìm thấy mục tiêu.');
    }

    if (method === 'POST' && kind === 'expenses' && !entryId) {
      if (goal.status !== 'active') {
        throw domainError('Mục tiêu đã đóng.');
      }
      const body = await readJsonBody(req);
      if (!isUuid(body.requestId)) {
        throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
      }
      const fingerprintPayload = {
        goalId: goal.id,
        sourceWalletId: body.sourceWalletId,
        amountVnd: body.amountVnd,
        occurredAt: body.occurredAt,
        note: body.note ?? null,
      };
      const replay = store.checkIdempotency(
        auth.userId,
        `planning:goal-exp:${goal.id}`,
        body.requestId,
        fingerprintPayload,
      );
      if (replay) {
        sendJson(res, 200, replay);
        return true;
      }

      const { goalExpense } = recordManualOrGoalEntry(store, auth.userId, {
        ...body,
        isExpense: true,
        purposeWalletId: null,
        goalId: goal.id,
      });
      store.saveIdempotency(
        auth.userId,
        `planning:goal-exp:${goal.id}`,
        body.requestId,
        fingerprintPayload,
        goalExpense,
      );
      sendJson(res, 200, goalExpense);
      return true;
    }

    if (method === 'PUT' && kind === 'linked-expenses' && entryId) {
      if (goal.status !== 'active') {
        throw domainError('Mục tiêu đã đóng.');
      }
      if (!isUuid(entryId)) {
        throw validationError('entryId', 'Mã giao dịch không hợp lệ.');
      }
      const entry = user.entries.find(
        /** Finds synced entry to classify into goal.
         * @param item Ledger entry.
         * @returns Match flag.
         */
        (item) => item.id === entryId && !item.isDeleted,
      );
      if (
        !entry ||
        !entry.providerEventId ||
        !entry.isExpense ||
        entry.transferId ||
        (entry.isClassified && entry.goalId !== goal.id)
      ) {
        throw domainError('Chọn khoản chi đồng bộ chưa phân loại.');
      }
      const existingExpense = user.goalExpenses.get(entry.id);
      if (existingExpense && entry.goalId === goal.id) {
        sendJson(res, 200, existingExpense);
        return true;
      }
      const fromSavedVnd = Math.min(goal.savedVnd, entry.amountVnd);
      const topupVnd = entry.amountVnd - fromSavedVnd;
      goal.savedVnd -= fromSavedVnd;
      goal.spentVnd += entry.amountVnd;
      entry.goalId = goal.id;
      entry.purposeWalletId = null;
      entry.isClassified = true;
      const goalExpense = {
        transactionId: entry.id,
        goalId: goal.id,
        fromSavedVnd,
        topupVnd,
      };
      user.goalExpenses.set(entry.id, goalExpense);
      syncUnclassifiedNotification(store, auth.userId);
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, goalExpense);
      return true;
    }

    if (
      kind === 'expenses' &&
      entryId &&
      (method === 'PUT' || method === 'DELETE')
    ) {
      if (goal.status !== 'active') {
        throw domainError('Mục tiêu đã đóng.');
      }
      if (!isUuid(entryId)) {
        throw validationError('entryId', 'Mã giao dịch không hợp lệ.');
      }
      const entry = user.entries.find(
        /** Finds goal expense ledger entry.
         * @param item Ledger entry.
         * @returns Match flag.
         */
        (item) =>
          item.id === entryId && !item.isDeleted && item.goalId === goal.id,
      );
      const expense = user.goalExpenses.get(entryId);
      if (!entry || !expense) {
        throw domainError('Không tìm thấy khoản chi của mục tiêu.');
      }
      const oldWallet = user.sourceWallets.find(
        /** Finds original source wallet.
         * @param item Source wallet.
         * @returns Match flag.
         */
        (item) => item.id === entry.sourceWalletId,
      );
      if (
        !oldWallet ||
        oldWallet.archivedAt ||
        oldWallet.deletedAt ||
        oldWallet.provider ||
        entry.providerEventId
      ) {
        throw domainError('Chỉ sửa hoặc xóa khoản chi thủ công của mục tiêu.');
      }

      if (method === 'DELETE') {
        oldWallet.balanceVnd += entry.amountVnd;
        goal.savedVnd += expense.fromSavedVnd;
        goal.spentVnd -= entry.amountVnd;
        user.goalExpenses.delete(entry.id);
        entry.isDeleted = true;
        unlinkOccurrencesForTransaction(store, auth.userId, entry.id);
        evaluateFinancialNotifications(store, auth.userId);
        sendNoContent(res);
        return true;
      }

      const body = await readJsonBody(req);
      const nextAmount = requirePositiveVnd(body.amountVnd, 'amountVnd');
      const nextOccurredAt =
        body.occurredAt !== undefined
          ? normalizeOccurredAt(store, body.occurredAt)
          : entry.occurredAt;
      const nextNote =
        body.note !== undefined ? normalizeNote(body.note) : entry.note;
      const nextWalletId = body.sourceWalletId ?? entry.sourceWalletId;
      if (!isUuid(nextWalletId)) {
        throw validationError('sourceWalletId', 'Ví nguồn không hợp lệ.');
      }
      const nextWallet = user.sourceWallets.find(
        /** Finds destination manual wallet.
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
        throw domainError('Chọn ví nguồn thủ công đang hoạt động.');
      }

      if (oldWallet.id === nextWallet.id) {
        const netChange = entry.amountVnd - nextAmount;
        if (oldWallet.balanceVnd + netChange < 0) {
          throw domainError('Số dư sau giao dịch không hợp lệ.');
        }
        oldWallet.balanceVnd += netChange;
      } else {
        if (nextWallet.balanceVnd < nextAmount) {
          throw domainError('Số dư ví nguồn mới không đủ.');
        }
        oldWallet.balanceVnd += entry.amountVnd;
        nextWallet.balanceVnd -= nextAmount;
      }

      const delta = nextAmount - entry.amountVnd;
      if (delta > 0) {
        const fromSaved = Math.min(goal.savedVnd, delta);
        expense.fromSavedVnd += fromSaved;
        expense.topupVnd += delta - fromSaved;
        goal.savedVnd -= fromSaved;
      } else if (delta < 0) {
        const topupReduction = Math.min(-delta, expense.topupVnd);
        const refund = -delta - topupReduction;
        expense.fromSavedVnd -= refund;
        expense.topupVnd -= topupReduction;
        goal.savedVnd += refund;
      }
      goal.spentVnd += delta;
      entry.amountVnd = nextAmount;
      entry.sourceWalletId = nextWallet.id;
      entry.occurredAt = nextOccurredAt;
      entry.note = nextNote;
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, expense);
      return true;
    }
  }

  const goalActionMatch = pathname.match(
    /^\/api\/v1\/planning\/goals\/([^/]+)(?:\/(savings|close))?$/,
  );
  if (goalActionMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const goalId = goalActionMatch[1];
    const action = goalActionMatch[2] ?? '';
    if (!isUuid(goalId)) {
      throw validationError('id', 'Mã mục tiêu không hợp lệ.');
    }
    const goal = user.goals.find(
      /** Finds savings goal by ID.
       * @param item Goal record.
       * @returns Match flag.
       */
      (item) => item.id === goalId,
    );
    if (!goal) {
      throw domainError('Không tìm thấy mục tiêu.');
    }

    if (method === 'DELETE' && !action) {
      if (!goal.deletedAt) {
        if (goal.status !== 'cancelled') {
          throw domainError('Chỉ xóa được mục tiêu đã hủy.');
        }
        if (goal.savedVnd !== 0) {
          throw domainError('Không thể xóa mục tiêu còn tiền đang dành.');
        }
        goal.deletedAt = store.nowIso();
      }
      sendNoContent(res);
      return true;
    }

    if (goal.deletedAt) {
      throw domainError('Không tìm thấy mục tiêu.');
    }

    if (method === 'PUT' && !action) {
      if (goal.status !== 'active') {
        throw domainError('Mục tiêu đã đóng.');
      }
      const body = await readJsonBody(req);
      const nextName =
        body.name !== undefined
          ? requireTrimmedText(body.name, 'name', 100, 'Tên mục tiêu')
          : goal.name;
      const nextTarget =
        body.targetVnd !== undefined
          ? requirePositiveVnd(body.targetVnd, 'targetVnd')
          : goal.targetVnd;
      // BUG-17 / CHG-08 (#118): an overspent goal may still change name, color or icon while targetVnd is unchanged.
      if (
        body.targetVnd !== undefined &&
        nextTarget !== goal.targetVnd &&
        nextTarget < goal.savedVnd + goal.spentVnd
      ) {
        throw domainError(
          'Hạn mức mục tiêu không được thấp hơn số tiền đã tích lũy và đã chi.',
        );
      }
      const nextColor = validateOptionalColor(body.color);
      const nextIcon = validateOptionalIcon(body.icon);
      goal.name = nextName;
      goal.targetVnd = nextTarget;
      if (nextColor) goal.color = nextColor;
      if (nextIcon) goal.icon = nextIcon;
      sendJson(res, 200, toGoalSummary(goal));
      return true;
    }

    if (method === 'POST' && action === 'savings') {
      if (goal.status !== 'active') {
        throw domainError('Mục tiêu đã đóng.');
      }
      const body = await readJsonBody(req);
      if (!isUuid(body.requestId)) {
        throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
      }
      if (
        typeof body.amountVnd !== 'number' ||
        !Number.isSafeInteger(body.amountVnd) ||
        body.amountVnd === 0 ||
        Math.abs(body.amountVnd) > 1_000_000_000_000_000
      ) {
        throw validationError(
          'amountVnd',
          'Số tiền nạp hoặc rút không hợp lệ.',
        );
      }
      const fingerprintPayload = {
        goalId: goal.id,
        amountVnd: body.amountVnd,
      };
      const replay = store.checkIdempotency(
        auth.userId,
        `planning:goal-savings:${goal.id}`,
        body.requestId,
        fingerprintPayload,
      );
      if (replay) {
        sendJson(res, 200, toGoalSummary(goal));
        return true;
      }

      if (body.amountVnd > 0) {
        const available = computeAvailableFunds(store, auth.userId);
        if (body.amountVnd > available) {
          throw domainError(
            'Số tiền chưa phân bổ không đủ để nạp vào mục tiêu.',
          );
        }
      } else if (goal.savedVnd + body.amountVnd < 0) {
        throw domainError('Số tiền đã dành trong mục tiêu không đủ để rút.');
      }
      goal.savedVnd += body.amountVnd;
      const summary = toGoalSummary(goal);
      store.saveIdempotency(
        auth.userId,
        `planning:goal-savings:${goal.id}`,
        body.requestId,
        fingerprintPayload,
        summary,
      );
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, summary);
      return true;
    }

    if (method === 'POST' && action === 'close') {
      const body = await readJsonBody(req);
      if (typeof body.completed !== 'boolean') {
        throw validationError(
          'completed',
          'Trạng thái đóng mục tiêu không hợp lệ.',
        );
      }
      const targetStatus = body.completed ? 'completed' : 'cancelled';
      if (goal.status === targetStatus) {
        sendJson(res, 200, toGoalSummary(goal));
        return true;
      }
      if (goal.status !== 'active') {
        throw domainError('Mục tiêu đã đóng.');
      }
      goal.savedVnd = 0;
      goal.status = targetStatus;
      // THUC-BUG-02: Mirror GoalClosedEvent handler in Recurring — clear requiredGoalId on schedules and future pending occurrences (dueOn > today).
      const today = store.todayDate();
      for (const schedule of user.schedules) {
        if (schedule.requiredGoalId === goal.id) {
          schedule.requiredGoalId = null;
        }
      }
      for (const occ of user.occurrences) {
        if (
          occ.requiredGoalId === goal.id &&
          !occ.isSkipped &&
          !occ.transactionId &&
          occ.dueOn > today
        ) {
          occ.requiredGoalId = null;
        }
      }
      evaluateFinancialNotifications(store, auth.userId);
      sendJson(res, 200, toGoalSummary(goal));
      return true;
    }
  }

  return false;
}
