/** Purpose: Load authoritative Ledger aggregates when the recent-entry snapshot is incomplete. */
import { useContext, useEffect, useState } from 'react';
import {
  type ApiSpendingGroupDto,
  LEDGER_RECENT_ENTRIES_CAP,
  fetchLedgerReport,
} from '../../app/adapters/http/ledger-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import { addCalendarDays } from '../../app/domain/dates';
import type { FinancialSnapshot } from '../../app/models/index';
import { WorkspaceContext } from '../../app/workspace-context';

/** Fetches server totals for incomplete snapshots. @param state Current snapshot. @param from Inclusive start date. @param to Inclusive end date. @param enabled Whether server aggregation should run for this range. @returns Report groups and loading state. */
export function useServerReport(
  state: FinancialSnapshot,
  from: string,
  to: string,
  enabled = true,
) {
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const clearSession = workspace?.clearSession;
  const [serverGroups, setServerGroups] = useState<{
    key: string;
    groups: ApiSpendingGroupDto[] | null;
  } | null>(null);
  const hitEntryCap =
    enabled &&
    apiMode &&
    'goals' in state &&
    (state.hitEntryCap === true ||
      state.transactions.length >= LEDGER_RECENT_ENTRIES_CAP);
  const [attempt, setAttempt] = useState(0);
  /** Retry failed aggregates without presenting a partial balance. @returns Nothing. */ function retry() {
    setAttempt(attempt + 1);
  }
  const requestKey = `${attempt}:${token}:${from}:${to}`;
  const matchedServer =
    hitEntryCap && serverGroups?.key === requestKey ? serverGroups : null;
  const activeGroups = matchedServer?.groups ?? null;
  const loadingServer = hitEntryCap && !!token && !matchedServer;

  useEffect(
    /** Fetches exact server-side totals whenever local transactions hit the 5,000-entry pagination cap.
     * @returns Cleanup callback cancelling stale responses.
     */
    () => {
      if (!hitEntryCap || !token) {
        return;
      }
      let cancelled = false;
      fetchLedgerReport(token, from, addCalendarDays(to, 1))
        .then(
          /** Applies server-aggregated groups when the effect is still active.
           * @param groups Server report groups.
           * @returns No value.
           */
          (groups) => {
            if (!cancelled) {
              setServerGroups({ key: requestKey, groups });
            }
          },
        )
        .catch(
          /** Invalidates session on 401 or keeps local fallback totals when the server report request fails.
           * @param failure Error raised by the report request.
           * @returns No value.
           */
          (failure: unknown) => {
            if (cancelled) return;
            if (failure instanceof ApiError && failure.status === 401) {
              void clearSession?.(token);
              return;
            }
            setServerGroups({ key: requestKey, groups: null });
          },
        );
      return /** Marks the in-flight server report request as cancelled. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [
      hitEntryCap,
      token,
      clearSession,
      from,
      to,
      requestKey,
      state.transactions,
    ],
  );

  return { hitEntryCap, activeGroups, loadingServer, retry };
}
