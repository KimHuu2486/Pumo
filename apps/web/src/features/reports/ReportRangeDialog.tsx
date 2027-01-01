/** Purpose: Apply a valid report date range without replacing current results on error. Input: applied dates. Output: confirmed date range. */
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { validateRange } from '../../app/domain/prototype-selectors';
import {
  MIN_REPORT_DATE,
  startOfCalendarWeek,
  startOfCalendarMonth,
  addCalendarDays,
} from '../../app/domain/dates';
import { errorMessage } from '../../app/workspace-context';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
interface RangeProps {
  from: string;
  to: string;
  maxDate: string;
  onClose: () => void;
  onApply: (from: string, to: string) => void;
}
/** Render native local-date fields inside the shared modal. @param props Applied range and callbacks. @returns Range dialog. */
export function ReportRangeDialog({
  from,
  to,
  maxDate,
  onClose,
  onApply,
}: RangeProps): JSX.Element {
  const month = startOfCalendarMonth(maxDate);
  const last = addCalendarDays(month, -1);
  const presets = [
    { name: 'Tuần này', from: startOfCalendarWeek(maxDate), to: maxDate },
    { name: 'Tháng này', from: month, to: maxDate },
    { name: 'Tháng trước', from: startOfCalendarMonth(last), to: last },
    { name: 'Năm nay', from: maxDate.slice(0, 4) + '-01-01', to: maxDate },
  ];
  const [draft, setDraft] = useState({ from, to });
  const [error, setError] = useState('');
  /** Edit an unapplied date. @param event Date change. @returns No value. */
  function change(event: ChangeEvent<HTMLInputElement>): void {
    setDraft({ ...draft, [event.target.name]: event.target.value });
    setError('');
  }
  /** Check a complete entered range on blur. @returns No value. */
  function blur(): void {
    if (!draft.from || !draft.to) return;
    try {
      validateRange(draft.from, draft.to, maxDate);
      setError('');
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  /** Apply valid dates and preserve results otherwise. @param event Native submit. @returns No value. */
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      validateRange(draft.from, draft.to, maxDate);
      onApply(draft.from, draft.to);
    } catch (caught) {
      setError(errorMessage(caught));
      event.currentTarget.querySelector<HTMLInputElement>('input')?.focus();
    }
  }
  return (
    <Modal title="Khoảng ngày báo cáo" onClose={onClose}>
      <form noValidate onSubmit={submit}>
        <div className="report-presets">
          {presets.map(
            /** Choose a calendar range before applying. @param preset Date option. @returns Range button. */ (
              preset,
            ) =>
              preset.from >= MIN_REPORT_DATE && (
                <button
                  type="button"
                  key={preset.name}
                  className="secondary"
                  aria-pressed={
                    draft.from === preset.from && draft.to === preset.to
                  }
                  onClick={
                    /** Fill both calendar inputs. @returns Nothing. */ () => {
                      setDraft({ from: preset.from, to: preset.to });
                      setError('');
                    }
                  }
                >
                  {preset.name}
                </button>
              ),
          )}
        </div>
        <div className="form-grid">
          <Field label="Từ ngày" id="report-from">
            <input
              id="report-from"
              type="date"
              name="from"
              value={draft.from}
              onChange={change}
              onBlur={blur}
              max={maxDate}
              min={MIN_REPORT_DATE}
              aria-invalid={!!error}
              aria-describedby={error ? 'range-error' : undefined}
            />
          </Field>
          <Field label="Đến ngày" id="report-to">
            <input
              id="report-to"
              type="date"
              name="to"
              value={draft.to}
              onChange={change}
              onBlur={blur}
              max={maxDate}
              min={MIN_REPORT_DATE}
              aria-invalid={!!error}
              aria-describedby={error ? 'range-error' : undefined}
            />
          </Field>
        </div>
        {error && (
          <p role="alert" className="field-error" id="range-error">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Hủy
          </button>
          <button type="submit" className="primary">
            Áp dụng
          </button>
        </div>
      </form>
    </Modal>
  );
}
