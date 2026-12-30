/** Purpose: Budget plan persistence, period rollover, transaction date gating and automatic rebalancing. */
import { dateSchema } from '../models/index';
import { apiMode, businessNow } from '../data/api-client';
import { MAX_API_MONEY_VND } from './money';
import { addCalendarDays } from './dates';
import type { BudgetPlan, LedgerState } from '../models/index';
import { getLedgerBudget, getLedgerSummary } from './phase2-selectors';
import {
  activeGoal,
  allocation,
  fail,
  findGoal,
  findPurpose,
  goalAllocation,
  nextId,
  priority,
} from './finance-shared';

/** Validate supported nonfuture calendar date and run due period rollover when entering a new period. @param state Ledger. @param date Calendar date. @returns Nothing. */
export function transactionDate(state: LedgerState, date: string): void {
  if (!dateSchema.safeParse(date).success || date > businessNow().slice(0, 10))
    fail('validation', 'Ngày giao dịch không hợp lệ');
  if (apiMode) return;
  for (const period of state.periods)
    if (period.start <= date && period.end >= date) return;
  if (date > state.period.end) {
    processDuePeriods(state);
    for (const period of state.periods)
      if (period.start <= date && period.end >= date) return;
  }
  fail('validation', 'Ngày chưa có kỳ ngân sách');
}

/** Reallocate existing reservations after archive, or reclaim only a shortfall low priority first. @param state Candidate. @param rebuild Whether to rebuild high priority first. @returns Nothing. */
export function rebalance(state: LedgerState, rebuild: boolean): void {
  const entries: {
    id: string;
    kind: 'purpose' | 'goal';
    reserved: number;
    priority: number;
  }[] = [];
  for (const purpose of state.purposes)
    if (purpose.kind === 'expense') {
      const reserved = getLedgerBudget(state, purpose.id).remaining;
      if (reserved > 0)
        entries.push({
          id: purpose.id,
          kind: 'purpose',
          reserved,
          priority: priority(state, purpose.id),
        });
    }
  for (const goal of state.goals)
    if (goal.held > 0)
      entries.push({
        id: goal.id,
        kind: 'goal',
        reserved: goal.held,
        priority: priority(state, goal.id),
      });
  entries.sort(compare);
  /** Sort by priority with stable entity tie break. @param a First entry. @param b Second entry. @returns Order. */
  function compare(
    a: (typeof entries)[number],
    b: (typeof entries)[number],
  ): number {
    return a.priority - b.priority || a.id.localeCompare(b.id);
  }
  let available = Math.max(
    getLedgerSummary(state).assets - state.legacyReservedGoalAmount,
    0,
  );
  if (rebuild) {
    for (const entry of entries) {
      const keep = Math.min(entry.reserved, available);
      available -= keep;
      if (entry.kind === 'purpose')
        allocation(state, entry.id, keep - entry.reserved, 'rebalance');
      else {
        goalAllocation(state, entry.id, keep - entry.reserved, 'rebalance');
        findGoal(state, entry.id).held = keep;
      }
    }
  } else {
    let shortage = getLedgerSummary(state).shortfall;
    for (let i = entries.length - 1; i >= 0 && shortage > 0; i--) {
      const entry = entries[i]!;
      const reclaim = Math.min(entry.reserved, shortage);
      shortage -= reclaim;
      if (entry.kind === 'purpose')
        allocation(state, entry.id, -reclaim, 'rebalance');
      else {
        goalAllocation(state, entry.id, -reclaim, 'rebalance');
        findGoal(state, entry.id).held -= reclaim;
      }
    }
  }
}

/** Save next-period automatic priorities without reallocating current money. @param state Candidate. @param plan Proposed plan. @returns Nothing. */
export function saveBudgetPlan(state: LedgerState, plan: BudgetPlan): void {
  if (!dateSchema.safeParse(plan.effectiveFrom).success)
    fail('validation', 'Ngày hiệu lực không hợp lệ');
  if (state.period.processed && plan.effectiveFrom <= state.period.end)
    fail('validation', 'Kế hoạch mới có hiệu lực từ kỳ tiếp theo');
  const ids = new Set<string>();
  for (const item of plan.items) {
    if (ids.has(item.targetId))
      fail('validation', 'Mỗi đích chỉ có một mức dự kiến');
    ids.add(item.targetId);
    if (
      !Number.isInteger(item.amount) ||
      item.amount < 0 ||
      item.amount > (apiMode ? MAX_API_MONEY_VND : 999999999) ||
      !Number.isInteger(item.priority) ||
      item.priority < 0
    )
      fail('validation', 'Dự kiến hoặc ưu tiên không hợp lệ');
    if (item.targetType === 'purpose') {
      const purpose = findPurpose(state, item.targetId);
      const retained = Boolean(
        state.budgetPlan?.items.some(
          /** Checks whether the current plan already includes this purpose rule.
           * @param saved Previously saved plan rule.
           * @returns Whether the target matches.
           */
          (saved) =>
            saved.targetType === item.targetType &&
            saved.targetId === item.targetId,
        ),
      );
      if (
        purpose.kind !== 'expense' ||
        purpose.status === 'deleted' ||
        (!purpose.active && !retained)
      )
        fail('validation', 'Mục đích không phù hợp');
    } else activeGoal(state, item.targetId);
  }
  state.budgetPlan = structuredClone(plan);
}

