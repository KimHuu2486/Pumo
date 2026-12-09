/** Purpose: Apply recurring schedules, atomic occurrence links and read-only notification facts. */
import {
  dateSchema,
  scheduleSchema,
  type LedgerState,
  type Schedule,
  type Occurrence,
  type Notification,
} from '../models/index';
import { applyFinance, type FinanceCommand } from './phase2-finance';
import { getScenarioDate } from './dates';
import { getLedgerBudget, getLedgerSummary } from './phase2-selectors';
export const PLANNING_TODAY = '2026-11-11';
export type RecurringCommand = {
  operationId?: string;
  expectedRevision?: number;
} & (
  | { type: 'saveSchedule'; schedule: Schedule }
  | {
      type: 'pauseSchedule' | 'resumeSchedule' | 'deleteSchedule';
      scheduleId: string;
    }
  | { type: 'processDueOccurrences'; asOf?: string }
  | { type: 'confirmOccurrence'; occurrenceId: string; transactionId: string }
  | {
      type: 'recordOccurrence';
      occurrenceId: string;
      transaction: Extract<
        FinanceCommand,
        { type: 'recordExpense' | 'recordIncome' }
      >;
    }
  | {
      type: 'reconcileOccurrence';
      occurrenceId: string;
      transactionId: string;
      assignGoalId?: string;
    }
  | {
      type: 'classifyAndConfirmOccurrence';
      occurrenceId: string;
      transactionId: string;
      purposeWalletId: string | null;
    }
  | { type: 'dropRequiredGoal'; occurrenceId: string }
  | { type: 'skipOccurrence' | 'unconfirmOccurrence'; occurrenceId: string }
  | { type: 'markNotificationRead'; notificationId: string }
  | { type: 'markAllNotificationsRead' }
  | {
      type: 'recordSyncError';
      sourceId: string;
      message: string;
      failureId: string;
    }
  | {
      type: 'recordPumiUsage';
      requestId: string;
      kind: 'text' | 'receipt' | 'query';
      fingerprint: string;
      date?: string;
    }
);

/** Advance an anchored calendar occurrence, clamping short months. @param due Previous due date. @param unit Calendar unit. @param interval Positive step. @param anchor Original start date. @returns Next due date. */
export function nextDueDate(
  due: string,
  unit: Schedule['unit'],
  interval: number,
  anchor = due,
): string {
  dateSchema.parse(due);
  dateSchema.parse(anchor);
  if (!Number.isInteger(interval) || interval < 1 || interval > 365)
    throw new Error('Chu kỳ không hợp lệ');
  const date = new Date(`${due}T00:00:00Z`);
  if (unit === 'day' || unit === 'week')
    date.setUTCDate(date.getUTCDate() + interval * (unit === 'week' ? 7 : 1));
  else {
    const day = Number(anchor.slice(8));
    const month =
      date.getUTCMonth() + (unit === 'month' ? interval : interval * 12);
    date.setUTCDate(1);
    date.setUTCMonth(month);
    const end = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
    ).getUTCDate();
    date.setUTCDate(Math.min(day, end));
  }
  return date.toISOString().slice(0, 10);
}
/** Check whether a candidate due date shares a recurrence cycle with a retained occurrence date. @param existingDate Retained occurrence date. @param candidateDate Candidate next due date. @param unit Calendar unit. @param interval Positive step. @returns Whether both dates belong to the same cycle. */
function isInSameCycle(
  existingDate: string,
  candidateDate: string,
  unit: Schedule['unit'],
  interval: number,
): boolean {
  const dayDiff = Math.abs(
    Math.round(
      (Date.parse(`${candidateDate}T00:00:00Z`) -
        Date.parse(`${existingDate}T00:00:00Z`)) /
        86_400_000,
    ),
  );
  if (unit === 'day') return dayDiff * 2 < interval;
  if (unit === 'week') return dayDiff * 2 < 7 * interval;
  const candidateYear = Number(candidateDate.slice(0, 4));
  const existingYear = Number(existingDate.slice(0, 4));
  if (unit === 'month') {
    const months =
      candidateYear * 12 +
      Number(candidateDate.slice(5, 7)) -
      (existingYear * 12 + Number(existingDate.slice(5, 7)));
    return Math.abs(months) * 2 < interval;
  }
  return Math.abs(candidateYear - existingYear) * 2 < interval;
}
/** Construct an immutable expected occurrence. @param schedule Plan snapshot. @param dueDate Due date. @returns Pending occurrence. */
function occurrenceFor(schedule: Schedule, dueDate: string): Occurrence {
  return {
    id: `${schedule.id}:${dueDate}`,
    scheduleId: schedule.id,
    dueDate,
    name: schedule.name,
    kind: schedule.kind,
    amount: schedule.amount,
    sourceId: schedule.sourceId,
    targetType: schedule.targetType,
    targetId: schedule.targetId,
    status: 'pending',
  };
}
/** Ranks eligible candidate transactions for an occurrence: suggested purpose first, then expected source, preserving relative order on ties.
 * @param occurrence Pending occurrence being reconciled.
 * @param candidates Eligible candidate transactions.
 * @returns Ranked copy of the candidates array.
 */
