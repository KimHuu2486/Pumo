/** Purpose: Render expense and allocation drafts with live derived previews. Input: current snapshot and confirmed save callbacks. Output: validated commands and accessible dialogs. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, FormEvent, JSX } from 'react';
import type { PrototypeState } from '@pumo/shared';
import { errorMessage } from '../../app/prototype-context';
import { usePrototype } from '../../app/use-prototype';
import { formatMoney, parseMoney } from '../../app/domain/money';
import {
  getBudget,
  getSourceBalance,
} from '../../app/domain/prototype-selectors';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { Unavailable } from '../../components/Button';

type Errors = Record<string, string>;
interface FormProps {
  state: PrototypeState;
  onClose: () => void;
  onSuccess: (message: string) => void;
}
/** Read a money draft without changing it. @param value Entered money. @returns Parsed positive amount or zero for preview. */
function previewAmount(value: string): number {
  try {
    return parseMoney(value);
  } catch {
    return 0;
  }
}
/** Check the calendar and approved demo range. @param date Entered local date. @param state Current snapshot. @returns Error or empty string. */
function dateError(date: string, state: PrototypeState): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Vui lòng chọn ngày hợp lệ';
  const parsed = new Date(`${date}T12:00:00Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  )
    return 'Ngày không hợp lệ';
  if (date < state.period.start || date > state.period.end)
    return 'Ngày phải thuộc kỳ 01–30/11/2026';
  return date > state.demoNow.slice(0, 10)
    ? 'Ngày không được sau ngày hiện tại'
    : '';
}
/** Focus the first invalid control after submission. @param form Submitted form. @param errors Current validation issues. @returns No value. */
function focusError(form: HTMLFormElement, errors: Errors): void {
  const first = Object.keys(errors)[0];
  if (first) form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
}
/** Render the direct-save expense form. @param props Current snapshot and dialog callbacks. @returns Expense draft dialog. */
export function ExpenseDialog({
  state,
  onClose,
  onSuccess,
}: FormProps): JSX.Element {
  const { expense } = usePrototype();
  const [draft, setDraft] = useState({
    amount: '',
    sourceId: state.lastSourceId,
    purposeId: '',
    date: state.demoNow.slice(0, 10),
    note: '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const [operationId] = useState(
    /** Create one operation identity per draft. @returns Unique operation ID. */ () =>
      crypto.randomUUID(),
  );
  const pendingRef = useRef(false);
  const [revision] = useState(state.revision);
  const amount = previewAmount(draft.amount);
  const selectedSource = state.sources.find(
    /** Match the current source draft. @param source Fixture source. @returns Whether selected. */
    (source) => source.id === draft.sourceId,
  );
  const balance = selectedSource
    ? getSourceBalance(state, selectedSource.id)
    : 0;
  const budget = draft.purposeId ? getBudget(state, draft.purposeId) : null;
  /** Validate the current draft without changing persisted state. @returns Field validation issues. */
  function validate(): Errors {
    const result: Errors = {};
    let value = 0;
    try {
      value = parseMoney(draft.amount);
    } catch (error) {
      result.amount = errorMessage(error);
    }
    if (
      !state.sources.some(
        /** Check an active source. @param source Fixture source. @returns Whether selected. */ (
          source,
        ) => source.id === draft.sourceId && source.active,
      )
    )
      result.sourceId = 'Vui lòng chọn ví nguồn';
    else if (value > balance)
      result.amount = `Số dư có thể dùng là ${formatMoney(balance)}`;
    if (
      !state.purposes.some(
        /** Check an expense purpose. @param purpose Fixture purpose. @returns Whether selected. */ (
          purpose,
        ) =>
          purpose.id === draft.purposeId &&
          purpose.kind === 'expense' &&
          purpose.active,
      )
    )
      result.purposeId = 'Vui lòng chọn mục đích';
    const invalidDate = dateError(draft.date, state);
    if (invalidDate) result.date = invalidDate;
    if (draft.note.trim().length > 200)
      result.note = 'Ghi chú tối đa 200 ký tự';
    return result;
  }
  /** Change one draft field. @param event Native field change. @returns No value. */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    const { name, value } = event.target;
    setDraft({ ...draft, [name]: value });
    setErrors({ ...errors, [name]: '' });
    setFailure('');
  }
  /** Validate a nonempty field and format valid money on blur. @param event Native blur. @returns No value. */
  function blur(event: FocusEvent<HTMLInputElement | HTMLSelectElement>): void {
    const { name, value } = event.target;
    if (!value && !errors[name]) return;
    const next = validate();
    setErrors({ ...errors, [name]: next[name] ?? '' });
    if (name === 'amount' && !next.amount)
      setDraft({
        ...draft,
        amount: new Intl.NumberFormat('vi-VN').format(parseMoney(value)),
      });
  }
  /** Submit a draft exactly once and retain it after failures. @param event Native form submission. @returns Completion after storage confirmation. */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pendingRef.current) return;
    const invalid = validate();
    setErrors(invalid);
    if (Object.keys(invalid).length) {
      focusError(event.currentTarget, invalid);
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setFailure('');
    try {
      const next = await expense({
        operationId,
        expectedRevision: revision,
        amount: parseMoney(draft.amount),
        sourceId: draft.sourceId,
        purposeId: draft.purposeId,
        date: draft.date,
        note: draft.note.trim(),
      });
      onSuccess(
        `Đã ghi khoản chi · Số dư mới ${formatMoney(getSourceBalance(next, draft.sourceId))}`,
      );
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }
  /** Keep an in-flight command open until it completes. @returns No value. */
  function cancel(): void {
    if (!pendingRef.current) onClose();
  }
  return (
    <Modal title="Ghi chi" onClose={cancel}>
      <form noValidate onSubmit={submit}>
        <div className="transaction-tabs">
          <Unavailable>Thu</Unavailable>
          <span className="active">Chi</span>
        </div>
        <div className="form-grid">
          <Field label="Số tiền" id="amount" error={errors.amount}>
            <div className="money-input">
              <input
                id="amount"
                name="amount"
                value={draft.amount}
                onChange={change}
                onBlur={blur}
                placeholder="0"
                inputMode="numeric"
                aria-invalid={!!errors.amount}
                aria-describedby={errors.amount ? 'amount-error' : undefined}
              />
              <span>₫</span>
            </div>
          </Field>
          <Field label="Ví nguồn" id="sourceId" error={errors.sourceId}>
            <select
              id="sourceId"
              name="sourceId"
              value={draft.sourceId}
              onChange={change}
              onBlur={blur}
              aria-invalid={!!errors.sourceId}
              aria-describedby={errors.sourceId ? 'sourceId-error' : undefined}
            >
              {state.sources.map(
                /** Render source option. @param source Fixture source. @returns Option. */ (
                  source,
                ) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field label="Ngày giao dịch" id="date" error={errors.date}>
            <input
              id="date"
              name="date"
              type="date"
              value={draft.date}
              onChange={change}
              onBlur={blur}
              min={state.period.start}
              max={state.demoNow.slice(0, 10)}
              aria-invalid={!!errors.date}
              aria-describedby={errors.date ? 'date-error' : undefined}
            />
          </Field>
          <Field label="Mục đích" id="purposeId" error={errors.purposeId}>
            <select
              id="purposeId"
              name="purposeId"
              value={draft.purposeId}
              onChange={change}
              onBlur={blur}
              aria-invalid={!!errors.purposeId}
              aria-describedby={
                errors.purposeId ? 'purposeId-error' : undefined
              }
            >
              <option value="">Chọn mục đích</option>
              {state.purposes
                .filter(
                  /** Select expense purposes. @param purpose Fixture purpose. @returns Whether available. */ (
                    purpose,
                  ) => purpose.kind === 'expense' && purpose.active,
                )
                .map(
                  /** Render purpose option. @param purpose Fixture purpose. @returns Option. */ (
                    purpose,
                  ) => (
                    <option key={purpose.id} value={purpose.id}>
                      {purpose.name}
                    </option>
                  ),
                )}
            </select>
          </Field>
          <Field
            label="Ghi chú (tùy chọn)"
            id="note"
            error={errors.note}
            className="full"
          >
            <input
              id="note"
              name="note"
              value={draft.note}
              onChange={change}
              onBlur={blur}
              placeholder="Bạn đã chi cho việc gì?"
              maxLength={201}
              aria-invalid={!!errors.note}
              aria-describedby={errors.note ? 'note-error' : undefined}
            />
          </Field>
        </div>
        <div className="expense-preview" aria-live="polite">
          <div>
            <span>Số dư hiện tại</span>
            <strong>{formatMoney(balance)}</strong>
          </div>
          <div>
            <span>Số dư dự kiến sau chi</span>
            <strong className={amount > balance ? 'negative' : ''}>
              {formatMoney(balance - amount)}
            </strong>
          </div>
          {budget && amount > budget.remaining && (
            <p className="warning">
              Khoản chi vượt phần ngân sách còn lại{' '}
              {formatMoney(Math.max(budget.spent + amount - budget.limit, 0))}.
              Bạn vẫn có thể lưu nếu ví nguồn đủ tiền.
            </p>
          )}
        </div>
        {failure && (
          <p role="alert" className="error-banner">
            {failure}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="secondary"
            onClick={cancel}
            disabled={pending}
          >
            Hủy
          </button>
          <button type="submit" className="primary" disabled={pending}>
            {pending ? 'Đang lưu…' : 'Lưu khoản chi'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
