/** Purpose: Encapsulate Planning bounded-context HTTP API calls including batch period bundle loading. */
import { api } from '../../data/api-client';
import type { FinanceCommand } from '../../domain/phase2-finance';
import type { BudgetPlan, LedgerState } from '../../models/index';
import { buildTransactionPayload } from './ledger-api';

const PLANNING_BASE = '/api/v1/planning';

export interface ApiGoalDto {
  id: string;
  name: string;
  targetVnd: number;
  savedVnd: number;
  spentVnd: number;
  status: LedgerState['goals'][number]['status'];
  color?: string;
  icon?: string;
}

export interface ApiPeriodDto {
  id: string;
  startOn: string;
  endOnExclusive: string;
}

export interface ApiAllocationDto {
  requestId: string;
  purposeId: string;
  amountVnd: number;
  createdAt: string;
}

export interface ApiAutomaticGrantDto {
  id: string;
  targetId: string;
  targetType: 'purpose' | 'goal';
  plannedVnd: number;
  grantedVnd: number;
  createdAt: string;
}

export interface ApiPeriodAllocationsBundleDto {
  periodId: string;
  allocations: ApiAllocationDto[];
  automaticGrants: ApiAutomaticGrantDto[];
}

export interface ApiBudgetSummaryDto {
  periodId: string;
  lines: {
    purposeId: string;
    allocatedVnd: number;
    spentVnd: number;
    remainingVnd: number;
  }[];
}

/** Loads authoritative period spending, including entries outside recent history.
 * @param token Active session token.
 * @param periodId Owned persisted period ID.
 * @returns Complete server budget summary.
 */
export function fetchBudgetSummary(
  token: string,
  periodId: string,
): Promise<ApiBudgetSummaryDto> {
  return api<ApiBudgetSummaryDto>(
    `${PLANNING_BASE}/periods/${periodId}`,
    token,
  );
}

/** Computes per-purpose truncated spending beyond loaded transactions for one server BudgetSummary.
 * @param summary Authoritative server budget summary for one period.
 * @param transactions Loaded in-memory ledger transactions.
 * @param period Inclusive period start and end dates (`YYYY-MM-DD`).
 * @returns Period bundle annotated with truncatedSpentVnd per budget line.
 */
export function toTruncatedPeriodBundle(
  summary: ApiBudgetSummaryDto,
  transactions: LedgerState['transactions'],
  period: Pick<LedgerState['period'], 'start' | 'end'>,
): NonNullable<LedgerState['periodBundles']>[number] {
  const loadedSpentByPurpose = new Map<string, number>();
  for (const tx of transactions) {
    const day = tx.occurredAt.slice(0, 10);
    if (
      !tx.internal &&
      tx.type === 'expense' &&
      tx.purposeId &&
      day >= period.start &&
      day <= period.end
    ) {
      loadedSpentByPurpose.set(
        tx.purposeId,
        (loadedSpentByPurpose.get(tx.purposeId) ?? 0) + tx.amount,
      );
    }
  }
  return {
    periodId: summary.periodId,
    lines: summary.lines.map(
      /** Attaches truncatedSpentVnd beyond loaded transactions. @param line Server budget line. @returns Annotated line. */ (
        line,
      ) => ({
        ...line,
        truncatedSpentVnd: Math.max(
          0,
          line.spentVnd - (loadedSpentByPurpose.get(line.purposeId) ?? 0),
        ),
      }),
    ),
  };
}

/** Fetches owned savings goals.
 * @param token Session token for the authenticated request.
 * @returns Result of type `Promise<ApiGoalDto[]>`.
 */
export function fetchGoals(token: string): Promise<ApiGoalDto[]> {
  return api<ApiGoalDto[]>(`${PLANNING_BASE}/goals`, token);
}

/** Fetches owned budget periods.
 * @param token Session token for the authenticated request.
 * @returns Result of type `Promise<ApiPeriodDto[]>`.
 */
export function fetchPeriods(token: string): Promise<ApiPeriodDto[]> {
  return api<ApiPeriodDto[]>(`${PLANNING_BASE}/periods`, token);
}

/** Fetches all period allocations and automatic grants in a single batch HTTP call (no N+1).
 * @param token Session token for the authenticated request.
 * @returns Result of type `Promise<ApiPeriodAllocationsBundleDto[]>`.
 */
export function fetchPeriodBundles(
  token: string,
): Promise<ApiPeriodAllocationsBundleDto[]> {
  return api<ApiPeriodAllocationsBundleDto[]>(
    `${PLANNING_BASE}/period-bundles`,
    token,
  );
}

/** Fetches the active recurring budget plan configuration.
 * @param token Session token for the authenticated request.
 * @returns Result of the operation.
 */
export function fetchBudgetPlan(
  token: string,
): Promise<{ plan: BudgetPlan | null; currentPlan?: BudgetPlan | null }> {
  return api<{ plan: BudgetPlan | null; currentPlan?: BudgetPlan | null }>(
    `${PLANNING_BASE}/plan`,
    token,
  );
}

/** Dispatches Planning-owned commands (budget plan, allocations, goals and goal-funded expenses).
 * @param token Session token for the authenticated request.
 * @param state State used by this operation.
 * @param command Requested operation.
 * @returns Result of type `Promise<boolean>`.
 */
