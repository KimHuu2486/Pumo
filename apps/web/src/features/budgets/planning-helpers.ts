/** Purpose: Share planning workspace types, labels and target lookup helpers across planning tabs and modals. */
import {
  DELETED_GOAL_LABEL,
  isVisibleGoal,
} from '../../app/domain/phase2-selectors';
import type {
  LedgerGoal,
  LedgerPurpose,
  LedgerState,
} from '../../app/models/index';

export type PlanningMode =
  | 'legacy-goal'
  | 'goal-create'
  | 'goal-edit'
  | 'goal-fund'
  | 'goal-withdraw'
  | 'goal-complete'
  | 'goal-cancel'
  | 'goal-delete'
  | 'allocate'
  | 'transfer'
  | 'reclaim'
  | 'rebalance'
  | 'process-period'
  | 'plan'
  | null;

export interface PlanningTransferPrefill {
  amount: string;
  target: string;
  source: string;
}

export interface PlanningTargetLookup {
  purposes: Map<string, LedgerPurpose>;
  goals: Map<string, LedgerGoal>;
}

export const MODE_LABELS: Record<Exclude<PlanningMode, null>, string> = {
  'legacy-goal': 'Cài mốc khoản để dành',
  'goal-create': 'Tạo mục tiêu mới',
  'goal-edit': 'Sửa thông tin mục tiêu',
  'goal-fund': 'Bổ sung tiền mục tiêu',
  'goal-withdraw': 'Thu hồi tiền mục tiêu',
  'goal-complete': 'Hoàn thành mục tiêu',
  'goal-cancel': 'Hủy mục tiêu',
  'goal-delete': 'Xóa mục tiêu',
  allocate: 'Phân bổ ngân sách',
  transfer: 'Điều chuyển ngân sách',
  reclaim: 'Thu hồi ngân sách',
  rebalance: 'Cấp lại ngân sách',
  'process-period': 'Xử lý đầu kỳ đến hạn',
  plan: 'Thiết lập kế hoạch kỳ',
};

/** Select active expense purpose wallets. @param purpose Purpose wallet. @returns Whether eligible. */
export function isExpensePurpose(purpose: LedgerPurpose): boolean {
  return purpose.active && purpose.kind === 'expense';
}

/** Select active savings goals. @param goal Savings goal. @returns Whether active. */
export function isActiveGoal(goal: LedgerGoal): boolean {
  return goal.status === 'active';
}

/** Build O(1) lookup maps for purposes and goals from the active ledger. @param ledger Current ledger snapshot. @returns Purpose and goal lookup maps. */
export function buildTargetLookup(ledger: LedgerState): PlanningTargetLookup {
  return {
    purposes: new Map(
      ledger.purposes.map(
        /** Map purpose id to record. @param purpose Purpose wallet. @returns Entry tuple. */ (
          purpose,
        ) => [purpose.id, purpose],
      ),
    ),
    goals: new Map(
      ledger.goals
        .filter(isVisibleGoal)
        .map(
          /** Map goal id to record. @param goal Savings goal. @returns Entry tuple. */ (
            goal,
          ) => [goal.id, goal],
        ),
    ),
  };
}

/** Resolve a display name for an allocation or plan target across goals and purposes. @param lookup Pre-built target lookup maps. @param ids Candidate purpose and goal identifiers. @param fallback Text returned when neither id matches. @param maskDeleted Whether deleted purposes resolve to `'Ví đã xóa'`. @returns Resolved display label. */
export function resolveTargetName(
  lookup: PlanningTargetLookup,
  ids: { purposeId?: string; goalId?: string },
  fallback: string,
  maskDeleted = false,
): string {
  if (ids.goalId)
    return lookup.goals.get(ids.goalId)?.name ?? DELETED_GOAL_LABEL;
  const purpose = ids.purposeId
    ? lookup.purposes.get(ids.purposeId)
    : undefined;
  if (purpose) {
    return maskDeleted && purpose.status === 'deleted'
      ? 'Ví đã xóa'
      : purpose.name;
  }
  return fallback;
}
