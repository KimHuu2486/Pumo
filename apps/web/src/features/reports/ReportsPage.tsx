/** Purpose: Render date-scoped financial reports, interactive summary KPIs and history drill-down. */
import { useCallback, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { getLatestReportDate, formatDate } from '../../app/domain/dates';

import {
  getDefaultReportRange,
  getReport,
  validateRange,
} from '../../app/domain/prototype-selectors';
import { navigate } from '../../app/hash-router';
import type { FinancialSnapshot as PrototypeState } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { PageHeader } from '../../components/FeatureUI';
import { BalanceSummary } from '../../components/BalanceSummary';
import { usePumiPanel } from '../pumi/pumi-panel-context';
import { SpendingAnalysis } from './SpendingAnalysis';
import { ReportTrends } from './ReportTrends';
import { retained } from './report-analysis';
import { previousRange } from './report-metrics';
import { formatMoney } from '../../app/domain/money';

import { CashflowChart } from './CashflowChart';
import {
  ExpenseBreakdown,
  type ExpenseBreakdownSlice,
} from './ExpenseBreakdown';
import { ReportComparison } from './ReportComparison';
import { serverParts, sumServerReportGroups } from './report-metrics';
import { ReportRangeDialog } from './ReportRangeDialog';
import { useServerReport } from './use-server-report';

/** Describe the direction of change. @param delta Signed VND difference. @returns Localized phrase. */
function change(delta: number) {
  return delta === 0
    ? 'không đổi'
    : (delta > 0 ? 'tăng ' : 'giảm ') + formatMoney(Math.abs(delta));
}
interface ReportsProps {
  phase2?: boolean;
  state: PrototypeState;
  query: URLSearchParams;
}

/** Render a report from inclusive selected dates with clickable drill-down KPIs.
 * @param props Report state, selected dates and feature mode.
 * @returns Rendered interface.
 */
export function ReportsPage({
  state,
  query,
  phase2 = false,
}: ReportsProps): JSX.Element {
  const [rangeOpen, setRangeOpen] = useState(false);
  const pumi = usePumiPanel();
  const view = query.get('view');
  const trends = view === 'trends';
  const analysis = view === 'spending';
  const summary = !trends && !analysis;
  const defaults = getDefaultReportRange(state);
  let from = query.get('from') ?? defaults.from;
  let to = query.get('to') ?? defaults.to;
  let invalid = '';
  try {
    validateRange(from, to, getLatestReportDate(state));
  } catch {
    invalid =
      'Khoảng ngày trên đường dẫn không hợp lệ. Đang hiển thị kỳ mặc định.';
    from = defaults.from;
    to = defaults.to;
  }
  const { hitEntryCap, activeGroups, loadingServer, retry } = useServerReport(
    state,
    from,
    to,
  );
  const localReport = useMemo(
    /** Calculates daily chart data for the selected range. @returns Report snapshot. */
    () => getReport(state, { from, to }),
    [state, from, to],
  );
  const report = useMemo(
    /** Overlays exact server-aggregated totals and breakdown when local transactions reach the 5,000-entry cap.
     * @returns Derived report view model.
     */
    () => {
      if (!hitEntryCap || !activeGroups || !('goals' in state)) {
        return localReport;
      }
      const { income, expense } = sumServerReportGroups(activeGroups);
      return {
        ...localReport,
        income,
        expense,
        net: income - expense,
        breakdown: serverParts(activeGroups, state),
      };
    },
    [hitEntryCap, activeGroups, state, localReport],
  );
  const prior = previousRange(from, to);
  const previous =
    !trends && !hitEntryCap && prior.to < from ? getReport(state, prior) : null;
  const difference = previous ? report.net - previous.net : 0;
  const share =
    report.income > 0
      ? new Intl.NumberFormat('vi-VN', {
          style: 'percent',
          maximumFractionDigits: 1,
        }).format(report.expense / report.income)
      : null;
  const close = useCallback(
    /** Runs the callback for the current operation. @returns No value. */ () =>
      setRangeOpen(false),
    [],
  );

  /** Handles apply for the current view.
   * @param start Start of the date range.
   * @param end End of the date range.
   * @returns No value.
   */
  function apply(start: string, end: string): void {
    navigate(
      '/reports',
      new URLSearchParams({ from: start, to: end, ...(view ? { view } : {}) }),
    );
    setRangeOpen(false);
  }

  /** Handles breakdown slice drill-down to the filtered transaction history.
   * @param slice Selected breakdown slice descriptor.
   * @returns No value.
   */
  function selectBreakdown(slice: ExpenseBreakdownSlice): void {
    const params = new URLSearchParams({ from, to, type: 'expense' });
    if (slice.kind === 'purpose' && slice.id) {
      params.set('purposeId', slice.id);
    } else if (slice.kind === 'goal' && slice.id) {
      params.set('goalId', slice.id);
    } else if (slice.kind === 'unclassified') {
      params.set('purposeId', 'unassigned');
    }
    navigate('/wallets/transactions', params);
  }

  /** Build the history link for one transaction type within the selected dates.
   * @param type Income or expense.
   * @returns Hash link to the filtered transaction history.
   */
  function drillHref(type: 'income' | 'expense'): string {
    return `#/wallets/transactions?${new URLSearchParams({ from, to, type }).toString()}`;
  }

  const unavailable = hitEntryCap && !activeGroups && !loadingServer;
  const emptyPeriod =
    report.transactions.length === 0 &&
    report.income === 0 &&
    report.expense === 0;
  return (
    <div className="reports-page phase2-page">
      <PageHeader
        title="Báo cáo thu chi"
        actions={
          <button
            type="button"
            className="secondary range-pill-button"
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                setRangeOpen(true)
            }
            aria-label="Chọn khoảng ngày báo cáo"
          >
            <Icon name="calendar" />
            <span>
              {trends
                ? 'Đến ' + formatDate(to)
                : formatDate(from) + ' – ' + formatDate(to)}
            </span>
            <Icon name="down" />
          </button>
        }
      />

      <nav aria-label="Chuyên mục báo cáo" className="report-nav">
        {[
          ['summary', 'Tổng hợp'],
          ['spending', 'Phân tích chi tiêu'],
          ['trends', 'Xu hướng'],
        ].map(
          /** Keep range across sections. @param pair Route and label. @returns Section anchor. */ ([
            key,
            label,
          ]) => (
            <a
              key={key}
              aria-current={
                (key === 'summary' ? summary : view === key)
                  ? 'page'
                  : undefined
              }
              href={
                '#/reports?from=' +
                from +
                '&to=' +
                to +
                (key === 'summary' ? '' : '&view=' + key)
              }
            >
              {label}
            </a>
          ),
        )}
      </nav>
      {invalid && (
        <p role="alert" className="warning">
          {invalid}
        </p>
      )}

      {trends ? (
        <ReportTrends state={state} to={to} partial={hitEntryCap} />
      ) : unavailable ? (
        <div className="empty-notice" role="alert">
          <p>Chưa tải được số liệu đầy đủ của kỳ này.</p>
          <button type="button" className="secondary" onClick={retry}>
            Thử lại
          </button>
        </div>
      ) : loadingServer ? (
        <p role="status">Đang tải báo cáo…</p>
      ) : analysis ? (
        <SpendingAnalysis
          previous={previous}
          key={from + to}
          report={report}
          from={from}
          to={to}
          partial={hitEntryCap}
          onSelect={selectBreakdown}
        />
      ) : (
        <section className="report-summary" aria-label="Tổng thu chi trong kỳ">
          <BalanceSummary
            label={report.net < 0 ? 'Chi vượt thu' : 'Dư trong kỳ'}
            amount={Math.abs(report.net)}
            first={[
              'Tổng thu',
              report.income,
              drillHref('income'),
              'Xem giao dịch thu',
            ]}
            second={[
              'Tổng chi',
              report.expense,
              drillHref('expense'),
              'Xem giao dịch chi',
            ]}
            note={
              share ? (
                <span className="report-ratio">
                  Đã chi {share} thu nhập
                  {report.net >= 0
                    ? ' · Dư ' + retained(report.income, report.expense)
                    : ''}
                </span>
              ) : report.expense ? (
                'Chưa ghi nhận thu nhập'
              ) : undefined
            }
          />
          {!emptyPeriod && (
            <div className="report-context">
              {previous && (previous.income || previous.expense) ? (
                <div>
                  <strong>
                    Thu − Chi{' '}
                    {difference === 0
                      ? 'không đổi'
                      : (difference > 0 ? 'tăng ' : 'giảm ') +
                        formatMoney(Math.abs(difference))}
                  </strong>
                  <small>
                    So với {formatDate(prior.from)} – {formatDate(prior.to)} ·
                    Thu {change(report.income - previous.income)}, chi{' '}
                    {change(report.expense - previous.expense)}
                  </small>
                </div>
              ) : (
                <a
                  href={
                    '#/reports?from=' + from + '&to=' + to + '&view=spending'
                  }
                >
                  Xem phân tích chi tiêu →
                </a>
              )}
              {pumi && (
                <button
                  type="button"
                  className="text-button"
                  onClick={
                    /** Open a draft only, without consuming a turn. @returns Nothing. */ () =>
                      pumi.open(
                        'Phân tích thu chi từ ' +
                          formatDate(from) +
                          ' đến ' +
                          formatDate(to) +
                          '. Khoản nào thay đổi nhiều nhất so với kỳ trước?',
                        'text',
                      )
                  }
                >
                  <Icon name="sparkles" /> Hỏi Pumi
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {summary && !unavailable && !loadingServer && emptyPeriod && (
        <div className="empty-notice" role="status">
          <p>Không có giao dịch thu chi trong khoảng ngày này.</p>
          <button
            type="button"
            className="secondary"
            onClick={
              /** Open the report range picker from the empty state. @returns No value. */ () =>
                setRangeOpen(true)
            }
          >
            Đổi khoảng ngày
          </button>
        </div>
      )}

      {summary && hitEntryCap && activeGroups && (
        <p className="empty-notice" role="status">
          Biểu đồ dòng tiền chỉ gồm 5.000 giao dịch gần nhất. Tổng thu, tổng chi
          và cơ cấu theo mục đích dùng số liệu tổng hợp từ máy chủ.
        </p>
      )}

      {summary && !unavailable && !loadingServer && !emptyPeriod && (
        <div className="report-charts">
          <CashflowChart
            key={'flow:' + from + to}
            report={report}
            variant="range"
          />
          <ExpenseBreakdown
            key={'parts:' + from + to}
            report={report}
            onSelect={selectBreakdown}
          />
        </div>
      )}

      {summary && phase2 && !unavailable && !loadingServer && (
        <ReportComparison
          key={from + to}
          state={state}
          from={from}
          to={to}
          currentTotals={
            hitEntryCap && activeGroups
              ? { income: report.income, expense: report.expense }
              : undefined
          }
        />
      )}

      {rangeOpen && (
        <ReportRangeDialog
          cutoff={trends}
          from={from}
          to={to}
          maxDate={getLatestReportDate(state)}
          onClose={close}
          onApply={apply}
        />
      )}
    </div>
  );
}
