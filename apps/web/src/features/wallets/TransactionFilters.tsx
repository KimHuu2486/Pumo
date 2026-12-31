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
  addCalendarDays,
  MIN_REPORT_DATE,
  startOfCalendarMonth,
  startOfCalendarWeek,
} from '../../app/domain/dates';
import { errorMessage } from '../../app/workspace-context';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { TargetOptions } from './TransactionFormCore';
interface FilterProps {
  earliest?: string;
  chips?: readonly { key: keyof TransactionFilter; label: string }[];
  state: PrototypeState;
  filter: TransactionFilter;
  onClose: () => void;
  onApply: (filter: TransactionFilter) => void;
}
/** Render history filter controls with inclusive local dates. @param props Snapshot, active filter and callbacks. @returns Filter dialog. */
export function TransactionFilters({
  earliest = MIN_REPORT_DATE,
  chips = [],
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
  const initialDraft = {
    from: filter.from,
    to: filter.to,
    sourceId: filter.sourceId ?? '',
    purposeId: validGoalId ? '' : validPurposeId,
    type: filter.type ?? '',
    search: filter.search ?? '',
    goalId: validGoalId,
    classification: filter.classification ?? '',
  };
  const [draft, setDraft] = useState(initialDraft);
  const [removedChips, setRemovedChips] = useState<
    Set<keyof TransactionFilter>
  >(
    /** Initialize empty removed-chip set. @returns Empty set. */ () =>
      new Set(),
  );
  const expensePurposes = state.purposes.filter(
    /** Include past expense purposes. @param p Wallet. @returns Expense flag. */ (
      p,
    ) => p.kind === 'expense',
  );
  const incomePurposes = state.purposes.filter(
    /** Include past income purposes. @param p Wallet. @returns Income flag. */ (
      p,
    ) => p.kind === 'income',
  );
  /** Replace both filter keys when switching between purposes and goals. @param event Selected target. @returns Nothing. */
  function changeTarget(event: ChangeEvent<HTMLSelectElement>): void {
    const value = event.target.value;
    setDraft({
      ...draft,
      purposeId: value.startsWith('purpose:') ? value.slice(8) : '',
      goalId: value.startsWith('goal:') ? value.slice(5) : '',
    });
  }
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
    const today = getLatestReportDate(state);
    const kind = event.currentTarget.dataset.period;
    setDraft({
      ...draft,
      from:
        kind === 'period'
          ? state.period.start
          : kind === 'all'
            ? earliest
            : kind === 'last7'
              ? addCalendarDays(today, -6)
              : kind === 'day'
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
      <form className="ledger-history-filter-form" noValidate onSubmit={submit}>
        {chips.length > 0 && (
          <div className="history-chips">
            {chips.map(
              /** Render removable active filters. @param chip Initial filter. @returns Draft chip. */ (
                chip,
              ) => {
                const key = chip.key;
                if (
                  removedChips.has(key) ||
                  draft[key] !== initialDraft[key] ||
                  (key === 'from' && draft.to !== initialDraft.to)
                )
                  return null;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-label={'Bỏ lọc ' + chip.label}
                    onClick={
                      /** Clear this field in the draft. @returns Nothing. */ () => {
                        setRemovedChips(
                          /** Mark chip as dismissed. @param prev Previous set. @returns Updated set. */ (
                            prev,
                          ) => new Set(prev).add(key),
                        );
                        setDraft(
                          key === 'from'
                            ? {
                                ...draft,
                                from: state.period.start,
                                to: getLatestReportDate(state),
                              }
                            : { ...draft, [key]: '' },
                        );
                        setError('');
                      }
                    }
                  >
                    {chip.label} <span aria-hidden="true">×</span>
                  </button>
                );
              },
            )}
          </div>
        )}
        {'goals' in state && (
          <div className="history-presets" aria-label="Khoảng ngày nhanh">
            <button
              type="button"
              className="secondary"
              data-period="period"
              onClick={preset}
            >
              Kỳ này
            </button>
            <button
              type="button"
              className="secondary"
              data-period="last7"
              onClick={preset}
            >
              7 ngày qua
            </button>
            <button
              type="button"
              className="secondary"
              data-period="all"
              onClick={preset}
            >
              Toàn bộ
            </button>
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
        <button
          type="button"
          className="text-link history-reset"
          onClick={
            /** Reset draft only until applied. @returns Nothing. */ () => {
              setRemovedChips(
                new Set(
                  chips.map(
                    /** Extract chip key. @param chip Active filter chip. @returns Filter key. */ (
                      chip,
                    ) => chip.key,
                  ),
                ),
              );
              setDraft({
                from: state.period.start,
                to: getLatestReportDate(state),
                sourceId: '',
                purposeId: '',
                goalId: '',
                classification: '',
                search: '',
                type: '',
              });
              setError('');
            }
          }
        >
          Đặt lại
        </button>
        <div className="form-grid history-fields">
          <Field label="Từ ngày" id="filter-from">
            <span className="history-date">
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
              <span aria-hidden="true">
                {formatDate(draft.from) || 'dd/mm/yyyy'}
              </span>
            </span>
          </Field>
          <Field label="Đến ngày" id="filter-to">
            <span className="history-date">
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
              <span aria-hidden="true">
                {formatDate(draft.to) || 'dd/mm/yyyy'}
              </span>
            </span>
          </Field>
          <Field label="Ví nguồn" id="filter-source">
            <select
              id="filter-source"
              name="sourceId"
              value={draft.sourceId}
              onChange={change}
            >
              <option value="">Tất cả</option>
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
          <Field label="Mục đích / Mục tiêu" id="filter-target">
            <select
              className="transaction-target"
              id="filter-target"
              value={
                draft.goalId
                  ? 'goal:' + draft.goalId
                  : draft.purposeId
                    ? 'purpose:' + draft.purposeId
                    : ''
              }
              onChange={changeTarget}
            >
              <option value="">Tất cả</option>
              <option value="purpose:unassigned">Chưa phân loại</option>
              <TargetOptions
                showGoalBalance={false}
                purposes={expensePurposes}
                incomePurposes={incomePurposes}
                goals={
                  'goals' in state ? state.goals.filter(isVisibleGoal) : []
                }
              />
            </select>
          </Field>
          <Field label="Loại giao dịch" id="filter-type">
            <select
              id="filter-type"
              name="type"
              value={draft.type}
              onChange={change}
            >
              <option value="">Tất cả</option>
              <option value="expense">Chi</option>
              <option value="income">Thu</option>
              {'goals' in state && (
                <option value="transfer">Chuyển tiền</option>
              )}
            </select>
          </Field>
          {'goals' in state && (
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
}
