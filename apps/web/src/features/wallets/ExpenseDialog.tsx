/** Purpose: Render unified quick transaction recording (Expense, Income and Internal Transfer) with live balance preview. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, FormEvent, JSX } from 'react';
import { apiMode, businessTime } from '../../app/data/api-client';
import { formatDate, getScenarioDate } from '../../app/domain/dates';
import { formatMoney, parseMoney } from '../../app/domain/money';
import {
  getBudget,
  getSourceBalance,
} from '../../app/domain/prototype-selectors';
import type {
  FinancialSnapshot as PrototypeState,
  LedgerState,
} from '../../app/models/index';
import { useWorkspace } from '../../app/use-workspace';
import { errorMessage } from '../../app/workspace-context';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { useSlidingIndicator } from '../../hooks/useSlidingIndicator';

type Errors = Record<string, string>;
type EntryKind = 'expense' | 'income' | 'transfer';

interface FormProps {
  state: PrototypeState;
  initialKind?: EntryKind;
  initialGoalId?: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

/** Handles preview amount for the current view.
 * @param value Value supplied by the caller.
 * @returns Computed numeric value.
 */
function previewAmount(value: string): number {
  try {
    return parseMoney(value);
  } catch {
    return 0;
  }
}

/** Handles date error for the current view.
 * @param date Business date in YYYY-MM-DD format.
 * @param state State used by this operation.
 * @param fullLedger Workspace ledger before the display filters.
 * @returns Computed text.
 */