/** Build the next monthly or weekly budget period. @param state Ledger. @returns Next period. */
export function followingPeriod(state: LedgerState): LedgerState['period'] {
  const start = addCalendarDays(state.period.end, 1);
  const end =
    state.budgetPlan?.cadence === 'week'
      ? addCalendarDays(start, 6)
      : new Date(
          Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0),
        )
          .toISOString()
          .slice(0, 10);
  return {
    id:
      state.budgetPlan?.cadence === 'week'
        ? `week-${start}`
        : start.slice(0, 7),
    start,
    end,
    processed: false,
  };
}

/** Mark due periods once and allocate each priority before the next target. @param state Candidate. @returns Nothing. */
export function processDuePeriods(state: LedgerState): void {
  const today = businessNow().slice(0, 10);
  while (state.period.start <= today) {
    if (!state.period.processed) {
      allocatePeriod(state);
      state.period.processed = true;
      for (const period of state.periods)
        if (period.id === state.period.id) period.processed = true;
    }
    if (state.period.end >= today) break;
    state.period.closed = true;
    for (const period of state.periods)
      if (period.id === state.period.id) period.closed = true;
    const next = followingPeriod(state);
    let existing: LedgerState['period'] | undefined;
    for (const period of state.periods)
      if (period.id === next.id) existing = period;
    if (existing) state.period = structuredClone(existing);
    else {
      state.periods.push(next);
      state.period = structuredClone(next);
    }
  }
}

/** Allocate eligible automation using actual available assets. @param state Candidate. @returns Nothing. */
export function allocatePeriod(state: LedgerState): void {
  if (!state.budgetPlan || state.budgetPlan.effectiveFrom > state.period.start)
    return;
  const entries = structuredClone(state.budgetPlan.items).sort(order);
  /** Sort automatic targets. @param a First item. @param b Second item. @returns Order. */
  function order(
    a: BudgetPlan['items'][number],
    b: BudgetPlan['items'][number],
  ): number {
    return a.priority - b.priority || a.targetId.localeCompare(b.targetId);
  }
  let exhausted = false;
  for (const item of entries) {
    if (!item.auto) continue;
    let cap = item.amount;
    if (item.targetType === 'purpose') {
      const purpose = findPurpose(state, item.targetId);
      if (!purpose.active || purpose.status !== 'active') continue;
    } else {
      const goal = findGoal(state, item.targetId);
      if (goal.status !== 'active') continue;
      cap = Math.min(cap, Math.max(goal.target - goal.used - goal.held, 0));
    }
    const summary = getLedgerSummary(state);
    const budget =
      item.targetType === 'purpose'
        ? getLedgerBudget(state, item.targetId)
        : undefined;
    const uncoveredSpent = budget
      ? Math.max(0, budget.spent - budget.limit)
      : 0;
    const available = Math.max(
      0,
      summary.assets - summary.reserved + uncoveredSpent,
    );
    const value = exhausted ? 0 : Math.min(cap, available);
    if (value < cap) exhausted = true;
    const beforeCount = state.allocations.length;
    if (item.targetType === 'purpose') {
      allocation(state, item.targetId, value, 'auto');
      if (state.allocations.length === beforeCount)
        state.allocations.push({
          id: nextId(state, 'allocation'),
          purposeId: item.targetId,
          amount: 0,
          kind: 'auto',
          periodId: state.period.id,
          createdAt: businessNow(),
        });
    } else {
      findGoal(state, item.targetId).held += value;
      goalAllocation(state, item.targetId, value, 'auto', undefined, cap);
    }
    const record = state.allocations.at(-1);
    if (record && record.kind === 'auto') {
      record.planned = cap;
      record.actual = value;
      record.missing = cap - value;
    }
  }
}

/** Validate explicit local transaction time against the current UTC+7 clock. @param state Ledger. @param date Date. @param time Optional local hours and minutes. @returns Valid timestamp. */
export function transactionTimestamp(
  state: LedgerState,
  date: string,
  time?: string,
): string {
  transactionDate(state, date);
  const now = businessNow();
  const resolvedTime =
    time ?? (date === now.slice(0, 10) ? now.slice(11, 16) : '18:00');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(resolvedTime))
    fail('validation', 'Giờ giao dịch không hợp lệ');
  const timestamp = `${date}T${resolvedTime}:00+07:00`;
  if (Date.parse(timestamp) > Date.parse(now))
    fail('validation', 'Giờ giao dịch không được sau hiện tại');
  return timestamp;
}
