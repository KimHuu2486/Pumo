/** Purpose: Compare two real ledger ranges without changing the approved cumulative chart. */
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import type { FinancialSnapshot } from '../../app/models/index';
import {
  getDefaultReportRange,
  getReport,
  validateRange,
  getLatestReportDate,
} from '../../app/domain/prototype-selectors';
import { MIN_REPORT_DATE } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { Field } from '../../components/FormField';
/** Compute comparisons only after valid user confirmation. @param props Shared ledger and active range. @returns Comparison form and derived totals. */
export function ReportComparison({
  state,
  from,
  to,
}: {
  state: FinancialSnapshot;
  from: string;
  to: string;
}): JSX.Element {
  const [draft, setDraft] = useState(
    /** Runs the callback for the current operation. @returns Result of the operation. */ () => ({
      from: state.period.start,
      to: getDefaultReportRange(state).to,
    }),
  );
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [error, setError] = useState('');
  /** Edit one comparison bound. @param event Date input event. @returns Nothing. */
  function change(event: ChangeEvent<HTMLInputElement>): void {
    setDraft({ ...draft, [event.target.name]: event.target.value });
  }
  /** Validate the whole range before displaying results. @param event Form submission. @returns Nothing. */
  function compare(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      validateRange(draft.from, draft.to, getLatestReportDate(state));
      setRange(draft);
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
  }
  const current = getReport(state, { from, to });
  const previous = range ? getReport(state, range) : null;
  return (
    <details className="phase2-comparison card phase2-card">
      <summary>So sánh khoảng thời gian</summary>
      <form className="phase2-form" onSubmit={compare}>
        <div className="phase2-fields">
          <Field label="Từ ngày đối chiếu" id="compare-from">
            <input
              id="compare-from"
              type="date"
              name="from"
              min={MIN_REPORT_DATE}
              max={getLatestReportDate(state)}
              value={draft.from}
              onChange={change}
            />
          </Field>
          <Field label="Đến ngày đối chiếu" id="compare-to">
            <input
              id="compare-to"
              type="date"
              name="to"
              min={MIN_REPORT_DATE}
              max={getLatestReportDate(state)}
              value={draft.to}
              onChange={change}
            />
          </Field>
        </div>
        <div className="phase2-actions">
          <button className="primary">So sánh</button>
          <button className="secondary" type="button" onClick={clear}>
            Bỏ so sánh
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      {previous && range && (
        <div role="status" className="phase2-summary">
          <p>
            Kỳ hiện tại {from} – {to}: Thu {formatMoney(current.income)}, Chi{' '}
            {formatMoney(current.expense)}
          </p>
          <p>
            Đối chiếu {range.from} – {range.to}: Thu{' '}
            {formatMoney(previous.income)}, Chi {formatMoney(previous.expense)}
          </p>
          <p>
            Chênh lệch chi: {formatMoney(current.expense - previous.expense)}
            {previous.expense > 0
              ? ` (${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(((current.expense - previous.expense) / previous.expense) * 100)}%)`
              : ', kỳ gốc bằng 0 nên không tính tỷ lệ'}
          </p>
        </div>
      )}
    </details>
  );
}
