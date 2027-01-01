/** Purpose: Render date-scoped financial reports, interactive summary KPIs and history drill-down. */
import { useCallback, useMemo, useState } from 'react';
import type { JSX } from 'react';
import {
  getLatestReportDate,
  formatBudgetPeriod,
} from '../../app/domain/dates';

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

import { ReportInsights } from './ReportInsights';
import { CashflowChart } from './CashflowChart';
import {
  ExpenseBreakdown,
  type ExpenseBreakdownSlice,
} from './ExpenseBreakdown';
import { ReportComparison } from './ReportComparison';
import { serverParts, sumServerReportGroups } from './report-metrics';
import { ReportRangeDialog } from './ReportRangeDialog';
import { useServerReport } from './use-server-report';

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
  const [composition, setComposition] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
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
    navigate('/reports', new URLSearchParams({ from: start, to: end }));
    setRangeOpen(false);
  }

  /** Handles breakdown slice drill-down to the filtered transaction history.
   * @param slice Selected breakdown slice descriptor.
   * @returns No value.
   */
  function selectBreakdown(slice: ExpenseBreakdownSlice): void {
    const params = new URLSearchParams({ from, to, type: 'expense' });
    if (slice.kind === 'source' && slice.id) params.set('sourceId', slice.id);
    else if (slice.kind === 'purpose' && slice.id) {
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
            <span>{formatBudgetPeriod({ start: from, end: to })}</span>
            <Icon name="down" />
          </button>
        }
      />

      {invalid && (
        <p role="alert" className="warning">
          {invalid}
        </p>
      )}

      {unavailable ? (
        <div className="empty-notice" role="alert">
          <p>Chưa tải được số liệu đầy đủ của kỳ này.</p>
          <button type="button" className="secondary" onClick={retry}>
            Thử lại
          </button>
        </div>
      ) : loadingServer ? (
        <p role="status">Đang tải báo cáo…</p>
      ) : (
        !emptyPeriod && (
          <section
            className="report-summary"
            aria-label="Tổng thu chi trong kỳ"
          >
            <BalanceSummary
              label={report.net < 0 ? 'Chi vượt thu' : 'Còn lại sau chi tiêu'}
              amount={Math.abs(report.net)}
              note={report.income === 0 ? 'Chưa có thu nhập' : null}
              first={[
                <a
                  key="income"
                  aria-label="Xem giao dịch thu"
                  href={drillHref('income')}
                >
                  Tổng thu <Icon name="arrow" />
                </a>,
                report.income,
              ]}
              second={[
                <a
                  key="expense"
                  aria-label="Xem giao dịch chi"
                  href={drillHref('expense')}
                >
                  Tổng chi <Icon name="arrow" />
                </a>,
                report.expense,
              ]}
            >
              {share && (
                <div className="report-ratio" data-deficit={report.net < 0}>
                  <div>
                    <span
                      style={{
                        width:
                          Math.min(
                            100,
                            (100 * report.expense) / report.income,
                          ) + '%',
                      }}
                    />
                  </div>
                  <p>
                    Đã chi <strong>{share}</strong> thu nhập
                  </p>
                </div>
              )}
            </BalanceSummary>
          </section>
        )
      )}

      {!unavailable && !loadingServer && emptyPeriod && (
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

      {hitEntryCap && activeGroups && (
        <p className="empty-notice" role="status">
          Biểu đồ dòng tiền chỉ gồm 5.000 giao dịch gần nhất. Tổng thu, tổng chi
          và cơ cấu theo mục đích dùng số liệu tổng hợp từ máy chủ.
        </p>
      )}

      {!unavailable && !loadingServer && !emptyPeriod && (
        <>
          <div
            className="report-views"
            role="group"
            aria-label="Biểu đồ báo cáo"
          >
            <button
              type="button"
              aria-pressed={!composition}
              onClick={
                /** Show cash flow on small screens. @returns Nothing. */ () =>
                  setComposition(false)
              }
            >
              Dòng tiền
            </button>
            <button
              type="button"
              aria-pressed={composition}
              onClick={
                /** Show expense distribution. @returns Nothing. */ () =>
                  setComposition(true)
              }
            >
              Cơ cấu chi
            </button>
          </div>
          <div className="report-charts" data-composition={composition}>
            <CashflowChart
              key={'flow:' + from + to}
              report={report}
              variant="range"
            />
            <ExpenseBreakdown
              key={'parts:' + from + to}
              sources={hitEntryCap ? undefined : state.sources}
              report={report}
              onSelect={selectBreakdown}
            />
          </div>
          <ReportInsights report={report} partial={hitEntryCap} />
        </>
      )}

      {phase2 && !unavailable && !loadingServer && (
        <ReportComparison
          key={from + to}
          currentParts={report.breakdown}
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
