/** Purpose: Compute O(1) budget, goal and period-rollover previews without cloning or Zod-validating the full ledger. */
import { apiMode, businessNow } from '../../app/data/api-client';
import { parseMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  type getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import type { BudgetPlan, LedgerState } from '../../app/models/index';

export type LedgerSummary = ReturnType<typeof getLedgerSummary>;

export type PlanningMode =
  | 'legacy-goal'
  | 'goal-create'
  | 'goal-edit'
  | 'goal-fund'
  | 'goal-withdraw'
  | 'goal-complete'
  | 'goal-cancel'
  | 'allocate'
  | 'transfer'
  | 'reclaim'
  | 'rebalance'
  | 'process-period'
  | 'plan'
  | null;

export interface PlanningDraft {
  name: string;
  amount: string;
  target: string;
  source: string;
  date: string;
  cadence: string;
  color: string;
  icon: string;
}

export interface PeriodPreviewGrant {
  id: string;
  name: string;
  planned: number;
  actual: number;
  missing: number;
}

export interface PeriodRolloverPreview {
  period: LedgerState['period'];
  grants: PeriodPreviewGrant[];
}

export interface PlanningPreviewResult {
  summary: LedgerSummary | null;
  periodPreview: PeriodRolloverPreview | null;
  error: string;
}

export const MODE_LABELS: Record<Exclude<PlanningMode, null>, string> = {
  'legacy-goal': 'Cài mốc khoản để dành',
  'goal-create': 'Tạo mục tiêu mới',
  'goal-edit': 'Sửa thông tin mục tiêu',
  'goal-fund': 'Bổ sung tiền mục tiêu',
  'goal-withdraw': 'Thu hồi tiền mục tiêu',
  'goal-complete': 'Hoàn thành mục tiêu',
  'goal-cancel': 'Hủy mục tiêu',
  allocate: 'Phân bổ ngân sách',
  transfer: 'Điều chuyển ngân sách',
  reclaim: 'Thu hồi ngân sách',
  rebalance: 'Cấp lại ngân sách',
  'process-period': 'Xử lý đầu kỳ đến hạn',
  plan: 'Thiết lập kế hoạch kỳ',
};

const MAX_API_AMOUNT_VND = 999_999_999_999;
const MAX_SANDBOX_AMOUNT_VND = 999_999_999;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Checks whether a purpose wallet is an active expense purpose.
 * @param purpose Purpose wallet record.
 * @returns True when active and expense-scoped.
 */
export function isExpensePurpose(
  purpose: LedgerState['purposes'][number],
): boolean {
  return purpose.active && purpose.kind === 'expense';
}

/** Checks whether a savings goal is still active.
 * @param goal Savings goal record.
 * @returns True when goal status is active.
 */
export function isActiveGoal(goal: LedgerState['goals'][number]): boolean {
  return goal.status === 'active';
}

/** Computes the calendar date immediately following a period end date.
 * @param periodEnd Current period end date (`YYYY-MM-DD`).
 * @returns Next period start date (`YYYY-MM-DD`).
 */
export function getNextPeriodStart(periodEnd: string): string {
  const date = new Date(`${periodEnd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** Builds an editable ordered list of automatic budget plan rows from active purposes and goals.
 * @param ledger Current owner ledger snapshot.
 * @returns Priority-ordered budget plan items.
 */
export function buildEditablePlan(ledger: LedgerState): BudgetPlan['items'] {
  const expensePurposes = ledger.purposes.filter(isExpensePurpose);
  const active: BudgetPlan['items'] = [
    ...expensePurposes.map(
      /** Maps an expense purpose into a default plan row. @param purpose Purpose wallet. @param index Row index. @returns Plan item. */ (
        purpose,
        index,
      ) => ({
        targetId: purpose.id,
        targetType: 'purpose' as const,
        amount: getLedgerBudget(ledger, purpose.id).limit,
        priority: index,
        auto: false,
      }),
    ),
    ...ledger.goals.filter(isActiveGoal).map(
      /** Maps an active goal into a default plan row. @param goal Savings goal. @param index Row index. @returns Plan item. */ (
        goal,
        index,
      ) => ({
        targetId: goal.id,
        targetType: 'goal' as const,
        amount: goal.plannedAmount,
        priority: expensePurposes.length + index,
        auto: goal.auto,
      }),
    ),
  ];

  const rows: BudgetPlan['items'] = [];
  const savedSorted = [...(ledger.budgetPlan?.items ?? [])].sort(
    /** Orders saved rows by ascending priority. @param left First row. @param right Second row. @returns Priority order. */ (
      left,
      right,
    ) => left.priority - right.priority,
  );

  for (const saved of savedSorted) {
    for (const target of active) {
      if (
        saved.targetType === target.targetType &&
        saved.targetId === target.targetId
      ) {
        rows.push({ ...saved });
      }
    }
  }
  for (const target of active) {
    const retained = rows.some(
      /** Checks whether target is already retained in the edited plan. @param row Retained plan row. @returns Match flag. */ (
        row,
      ) =>
        row.targetType === target.targetType &&
        row.targetId === target.targetId,
    );
    if (!retained) {
      rows.push(target);
    }
  }
  return rows.map(
    /** Re-indexes priority sequentially. @param row Plan row. @param priority Zero-based priority. @returns Normalized row. */ (
      row,
      priority,
    ) => ({ ...row, priority }),
  );
}

/** Builds a FinanceCommand from the active planning modal form state.
 * @param mode Active modal mode.
 * @param selected Selected entity identifier.
 * @param draft Current modal form draft values.
 * @param planItems Edited budget plan rows.
 * @param operationId Idempotency operation ID.
 * @returns Finance command ready for preview or dispatch.
 */
export function buildPlanningCommand(
  mode: Exclude<PlanningMode, null>,
  selected: string,
  draft: PlanningDraft,
  planItems: BudgetPlan['items'],
  operationId: string,
): FinanceCommand {
  const identity = { operationId };
  if (mode === 'process-period') {
    return { type: 'processDuePeriods', ...identity };
  }
  if (mode === 'plan') {
    return {
      type: 'saveBudgetPlan',
      plan: {
        cadence: draft.cadence === 'week' ? 'week' : 'month',
        effectiveFrom: draft.date,
        items: planItems,
      },
      ...identity,
    };
  }
  if (mode === 'rebalance') {
    return { type: 'rebalanceBudget', ...identity };
  }
  if (mode === 'goal-complete' || mode === 'goal-cancel') {
    return {
      type: mode === 'goal-complete' ? 'completeGoal' : 'cancelGoal',
      goalId: selected,
      ...identity,
    };
  }
  const amount = parseMoney(draft.amount);
  if (mode === 'legacy-goal') {
    return {
      type: 'convertLegacyReserve',
      id: `goal-${operationId}`,
      name: draft.name,
      target: amount,
      ...identity,
    };
  }
  if (mode === 'goal-create') {
    return {
      type: 'createGoal',
      id: `goal-${operationId}`,
      name: draft.name,
      target: amount,
      color: draft.color,
      icon: draft.icon,
      ...identity,
    };
  }
  if (mode === 'goal-edit') {
    return {
      type: 'updateGoal',
      goalId: selected,
      name: draft.name,
      target: amount,
      color: draft.color,
      icon: draft.icon,
      ...identity,
    };
  }
  if (mode === 'goal-fund' || mode === 'goal-withdraw') {
    return {
      type: mode === 'goal-fund' ? 'fundGoal' : 'withdrawGoal',
      goalId: selected,
      amount,
      ...identity,
    };
  }
  if (mode === 'transfer') {
    return {
      type: 'transferAllocation',
      fromPurposeId: draft.source,
      toPurposeId: draft.target,
      amount,
      ...identity,
    };
  }
  return {
    type: mode === 'reclaim' ? 'reclaimAllocation' : 'allocateBudget',
    purposeId: draft.target,
    amount,
    ...identity,
  };
}

/** Validates a positive whole-VND amount against active mode limits.
 * @param value Candidate monetary amount.
 * @param isApi Whether API mode limits apply.
 * @returns Validation error message or null when valid.
 */
function validatePositiveAmount(value: number, isApi: boolean): string | null {
  const max = isApi ? MAX_API_AMOUNT_VND : MAX_SANDBOX_AMOUNT_VND;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    return isApi
      ? 'Số tiền phải là số nguyên từ 1 đến 999.999.999.999'
      : 'Số tiền phải là số nguyên từ 1 đến 999.999.999';
  }
  return null;
}

/** Validates an entity display name length.
 * @param raw Raw name input.
 * @param isApi Whether API mode limits apply.
 * @returns Validation error message or null when valid.
 */
function validateName(raw: string, isApi: boolean): string | null {
  const maxLen = isApi ? 100 : 80;
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > maxLen) {
    return `Tên phải có 1–${maxLen} ký tự`;
  }
  return null;
}

/** Checks whether an ISO calendar date string represents a valid date.
 * @param value Candidate `YYYY-MM-DD` date string.
 * @returns True when syntactically and calendrically valid.
 */
function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** Derives a summary snapshot from updated budgetRemaining and goalHeld totals.
 * @param assets Total active source wallet assets.
 * @param budgetRemaining Projected remaining budget total.
 * @param goalHeld Projected reserved goal total (including legacy reserve).
 * @returns Recomputed summary metrics.
 */
function deriveSummary(
  assets: number,
  budgetRemaining: number,
  goalHeld: number,
): LedgerSummary {
  const reserved = budgetRemaining + goalHeld;
  return {
    assets,
    budgetRemaining,
    goalHeld,
    reserved,
    unallocated: Math.max(assets - reserved, 0),
    shortfall: Math.max(reserved - assets, 0),
  };
}

/** Resolves a target priority matching `phase2-finance.ts` priority ordering.
 * @param ledger Current ledger snapshot.
 * @param targetId Purpose or goal identifier.
 * @param isApi Whether API mode is active.
 * @returns Numeric priority (lower is higher priority).
 */
function targetPriority(
  ledger: LedgerState,
  targetId: string,
  isApi: boolean,
): number {
  if (ledger.budgetPlan) {
    for (const item of ledger.budgetPlan.items) {
      if (item.targetId === targetId) return item.priority;
    }
  }
  if (isApi) return Number.MAX_SAFE_INTEGER;
  for (const goal of ledger.goals) {
    if (goal.id === targetId) return goal.priority;
  }
  for (let i = 0; i < ledger.purposes.length; i++) {
    if (ledger.purposes[i]!.id === targetId) return i;
  }
  return 100000;
}

/** Computes the following monthly or weekly budget period after `current`.
 * @param current Current budget period.
 * @param cadence Budget plan cadence.
 * @returns Next period descriptor.
 */
function nextPeriodDescriptor(
  current: LedgerState['period'],
  cadence?: BudgetPlan['cadence'],
): LedgerState['period'] {
  const start = getNextPeriodStart(current.end);
  const end =
    cadence === 'week'
      ? new Date(Date.parse(start) + 6 * 86400000).toISOString().slice(0, 10)
      : new Date(
          Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0),
        )
          .toISOString()
          .slice(0, 10);
  return {
    id: cadence === 'week' ? `week-${start}` : start.slice(0, 7),
    start,
    end,
    processed: false,
  };
}

/** Computes a lightweight O(P + G) preview for `processDuePeriods` without cloning the ledger.
 * @param ledger Current ledger snapshot.
 * @param summary Precomputed current ledger summary.
 * @param isApi Whether API mode is active.
 * @returns Projected summary and due-period grant lines.
 */
function previewProcessDuePeriods(
  ledger: LedgerState,
  summary: LedgerSummary,
  isApi: boolean,
): { summary: LedgerSummary; periodPreview: PeriodRolloverPreview } {
  const today = (isApi ? ledger.demoNow : businessNow()).slice(0, 10);
  let activePeriod: LedgerState['period'] = { ...ledger.period };
  let budgetRemaining = summary.budgetRemaining;
  let goalHeld = summary.goalHeld;
  const purposeState = new Map<string, { limit: number; spent: number }>();
  for (const purpose of ledger.purposes) {
    if (purpose.kind === 'expense') {
      const b = getLedgerBudget(ledger, purpose.id, activePeriod.id);
      purposeState.set(purpose.id, { limit: b.limit, spent: b.spent });
    }
  }
  const goalHeldById = new Map<string, number>();
  for (const goal of ledger.goals) {
    goalHeldById.set(goal.id, goal.held);
  }
  const grants: PeriodPreviewGrant[] = [];
  let grantCounter = 0;

  const sortedPlanItems = ledger.budgetPlan
    ? [...ledger.budgetPlan.items].sort(
        /** Orders plan items by priority and target ID. @param a First row. @param b Second row. @returns Sort order. */ (
          a,
          b,
        ) => a.priority - b.priority || a.targetId.localeCompare(b.targetId),
      )
    : [];

  while (activePeriod.start <= today) {
    if (!activePeriod.processed) {
      if (
        ledger.budgetPlan &&
        ledger.budgetPlan.effectiveFrom <= activePeriod.start
      ) {
        for (const item of sortedPlanItems) {
          if (!item.auto) continue;
          let cap = item.amount;
          let targetName: string;
          if (item.targetType === 'purpose') {
            const purpose = ledger.purposes.find(
              /** Matches purpose target. @param p Purpose wallet. @returns Match flag. */ (
                p,
              ) => p.id === item.targetId,
            );
            if (!purpose || !purpose.active || purpose.status !== 'active') {
              continue;
            }
            targetName = purpose.name;
          } else {
            const goal = ledger.goals.find(
              /** Matches goal target. @param g Savings goal. @returns Match flag. */ (
                g,
              ) => g.id === item.targetId,
            );
            if (!goal || goal.status !== 'active') continue;
            targetName = goal.name;
            const currentHeld = goalHeldById.get(goal.id) ?? 0;
            cap = Math.min(
              cap,
              Math.max(goal.target - goal.used - currentHeld, 0),
            );
          }
          const available = Math.max(
            summary.assets - (budgetRemaining + goalHeld),
            0,
          );
          const actual = Math.min(cap, available);
          if (item.targetType === 'purpose') {
            const currentBudget = purposeState.get(item.targetId) ?? {
              limit: 0,
              spent: 0,
            };
            const prevRemaining = Math.max(
              currentBudget.limit - currentBudget.spent,
              0,
            );
            const nextLimit = currentBudget.limit + actual;
            const nextRemaining = Math.max(nextLimit - currentBudget.spent, 0);
            purposeState.set(item.targetId, {
              limit: nextLimit,
              spent: currentBudget.spent,
            });
            budgetRemaining += nextRemaining - prevRemaining;
          } else {
            goalHeldById.set(
              item.targetId,
              (goalHeldById.get(item.targetId) ?? 0) + actual,
            );
            goalHeld += actual;
          }
          grantCounter += 1;
          grants.push({
            id: `preview-grant-${activePeriod.id}-${item.targetId}-${grantCounter}`,
            name: targetName,
            planned: cap,
            actual,
            missing: cap - actual,
          });
        }
      }
      activePeriod = { ...activePeriod, processed: true };
    }

    if (activePeriod.end >= today) {
      break;
    }

    const nextCandidate = nextPeriodDescriptor(
      activePeriod,
      ledger.budgetPlan?.cadence,
    );
    const existing = ledger.periods.find(
      /** Matches existing period by ID. @param p Existing period. @returns Match flag. */ (
        p,
      ) => p.id === nextCandidate.id,
    );
    activePeriod = existing ? { ...existing } : nextCandidate;
    budgetRemaining = 0;
    purposeState.clear();
    for (const purpose of ledger.purposes) {
      if (purpose.kind === 'expense') {
        if (existing) {
          const b = getLedgerBudget(ledger, purpose.id, existing.id);
          purposeState.set(purpose.id, { limit: b.limit, spent: b.spent });
          budgetRemaining += b.remaining;
        } else {
          purposeState.set(purpose.id, { limit: 0, spent: 0 });
        }
      }
    }
  }

  return {
    summary: deriveSummary(summary.assets, budgetRemaining, goalHeld),
    periodPreview: { period: activePeriod, grants },
  };
}

/** Computes a fast O(1)/O(P+G) preview of a planning command without cloning or validating the ledger.
 * @param ledger Current committed owner ledger.
 * @param summary Precomputed current summary from `getLedgerSummary(ledger)`.
 * @param command Planning command to preview.
 * @param isApiMode Optional override for API mode (defaults to runtime `apiMode`).
 * @returns Projected summary, optional period rollover preview, and localized validation error.
 */
export function previewPlanningCommand(
  ledger: LedgerState,
  summary: LedgerSummary,
  command: FinanceCommand,
  isApiMode = apiMode,
): PlanningPreviewResult {
  /** Builds a failed preview payload respecting API-mode error suppression.
   * @param message Localized validation error message.
   * @returns Failed preview result.
   */
  const fail = (message: string): PlanningPreviewResult => ({
    summary: null,
    periodPreview: null,
    error: isApiMode ? '' : message,
  });

  switch (command.type) {
    case 'processDuePeriods': {
      if (isApiMode) {
        return { summary, periodPreview: null, error: '' };
      }
      const rollover = previewProcessDuePeriods(ledger, summary, isApiMode);
      return {
        summary: rollover.summary,
        periodPreview: rollover.periodPreview,
        error: '',
      };
    }

    case 'convertLegacyReserve': {
      if (ledger.legacyReservedGoalAmount <= 0) {
        return fail('Không có khoản dành cũ để chuyển');
      }
      const nameErr = validateName(command.name, isApiMode);
      if (nameErr) return fail(nameErr);
      const amountErr = validatePositiveAmount(command.target, isApiMode);
      if (amountErr) return fail(amountErr);
      if (command.target < ledger.legacyReservedGoalAmount) {
        return fail('Mốc mục tiêu phải ít nhất bằng khoản dành cũ');
      }
      return { summary, periodPreview: null, error: '' };
    }

    case 'createGoal': {
      const amountErr = validatePositiveAmount(command.target, isApiMode);
      if (amountErr) return fail(amountErr);
      const nameErr = validateName(command.name, isApiMode);
      if (nameErr) return fail(nameErr);
      if (command.color !== undefined && !command.color.trim()) {
        return fail('Chọn màu mục tiêu');
      }
      if (command.icon !== undefined && !command.icon.trim()) {
        return fail('Chọn biểu tượng mục tiêu');
      }
      return { summary, periodPreview: null, error: '' };
    }

    case 'updateGoal': {
      const goal = ledger.goals.find(
        /** Matches target goal. @param g Goal item. @returns Match flag. */ (
          g,
        ) => g.id === command.goalId,
      );
      if (!goal) return fail('Không tìm thấy mục tiêu');
      if (goal.status !== 'active') return fail('Mục tiêu đã đóng');
      if (command.name !== undefined) {
        const nameErr = validateName(command.name, isApiMode);
        if (nameErr) return fail(nameErr);
      }
      if (command.target !== undefined) {
        const amountErr = validatePositiveAmount(command.target, isApiMode);
        if (amountErr) return fail(amountErr);
        if (command.target < goal.held + goal.used) {
          return fail(
            'Hạn mức mục tiêu không được thấp hơn số tiền đã tích lũy và đã chi',
          );
        }
      }
      if (command.color !== undefined && !command.color.trim()) {
        return fail('Chọn màu mục tiêu');
      }
      if (command.icon !== undefined && !command.icon.trim()) {
        return fail('Chọn biểu tượng mục tiêu');
      }
      return { summary, periodPreview: null, error: '' };
    }

    case 'fundGoal': {
      const goal = ledger.goals.find(
        /** Matches target goal. @param g Goal item. @returns Match flag. */ (
          g,
        ) => g.id === command.goalId,
      );
      if (!goal) return fail('Không tìm thấy mục tiêu');
      if (goal.status !== 'active') return fail('Mục tiêu đã đóng');
      const amountErr = validatePositiveAmount(command.amount, isApiMode);
      if (amountErr) return fail(amountErr);
      if (summary.shortfall > 0 || summary.unallocated < command.amount) {
        return fail('Tiền chưa phân bổ không đủ');
      }
      const missing = Math.max(goal.target - goal.used - goal.held, 0);
      if (command.amount > missing) {
        return fail('Số tiền vượt phần mục tiêu còn thiếu');
      }
      return {
        summary: deriveSummary(
          summary.assets,
          summary.budgetRemaining,
          summary.goalHeld + command.amount,
        ),
        periodPreview: null,
        error: '',
      };
    }

    case 'withdrawGoal': {
      const goal = ledger.goals.find(
        /** Matches target goal. @param g Goal item. @returns Match flag. */ (
          g,
        ) => g.id === command.goalId,
      );
      if (!goal) return fail('Không tìm thấy mục tiêu');
      if (goal.status !== 'active') return fail('Mục tiêu đã đóng');
      const amountErr = validatePositiveAmount(command.amount, isApiMode);
      if (amountErr) return fail(amountErr);
      if (command.amount > goal.held) {
        return fail('Số tiền vượt phần đang dành');
      }
      return {
        summary: deriveSummary(
          summary.assets,
          summary.budgetRemaining,
          summary.goalHeld - command.amount,
        ),
        periodPreview: null,
        error: '',
      };
    }

    case 'completeGoal':
    case 'cancelGoal': {
      const goal = ledger.goals.find(
        /** Matches target goal. @param g Goal item. @returns Match flag. */ (
          g,
        ) => g.id === command.goalId,
      );
      if (!goal) return fail('Không tìm thấy mục tiêu');
      if (goal.status !== 'active') {
        return { summary, periodPreview: null, error: '' };
      }
      return {
        summary: deriveSummary(
          summary.assets,
          summary.budgetRemaining,
          summary.goalHeld - goal.held,
        ),
        periodPreview: null,
        error: '',
      };
    }

    case 'allocateBudget': {
      const purpose = ledger.purposes.find(
        /** Matches target purpose. @param p Purpose wallet. @returns Match flag. */ (
          p,
        ) => p.id === command.purposeId,
      );
      if (
        !purpose ||
        !purpose.active ||
        purpose.status !== 'active' ||
        purpose.kind !== 'expense'
      ) {
        return fail('Mục đích không phù hợp');
      }
      const amountErr = validatePositiveAmount(command.amount, isApiMode);
      if (amountErr) return fail(amountErr);
      if (summary.shortfall > 0 || summary.unallocated < command.amount) {
        return fail('Tiền chưa phân bổ không đủ');
      }
      if (command.periodId && command.periodId !== ledger.period.id) {
        return fail('Chỉ cấp thêm vào kỳ hiện tại');
      }
      const currentBudget = getLedgerBudget(ledger, purpose.id);
      const nextRemaining = Math.max(
        currentBudget.limit + command.amount - currentBudget.spent,
        0,
      );
      const delta = nextRemaining - currentBudget.remaining;
      return {
        summary: deriveSummary(
          summary.assets,
          summary.budgetRemaining + delta,
          summary.goalHeld,
        ),
        periodPreview: null,
        error: '',
      };
    }

    case 'reclaimAllocation': {
      const purpose = ledger.purposes.find(
        /** Matches target purpose. @param p Purpose wallet. @returns Match flag. */ (
          p,
        ) => p.id === command.purposeId,
      );
      if (
        !purpose ||
        !purpose.active ||
        purpose.status !== 'active' ||
        purpose.kind !== 'expense'
      ) {
        return fail('Mục đích không phù hợp');
      }
      const amountErr = validatePositiveAmount(command.amount, isApiMode);
      if (amountErr) return fail(amountErr);
      const currentBudget = getLedgerBudget(ledger, purpose.id);
      if (command.amount > currentBudget.remaining) {
        return fail('Chỉ thu hồi phần chưa chi');
      }
      return {
        summary: deriveSummary(
          summary.assets,
          summary.budgetRemaining - command.amount,
          summary.goalHeld,
        ),
        periodPreview: null,
        error: '',
      };
    }

    case 'transferAllocation': {
      const fromPurpose = ledger.purposes.find(
        /** Matches source purpose. @param p Purpose wallet. @returns Match flag. */ (
          p,
        ) => p.id === command.fromPurposeId,
      );
      const toPurpose = ledger.purposes.find(
        /** Matches destination purpose. @param p Purpose wallet. @returns Match flag. */ (
          p,
        ) => p.id === command.toPurposeId,
      );
      if (
        !fromPurpose ||
        !fromPurpose.active ||
        fromPurpose.status !== 'active' ||
        fromPurpose.kind !== 'expense' ||
        !toPurpose ||
        !toPurpose.active ||
        toPurpose.status !== 'active' ||
        toPurpose.kind !== 'expense'
      ) {
        return fail('Mục đích không phù hợp');
      }
      const amountErr = validatePositiveAmount(command.amount, isApiMode);
      if (amountErr) return fail(amountErr);
      if (command.fromPurposeId === command.toPurposeId) {
        return fail('Chọn hai mục đích khác nhau');
      }
      const fromBudget = getLedgerBudget(ledger, fromPurpose.id);
      if (command.amount > fromBudget.remaining) {
        return fail('Ngân sách không đủ');
      }
      const toBudget = getLedgerBudget(ledger, toPurpose.id);
      const nextToRemaining = Math.max(
        toBudget.limit + command.amount - toBudget.spent,
        0,
      );
      const delta = nextToRemaining - toBudget.remaining - command.amount;
      return {
        summary: deriveSummary(
          summary.assets,
          summary.budgetRemaining + delta,
          summary.goalHeld,
        ),
        periodPreview: null,
        error: '',
      };
    }

    case 'rebalanceBudget': {
      const entries: {
        id: string;
        kind: 'purpose' | 'goal';
        reserved: number;
        priority: number;
      }[] = [];
      for (const purpose of ledger.purposes) {
        if (purpose.kind === 'expense') {
          const reserved = getLedgerBudget(ledger, purpose.id).remaining;
          if (reserved > 0) {
            entries.push({
              id: purpose.id,
              kind: 'purpose',
              reserved,
              priority: targetPriority(ledger, purpose.id, isApiMode),
            });
          }
        }
      }
      for (const goal of ledger.goals) {
        if (goal.held > 0) {
          entries.push({
            id: goal.id,
            kind: 'goal',
            reserved: goal.held,
            priority: targetPriority(ledger, goal.id, isApiMode),
          });
        }
      }
      entries.sort(
        /** Orders entries by ascending priority then stable ID. @param a First entry. @param b Second entry. @returns Sort order. */ (
          a,
          b,
        ) => a.priority - b.priority || a.id.localeCompare(b.id),
      );
      let shortage = summary.shortfall;
      let nextBudgetRemaining = summary.budgetRemaining;
      let nextGoalHeld = summary.goalHeld;
      for (let i = entries.length - 1; i >= 0 && shortage > 0; i--) {
        const entry = entries[i]!;
        const reclaim = Math.min(entry.reserved, shortage);
        shortage -= reclaim;
        if (entry.kind === 'purpose') nextBudgetRemaining -= reclaim;
        else nextGoalHeld -= reclaim;
      }
      return {
        summary: deriveSummary(
          summary.assets,
          nextBudgetRemaining,
          nextGoalHeld,
        ),
        periodPreview: null,
        error: '',
      };
    }

    case 'saveBudgetPlan': {
      const plan = command.plan;
      if (!isValidIsoDate(plan.effectiveFrom)) {
        return fail('Ngày hiệu lực không hợp lệ');
      }
      if (ledger.period.processed && plan.effectiveFrom <= ledger.period.end) {
        return fail('Kế hoạch mới có hiệu lực từ kỳ tiếp theo');
      }
      const maxAmount = isApiMode ? MAX_API_AMOUNT_VND : MAX_SANDBOX_AMOUNT_VND;
      const seen = new Set<string>();
      for (const item of plan.items) {
        if (seen.has(item.targetId)) {
          return fail('Mỗi đích chỉ có một mức dự kiến');
        }
        seen.add(item.targetId);
        if (
          !Number.isInteger(item.amount) ||
          item.amount < 0 ||
          item.amount > maxAmount ||
          !Number.isInteger(item.priority) ||
          item.priority < 0
        ) {
          return fail('Dự kiến hoặc ưu tiên không hợp lệ');
        }
        if (item.targetType === 'purpose') {
          const purpose = ledger.purposes.find(
            /** Matches purpose target. @param p Purpose wallet. @returns Match flag. */ (
              p,
            ) => p.id === item.targetId,
          );
          if (
            !purpose ||
            !purpose.active ||
            purpose.status !== 'active' ||
            purpose.kind !== 'expense'
          ) {
            return fail('Mục đích không phù hợp');
          }
        } else {
          const goal = ledger.goals.find(
            /** Matches goal target. @param g Savings goal. @returns Match flag. */ (
              g,
            ) => g.id === item.targetId,
          );
          if (!goal) return fail('Không tìm thấy mục tiêu');
          if (goal.status !== 'active') return fail('Mục tiêu đã đóng');
        }
      }
      return { summary, periodPreview: null, error: '' };
    }

    default:
      return { summary, periodPreview: null, error: '' };
  }
}
