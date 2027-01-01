/** Purpose: Compare two real ledger ranges without changing the approved cumulative chart. */
import { useContext, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import {
  LEDGER_RECENT_ENTRIES_CAP,
  fetchLedgerReport,
} from '../../app/adapters/http/ledger-api';
import {
  type Part,
  type ReportTotals,
  deltas,
  serverParts,
  sumServerReportGroups,
  previousRange,
} from './report-metrics';
import { ApiError, apiMode } from '../../app/data/api-client';
import type { FinancialSnapshot } from '../../app/models/index';
import {
  getReport,
  validateRange,
  getLatestReportDate,
} from '../../app/domain/prototype-selectors';
import {
  addCalendarDays,
  formatBudgetPeriod,
  MIN_REPORT_DATE,
} from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { WorkspaceContext, errorMessage } from '../../app/workspace-context';
import { Field } from '../../components/FormField';
import { Icon } from '../../components/Button';

export type { ReportTotals } from './report-metrics';
/** Compute comparisons only after valid user confirmation. @param props Shared ledger, active range and optional pre-fetched server totals. @returns Comparison form and derived totals. */
export function ReportComparison({
  state,
  from,
  to,
  currentTotals,
  currentParts,
}: {
  state: FinancialSnapshot;
  from: string;
  to: string;
  currentTotals?: ReportTotals;
  currentParts?: Part[];
}): JSX.Element {
  const [editing, setEditing] = useState(false);
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const clearSession = workspace?.clearSession;
  const [draft, setDraft] = useState(
    /** Runs the callback for the current operation. @returns Result of the operation. */ () =>
      previousRange(from, to),
  );
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [validation, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const error = editing ? validation : loadError;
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
            setLoadError('');
            setServerComparison({
              key: requestKey,
              previous: {
                ...sumServerReportGroups(compareGroups),
                parts: serverParts(compareGroups, state),
              },
              ...(currentGroups
                ? {
                    current: {
                      ...sumServerReportGroups(currentGroups),
                      parts: serverParts(currentGroups, state),
                    },
                  }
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
              setLoadError(errorMessage(failure));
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
      state,
    ],
  );

  /** Edit one comparison bound. @param event Date input event. @returns Nothing. */
  function change(event: ChangeEvent<HTMLInputElement>): void {
    setError('');
    setDraft({ ...draft, [event.target.name]: event.target.value });
  }
  /** Validate the whole range before displaying results. @param event Form submission. @returns Nothing. */
  function compare(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    applyComparison();
  }
  /** Compare the chosen dates. @returns Nothing. */ function applyComparison() {
    try {
      validateRange(draft.from, draft.to, getLatestReportDate(state));
      if (draft.from === from && draft.to === to)
        throw new Error('Hãy chọn khoảng ngày khác kỳ đang xem.');
      setEditing(false);
      setRange({ ...draft });
      setAttempt(
        /** Increments submission counter so failed requests can be retried cleanly. @param prev Current attempt count. @returns Next attempt count. */ (
          prev,
        ) => prev + 1,
      );
      setLoadError('');
      setServerComparison(null);
      setError('');
    } catch (failure) {
      setEditing(true);
      setError(
        failure instanceof Error
          ? failure.message
          : 'Khoảng ngày không hợp lệ.',
      );
    }
  }
  const localCurrent = currentTotals ?? getReport(state, { from, to });
  const localPrevious = range && !hitEntryCap ? getReport(state, range) : null;
  const activeServer =
    hitEntryCap && serverComparison?.key === requestKey
      ? serverComparison
      : null;
  const waitingForServer = Boolean(
    range && hitEntryCap && token && !activeServer && !loadError,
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

  const other = range
    ? formatBudgetPeriod({ start: range.from, end: range.to })
    : '';
  const hasData = previous && (previous.income > 0 || previous.expense > 0);
  const exactParts = hitEntryCap
    ? (current.parts ?? (currentTotals ? currentParts : undefined))
    : currentParts;
  const changes =
    exactParts && previous && hasData
      ? deltas(
          exactParts,
          hitEntryCap
            ? (previous.parts ?? [])
            : (localPrevious?.breakdown ?? []),
        )
      : [];
  return (
    <details
      className="phase2-comparison card phase2-card"
      onToggle={
        /** Compare with the previous period on first expansion. @param event Native disclosure. @returns Nothing. */ (
          event,
        ) => {
          if (
            event.target === event.currentTarget &&
            event.currentTarget.open &&
            !range &&
            !error &&
            draft.to < from
          )
            applyComparison();
        }
      }
    >
      <summary>
        <Icon name="swap" />
        <span>So sánh thu chi</span>
        <Icon name="down" />
      </summary>

      {!editing && range && (
        <div className="compare-tools">
          <span>So với {other}</span>
          <button
            type="button"
            className="text-button"
            onClick={
              /** Edit only the reference period. @returns Nothing. */ () => {
                setDraft(range);
                setError('');
                setEditing(true);
              }
            }
          >
            <Icon name="calendar" />
            Đổi kỳ
          </button>
        </div>
      )}
      <form
        hidden={!editing && !!range}
        className="comparison-form"
        onSubmit={compare}
      >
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
          {range && (
            <button
              className="text-button"
              type="button"
              onClick={
                /** Keep the applied period. @returns Nothing. */ () => {
                  setDraft(range);
                  setEditing(false);
                  setError('');
                }
              }
            >
              Hủy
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

      {!editing && previous && range && (
        <div role="status" className="phase2-summary compare-body">
          {!hasData ? (
            <p className="compare-empty">
              Kỳ đối chiếu chưa có giao dịch thu chi.
            </p>
          ) : (
            <>
              <div className="compare-list" key={range.from + range.to}>
                <div className="compare-totals">
                  <CompareRow
                    name="Tổng thu"
                    now={current.income}
                    prior={previous.income}
                  />
                  <CompareRow
                    name="Tổng chi"
                    now={current.expense}
                    prior={previous.expense}
                  />
                </div>
                {changes.length > 0 && (
                  <div className="compare-categories">
                    <h3>Chi theo nhóm</h3>
                    {changes.map(
                      /** Render each expense movement. @param entry Group key and totals. @returns Inspectable category. */ ([
                        key,
                        item,
                      ]) => (
                        <CompareRow
                          key={key}
                          name={item.name}
                          now={item.now}
                          prior={item.prior}
                        />
                      ),
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </details>
  );
}
/** Compare one metric and reveal its underlying values on demand. @param props Label and period amounts. @returns One disclosure. */
function CompareRow({
  name,
  now,
  prior,
}: {
  name: string;
  now: number;
  prior: number;
}): JSX.Element {
  const diff = now - prior;
  const max = Math.max(now, prior, 1);
  const percent = prior
    ? new Intl.NumberFormat('vi-VN', {
        style: 'percent',
        maximumFractionDigits: 1,
      }).format(Math.abs(diff) / prior)
    : '';
  return (
    <details className="compare-item">
      <summary>
        <span>{name}</span>
        <b className="compare-change">
          {diff === 0
            ? 'Không đổi'
            : (diff > 0 ? '+' : '−') + formatMoney(Math.abs(diff))}
        </b>
        <Icon name="down" />
      </summary>
      <div className="compare-pair">
        <span>Kỳ đối chiếu</span>
        <i>
          <i style={{ width: (prior / max) * 100 + '%' }} />
        </i>
        <b>{formatMoney(prior)}</b>
        <span>Kỳ đang xem</span>
        <i>
          <i style={{ width: (now / max) * 100 + '%' }} />
        </i>
        <b>{formatMoney(now)}</b>
      </div>
      {diff !== 0 && percent && (
        <p>
          {diff > 0 ? 'Tăng' : 'Giảm'} {percent}
        </p>
      )}
    </details>
  );
}
