/** Purpose: Edit history filters without changing applied results until valid. Input: current filter and fixture choices. Output: confirmed filter. */
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import type {
  FinancialSnapshot as PrototypeState,
  TransactionFilter,
} from '../../app/models/index';
import { validateRange } from '../../app/domain/prototype-selectors';
import {
  getVisibleGoal,
  isVisibleGoal,
} from '../../app/domain/phase2-selectors';
import {
  formatDate,
  getLatestReportDate,
  getScenarioDate,
  MIN_REPORT_DATE,
  startOfCalendarMonth,
  startOfCalendarWeek,
} from '../../app/domain/dates';
import { errorMessage } from '../../app/workspace-context';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
interface FilterProps {
  state: PrototypeState;
  filter: TransactionFilter;
  onClose: () => void;
  onApply: (filter: TransactionFilter) => void;
}
/** Render history filter controls with inclusive local dates. @param props Snapshot, active filter and callbacks. @returns Filter dialog. */
export function TransactionFilters({
  state,
  filter,
  onClose,
  onApply,
}: FilterProps): JSX.Element {
  const validPurposeId =
    filter.purposeId &&
    (filter.purposeId === 'unassigned' ||
      state.purposes.some(
        /** Checks whether the requested purpose exists in the ledger. @param item Purpose wallet. @returns Match flag. */ (
          item,
        ) => item.id === filter.purposeId,
      ))
      ? filter.purposeId
      : '';
  const validGoalId =
    filter.goalId &&
    'goals' in state &&
    getVisibleGoal(state.goals, filter.goalId)
      ? filter.goalId
      : '';
  const [draft, setDraft] = useState({
    from: filter.from,
    to: filter.to,
    sourceId: filter.sourceId ?? '',
    purposeId: validPurposeId,
    type: filter.type ?? '',
    search: filter.search ?? '',
    goalId: validGoalId,
    classification: filter.classification ?? '',
  });
  const [error, setError] = useState('');
  /** Update a filter draft field. @param event Native input. @returns No value. */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    setDraft({ ...draft, [event.target.name]: event.target.value });
    setError('');
  }
  /** Choose a calendar preset while keeping the actual day-level range editable. @param event Preset button. @returns Nothing. */
  function preset(event: React.MouseEvent<HTMLButtonElement>): void {
    const today = getScenarioDate();
    const kind = event.currentTarget.dataset.period;
    setDraft({
      ...draft,
      from:
        kind === 'day'
          ? today
          : kind === 'week'
            ? startOfCalendarWeek(today)
            : startOfCalendarMonth(today),
      to: today,
    });
    setError('');
  }
  /** Validate date fields after entry. @returns No value. */
  function blur(): void {
    if (draft.from && draft.to)
      try {
        validateRange(draft.from, draft.to, getLatestReportDate(state));
        setError('');
      } catch (caught) {
        setError(errorMessage(caught));
      }
  }
  /** Apply only a valid range and keep invalid inputs visible. @param event Form submit. @returns No value. */
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      validateRange(draft.from, draft.to, getLatestReportDate(state));
      onApply({
        ...draft,
        classification:
          draft.classification === 'pending' ||
          draft.classification === 'confirmed'
            ? draft.classification
            : undefined,
        type:
          draft.type === 'income' ||
          draft.type === 'expense' ||
          draft.type === 'transfer'
            ? draft.type
            : undefined,
      });
    } catch (caught) {
      setError(errorMessage(caught));
      event.currentTarget
        .querySelector<HTMLInputElement>('[name="from"]')
        ?.focus();
    }
  }
  return (
    <Modal title="Lọc giao dịch" onClose={onClose}>
      <form noValidate onSubmit={submit}>
        {'goals' in state && (
          <div className="phase2-tabs" aria-label="Khoảng ngày nhanh">
            <button
              className="secondary"
              type="button"
              data-period="day"
              onClick={preset}
            >
              Hôm nay
            </button>
            <button
              className="secondary"
              type="button"
              data-period="week"
              onClick={preset}
            >
              Tuần này
            </button>
            <button
              className="secondary"
              type="button"
              data-period="month"
              onClick={preset}
            >
              Tháng này
            </button>
          </div>
        )}
        {draft.from && draft.to && !error && (
          <p className="caption" aria-live="polite">
            Khoảng lọc (ngày/tháng/năm) · {formatDate(draft.from)} –{' '}
            {formatDate(draft.to)}
          </p>
        )}
        <div className="form-grid">
          <Field label="Từ ngày" id="filter-from">
            <input
              id="filter-from"
              name="from"
              type="date"
              value={draft.from}
              onChange={change}
              onBlur={blur}
              max={getLatestReportDate(state)}
              min={MIN_REPORT_DATE}
              aria-invalid={!!error}
              aria-describedby={error ? 'filter-error' : undefined}
            />
          </Field>
          <Field label="Đến ngày" id="filter-to">
            <input
              id="filter-to"
              name="to"
              type="date"
              value={draft.to}
              onChange={change}
              onBlur={blur}
              max={getLatestReportDate(state)}
              min={MIN_REPORT_DATE}
              aria-invalid={!!error}
              aria-describedby={error ? 'filter-error' : undefined}
            />
          </Field>
          <Field label="Ví nguồn" id="filter-source">
            <select
              id="filter-source"
              name="sourceId"
              value={draft.sourceId}
              onChange={change}
            >
              <option value="">Tất cả ví nguồn</option>
              {state.sources.map(
                /** Render source option. @param source Source entity. @returns Option. */ (
                  source,
                ) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field label="Mục đích" id="filter-purpose">
            <select
              id="filter-purpose"
              name="purposeId"
              value={draft.purposeId}
              onChange={change}
            >
              <option value="">Tất cả mục đích</option>
              <option value="unassigned">Chưa phân loại</option>
              {state.purposes.map(
                /** Render purpose option. @param purpose Purpose entity. @returns Option. */ (
                  purpose,
                ) => (
                  <option key={purpose.id} value={purpose.id}>
                    {purpose.name}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field label="Loại giao dịch" id="filter-type">
            <select
              id="filter-type"
              name="type"
              value={draft.type}
              onChange={change}
            >
              <option value="">Tất cả thu/chi</option>
              <option value="expense">Chi</option>
              <option value="income">Thu</option>
              {'goals' in state && (
                <option value="transfer">Chuyển tiền</option>
              )}
            </select>
          </Field>
          {'goals' in state && (
            <>
              <Field label="Mục tiêu để dành" id="filter-goal">
                <select
                  id="filter-goal"
                  name="goalId"
                  value={draft.goalId}
                  onChange={change}
                >
                  <option value="">Tất cả</option>
                  {state.goals.filter(isVisibleGoal).map(goalOption)}
                </select>
              </Field>
              <Field label="Trạng thái phân loại" id="filter-classification">
                <select
                  id="filter-classification"
                  name="classification"
                  value={draft.classification}
                  onChange={change}
                >
                  <option value="">Tất cả</option>
                  <option value="pending">Chờ phân loại</option>
                  <option value="confirmed">Đã xác nhận</option>
                </select>
              </Field>
            </>
          )}
        </div>
        {error && (
          <p id="filter-error" role="alert" className="field-error">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button className="secondary" type="button" onClick={onClose}>
            Hủy
          </button>
          <button className="primary" type="submit">
            Áp dụng
          </button>
        </div>
      </form>
    </Modal>
  );
  /** Render a goal filter without changing money. @param goal Owner goal. @returns Option. */
  function goalOption(
    goal: import('../../app/models/index').LedgerGoal,
  ): JSX.Element {
    return (
      <option key={goal.id} value={goal.id}>
        {goal.name}
      </option>
    );
  }
}
