/** Purpose: Compare two real ledger ranges without changing the approved cumulative chart. */
import { useContext, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import {
  type ApiSpendingGroupDto,
  LEDGER_RECENT_ENTRIES_CAP,
  fetchLedgerReport,
} from '../../app/adapters/http/ledger-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import type { FinancialSnapshot } from '../../app/models/index';
import {
  getDefaultReportRange,
  getReport,
  validateRange,
  getLatestReportDate,
} from '../../app/domain/prototype-selectors';
import {
  addCalendarDays,
  formatDate,
  MIN_REPORT_DATE,
} from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { WorkspaceContext, errorMessage } from '../../app/workspace-context';
import { Field } from '../../components/FormField';
import { Icon } from '../../components/Button';

export interface ReportTotals {
  income: number;
  expense: number;
}

/** Sums server-aggregated report groups into total income and expense VND values.
 * @param groups Server report groups returned by `/api/v1/ledger/report`.
 * @returns Aggregated income and expense totals.
 */
function sumServerReportGroups(
  groups: readonly ApiSpendingGroupDto[],
): ReportTotals {
  let income = 0;
  let expense = 0;
  for (const group of groups) {
    if (group.isExpense) {
      expense += group.totalVnd;
    } else {
      income += group.totalVnd;
    }
  }
  return { income, expense };
}

/** Compute comparisons only after valid user confirmation. @param props Shared ledger, active range and optional pre-fetched server totals. @returns Comparison form and derived totals. */
export function ReportComparison({
  state,
  from,
  to,
  currentTotals,
}: {
  state: FinancialSnapshot;
  from: string;
  to: string;
  currentTotals?: ReportTotals;
}): JSX.Element {
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const clearSession = workspace?.clearSession;
  const [draft, setDraft] = useState(
    /** Runs the callback for the current operation. @returns Result of the operation. */ () => ({
      from: state.period.start,
      to: getDefaultReportRange(state).to,
    }),
  );
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [serverComparison, setServerComparison] = useState<{
    key: string;
    current?: ReportTotals;
    previous: ReportTotals;
  } | null>(null);

  const hitEntryCap =
    apiMode &&
    'goals' in state &&
    (state.hitEntryCap === true ||
      state.transactions.length >= LEDGER_RECENT_ENTRIES_CAP);
  const requestKey = range
    ? `${attempt}|${from}:${to}|${range.from}:${range.to}`
    : '';
  const needsCurrentFetch = !currentTotals;

  useEffect(
    /** Loads server-aggregated comparison totals when local entries reach the 5,000-entry cap. @returns Cleanup callback cancelling stale responses. */ () => {
      if (!hitEntryCap || !token || !range) {
        return;
      }
      let cancelled = false;
      const comparePromise = fetchLedgerReport(
        token,
        range.from,
        addCalendarDays(range.to, 1),
      );
      const currentPromise = needsCurrentFetch
        ? fetchLedgerReport(token, from, addCalendarDays(to, 1))
        : Promise.resolve(null);

      void Promise.all([comparePromise, currentPromise])
        .then(
          /** Stores synchronized server comparison totals when still active. @param responses Tuple of comparison and optional current server groups. @returns No value. */ (
            responses,
          ) => {
            if (cancelled) return;
            const [compareGroups, currentGroups] = responses;
            setServerComparison({
              key: requestKey,
              previous: sumServerReportGroups(compareGroups),
              ...(currentGroups
                ? { current: sumServerReportGroups(currentGroups) }
                : {}),
            });
          },
        )
        .catch(
          /** Clears session on 401 or surfaces server comparison error. @param failure API failure. @returns No value. */ (
            failure: unknown,
          ) => {
            if (failure instanceof ApiError && failure.status === 401) {
              void clearSession?.(token);
              return;
            }
            if (!cancelled) {
              setError(errorMessage(failure));
            }
          },
        );

      return /** Marks in-flight server comparison request cancelled. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [
      hitEntryCap,
      token,
      clearSession,
      from,
      to,
      range,
      requestKey,
      needsCurrentFetch,
      state.transactions,
    ],
  );

  /** Edit one comparison bound. @param event Date input event. @returns Nothing. */
  function change(event: ChangeEvent<HTMLInputElement>): void {
    setDraft({ ...draft, [event.target.name]: event.target.value });
  }
  /** Validate the whole range before displaying results. @param event Form submission. @returns Nothing. */
  function compare(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      validateRange(draft.from, draft.to, getLatestReportDate(state));
      setRange({ ...draft });
      setAttempt(
        /** Increments submission counter so failed requests can be retried cleanly. @param prev Current attempt count. @returns Next attempt count. */ (
          prev,
        ) => prev + 1,
      );
      setServerComparison(null);
      setError('');
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Khoảng ngày không hợp lệ.',
      );
    }
  }
  /** Close comparison without altering the primary report. @returns Nothing. */
  function clear(): void {
    setRange(null);
    setServerComparison(null);
    setError('');
  }
  const localCurrent = getReport(state, { from, to });
  const localPrevious = range ? getReport(state, range) : null;
  const activeServer =
    hitEntryCap && serverComparison?.key === requestKey
      ? serverComparison
      : null;
  const waitingForServer = Boolean(
    range && hitEntryCap && token && !activeServer && !error,
  );
  const current: ReportTotals =
    hitEntryCap && (currentTotals || activeServer?.current)
      ? (currentTotals ?? activeServer!.current!)
      : localCurrent;
  const previous: ReportTotals | null = range
    ? hitEntryCap && token
      ? (activeServer?.previous ?? null)
      : localPrevious
    : null;
  return (
    <details className="phase2-comparison card phase2-card">
      <summary>
        <Icon name="swap" />
        <span>So sánh khoảng thời gian</span>
        <Icon name="down" />
      </summary>
      <form className="comparison-form" onSubmit={compare}>
        <div className="comparison-inputs">
          <Field label="Từ ngày" id="compare-from">
            <input
              id="compare-from"
              aria-label="Từ ngày đối chiếu"
              type="date"
              name="from"
              min={MIN_REPORT_DATE}
              max={getLatestReportDate(state)}
              value={draft.from}
              onChange={change}
            />
          </Field>
          <Field label="Đến ngày" id="compare-to">
            <input
              id="compare-to"
              aria-label="Đến ngày đối chiếu"
              type="date"
              name="to"
              min={MIN_REPORT_DATE}
              max={getLatestReportDate(state)}
              value={draft.to}
              onChange={change}
            />
          </Field>
        </div>
        <div className="comparison-actions">
          <button className="primary">So sánh</button>
          {(range || error) && (
            <button className="text-button" type="button" onClick={clear}>
              Bỏ so sánh
            </button>
          )}
        </div>
      </form>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      {waitingForServer && (
        <p role="status" className="caption">
          Đang tổng hợp số liệu đối chiếu từ máy chủ…
        </p>
      )}
      {previous && range && (
        <div role="status" className="phase2-summary comparison-results">
          <div>
            <strong>Kỳ hiện tại</strong>{' '}
            <small>
              {formatDate(from)} – {formatDate(to)}
            </small>
            <span>
              Thu <b>{formatMoney(current.income)}</b>
            </span>
            <span>
              Chi <b>{formatMoney(current.expense)}</b>
            </span>
          </div>
          <div>
            <strong>Đối chiếu</strong>{' '}
            <small>
              {formatDate(range.from)} – {formatDate(range.to)}
            </small>
            <span>
              Thu <b>{formatMoney(previous.income)}</b>
            </span>
            <span>
              Chi <b>{formatMoney(previous.expense)}</b>
            </span>
          </div>
          <div className="comparison-delta">
            <strong>Chênh lệch chi</strong>
            <b>
              {current.expense > previous.expense ? '+' : ''}
              {formatMoney(current.expense - previous.expense)}
            </b>
            <small>
              {previous.expense > 0
                ? `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(((current.expense - previous.expense) / previous.expense) * 100)}%`
                : 'Kỳ đối chiếu chưa có khoản chi'}
            </small>
          </div>
        </div>
      )}
    </details>
  );
}