export function rankOccurrenceCandidates<
  T extends Pick<LedgerState['transactions'][number], 'purposeId' | 'sourceId'>,
>(occurrence: Occurrence, candidates: readonly T[]): T[] {
  const suggestedPurposeId =
    occurrence.targetType === 'purpose' ? occurrence.targetId : undefined;
  const expectedSourceId = occurrence.sourceId || undefined;

  /** Computes candidate priority weight from suggested purpose and expected source matches.
   * @param tx Candidate transaction.
   * @returns Numeric priority (higher sorts first).
   */
  function weight(tx: T): number {
    let score = 0;
    if (suggestedPurposeId && tx.purposeId === suggestedPurposeId) {
      score += 2;
    }
    if (expectedSourceId && tx.sourceId === expectedSourceId) {
      score += 1;
    }
    return score;
  }

  return [...candidates].sort(
    /** Orders higher-priority candidates first while keeping tie order stable. @param a First candidate. @param b Second candidate. @returns Comparator value. */ (
      a,
      b,
    ) => weight(b) - weight(a),
  );
}
/** Check only the required actual transaction classification. @param occurrence Expected type and target. @param tx Actual transaction. @returns Whether link remains valid. */
function matches(
  occurrence: Occurrence,
  tx: LedgerState['transactions'][number],
): boolean {
  return (
    !tx.internal &&
    tx.type === occurrence.kind &&
    (occurrence.targetType === 'goal'
      ? tx.classification !== 'pending' &&
        tx.goalId === occurrence.targetId &&
        !tx.purposeId
      : true)
  );
}
/** Clear links made invalid by transaction edit or deletion without altering money. @param ledger Candidate finance state. @returns State with reconciled occurrence links. */
export function reconcileOccurrenceLinks(ledger: LedgerState): LedgerState {
  let changed = false;
  const today = getScenarioDate();
  const pulledSchedules = new Map<string, string>();
  const occurrences: Occurrence[] = [];
  for (const item of ledger.occurrences) {
    if (item.status !== 'confirmed') {
      occurrences.push(item);
      continue;
    }
    const tx = ledger.transactions.find(
      /** Match actual row. @param row Transaction. @returns Match flag. */ (
        row,
      ) => row.id === item.transactionId,
    );
    if (tx && matches(item, tx)) {
      occurrences.push(item);
      continue;
    }
    changed = true;
    const schedule = ledger.schedules.find(
      /** Match parent schedule. @param row Schedule. @returns Match flag. */ (
        row,
      ) => row.id === item.scheduleId,
    );
    if (schedule && schedule.status !== 'active' && item.dueDate > today) {
      if (
        schedule.status === 'paused' &&
        item.dueDate <
          (pulledSchedules.get(schedule.id) ?? schedule.nextDueDate)
      ) {
        pulledSchedules.set(schedule.id, item.dueDate);
      }
      continue;
    }
    occurrences.push({
      ...item,
      status: 'pending' as const,
      transactionId: undefined,
    });
  }
  if (!changed) return ledger;
  const schedules =
    pulledSchedules.size > 0
      ? ledger.schedules.map(
          /** Pull paused nextDueDate back to earliest removed future due date. @param row Schedule. @returns Updated schedule. */ (
            row,
          ) => {
            const pulled = pulledSchedules.get(row.id);
            return pulled ? { ...row, nextDueDate: pulled } : row;
          },
        )
      : ledger.schedules;
  return { ...ledger, schedules, occurrences };
}
/** Add deduplicated due and budget notifications from current state. @param ledger Current ledger. @param asOf Financial date. @returns Ledger with unique notification facts. */
export function refreshPlanningNotifications(
  ledger: LedgerState,
  asOf = getScenarioDate(),
): LedgerState {
  const notifications = [...ledger.notifications];
  /** Add an unread fact only once. @param fact New fact. @returns No value. */
  function add(
    fact: Omit<Notification, 'id' | 'read' | 'createdOn' | 'conditionActive'>,
  ): void {
    if (
      !notifications.some(
        /** Find stable key. @param item Notification. @returns Match flag. */ (
          item,
        ) => item.key === fact.key,
      )
    )
      notifications.push({
        ...fact,
        id: `notification:${fact.key}`,
        read: false,
        createdOn: asOf,
        conditionActive: true,
      });
  }
  for (const occurrence of ledger.occurrences) {
    if (occurrence.status === 'pending' && occurrence.dueDate <= asOf) {
      const parentSchedule = ledger.schedules.find(
        /** Match parent schedule. @param row Schedule. @returns Match flag. */ (
          row,
        ) => row.id === occurrence.scheduleId,
      );
      if (parentSchedule?.status === 'deleted') continue;
      add({
        key: `due:${occurrence.id}`,
        type: 'due',
        title: 'Khoản định kỳ đến hạn',
        message: `${occurrence.name}, đến hạn ${occurrence.dueDate.split('-').reverse().join('/')}, ${occurrence.amount.toLocaleString('vi-VN')} ₫`,
        referenceId: occurrence.id,
      });
    }
  }
  for (const purpose of ledger.purposes) {
    if (purpose.kind !== 'expense') continue;
    const budget = getLedgerBudget(ledger, purpose.id);
    const threshold =
      budget.limit === 0
        ? budget.spent > 0
          ? 0
          : -1
        : budget.spent > budget.limit
          ? 101
          : budget.spent === budget.limit
            ? 100
            : budget.spent * 100 >= budget.limit * 80
              ? 80
              : -1;
    if (threshold >= 0)
      add({
        key: `budget:${ledger.period.id}:${purpose.id}:${threshold}`,
        type: 'budget',
        title:
          threshold === 0
            ? 'Chi khi chưa được cấp ngân sách'
            : threshold === 101
              ? 'Vượt ngân sách'
              : threshold === 100
                ? 'Đã dùng hết ngân sách'
                : 'Ngân sách gần hết',
        message: `${purpose.name}: đã chi ${budget.spent.toLocaleString('vi-VN')} ₫`,
        referenceId: purpose.id,
      });
  }
  let allocationMissing = 0;
  for (const auto of ledger.allocations)
    if (
      auto.kind === 'auto' &&
      auto.periodId === ledger.period.id &&
      auto.planned !== undefined
    ) {
      let actual = 0;
      if (auto.goalId) {
        for (const item of ledger.allocations)
          if (item.goalId === auto.goalId && item.periodId === auto.periodId)
            actual += item.amount;
      } else actual = getLedgerBudget(ledger, auto.purposeId).limit;
      allocationMissing += Math.max(auto.planned - actual, 0);
    }
  if (allocationMissing > 0)
    add({
      key: `allocation-missing:${ledger.period.id}`,
      type: 'budget',
      title: 'Phân bổ chưa đủ',
      message: `Còn thiếu ${allocationMissing.toLocaleString('vi-VN')} ₫ so với kế hoạch. Thu nhập mới vẫn ở phần chưa phân bổ.`,
      referenceId: ledger.period.id,
    });
  const summary = getLedgerSummary(ledger);
  if (summary.shortfall > 0)
    add({
      key: `shortfall:${ledger.period.id}`,
      type: 'budget',
      title: 'Tiền dành đang thiếu',
      message: `Thiếu ${summary.shortfall.toLocaleString('vi-VN')} ₫ so với ngân sách và mục tiêu đang dành.`,
      referenceId: ledger.period.id,
    });
  const updated = notifications.map(
    /** Update condition without resetting read state. @param item Notification. @returns Current condition. */ (
      item,
    ) =>
      item.type === 'due'
        ? {
            ...item,
            conditionActive: ledger.occurrences.some(
              /** Inspect pending occurrence. @param occurrence Occurrence. @returns Active flag. */ (
                occurrence,
              ) =>
                occurrence.id === item.referenceId &&
                occurrence.status === 'pending' &&
                !ledger.schedules.some(
                  /** Check deleted schedule. @param schedule Schedule record. @returns True when parent schedule is deleted. */ (
                    schedule,
                  ) =>
                    schedule.id === occurrence.scheduleId &&
                    schedule.status === 'deleted',
                ),
            ),
          }
        : item.type === 'budget'
          ? {
              ...item,
              conditionActive: item.key.startsWith('allocation-missing:')
                ? item.referenceId === ledger.period.id && allocationMissing > 0
                : item.key.startsWith('shortfall:')
                  ? item.referenceId === ledger.period.id &&
                    summary.shortfall > 0
                  : budgetCondition(item),
            }
          : item,
  );
  /** Recalculate a threshold condition without reissuing its notification. @param item Budget notification. @returns Whether still over its threshold in the current period. */
  function budgetCondition(item: Notification): boolean {
    if (
      !item.referenceId ||
      !item.key.startsWith(`budget:${ledger.period.id}:`)
    )
      return false;
    const threshold = Number(item.key.split(':').at(-1));
    if (
      !ledger.purposes.some(
        /** Ensure referenced purpose remains available. @param purpose Purpose. @returns Match flag. */ (
          purpose,
        ) => purpose.id === item.referenceId,
      )
    )
      return false;
    const budget = getLedgerBudget(ledger, item.referenceId);
    return threshold === 0
      ? budget.limit === 0 && budget.spent > 0
      : threshold === 101
        ? budget.spent > budget.limit && budget.limit > 0
        : threshold === 100
          ? budget.spent === budget.limit && budget.limit > 0
          : budget.limit > 0 &&
            budget.spent * 100 >= budget.limit * 80 &&
            budget.spent < budget.limit;
  }
  return JSON.stringify(updated) === JSON.stringify(ledger.notifications)
    ? ledger
    : { ...ledger, notifications: updated };
}
/** Apply a finite planning command to one candidate ledger. @param ledger Current state. @param command Validated business action. @returns Candidate state; throws on invalid links or quota. */
function executeRecurring(
  ledger: LedgerState,
  command: RecurringCommand,
): LedgerState {
  if (command.type === 'recordSyncError') {
    if (
      !ledger.sources.some(
        /** Match failed source. @param source Source. @returns Match flag. */ (
          source,
        ) => source.id === command.sourceId,
      ) ||
      !command.failureId.trim() ||
      !command.message.trim()
    )
      throw new Error('Thông tin lỗi đồng bộ không hợp lệ');
    const key = `sync-error:${command.sourceId}:${command.failureId}`;
    if (
      ledger.notifications.some(
        /** Find failure fact. @param item Notification. @returns Match flag. */ (
          item,
        ) => item.key === key,
      )
    )
      return ledger;
    return {
      ...ledger,
      sources: ledger.sources.map(
        /** Transforms one element for the caller. @param source Source wallet. @returns Transformed element. */ (
          source,
        ) =>
          source.id === command.sourceId && source.mode === 'linked'
            ? { ...source, awaitingReconciliation: true }
            : source,
      ),
      notifications: [
        ...ledger.notifications,
        {
          id: `notification:${key}`,
          key,
          type: 'sync-error',
          title: 'Chưa đồng bộ được nguồn',
          message: command.message.slice(0, 200),
          createdOn: getScenarioDate(),
          read: false,
          referenceId: command.sourceId,
          conditionActive: true,
        },
      ],
    };
  }
  if (command.type === 'recordPumiUsage') {
    if (!command.requestId.trim() || !command.fingerprint.trim())
      throw new Error('Yêu cầu Pumi không hợp lệ');
    const today = getScenarioDate();
    const date = command.date ?? today;
    if (date !== today)
      throw new Error('Lượt Pumi phải tính theo ngày hiện tại');
    const existing = ledger.pumiUsage.find(
      /** Find retry. @param item Usage receipt. @returns Match flag. */ (
        item,
      ) => item.requestId === command.requestId,
    );
    if (existing) {
      if (
        existing.fingerprint !== command.fingerprint ||
        existing.kind !== command.kind
      )
        throw new Error('Mã yêu cầu Pumi trùng nội dung khác');
      return ledger;
    }
    if (
      ledger.pumiUsage.filter(
        /** Count accepted daily requests. @param item Usage. @returns Date match. */ (
          item,
        ) => item.date === date,
      ).length >= 15
    )
      throw new Error('Bạn đã dùng hết 15 lượt Pumi hôm nay');
    return {
      ...ledger,
      pumiUsage: [
        ...ledger.pumiUsage,
        {
          requestId: command.requestId,
          date,
          kind: command.kind,
          fingerprint: command.fingerprint,
        },
      ],
    };
  }
  if (
    command.type === 'markAllNotificationsRead' ||
    command.type === 'markNotificationRead'
  )
    return {
      ...ledger,
      notifications: ledger.notifications.map(
        /** Preserve money and other facts. @param item Notification. @returns Read state. */ (
          item,
        ) =>
          command.type === 'markAllNotificationsRead' ||
          item.id === command.notificationId
            ? { ...item, read: true }
            : item,
      ),
    };
  if (command.type === 'saveSchedule') {
    const schedule = scheduleSchema.parse(command.schedule);
    const source = ledger.sources.find(
      /** Match active source. @param item Source. @returns Match flag. */ (
        item,
      ) => item.id === schedule.sourceId && item.status === 'active',
    );
    if (!source) throw new Error('Chọn ví nguồn đang hoạt động');
    if (schedule.kind === 'expense' && schedule.targetType === 'none')
      throw new Error('Khoản chi cần mục đích hoặc mục tiêu');
    if (
      schedule.targetType === 'purpose' &&
      !ledger.purposes.some(
        /** Validate purpose. @param item Purpose. @returns Valid flag. */ (
          item,
        ) =>
          item.id === schedule.targetId &&
          item.kind === schedule.kind &&
          item.active,
      )
    )
      throw new Error('Mục đích không phù hợp');
    if (
      schedule.targetType === 'goal' &&
      (schedule.kind !== 'expense' ||
        !ledger.goals.some(
          /** Validate goal. @param item Goal. @returns Active match. */ (
            item,
          ) => item.id === schedule.targetId && item.status === 'active',
        ))
    )
      throw new Error('Mục tiêu không phù hợp');
    const exists = ledger.schedules.some(
      /** Find existing plan. @param item Schedule. @returns Match flag. */ (
        item,
      ) => item.id === schedule.id,
    );
    const today = getScenarioDate();
    const occurrences = ledger.occurrences.filter(
      /** Preserve processed and already due snapshots. @param item Occurrence. @returns Retain flag. */ (
        item,
      ) =>
        item.scheduleId !== schedule.id ||
        item.status !== 'pending' ||
        item.dueDate <= today,
    );
    let nextDue = schedule.nextDueDate;
    if (exists) {
      const retainedDates = occurrences
        .filter(
          /** Select occurrences of the edited schedule. @param item Occurrence. @returns Match flag. */ (
            item,
          ) => item.scheduleId === schedule.id,
        )
        .map(
          /** Read retained due date. @param item Occurrence. @returns Due date. */ (
            item,
          ) => item.dueDate,
        );
      nextDue = schedule.startDate;
      let iterations = 0;
      while (
        nextDue < today ||
        retainedDates.some(
          /** Detect a retained occurrence in the candidate cycle. @param existing Retained due date. @returns Overlap flag. */ (
            existing,
          ) =>
            isInSameCycle(existing, nextDue, schedule.unit, schedule.interval),
        )
      ) {
        if (++iterations > 10000)
          throw new Error('Lịch quá xa, hãy chọn lại ngày bắt đầu');
        nextDue = nextDueDate(
          nextDue,
          schedule.unit,
          schedule.interval,
          schedule.startDate,
        );
      }
    }
    const savedSchedule = exists
      ? { ...schedule, nextDueDate: nextDue }
      : schedule;
    return applyRecurring(
      {
        ...ledger,
        occurrences,
        schedules: exists
          ? ledger.schedules.map(
              /** Replace plan. @param item Schedule. @returns New or preserved plan. */ (
                item,
              ) => (item.id === schedule.id ? savedSchedule : item),
            )
          : [...ledger.schedules, schedule],
      },
      { type: 'processDueOccurrences' },
    );
  }
  if (command.type === 'processDueOccurrences') {
    const asOf = command.asOf ?? getScenarioDate();
    dateSchema.parse(asOf);
    const horizon = nextDueDate(asOf, 'day', 7);
    const occurrences = [...ledger.occurrences];
    const schedules = ledger.schedules.map(
      /** Materialize due and seven-day upcoming occurrences without transactions. @param schedule Plan. @returns Advanced marker. */ (
        schedule,
      ) => {
        if (schedule.status !== 'active') return schedule;
        let due = schedule.nextDueDate;
        let iterations = 0;
        while (due <= horizon) {
          if (++iterations > 10000)
            throw new Error('Lịch quá xa, hãy chọn lại ngày bắt đầu');
          const item = occurrenceFor(schedule, due);
          if (
            !occurrences.some(
              /** Deduplicate plan and due date. @param previous Occurrence. @returns Existing flag. */ (
                previous,
              ) => previous.id === item.id,
            )
          )
            occurrences.push(item);
          due = nextDueDate(
            due,
            schedule.unit,
            schedule.interval,
            schedule.startDate,
          );
        }
        return due === schedule.nextDueDate
          ? schedule
          : { ...schedule, nextDueDate: due };
      },
    );
    const candidate =
      JSON.stringify(schedules) === JSON.stringify(ledger.schedules) &&
      occurrences.length === ledger.occurrences.length
        ? ledger
        : { ...ledger, schedules, occurrences };
    return refreshPlanningNotifications(candidate, asOf);
  }
  if (
    command.type === 'pauseSchedule' ||
    command.type === 'resumeSchedule' ||
    command.type === 'deleteSchedule'
  ) {
    const selected = ledger.schedules.find(
      /** Find selected schedule. @param item Plan. @returns Match flag. */ (
        item,
      ) => item.id === command.scheduleId,
    );
    if (!selected || selected.status === 'deleted')
      throw new Error('Lịch không tồn tại');
    const status =
      command.type === 'pauseSchedule'
        ? 'paused'
        : command.type === 'deleteSchedule'
          ? 'deleted'
          : 'active';
    const today = getScenarioDate();
    let next = selected.startDate;
    if (status === 'active')
      while (next < today)
        next = nextDueDate(
          next,
          selected.unit,
          selected.interval,
          selected.startDate,
        );
    const candidate = {
      ...ledger,
      schedules: ledger.schedules.map(
        /** Change lifecycle and next due. @param item Plan. @returns Updated plan. */ (
          item,
        ) =>
          item.id === selected.id
            ? {
                ...item,
                status: status as Schedule['status'],
                nextDueDate: status === 'active' ? next : item.nextDueDate,
              }
            : item,
      ),
      occurrences: ledger.occurrences.filter(
        /** Remove only future pending expectations. @param item Occurrence. @returns Retain flag. */ (
          item,
        ) =>
          item.scheduleId !== selected.id ||
          item.status !== 'pending' ||
          item.dueDate <= today,
      ),
    };
    return status === 'active'
      ? applyRecurring(candidate, { type: 'processDueOccurrences' })
      : refreshPlanningNotifications(candidate);
  }
  if (!('occurrenceId' in command))
    throw new Error('Thao tác lịch không hợp lệ');
  const occurrence = ledger.occurrences.find(
    /** Find occurrence. @param item Occurrence. @returns Match flag. */ (
      item,
    ) => item.id === command.occurrenceId,
  );
  if (!occurrence) throw new Error('Kỳ không tồn tại');
  if (command.type === 'dropRequiredGoal') {
    if (occurrence.status !== 'pending') {
      throw new Error('Kỳ đã được xử lý.');
    }
    if (occurrence.targetType !== 'goal' || !occurrence.targetId) {
      throw new Error('Kỳ không có mục tiêu bắt buộc.');
    }
    const goal = ledger.goals.find(
      /** Finds the required goal for this occurrence. @param item Goal record. @returns Match flag. */ (
        item,
      ) => item.id === occurrence.targetId,
    );
    if (goal && goal.status === 'active') {
      throw new Error('Mục tiêu của kỳ vẫn đang hoạt động.');
    }
    return refreshPlanningNotifications({
      ...ledger,
      occurrences: ledger.occurrences.map(
        /** Clears requiredGoalId on only this occurrence while preserving the parent schedule. @param item Occurrence. @returns Updated occurrence. */ (
          item,
        ) =>
          item.id === occurrence.id
            ? { ...item, targetType: 'none' as const, targetId: undefined }
            : item,
      ),
    });
  }
  if (command.type === 'classifyAndConfirmOccurrence') {
    if (occurrence.status !== 'pending') {
      throw new Error('Kỳ đã được xử lý.');
    }
    if (occurrence.targetType === 'goal' && occurrence.targetId) {
      throw new Error('Kỳ có mục tiêu bắt buộc; hãy xác nhận bằng mục tiêu.');
    }
    const tx = ledger.transactions.find(
      /** Finds candidate synced transaction. @param item Transaction. @returns Match flag. */ (
        item,
      ) => item.id === command.transactionId,
    );
    if (
      !tx ||
      tx.origin !== 'sync' ||
      tx.classification !== 'pending' ||
      tx.internal ||
      tx.goalId ||
      tx.type !== occurrence.kind
    ) {
      throw new Error('Giao dịch không phù hợp để phân loại cho kỳ này.');
    }
    if (
      ledger.occurrences.some(
        /** Checks whether transaction already confirms another occurrence. @param item Occurrence. @returns Conflict flag. */ (
          item,
        ) => item.id !== occurrence.id && item.transactionId === tx.id,
      )
    ) {
      throw new Error('Giao dịch này đã được dùng để xác nhận kỳ khác.');
    }
    if (occurrence.kind === 'expense') {
      const targetPurpose = command.purposeWalletId
        ? ledger.purposes.find(
            /** Validates active expense purpose wallet. @param item Purpose wallet. @returns Match flag. */ (
              item,
            ) =>
              item.id === command.purposeWalletId &&
              item.active &&
              item.kind === 'expense',
          )
        : undefined;
      if (!targetPurpose) {
        throw new Error('Chọn ví mục đích đang hoạt động.');
      }
    } else if (command.purposeWalletId !== null) {
      throw new Error('Giao dịch không phù hợp để phân loại cho kỳ này.');
    }
    return refreshPlanningNotifications({
      ...ledger,
      transactions: ledger.transactions.map(
        /** Classifies the synced transaction atomically. @param item Transaction. @returns Updated transaction. */ (
          item,
        ) =>
          item.id === tx.id
            ? {
                ...item,
                purposeId: command.purposeWalletId ?? '',
                classification: 'confirmed' as const,
              }
            : item,
      ),
      occurrences: ledger.occurrences.map(
        /** Links the occurrence to the classified transaction. @param item Occurrence. @returns Updated occurrence. */ (
          item,
        ) =>
          item.id === occurrence.id
            ? { ...item, status: 'confirmed' as const, transactionId: tx.id }
            : item,
      ),
    });
  }
  let candidate = ledger;
  let transactionId: string | undefined;
  if (command.type === 'recordOccurrence') {
    candidate = applyFinance(ledger, command.transaction);
    transactionId = candidate.transactions.find(
      /** Find newly created row. @param item Transaction. @returns New flag. */ (
        item,
      ) =>
        !ledger.transactions.some(
          /** Match original IDs. @param old Original transaction. @returns Existing flag. */ (
            old,
          ) => old.id === item.id,
        ),
    )?.id;
  } else if (
    command.type === 'confirmOccurrence' ||
    command.type === 'reconcileOccurrence'
  )
    transactionId = command.transactionId;
  if (command.type === 'reconcileOccurrence') {
    const tx = candidate.transactions.find(
      /** Find imported transaction. @param item Transaction. @returns Match flag. */ (
        item,
      ) => item.id === transactionId,
    );
    if (tx?.classification === 'pending')
      candidate = applyFinance(candidate, {
        type: 'classifyTransaction',
        transactionId: tx.id,
        purposeId:
          occurrence.targetType === 'purpose' ? occurrence.targetId : undefined,
        goalId:
          occurrence.targetType === 'goal' ? occurrence.targetId : undefined,
      });
  }
  if (transactionId) {
    if (occurrence.status !== 'pending') throw new Error('Kỳ đã được xử lý');
    const tx = candidate.transactions.find(
      /** Find actual row. @param item Transaction. @returns Match flag. */ (
        item,
      ) => item.id === transactionId,
    );
    if (!tx || !matches(occurrence, tx))
      throw new Error(
        'Giao dịch phải cùng loại và mục đích hoặc mục tiêu của kỳ',
      );
    if (
      candidate.occurrences.some(
        /** Ensure one transaction per occurrence. @param item Occurrence. @returns Conflict flag. */ (
          item,
        ) => item.id !== occurrence.id && item.transactionId === transactionId,
      )
    )
      throw new Error('Giao dịch đã gắn kỳ khác');
  } else if (
    command.type === 'recordOccurrence' ||
    command.type === 'confirmOccurrence' ||
    command.type === 'reconcileOccurrence'
  )
    throw new Error('Chưa có giao dịch phù hợp');
  if (command.type === 'skipOccurrence' && occurrence.status !== 'pending')
    throw new Error('Chỉ bỏ qua kỳ chưa xử lý');
  if (
    command.type === 'unconfirmOccurrence' &&
    occurrence.status !== 'confirmed'
  )
    throw new Error('Kỳ chưa được xác nhận');
  if (command.type === 'unconfirmOccurrence') {
    const today = getScenarioDate();
    const schedule = candidate.schedules.find(
      /** Match parent schedule. @param item Schedule. @returns Match flag. */ (
        item,
      ) => item.id === occurrence.scheduleId,
    );
    if (
      schedule &&
      schedule.status !== 'active' &&
      occurrence.dueDate > today
    ) {
      return refreshPlanningNotifications({
        ...candidate,
        schedules:
          schedule.status === 'paused' &&
          occurrence.dueDate < schedule.nextDueDate
            ? candidate.schedules.map(
                /** Pull paused nextDueDate back to removed future occurrence. @param item Schedule. @returns Updated schedule. */ (
                  item,
                ) =>
                  item.id === schedule.id
                    ? { ...item, nextDueDate: occurrence.dueDate }
                    : item,
              )
            : candidate.schedules,
        occurrences: candidate.occurrences.filter(
          /** Drop future pending occurrence on paused/deleted schedule. @param item Occurrence. @returns Retain flag. */ (
            item,
          ) => item.id !== occurrence.id,
        ),
      });
    }
  }
  const status =
    command.type === 'skipOccurrence'
      ? 'skipped'
      : command.type === 'unconfirmOccurrence'
        ? 'pending'
        : 'confirmed';
  return refreshPlanningNotifications({
    ...candidate,
    occurrences: candidate.occurrences.map(
      /** Set only link state. @param item Occurrence. @returns Updated occurrence. */ (
        item,
      ) =>
        item.id === occurrence.id
          ? { ...item, status: status as Occurrence['status'], transactionId }
          : item,
    ),
  });
}

