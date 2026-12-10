/** Purpose: Fetch and attach an authoritative single-period budget summary overlay when viewing a truncated historical period. */
import { useContext, useEffect, useState } from 'react';
import { LEDGER_RECENT_ENTRIES_CAP } from '../../app/adapters/http/ledger-api';
import {
  fetchBudgetSummary,
  toTruncatedPeriodBundle,
} from '../../app/adapters/http/planning-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import type { LedgerState } from '../../app/models/index';
import { WorkspaceContext } from '../../app/workspace-context';

/** Return a ledger augmented with an on-demand BudgetSummary bundle when viewing a period at or before the recent-entry truncation cutoff.
 * @param ledger Current workspace ledger snapshot.
 * @param viewedPeriod Currently selected budget period.
 * @param enabled Whether the budgets tab is currently active.
 * @returns Ledger snapshot with the fetched truncated period bundle merged when applicable.
 */
export function useViewedPeriodLedger(
  ledger: LedgerState,
  viewedPeriod: LedgerState['period'],
  enabled: boolean,
): LedgerState {
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const clearSession = workspace?.clearSession;
  const [fetchedPeriodBundle, setFetchedPeriodBundle] = useState<{
    key: string;
    bundle: NonNullable<LedgerState['periodBundles']>[number] | null;
  } | null>(null);

  const hitEntryCap =
    apiMode &&
    (ledger.hitEntryCap === true ||
      ledger.transactions.length >= LEDGER_RECENT_ENTRIES_CAP);
  const oldestLoadedDate =
    ledger.oldestLoadedDate ??
    ledger.transactions.reduce<string | undefined>(
      /** Finds the earliest loaded transaction date in YYYY-MM-DD. @param oldest Earliest date so far. @param tx Loaded transaction. @returns Updated earliest date. */ (
        oldest,
        tx,
      ) => {
        const day = tx.occurredAt.slice(0, 10);
        return !oldest || day < oldest ? day : oldest;
      },
      undefined,
    );
  const hasAssembledBundle =
    ledger.periodBundles?.some(
      /** Checks whether the assembled ledger already holds a summary for the viewed period. @param item Period bundle. @returns Match flag. */ (
        item,
      ) => item.periodId === viewedPeriod.id,
    ) ?? false;
  const needsPeriodSummary =
    enabled &&
    hitEntryCap &&
    !!token &&
    viewedPeriod.persisted === true &&
    !hasAssembledBundle &&
    Boolean(oldestLoadedDate && viewedPeriod.start <= oldestLoadedDate);
  const periodRequestKey = `${viewedPeriod.id}:${ledger.revision}:${ledger.transactions.length}`;

  useEffect(
    /** Fetches one authoritative BudgetSummary when viewing a period that reaches or predates the 5,000-entry truncation cutoff.
     * @returns Cleanup callback cancelling stale responses.
     */
    () => {
      if (!needsPeriodSummary) {
        return;
      }
      let cancelled = false;
      fetchBudgetSummary(token, viewedPeriod.id)
        .then(
          /** Stores the truncated spending overlay for the viewed period when still active.
           * @param serverSummary Authoritative server budget summary.
           * @returns No value.
           */
          (serverSummary) => {
            if (!cancelled) {
              setFetchedPeriodBundle({
                key: periodRequestKey,
                bundle: toTruncatedPeriodBundle(
                  serverSummary,
                  ledger.transactions,
                  viewedPeriod,
                ),
              });
            }
          },
        )
        .catch(
          /** Clears session on 401 or retains local fallback totals when the period summary fails.
           * @param failure Error raised by the summary request.
           * @returns No value.
           */
          (failure: unknown) => {
            if (failure instanceof ApiError && failure.status === 401) {
              void clearSession?.(token);
              return;
            }
            if (!cancelled) {
              setFetchedPeriodBundle({ key: periodRequestKey, bundle: null });
            }
          },
        );
      return /** Marks the in-flight period summary request as cancelled. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [
      needsPeriodSummary,
      token,
      clearSession,
      viewedPeriod,
      periodRequestKey,
      ledger.transactions,
    ],
  );

  const activeFetchedBundle =
    fetchedPeriodBundle?.key === periodRequestKey
      ? fetchedPeriodBundle.bundle
      : null;
  return activeFetchedBundle
    ? {
        ...ledger,
        periodBundles: [...(ledger.periodBundles ?? []), activeFetchedBundle],
      }
    : ledger;
}
