/** Purpose: Share a real editable transaction draft between manual entry, Pumi and recurring confirmation. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import type { LedgerState } from '../../app/models/index';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  getLedgerSourceBalance,
  getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import { parseMoney, formatMoney } from '../../app/domain/money';
import { getScenarioDate } from '../../app/domain/dates';
import { Field } from '../../components/FormField';
import { apiMode, businessTime } from '../../app/data/api-client';
export type TransactionDraft = Extract<
  FinanceCommand,
  { type: 'recordExpense' | 'recordIncome' }
>;
interface EditorProps {
  ledger: LedgerState;
  initial?: Partial<TransactionDraft>;
  onSave: (command: FinanceCommand) => Promise<void>;
  onClose: () => void;
}
/** Edit one transaction while leaving the ledger untouched until save succeeds. @param props Owner ledger, initial draft and persistence callbacks. @returns Transaction form. */
export function TransactionEditor({
  ledger,
  initial,
  onSave,
  onClose,
}: EditorProps): JSX.Element {
  const available = ledger.sources.filter(manualSource);
  const defaultSource = available.find(lastSource) ?? available[0];
  const [draft, setDraft] = useState({
    kind:
      initial?.type === 'recordIncome'
        ? 'income'
        : initial?.type === 'recordExpense'
          ? 'expense'
          : initial?.origin === 'pumi'
            ? ''
            : 'expense',
    amount: initial?.amount ? initial.amount.toString() : '',
    sourceId: initial?.sourceId ?? defaultSource?.id ?? '',
    target: initial?.goalId
      ? `goal:${initial.goalId}`
      : initial?.purposeId
        ? `purpose:${initial.purposeId}`
        : '',
    date: initial?.date ?? getScenarioDate(),
    time: initial?.time ?? businessTime(),
    note: initial?.note ?? '',
  });
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const operationId = useRef(crypto.randomUUID());
  /** Select an active manual source. @param source Owner source. @returns Eligibility flag. */
  function manualSource(source: LedgerState['sources'][number]): boolean {
    return source.active && source.mode === 'manual';
  }
  /** Prefer the most recently used source. @param source Eligible source. @returns Whether remembered. */
  function lastSource(source: LedgerState['sources'][number]): boolean {
    return source.id === ledger.lastSourceId;
  }
  /** Update a real draft field and assign a new operation identity when content changes. @param event Input event. @returns Nothing. */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    const { name, value } = event.target;
    setDraft({
      ...draft,
      [name]: value,
      ...(name === 'kind' ? { target: '' } : {}),
    });
    operationId.current = crypto.randomUUID();
    setError('');
  }
  /** Validate and submit the editable values once. @param event Form submission. @returns Completion after confirmed persistence. */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setError('');
    try {
      if (draft.kind !== 'expense' && draft.kind !== 'income')
        throw new Error('Vui lòng chọn loại giao dịch Thu hoặc Chi.');
      const amount = parseMoney(draft.amount);
      if (!draft.sourceId || (draft.kind === 'expense' && !draft.target))
        throw new Error('Chọn nguồn tiền và mục đích hoặc mục tiêu.');
      const today = getScenarioDate();
      const latestTime = businessTime();
      if (
        !draft.date ||
        draft.date > today ||
        !draft.time ||
        (draft.date === today && draft.time > latestTime)
      )
        throw new Error('Ngày giờ không được sau thời điểm hiện tại.');
      const [targetType, targetId] = draft.target.split(':');
      const command: TransactionDraft = {
        type: draft.kind === 'expense' ? 'recordExpense' : 'recordIncome',
        operationId: operationId.current,
        amount,
        sourceId: draft.sourceId,
        date: draft.date,
        time: draft.time,
        note: draft.note,
        origin: initial?.origin ?? 'manual',
        ...(targetType === 'goal'
          ? { goalId: targetId }
          : targetType === 'purpose'
            ? { purposeId: targetId }
            : {}),
      };
      setPending(true);
      await onSave(command);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Chưa thể lưu. Dữ liệu được giữ nguyên.',
      );
    } finally {
      setPending(false);
    }
  }
  let balance = 0;
  if (draft.sourceId && ledger.sources.some(selectedSource))
    balance = getLedgerSourceBalance(ledger, draft.sourceId);
  /** Match the selected source for a non-throwing preview. @param source Source. @returns Whether selected. */
  function selectedSource(source: LedgerState['sources'][number]): boolean {
    return source.id === draft.sourceId;
  }
  let amount = 0;
  try {
    amount = draft.amount ? parseMoney(draft.amount) : 0;
  } catch {
    /* Invalid input is explained on save. */
  }
  const selectedGoal =
    draft.kind === 'expense' && draft.target.startsWith('goal:')
      ? ledger.goals.find(
          /** Resolve the goal affected by this editable draft. @param item Owner goal. @returns Match flag. */ (
            item,
          ) => item.id === draft.target.slice(5),
        )
      : undefined;
  const extraGoalSpend = selectedGoal
    ? Math.max(amount - selectedGoal.held, 0)
    : 0;
  const summary = getLedgerSummary(ledger);
  const purposes = ledger.purposes.filter(sameKind);
  /** Select only active purposes of the draft kind. @param purpose Owner purpose. @returns Whether eligible. */
  function sameKind(purpose: LedgerState['purposes'][number]): boolean {
    return purpose.active && purpose.kind === draft.kind;
  }
  return (
    <form onSubmit={submit} className="phase2-form" noValidate>
      <div className="phase2-fields">
        <Field label="Loại giao dịch" id="tx-kind">
          <select id="tx-kind" name="kind" value={draft.kind} onChange={change}>
            {!initial?.type && <option value="">Chọn loại Thu hoặc Chi</option>}
            <option value="expense">Chi</option>
            <option value="income">Thu</option>
          </select>
        </Field>
        <Field label="Số tiền" id="tx-amount">
          <div className="money-input money-input--hero">
            <input
              id="tx-amount"
              name="amount"
              inputMode="numeric"
              value={draft.amount}
              onChange={change}
            />
            <span>₫</span>
          </div>
        </Field>
        <Field label="Ví nguồn" id="tx-source">
          <select
            id="tx-source"
            name="sourceId"
            value={draft.sourceId}
            onChange={change}
          >
            <option value="">Chọn nguồn tiền</option>
            {available.map(sourceOption)}
          </select>
        </Field>
        {draft.kind !== '' && (!apiMode || draft.kind === 'expense') && (
          <Field
            label={
              draft.kind === 'expense'
                ? 'Mục đích hoặc mục tiêu'
                : 'Mục đích thu (tùy chọn)'
            }
            id="tx-target"
          >
            <select
              id="tx-target"
              name="target"
              value={draft.target}
              onChange={change}
            >
              <option value="">Chọn mục đích</option>
              {purposes.map(purposeOption)}
              {draft.kind === 'expense' &&
                ledger.goals.filter(activeGoal).map(goalOption)}
            </select>
          </Field>
        )}
        <Field label="Ngày giao dịch" id="tx-date">
          <input
            id="tx-date"
            name="date"
            type="date"
            max={getScenarioDate()}
            value={draft.date}
            onChange={change}
          />
        </Field>
        <Field label="Giờ giao dịch" id="tx-time">
          <input
            id="tx-time"
            name="time"
            type="time"
            value={draft.time}
            onChange={change}
          />
        </Field>
      </div>
      <Field label="Ghi chú (tùy chọn)" id="tx-note">
        <input
          id="tx-note"
          name="note"
          maxLength={apiMode ? 500 : 200}
          value={draft.note}
          onChange={change}
        />
      </Field>
      <div className="expense-preview transaction-balance-preview">
        <div>
          <span>Số dư hiện tại</span>
          <strong>{formatMoney(balance)}</strong>
        </div>
        <div>
          <span>Số dư dự kiến</span>
          <strong>
            {draft.kind === ''
              ? '—'
              : formatMoney(
                  balance + (draft.kind === 'income' ? amount : -amount),
                )}
          </strong>
        </div>
      </div>
      {selectedGoal && (
        <div className="expense-preview" aria-live="polite">
          <p>
            {selectedGoal.name}: đang dành {formatMoney(selectedGoal.held)} →{' '}
            {formatMoney(Math.max(selectedGoal.held - amount, 0))}; đã dùng{' '}
            {formatMoney(selectedGoal.used)} →{' '}
            {formatMoney(selectedGoal.used + amount)}.
          </p>
          {extraGoalSpend > 0 && (
            <p className="warning">
              Vượt tiền đang dành {formatMoney(extraGoalSpend)}; phần vượt lấy
              từ tiền chưa phân bổ.{' '}
              {extraGoalSpend > summary.unallocated
                ? `Sau ghi sẽ thiếu bảo đảm ${formatMoney(summary.shortfall + extraGoalSpend - summary.unallocated)}; cần kiểm tra lại kế hoạch.`
                : `Chưa phân bổ dự kiến còn ${formatMoney(summary.unallocated - extraGoalSpend)}.`}
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button
          type="button"
          className="secondary"
          disabled={pending}
          onClick={onClose}
        >
          Hủy
        </button>
        <button type="submit" className="primary" disabled={pending}>
          {pending
            ? 'Đang lưu…'
            : initial?.origin === 'pumi'
              ? 'Xác nhận giao dịch'
              : 'Lưu giao dịch'}
        </button>
      </div>
    </form>
  );
  /** Render an eligible source. @param source Source. @returns Option. */
  function sourceOption(source: LedgerState['sources'][number]): JSX.Element {
    return (
      <option key={source.id} value={source.id}>
        {source.name}
      </option>
    );
  }
  /** Render a purpose target. @param purpose Purpose. @returns Option. */
  function purposeOption(
    purpose: LedgerState['purposes'][number],
  ): JSX.Element {
    return (
      <option key={purpose.id} value={`purpose:${purpose.id}`}>
        {purpose.name}
      </option>
    );
  }
  /** Select an open goal. @param goal Goal. @returns Whether eligible. */
  function activeGoal(goal: LedgerState['goals'][number]): boolean {
    return goal.status === 'active';
  }
  /** Render a goal target with its remaining earmarked money. @param goal Goal. @returns Option. */
  function goalOption(goal: LedgerState['goals'][number]): JSX.Element {
    return (
      <option key={goal.id} value={`goal:${goal.id}`}>
        Mục tiêu: {goal.name} ({formatMoney(goal.held)})
      </option>
    );
  }
}
