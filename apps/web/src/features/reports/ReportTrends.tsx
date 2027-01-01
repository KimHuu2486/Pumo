/** Purpose: Compare monthly cash flow using full ledger aggregates. */
import { useContext, useEffect, useMemo, useState } from 'react';
import { WorkspaceContext } from '../../app/workspace-context';
import { fetchLedgerReport } from '../../app/adapters/http/ledger-api';
import { ApiError } from '../../app/data/api-client';
import { addCalendarDays, formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { getReport } from '../../app/domain/prototype-selectors';
import type { FinancialSnapshot } from '../../app/models/index';
import { sumServerReportGroups, type ReportTotals } from './report-metrics';
import { monthsEnding, retained } from './report-analysis';
/** Render a chart on a shared VND scale with a linked numeric table. @param props Ledger and inclusive cutoff. @returns Trend panel. */
export function ReportTrends({
  state,
  to,
  partial,
}: {
  state: FinancialSnapshot;
  to: string;
  partial: boolean;
}) {
  const [count, setCount] = useState(6);
  const [attempt, setAttempt] = useState(0);
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token;
  const clear = workspace?.clearSession;
  const spans = useMemo(
    /** Bound the history window. @returns Requested months. */ () =>
      monthsEnding(to, count),
    [to, count],
  );
  const [remote, setRemote] = useState<{
    spans: typeof spans;
    token: string;
    attempt: number;
    rows: ReportTotals[] | null;
  } | null>(null);
  useEffect(
    /** Fetch at most three months concurrently for large accounts. @returns Stale request guard. */ () => {
      if (!partial || !token) return;
      let stale = false;
      const rows: ReportTotals[] = [];
      /** Load all months before displaying the series. @returns Completed batch. */
      async function load() {
        if (!token) return;
        try {
          for (let i = 0; i < spans.length && !stale; i += 3) {
            const batch = await Promise.all(
              spans
                .slice(i, i + 3)
                .map(
                  /** Request server totals. @param span Month. @returns Full groups. */ (
                    span,
                  ) =>
                    fetchLedgerReport(
                      token,
                      span.from,
                      addCalendarDays(span.to, 1),
                    ),
                ),
            );
            for (const groups of batch)
              rows.push(sumServerReportGroups(groups));
          }
          if (!stale) setRemote({ spans, token, attempt, rows });
        } catch (error) {
          if (stale) return;
          if (error instanceof ApiError && error.status === 401)
            void clear?.(token);
          setRemote({ spans, token, attempt, rows: null });
        }
      }
      void load();
      return /** Ignore stale requests. @returns Nothing. */ () => {
        stale = true;
      };
    },
    [partial, spans, token, attempt, clear, state.transactions],
  );
  const local = useMemo(
    /** Compute only complete months locally. @returns Local totals. */ () =>
      partial
        ? []
        : spans.map(
            /** Aggregate a month. @param span Range. @returns Monthly totals. */ (
              span,
            ) => getReport(state, span),
          ),
    [state, partial, spans],
  );
  const rows = !partial
    ? local
    : !token
      ? null
      : remote?.spans === spans &&
          remote.token === token &&
          remote.attempt === attempt
        ? remote.rows
        : undefined;
  const series = [];
  let peak = 1;
  let low = 0;
  for (const [i, row] of (rows ?? []).entries()) {
    const span = spans[i]!;
    const net = row.income - row.expense;
    peak = Math.max(peak, row.income, row.expense);
    low = Math.min(low, net);
    series.push({
      ...span,
      income: row.income,
      expense: row.expense,
      net,
      label: span.from.slice(5, 7) + '/' + span.from.slice(0, 4),
    });
  }
  const points = [];
  /** Convert currency into chart units. @param amount Signed value. @returns Vertical offset. */
  function y(amount: number) {
    return ((peak - amount) * 200) / (peak - low);
  }
  for (const [i, row] of series.entries())
    points.push(i * 100 + 50 + ',' + y(row.net));
  return (
    <section className="card report-box trend-panel">
      <header>
        <h2>Thu chi theo tháng</h2>
        <div className="trend-switch">
          {[3, 6, 12].map(
            /** Render a window length. @param n Months. @returns Window toggle. */ (
              n,
            ) => (
              <button
                type="button"
                key={n}
                aria-pressed={n === count}
                onClick={
                  /** Select period count. @returns Nothing. */ () =>
                    setCount(n)
                }
              >
                {n} tháng
              </button>
            ),
          )}
        </div>
      </header>
      <p>
        {formatDate(spans[0]!.from)} – {formatDate(to)}
        {spans.length < count ? ' · Giới hạn theo dữ liệu hỗ trợ' : ''}
      </p>
      {rows === undefined ? (
        <p role="status">Đang tổng hợp…</p>
      ) : rows === null ? (
        <div role="alert">
          Chưa tải đủ dữ liệu.{' '}
          <button
            className="text-button"
            onClick={
              /** Retry all months. @returns Nothing. */ () =>
                setAttempt(attempt + 1)
            }
          >
            Thử lại
          </button>
        </div>
      ) : (
        <>
          <div className="trend-key">
            <span>Thu</span>
            <span>Chi</span>
            <span>Thu − Chi</span>
          </div>
          <div className="trend-scroll">
            <div style={{ minWidth: series.length * 56 }}>
              <svg
                aria-hidden="true"
                viewBox={'0 0 ' + series.length * 100 + ' 200'}
                preserveAspectRatio="none"
                className="trend-plot"
              >
                <line
                  x2="100%"
                  y1={y(0)}
                  y2={y(0)}
                  stroke="var(--ink-2)"
                  strokeWidth=".6"
                />
                {series.map(
                  /** Pair bars on a shared baseline. @param row Totals. @param i Column. @returns Bars. */ (
                    row,
                    i,
                  ) => (
                    <g key={row.from}>
                      <rect
                        x={i * 100 + 30}
                        y={y(row.income)}
                        width="18"
                        height={y(0) - y(row.income)}
                        rx="2"
                        fill="var(--brand)"
                      />
                      <rect
                        x={i * 100 + 52}
                        y={y(row.expense)}
                        width="18"
                        height={y(0) - y(row.expense)}
                        rx="2"
                        fill="var(--trend-out)"
                      />
                    </g>
                  ),
                )}
                <polyline
                  points={points.join(' ')}
                  fill="none"
                  stroke="var(--ink)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              <div className="trend-labels">
                {series.map(
                  /** Label month. @param item Range. @returns Axis tick. */ (
                    item,
                  ) => (
                    <span key={item.from}>
                      {item.label.slice(0, 2)}/{item.label.slice(-2)}
                    </span>
                  ),
                )}
              </div>
            </div>
          </div>
          <div className="trend-row trend-head">
            <span>Tháng</span>
            <span>Thu</span>
            <span>Chi</span>
            <span>Thu − Chi</span>
            <span>Tỷ lệ dư</span>
          </div>
          {series.reverse().map(
            /** Link a month to its report. @param item Monthly record. @returns Detail row. */ (
              item,
            ) => (
              <a
                className="trend-row"
                href={'#/reports?from=' + item.from + '&to=' + item.to}
                key={item.from}
              >
                <strong>
                  {item.label}
                  {!addCalendarDays(item.to, 1).endsWith('-01') && (
                    <small>Đến ngày {item.to.slice(-2)}</small>
                  )}
                </strong>
                <span>
                  <small>Thu</small>
                  {formatMoney(item.income)}
                </span>
                <span>
                  <small>Chi</small>
                  {formatMoney(item.expense)}
                </span>
                <b>
                  <small>Thu − Chi</small>
                  {formatMoney(item.net)}
                </b>
                <span>
                  <small>Tỷ lệ dư</small>
                  {retained(item.income, item.expense)}
                </span>
              </a>
            ),
          )}
        </>
      )}
    </section>
  );
}
