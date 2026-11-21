/** Purpose: Render date-scoped financial reports, interactive summary KPIs and history drill-down. */
import { useCallback, useState } from 'react';
import type { JSX, MouseEvent } from 'react';
import { getLatestReportDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import {
  formatDate,
  getDefaultReportRange,
  getReport,
  validateRange,
} from '../../app/domain/prototype-selectors';
import { navigate } from '../../app/hash-router';
import type { FinancialSnapshot as PrototypeState } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { PageHeader } from '../../components/FeatureUI';
import { CashflowChart } from './CashflowChart';
import { ExpenseBreakdown } from './ExpenseBreakdown';
import { ReportComparison } from './ReportComparison';
import { ReportRangeDialog } from './ReportRangeDialog';

interface ReportsProps {
  phase2?: boolean;
  state: PrototypeState;
  query: URLSearchParams;
}

/** Render a report from inclusive selected dates with clickable drill-down KPIs.
 * @returns Rendered interface.
 */
export function ReportsPage({
  state,
  query,
  phase2 = false,
}: ReportsProps): JSX.Element {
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
  const report = getReport(state, { from, to });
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

  /** Handles purpose for the current view.
   * @param purposeId Purpose wallet ID.
   * @returns No value.
   */
  function purpose(purposeId: string): void {
    navigate(
      '/wallets/transactions',
      new URLSearchParams({ from, to, purposeId, type: 'expense' }),
    );
  }

  /** Handles drill for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function drill(event: MouseEvent<HTMLButtonElement>): void {
    navigate(
      '/wallets/transactions',
      new URLSearchParams({
        from,
        to,
        type: event.currentTarget.dataset.type ?? 'expense',
      }),
    );
  }

  return (
    <div className="reports-page phase2-page">
      <PageHeader
        title="Báo cáo thu chi"
        subtitle={`Phân tích dòng tiền từ ${formatDate(from)} đến ${formatDate(to)}`}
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
              {formatDate(from)} – {formatDate(to)}
            </span>
            <Icon name="down" />
          </button>
        }
      />

      {invalid && (
        <p role="alert" className="warning">
          {invalid}
        </p>
      )}

      <section className="card report-summary">
        <button
          type="button"
          className="report-drill-card"
          data-type="income"
          onClick={drill}
        >
          <span className="caption">Tổng thu trong kỳ</span>
          <strong className="money-positive">
            {formatMoney(report.income)}
          </strong>
          <small className="drill-hint">Xem giao dịch thu →</small>
        </button>
        <button
          type="button"
          className="report-drill-card"
          data-type="expense"
          onClick={drill}
        >
          <span className="caption">Tổng chi trong kỳ</span>
          <strong className="money-negative">
            {formatMoney(report.expense)}
          </strong>
          <small className="drill-hint">Xem giao dịch chi →</small>
        </button>
        <div className="report-net-card">
          <span className="caption">Chênh lệch Thu − Chi</span>
          <strong className="large-money">{formatMoney(report.net)}</strong>
          <small className="caption">Không bao gồm chuyển nội bộ</small>
        </div>
      </section>

      {report.transactions.length === 0 && (
        <p className="empty-notice" role="status">
          Không có giao dịch thu chi trong khoảng ngày này. Bạn có thể chọn
          khoảng ngày khác ở góc trên.
        </p>
      )}

      {phase2 && <ReportComparison state={state} from={from} to={to} />}

      <div className="report-charts">
        <CashflowChart report={report} />
        <ExpenseBreakdown report={report} onPurpose={purpose} />
      </div>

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