export async function sendPlanningCommand(
  token: string,
  state: LedgerState,
  command: FinanceCommand,
): Promise<boolean> {
  const requestId = command.operationId ?? crypto.randomUUID();
  /** Handles send for the current view.
   * @param path Route or API path.
   * @param body Request payload to serialize as JSON.
   * @param method HTTP method for the request.
   * @returns Promise that settles when the operation finishes.
   */
  const send = (path: string, body: unknown, method = 'POST') =>
    api(path, token, method, body);

  switch (command.type) {
    case 'saveBudgetPlan':
      await send(`${PLANNING_BASE}/plan`, command.plan, 'PUT');
      return true;
    case 'processDuePeriods':
      await send(`${PLANNING_BASE}/periods/process`, {});
      return true;
    case 'recordExpense':
      if (!command.goalId) {
        return false;
      }
      await send(
        `${PLANNING_BASE}/goals/${command.goalId}/expenses`,
        buildTransactionPayload(command),
      );
      return true;
    case 'deleteTransaction': {
      const item = state.transactions.find(
        /** Matches the record being looked up.
         * @param entry Ledger entry.
         * @returns Whether the record matches.
         */
        (entry) => entry.id === command.transactionId,
      );
      if (!item?.goalId || item.internal) {
        return false;
      }
      await send(
        `${PLANNING_BASE}/goals/${item.goalId}/expenses/${item.id}`,
        undefined,
        'DELETE',
      );
      return true;
    }
    case 'updateTransaction': {
      const item = state.transactions.find(
        /** Matches the record being looked up.
         * @param entry Ledger entry.
         * @returns Whether the record matches.
         */
        (entry) => entry.id === command.transactionId,
      );
      if (
        !item?.goalId ||
        item.internal ||
        (command.transactionType && item.type !== command.transactionType) ||
        (command.goalId !== undefined && command.goalId !== item.goalId) ||
        Boolean(command.purposeId)
      ) {
        return false;
      }
      await send(
        `${PLANNING_BASE}/goals/${item.goalId}/expenses/${item.id}`,
        {
          amountVnd: command.amount ?? item.amount,
          sourceWalletId: command.sourceId ?? item.sourceId,
          occurredAt: `${command.date ?? item.occurredAt.slice(0, 10)}T${command.time ?? item.occurredAt.slice(11, 16)}:00+07:00`,
          note: command.note ?? item.note,
        },
        'PUT',
      );
      return true;
    }
    case 'classifyTransaction':
      if (!command.goalId) {
        return false;
      }
      await send(
        `${PLANNING_BASE}/goals/${command.goalId}/linked-expenses/${command.transactionId}`,
        undefined,
        'PUT',
      );
      return true;
    case 'createGoal':
      await send(`${PLANNING_BASE}/goals`, {
        name: command.name,
        targetVnd: command.target,
        color: command.color,
        icon: command.icon,
      });
      return true;
    case 'updateGoal':
      if (
        command.auto !== undefined ||
        command.plannedAmount !== undefined ||
        command.dueDate !== undefined
      ) {
        return false;
      }
      await send(
        `${PLANNING_BASE}/goals/${command.goalId}`,
        {
          name: command.name,
          targetVnd: command.target,
          color: command.color,
          icon: command.icon,
        },
        'PUT',
      );
      return true;
    case 'fundGoal':
    case 'withdrawGoal':
      await send(`${PLANNING_BASE}/goals/${command.goalId}/savings`, {
        requestId,
        amountVnd:
          command.type === 'fundGoal' ? command.amount : -command.amount,
      });
      return true;
    case 'completeGoal':
    case 'cancelGoal':
      await send(`${PLANNING_BASE}/goals/${command.goalId}/close`, {
        completed: command.type === 'completeGoal',
      });
      return true;
    case 'deleteGoal':
      await send(
        `${PLANNING_BASE}/goals/${command.goalId}`,
        undefined,
        'DELETE',
      );
      return true;
    case 'allocateBudget':
    case 'reclaimAllocation':
    case 'transferAllocation': {
      const periodId =
        ('periodId' in command && command.periodId) || state.period.id;
      const active = state.periods.find(
        /** Matches the record being looked up. @param period Budget period. @returns Whether the record matches. */ (
          period,
        ) => period.id === periodId,
      );
      if (!active) {
        throw new Error('Không tìm thấy kỳ ngân sách.');
      }
      const cycle = state.budgetPlan?.cadence === 'week' ? 'weekly' : 'monthly';
      // R2-WEB-09 (#136): a persisted manual period may have no automatic grants.
      const id =
        active.persisted === true || active.processed
          ? active.id
          : (
              await api<ApiPeriodDto>(
                `${PLANNING_BASE}/periods`,
                token,
                'POST',
                {
                  startOn: active.start,
                  cycle,
                },
              )
            ).id;

      await send(`${PLANNING_BASE}/periods/${id}/allocations`, {
        requestId,
        amountVnd: command.amount,
        fromPurposeId:
          command.type === 'transferAllocation'
            ? command.fromPurposeId
            : command.type === 'reclaimAllocation'
              ? command.purposeId
              : null,
        toPurposeId:
          command.type === 'transferAllocation'
            ? command.toPurposeId
            : command.type === 'allocateBudget'
              ? command.purposeId
              : null,
      });
      return true;
    }
    default:
      return false;
  }
}