function dateError(
  date: string,
  state: PrototypeState,
  fullLedger: boolean,
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return 'Vui lòng chọn ngày hợp lệ';
  }
  const parsed = new Date(`${date}T12:00:00Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    return 'Ngày không hợp lệ';
  }
  const maxAllowed = getScenarioDate();
  if (!fullLedger && (date < state.period.start || date > state.period.end)) {
    return `Ngày phải thuộc kỳ ${formatDate(state.period.start)}–${formatDate(state.period.end)}`;
  }
  return date > maxAllowed ? 'Ngày không được sau ngày hiện tại' : '';
}

/** Handles focus error for the current view.
 * @param form Values entered in the form.
 * @param errors Errors used by this operation.
 * @returns No value.
 */
function focusError(form: HTMLFormElement, errors: Errors): void {
  const first = Object.keys(errors)[0];
  if (first) {
    form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  }
}

/** Render the fast unified transaction dialog while keeping 4-step default quick expense.
 * @returns Rendered interface.
 */
export function ExpenseDialog({
  state,
  initialKind = 'expense',
  initialGoalId = '',
  onClose,
  onSuccess,
}: FormProps): JSX.Element {
  const { recordQuickExpense, dispatchFinance } = useWorkspace();
  const isLedger = 'goals' in state;
  const ledger = isLedger ? (state as LedgerState) : null;

  const availableSources = state.sources.filter(
    /** Filters entries for this view.
     * @param source Source wallet.
     * @returns Whether to keep the entry.
     */
    (source) =>
      source.active && (!('mode' in source) || source.mode === 'manual'),
  );
  const rememberedSource = availableSources.some(
    /** Checks whether this entry meets the condition.
     * @param source Source wallet.
     * @returns Whether the entry matches.
     */
    (source) => source.id === state.lastSourceId,
  )
    ? state.lastSourceId
    : (availableSources[0]?.id ?? '');
  const secondSource =
    availableSources.find(
      /** Matches the record being looked up. @param source Source wallet. @returns Whether the record matches. */ (
        source,
      ) => source.id !== rememberedSource,
    )?.id ??
    availableSources[0]?.id ??
    '';

  const [kind, setKind] = useState<EntryKind>(
    isLedger ? initialKind : 'expense',
  );
  const [draft, setDraft] = useState({
    amount: '',
    sourceId: rememberedSource,
    toSourceId: secondSource,
    target: initialGoalId ? `goal:${initialGoalId}` : '',
    date: getScenarioDate(),
    time: businessTime(),
    note: '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const [operationId, setOperationId] = useState(
    /** Runs the callback for the current operation. @returns Result of the operation. */ () =>
      crypto.randomUUID(),
  );
  const pendingRef = useRef(false);
  const segRef = useRef<HTMLDivElement>(null);
  const [revision] = useState(state.revision);
  useSlidingIndicator(segRef, '[aria-selected="true"]', kind);

  const amount = previewAmount(draft.amount);
  const selectedSource = state.sources.find(
    /** Matches the record being looked up.
     * @param source Source wallet.
     * @returns Whether the record matches.
     */
    (source) => source.id === draft.sourceId,
  );
  const balance = selectedSource
    ? getSourceBalance(state, selectedSource.id)
    : 0;
  const targetPurposeId = draft.target.startsWith('purpose:')
    ? draft.target.slice(8)
    : !draft.target.startsWith('goal:')
      ? draft.target
      : '';
  const budget =
    kind === 'expense' && targetPurposeId
      ? getBudget(state, targetPurposeId)
      : null;

  /** Handles switch kind for the current view.
   * @param nextKind Next kind used by this operation.
   * @returns No value.
   */
  function switchKind(nextKind: EntryKind): void {
    if (pending) {
      return;
    }
    setKind(nextKind);
    setDraft(
      /** Runs the callback for the current operation. @param prev Prev used by this operation. @returns Result of the operation. */ (
        prev,
      ) => ({ ...prev, target: '' }),
    );
    setErrors({});
    setFailure('');
    setOperationId(crypto.randomUUID());
  }

  /** Handles validate for the current view.
   * @returns Result of type `Errors`.
   */
  function validate(): Errors {
    const result: Errors = {};
    let value = 0;
    try {
      value = parseMoney(draft.amount);
    } catch (error) {
      result.amount = errorMessage(error);
    }

    if (
      !availableSources.some(
        /** Checks whether this entry meets the condition.
         * @param source Source wallet.
         * @returns Whether the entry matches.
         */
        (source) => source.id === draft.sourceId && source.active,
      )
    ) {
      result.sourceId = 'Vui lòng chọn ví nguồn';
    } else if (
      !apiMode &&
      (kind === 'expense' || kind === 'transfer') &&
      value > balance
    ) {
      result.amount = `Số dư có thể dùng là ${formatMoney(balance)}`;
    }

    if (kind === 'transfer') {
      if (!draft.toSourceId) {
        result.toSourceId = 'Vui lòng chọn ví nhận';
      } else if (draft.toSourceId === draft.sourceId) {
        result.toSourceId = 'Ví nhận phải khác ví chuyển';
      }
    } else if (kind === 'expense') {
      const hasPurpose = state.purposes.some(
        /** Checks whether this entry meets the condition.
         * @param purpose Purpose wallet.
         * @returns Whether the entry matches.
         */
        (purpose) =>
          purpose.id === targetPurposeId &&
          purpose.kind === 'expense' &&
          purpose.active,
      );
      const hasGoal =
        ledger &&
        draft.target.startsWith('goal:') &&
        ledger.goals.some(
          /** Checks whether this entry meets the condition.
           * @param goal Savings goal.
           * @returns Whether the entry matches.
           */
          (goal) =>
            goal.id === draft.target.slice(5) && goal.status === 'active',
        );
      if (!hasPurpose && !hasGoal) {
        result.target = 'Vui lòng chọn mục đích chi';
      }
    }

    const invalidDate = dateError(draft.date, state, isLedger);
    if (invalidDate) {
      result.date = invalidDate;
    }
    const maxNoteLen = apiMode && isLedger ? 500 : 200;
    if (draft.note.trim().length > maxNoteLen) {
      result.note = `Ghi chú tối đa ${maxNoteLen} ký tự`;
    }
    return result;
  }

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    const { name, value } = event.target;
    setDraft({ ...draft, [name]: value });
    setErrors({ ...errors, [name]: '' });
    setFailure('');
    setOperationId(crypto.randomUUID());
  }

  /** Handles blur for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function blur(event: FocusEvent<HTMLInputElement | HTMLSelectElement>): void {
    const { name, value } = event.target;
    if (!value && !errors[name]) {
      return;
    }
    const next = validate();
    setErrors({ ...errors, [name]: next[name] ?? '' });
    if (name === 'amount' && !next.amount) {
      setDraft({
        ...draft,
        amount: new Intl.NumberFormat('vi-VN').format(parseMoney(value)),
      });
    }
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pendingRef.current) {
      return;
    }
    const invalid = validate();
    setErrors(invalid);
    if (Object.keys(invalid).length) {
      focusError(event.currentTarget, invalid);
      return;
    }

    pendingRef.current = true;
    setPending(true);
    setFailure('');
    const parsedAmount = parseMoney(draft.amount);

    try {
      if (
        !isLedger ||
        (kind === 'expense' && !draft.target.startsWith('goal:'))
      ) {
        const next = await recordQuickExpense({
          operationId,
          expectedRevision: revision,
          amount: parsedAmount,
          sourceId: draft.sourceId,
          purposeId: targetPurposeId,
          date: draft.date,
          note: draft.note.trim(),
        });
        onSuccess(
          `Đã ghi khoản chi · Số dư mới ${formatMoney(getSourceBalance(next, draft.sourceId))}`,
        );
      } else if (kind === 'transfer') {
        const submitTime =
          draft.date === getScenarioDate() ? businessTime() : '18:00';
        await dispatchFinance({
          type: 'transferSources',
          operationId,
          fromSourceId: draft.sourceId,
          toSourceId: draft.toSourceId,
          amount: parsedAmount,
          date: draft.date,
          time: submitTime,
          note: draft.note.trim(),
        });
        onSuccess(`Đã chuyển ${formatMoney(parsedAmount)} giữa hai ví nguồn`);
      } else if (kind === 'income') {
        const submitTime =
          draft.date === getScenarioDate() ? businessTime() : '18:00';
        await dispatchFinance({
          type: 'recordIncome',
          operationId,
          amount: parsedAmount,
          sourceId: draft.sourceId,
          purposeId: targetPurposeId || undefined,
          date: draft.date,
          time: submitTime,
          note: draft.note.trim(),
          origin: 'manual',
        });
        onSuccess(`Đã ghi khoản thu ${formatMoney(parsedAmount)}`);
      } else {
        const submitTime =
          draft.date === getScenarioDate() ? businessTime() : '18:00';
        await dispatchFinance({
          type: 'recordExpense',
          operationId,
          amount: parsedAmount,
          sourceId: draft.sourceId,
          goalId: draft.target.slice(5),
          date: draft.date,
          time: submitTime,
          note: draft.note.trim(),
          origin: 'manual',
        });
        onSuccess(`Đã ghi khoản chi từ mục tiêu ${formatMoney(parsedAmount)}`);
      }
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  /** Handles cancel for the current view.
   * @returns No value.
   */
  function cancel(): void {
    if (!pendingRef.current) {
      onClose();
    }
  }

  const incomePurposes = state.purposes.filter(
    /** Filters entries for this view.
     * @param purpose Purpose wallet.
     * @returns Whether to keep the entry.
     */
    (purpose) => purpose.kind === 'income' && purpose.active,
  );
  const expensePurposes = state.purposes.filter(
    /** Filters entries for this view.
     * @param purpose Purpose wallet.
     * @returns Whether to keep the entry.
     */
    (purpose) => purpose.kind === 'expense' && purpose.active,
  );
  const activeGoals =
    ledger?.goals.filter(
      /** Filters entries for this view. @param goal Savings goal. @returns Whether to keep the entry. */ (
        goal,
      ) => goal.status === 'active',
    ) ?? [];

  const nextBalance = kind === 'income' ? balance + amount : balance - amount;

  return (
    <Modal title="Ghi giao dịch" onClose={cancel}>
      <form noValidate onSubmit={submit}>
        {isLedger && (
          <div
            ref={segRef}
            className="dialog-segmented"
            role="tablist"
            aria-label="Loại giao dịch"
          >
            <span
              className="dialog-segmented-thumb"
              data-sliding-indicator=""
              aria-hidden="true"
            />
            <button
              type="button"
              role="tab"
              aria-selected={kind === 'expense'}
              className={kind === 'expense' ? 'active' : ''}
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  switchKind('expense')
              }
            >
              Chi
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={kind === 'income'}
              className={kind === 'income' ? 'active' : ''}
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  switchKind('income')
              }
            >
              Thu
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={kind === 'transfer'}
              className={kind === 'transfer' ? 'active' : ''}
              disabled={availableSources.length < 2}
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  switchKind('transfer')
              }
            >
              Chuyển ví
            </button>
          </div>
        )}

        <div className="form-grid">
          <Field
            label="Số tiền"
            id="amount"
            error={errors.amount}
            className="full"
          >
            <div className="money-input money-input--hero">
              <input
                id="amount"
                name="amount"
                autoFocus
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

          <Field
            label={kind === 'transfer' ? 'Ví chuyển' : 'Ví nguồn'}
            id="sourceId"
            error={errors.sourceId}
          >
            <select
              id="sourceId"
              name="sourceId"
              value={draft.sourceId}
              onChange={change}
              onBlur={blur}
              aria-invalid={!!errors.sourceId}
              aria-describedby={errors.sourceId ? 'sourceId-error' : undefined}
            >
              {availableSources.map(
                /** Transforms one element for the caller. @param source Source wallet. @returns Transformed element. */ (
                  source,
                ) => (
                  <option key={source.id} value={source.id}>
                    {source.name} (
                    {formatMoney(getSourceBalance(state, source.id))})
                  </option>
                ),
              )}
            </select>
          </Field>

          {kind === 'transfer' ? (
            <Field label="Ví nhận" id="toSourceId" error={errors.toSourceId}>
              <select
                id="toSourceId"
                name="toSourceId"
                value={draft.toSourceId}
                onChange={change}
                onBlur={blur}
                aria-invalid={!!errors.toSourceId}
                aria-describedby={
                  errors.toSourceId ? 'toSourceId-error' : undefined
                }
              >
                {availableSources.map(
                  /** Transforms one element for the caller. @param source Source wallet. @returns Transformed element. */ (
                    source,
                  ) => (
                    <option key={source.id} value={source.id}>
                      {source.name} (
                      {formatMoney(getSourceBalance(state, source.id))})
                    </option>
                  ),
                )}
              </select>
            </Field>
          ) : kind === 'expense' ? (
            <Field label="Mục đích chi" id="target" error={errors.target}>
              <select
                id="target"
                name="target"
                value={draft.target}
                onChange={change}
                onBlur={blur}
                aria-invalid={!!errors.target}
                aria-describedby={errors.target ? 'target-error' : undefined}
              >
                <option value="">Chọn ví mục đích…</option>
                {expensePurposes.map(
                  /** Transforms one element for the caller. @param purpose Purpose wallet. @returns Transformed element. */ (
                    purpose,
                  ) => (
                    <option key={purpose.id} value={`purpose:${purpose.id}`}>
                      {purpose.name}
                    </option>
                  ),
                )}
                {activeGoals.length > 0 && (
                  <optgroup label="Quỹ mục tiêu">
                    {activeGoals.map(
                      /** Transforms one element for the caller. @param goal Savings goal. @returns Transformed element. */ (
                        goal,
                      ) => (
                        <option key={goal.id} value={`goal:${goal.id}`}>
                          {goal.name} (đang dành {formatMoney(goal.held)})
                        </option>
                      ),
                    )}
                  </optgroup>
                )}
              </select>
            </Field>
          ) : !apiMode && incomePurposes.length > 0 ? (
            <Field label="Nguồn thu (tùy chọn)" id="target">
              <select
                id="target"
                name="target"
                value={draft.target}
                onChange={change}
              >
                <option value="">Không gán mục đích</option>
                {incomePurposes.map(
                  /** Transforms one element for the caller. @param purpose Purpose wallet. @returns Transformed element. */ (
                    purpose,
                  ) => (
                    <option key={purpose.id} value={`purpose:${purpose.id}`}>
                      {purpose.name}
                    </option>
                  ),
                )}
              </select>
            </Field>
          ) : null}

          <Field label="Ngày giao dịch" id="date" error={errors.date}>
            <input
              id="date"
              name="date"
              type="date"
              value={draft.date}
              onChange={change}
              onBlur={blur}
              min={!isLedger ? state.period.start : undefined}
              max={getScenarioDate()}
              aria-invalid={!!errors.date}
              aria-describedby={errors.date ? 'date-error' : undefined}
            />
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
              placeholder={
                kind === 'income'
                  ? 'Ví dụ: Lương tháng 11, thưởng dự án…'
                  : kind === 'transfer'
                    ? 'Ví dụ: Rút tiền mặt từ ngân hàng…'
                    : 'Bạn đã chi cho việc gì?'
              }
              maxLength={apiMode && isLedger ? 500 : 200}
              aria-invalid={!!errors.note}
              aria-describedby={errors.note ? 'note-error' : undefined}
            />
          </Field>
        </div>

        <div className="expense-preview" aria-live="polite">
          <div className="expense-preview-line">
            <span>
              Số dư dự kiến sau khi lưu
              {selectedSource ? ` (${selectedSource.name})` : ''}
            </span>
            <span className="expense-preview-flow">
              <span className="expense-preview-before">
                {formatMoney(balance)}
              </span>
              <span aria-hidden="true">→</span>
              <strong className={nextBalance < 0 ? 'negative' : ''}>
                {formatMoney(nextBalance)}
              </strong>
            </span>
          </div>
          {apiMode &&
            (kind === 'expense' || kind === 'transfer') &&
            amount > balance && (
              <p className="warning">
                Số tiền đang vượt số dư hiển thị ({formatMoney(balance)}). Máy
                chủ sẽ kiểm tra số dư thực tế khi lưu.
              </p>
            )}
          {budget && amount > budget.remaining && (
            <p className="warning">
              Khoản chi vượt ngân sách còn lại{' '}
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
            {pending
              ? 'Đang lưu…'
              : kind === 'income'
                ? 'Lưu khoản thu'
                : kind === 'transfer'
                  ? 'Xác nhận chuyển ví'
                  : 'Lưu khoản chi'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