/** Add explicit nonfinancial sample plans to the reset fixture only. @param ledger Default demo ledger. @returns Ledger with three expected occurrences and unchanged finances. */
export function seedPlanning(ledger: LedgerState): LedgerState {
  const source =
    ledger.sources.find(
      /** Prefer cash. @param item Source. @returns Match flag. */ (item) =>
        item.name === 'Tiền mặt',
    ) ?? ledger.sources[0];
  if (!source) return ledger;
  const home =
    ledger.purposes.find(
      /** Find housing purpose. @param item Purpose. @returns Match flag. */ (
        item,
      ) => /nhà|ở|housing/i.test(item.name),
    ) ??
    ledger.purposes.find(
      /** Select expense fallback. @param item Purpose. @returns Match flag. */ (
        item,
      ) => item.kind === 'expense',
    );
  const transport =
    ledger.purposes.find(
      /** Find transport purpose. @param item Purpose. @returns Match flag. */ (
        item,
      ) => /đi lại|di chuyển/i.test(item.name),
    ) ?? home;
  if (!home || !transport) return ledger;
  const schedules: Schedule[] = [
    {
      id: 'schedule-internet',
      name: 'Internet',
      kind: 'expense',
      amount: 150000,
      sourceId: source.id,
      targetType: 'purpose',
      targetId: home.id,
      startDate: '2026-11-10',
      nextDueDate: '2026-11-10',
      unit: 'month',
      interval: 1,
      status: 'active',
    },
    {
      id: 'schedule-transport',
      name: 'Đi lại',
      kind: 'expense',
      amount: 40000,
      sourceId: source.id,
      targetType: 'purpose',
      targetId: transport.id,
      startDate: '2026-11-11',
      nextDueDate: '2026-11-11',
      unit: 'month',
      interval: 1,
      status: 'active',
    },
    {
      id: 'schedule-income',
      name: 'Thu nhập dự kiến',
      kind: 'income',
      amount: 300000,
      sourceId: source.id,
      targetType: 'none',
      startDate: '2026-11-15',
      nextDueDate: '2026-11-15',
      unit: 'month',
      interval: 1,
      status: 'active',
    },
  ];
  return applyRecurring(
    { ...ledger, schedules },
    { type: 'processDueOccurrences', asOf: PLANNING_TODAY },
  );
}

/** Apply planning with a durable operation receipt before checking mutable business state. @param ledger Committed owner ledger. @param command Named planning operation. @returns Current state on exact retry, otherwise the complete candidate. */
export function applyRecurring(
  ledger: LedgerState,
  command: RecurringCommand,
): LedgerState {
  const originalId =
    command.operationId ??
    (command.type === 'recordOccurrence'
      ? command.transaction.operationId
      : undefined);
  const operationId = originalId ? `recurring:${originalId}` : undefined;
  const payload = { ...command };
  delete payload.expectedRevision;
  const fingerprint = JSON.stringify(payload);
  if (operationId) {
    const previous = ledger.receipts.find(
      /** Find planning operation receipt. @param receipt Receipt. @returns Match flag. */ (
        receipt,
      ) => receipt.operationId === operationId,
    );
    if (previous) {
      if (previous.fingerprint !== fingerprint)
        throw new Error('Mã thao tác lịch đã dùng cho nội dung khác');
      return ledger;
    }
  }
  const candidate = executeRecurring(ledger, command);
  if (!operationId) return candidate;
  return {
    ...candidate,
    receipts: [...candidate.receipts, { operationId, fingerprint }],
  };
}
