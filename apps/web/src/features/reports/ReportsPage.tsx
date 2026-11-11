/** Purpose: Render date-scoped financial reports and history drill-down. Input: shared snapshot and route filters. Output: live totals and SVG charts. */
import { useCallback, useState } from 'react';
import type { JSX, MouseEvent } from 'react';
import type { PrototypeState } from '@pumo/shared';
import { navigate } from '../../app/hash-router';
import {
  formatDate,
  getDefaultReportRange,
  getReport,
  validateRange,
} from '../../app/domain/prototype-selectors';
import { formatMoney } from '../../app/domain/money';
import { CashflowChart } from './CashflowChart';
import { ExpenseBreakdown } from './ExpenseBreakdown';
import { ReportRangeDialog } from './ReportRangeDialog';
interface ReportsProps {
  state: PrototypeState;
  query: URLSearchParams;
}
/** Render a report from inclusive selected dates. @param props Snapshot and date query. @returns Report screen. */
export function ReportsPage({ state, query }: ReportsProps): JSX.Element {
  const [rangeOpen, setRangeOpen] = useState(false);
  const defaults = getDefaultReportRange(state);
  let from = query.get('from') ?? defaults.from;
  let to = query.get('to') ?? defaults.to;
  let invalid = '';
  try {
    validateRange(from, to);
  } catch {
    invalid =
      'Khoảng ngày trên đường dẫn không hợp lệ. Đang hiển thị kỳ mặc định.';
    from = defaults.from;
    to = defaults.to;
  }
  const report = getReport(state, { from, to });
  const close = useCallback(
    /** Close the date draft. @returns No value. */ () => setRangeOpen(false),
    [],
  );
  /** Open the range chooser. @returns No value. */
  function openRange(): void {
    setRangeOpen(true);
  }
  /** Store report dates in hash history. @param start First local day. @param end Last local day. @returns No value. */
  function apply(start: string, end: string): void {
    navigate('/reports', new URLSearchParams({ from: start, to: end }));
    setRangeOpen(false);
  }
  /** Open transactions for an expense category. @param purposeId Selected expense purpose. @returns No value. */
  function purpose(purposeId: string): void {
    navigate(
      '/wallets/transactions',
      new URLSearchParams({ from, to, purposeId, type: 'expense' }),
    );
  }
  /** Open all income or expense in this range. @param event Summary button event. @returns No value. */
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
    <div className="reports-page">
      <div className="page-heading">
        <div>
          <h1>Báo cáo</h1>
          <p className="muted">
            {formatDate(from)} – {formatDate(to)}
          </p>
        </div>
        <button
          className="secondary range-button"
          onClick={openRange}
          aria-label="Chọn khoảng ngày báo cáo"
        >
          {formatDate(from)} – {formatDate(to)} <span>⌄</span>
        </button>
      </div>
      {invalid && (
        <p role="alert" className="warning">
          {invalid}
        </p>
      )}
      <section className="card report-summary">
        <button data-type="income" onClick={drill}>
          <span>Tổng thu</span>
          <strong>{formatMoney(report.income)}</strong>
        </button>
        <button data-type="expense" onClick={drill}>
          <span>Tổng chi</span>
          <strong>{formatMoney(report.expense)}</strong>
        </button>
        <div>
          <span>Chênh lệch Thu − Chi</span>
          <strong className="large-money">{formatMoney(report.net)}</strong>
        </div>
      </section>
      {report.transactions.length === 0 && (
        <p className="empty-notice" role="status">
          Không có giao dịch trong khoảng ngày này. Bạn có thể đổi khoảng ngày
          báo cáo.
        </p>
      )}
      <div className="report-charts">
        <CashflowChart report={report} />
        <ExpenseBreakdown report={report} onPurpose={purpose} />
      </div>
      {rangeOpen && (
        <ReportRangeDialog
          from={from}
          to={to}
          maxDate={state.demoNow.slice(0, 10)}
          onClose={close}
          onApply={apply}
        />
      )}
    </div>
  );
}
