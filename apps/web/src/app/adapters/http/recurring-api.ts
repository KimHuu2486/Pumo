/** Purpose: Encapsulate Recurring bounded-context HTTP API calls. */
import { ApiError, PostWriteRefreshError, api } from '../../data/api-client';
import type { RecurringCommand } from '../../domain/phase2-recurring';
import type { LedgerState } from '../../models/index';
import { buildTransactionPayload } from './ledger-api';

const RECURRING_BASE = '/api/v1/recurring';

export interface ApiScheduleDto {
  id: string;
  name: string;
  expectedAmountVnd: number;
  isExpense: boolean;
  frequency: string;
  interval: number;
  expectedSourceId: string | null;
  firstDueOn: string;
  nextDueOn: string;
  suggestedPurposeId: string | null;
  requiredGoalId: string | null;
  status: LedgerState['schedules'][number]['status'];
}

export interface ApiOccurrenceDto {
  id: string;
  name: string;
  expectedSourceId: string | null;
  scheduleId: string;
  dueOn: string;
  expectedAmountVnd: number;
  isExpense: boolean;
  suggestedPurposeId: string | null;
  requiredGoalId: string | null;
  transactionId: string | null;
  isSkipped: boolean;
}

/** Fetches active and paused recurring schedules.
 * @param token Session token for the authenticated request.
 * @returns Result of type `Promise<ApiScheduleDto[]>`.
 */
export function fetchSchedules(token: string): Promise<ApiScheduleDto[]> {
  return api<ApiScheduleDto[]>(`${RECURRING_BASE}/schedules`, token);
}

/** Fetches generated recurring occurrences.
 * @param token Session token for the authenticated request.
 * @returns Result of type `Promise<ApiOccurrenceDto[]>`.
 */
export function fetchOccurrences(token: string): Promise<ApiOccurrenceDto[]> {
  return api<ApiOccurrenceDto[]>(`${RECURRING_BASE}/occurrences`, token);
}

/** Triggers server-side generation of due and upcoming recurring occurrences.
 * @param token Session token for the authenticated request.
 * @returns Promise that settles when occurrence generation finishes.
 */
export function generateRecurringOccurrences(token: string): Promise<void> {
  return api(`${RECURRING_BASE}/occurrences/generate`, token, 'POST');
}

/** Dispatches Recurring-owned schedule and occurrence commands.
 * @param token Session token for the authenticated request.
 * @param state State used by this operation.
 * @param command Requested operation.
 * @returns Result of type `Promise<boolean>`.
 */
export async function sendRecurringCommand(
  token: string,
  state: LedgerState,
  command: RecurringCommand,
): Promise<boolean> {
  /** Handles send for the current view.
   * @param path Route or API path.
   * @param body Request payload to serialize as JSON.
   * @param method HTTP method for the request.
   * @returns Promise that settles when the operation finishes.
   */
  const send = (path: string, body?: unknown, method = 'POST') =>
    api(`${RECURRING_BASE}${path}`, token, method, body);

  switch (command.type) {
    case 'saveSchedule': {
      const schedule = command.schedule;
      const existing = state.schedules.some(
        /** Checks whether this entry meets the condition. @param item Current item in the collection. @returns Whether the entry matches. */ (
          item,
        ) => item.id === schedule.id,
      );
      await send(
        existing ? `/schedules/${schedule.id}` : '/schedules',
        {
          name: schedule.name,
          expectedAmountVnd: schedule.amount,
          isExpense: schedule.kind === 'expense',
          frequency: {
            day: 'daily',
            week: 'weekly',
            month: 'monthly',
            year: 'yearly',
          }[schedule.unit],
          interval: schedule.interval,
          expectedSourceId: schedule.sourceId || null,
          firstDueOn: schedule.startDate,
          suggestedPurposeId:
            schedule.targetType === 'purpose' ? schedule.targetId : null,
          requiredGoalId:
            schedule.targetType === 'goal' ? schedule.targetId : null,
        },
        existing ? 'PUT' : 'POST',
      );
      if (!existing) {
        try {
          await generateRecurringOccurrences(token);
        } catch (failure) {
          if (failure instanceof ApiError && failure.status === 401) {
            throw failure;
          }
          throw new PostWriteRefreshError(
            'Lịch định kỳ đã được máy chủ ghi nhận, nhưng chưa sinh được kỳ phát sinh mới. Bấm "Sinh lại kỳ và tải lại dữ liệu" để thử lại mà không tạo trùng lịch.',
            failure,
            'generate-occurrences',
          );
        }
      }
      return true;
    }
    case 'pauseSchedule':
    case 'resumeSchedule':
    case 'deleteSchedule':
      await send(
        `/schedules/${command.scheduleId}/status`,
        {
          status:
            command.type === 'pauseSchedule'
              ? 'paused'
              : command.type === 'resumeSchedule'
                ? 'active'
                : 'deleted',
        },
        'PUT',
      );
      return true;
    case 'processDueOccurrences':
      await send('/occurrences/generate');
      return true;
    case 'confirmOccurrence':
    case 'reconcileOccurrence':
      await send(
        `/occurrences/${command.occurrenceId}/confirmation`,
        {
          transactionId: command.transactionId,
          assignGoalId:
            command.type === 'reconcileOccurrence'
              ? command.assignGoalId
              : undefined,
        },
        'PUT',
      );
      return true;
    case 'recordOccurrence':
      await send(
        `/occurrences/${command.occurrenceId}/record-and-confirm`,
        buildTransactionPayload(command.transaction),
      );
      return true;
    case 'classifyAndConfirmOccurrence':
      try {
        await send(
          `/occurrences/${command.occurrenceId}/classify-and-confirm`,
          {
            transactionId: command.transactionId,
            purposeWalletId: command.purposeWalletId,
          },
          'POST',
        );
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 404) {
          throw new ApiError(
            404,
            'Máy chủ chưa hỗ trợ thao tác này. Hãy chọn Phân loại sau.',
          );
        }
        throw failure;
      }
      return true;
    case 'dropRequiredGoal':
      try {
        await send(
          `/occurrences/${command.occurrenceId}/required-goal`,
          undefined,
          'DELETE',
        );
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 404) {
          throw new ApiError(404, 'Máy chủ chưa hỗ trợ bỏ mục tiêu đã đóng.');
        }
        throw failure;
      }
      return true;
    case 'unconfirmOccurrence':
      await send(
        `/occurrences/${command.occurrenceId}/confirmation`,
        undefined,
        'DELETE',
      );
      return true;
    case 'skipOccurrence':
      await send(`/occurrences/${command.occurrenceId}/skip`);
      return true;
    default:
      return false;
  }
}
