/** Purpose: Render the edit/delete form for persisted manual transactions. */
import { TargetOptions } from '../../components/TargetOptions';
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatDate, getScenarioDate } from '../../app/domain/dates';
import {
  formatAmountNumber,
  formatMoney,
  parseMoney,
} from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { LedgerTransaction } from '../../app/models/index';
import { Field } from '../../components/FormField';
import { SourceOptions, TransactionFormFooter } from './TransactionFormCore';
import { failureMessage, getAvailableManualSources } from './wallet-helpers';
import type { WorkflowProps } from './wallet-types';

/** Renders the edit transaction form component for mutable manual transactions. @param props Ledger state, target transaction and persistence callbacks. @returns Rendered interface. */
export function EditTransactionForm({
  ledger,
  transaction,
  pending = false,
  onSave,
  onClose,
}: WorkflowProps & { transaction: LedgerTransaction }): JSX.Element {
  const [draft, setDraft] = useState({
    kind: transaction.type,
    sourceId: transaction.sourceId,
    amount: formatAmountNumber(transaction.amount),
    target: transaction.goalId
      ? `goal:${transaction.goalId}`
      : transaction.purposeId
        ? `purpose:${transaction.purposeId}`
        : '',
    date: transaction.occurredAt.slice(0, 10),
    time: transaction.occurredAt.slice(11, 16),
    note: transaction.note,
  });
  const [error, setError] = useState('');

  /** Update an edited field and reset target when kind changes. @param event Change event. @returns No value. */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    setDraft({
      ...draft,
      [event.target.name]: event.target.value,
      ...(event.target.name === 'kind' ? { target: '' } : {}),
    });
    setError('');
  }

  /** Validate and save the edited transaction. @param event Form submit event. @returns Promise settling on completion. */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      const timeMatch = /^(\d{1,2}):([0-5]\d)$/.exec(draft.time.trim());
      const hour = timeMatch ? Number(timeMatch[1]) : -1;
      if (!timeMatch || hour < 0 || hour > 23)
        throw new Error('Nhập giờ theo định dạng 24 giờ, ví dụ 15:30.');
      const normalizedTime = `${String(hour).padStart(2, '0')}:${timeMatch[2]}`;
      const command: Extract<FinanceCommand, { type: 'updateTransaction' }> = {
        type: 'updateTransaction',
        transactionId: transaction.id,
        amount: parseMoney(draft.amount),
        date: draft.date,
        time: normalizedTime,
        note: draft.note,
        operationId: crypto.randomUUID(),
      };
      if (!transaction.internal) {
        command.sourceId = draft.sourceId;
        command.transactionType = draft.kind;
        const [kind, id] = draft.target.split(':');
        command.purposeId = kind === 'purpose' ? id : '';
        command.goalId = kind === 'goal' ? id : '';
      }
      await onSave(command);
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  const manualSources = getAvailableManualSources(ledger);
  const matchingPurposes = ledger.purposes.filter(
    /** Keep active or currently assigned purposes of the chosen kind. @param purpose Purpose wallet. @returns Eligibility flag. */ (
      purpose,
    ) =>
      purpose.kind === draft.kind &&
      ((purpose.active && purpose.status === 'active') ||
        purpose.id === transaction.purposeId),
  );

  return (
    <form inert={pending} className="phase2-form" onSubmit={submit} noValidate>
      {transaction.internal && (
        <p className="caption">
          Khoản chuyển nội bộ: số tiền, ngày giờ và ghi chú được cập nhật đồng
          thời cho cả hai phía.
        </p>
      )}
      <div className="phase2-fields">
        <Field label="Số tiền" id="edit-amount" className="full">
          <div className="money-input money-input--hero">
            <input
              id="edit-amount"
              name="amount"
              inputMode="numeric"
              value={draft.amount}
              onBlur={
                /** Group only valid whole amounts. @returns Nothing. */ () => {
                  try {
                    setDraft({
                      ...draft,
                      amount: formatAmountNumber(parseMoney(draft.amount)),
                    });
                  } catch {
                    /* Keep invalid input for validation. */
                  }
                }
              }
              onChange={change}
            />
            <span>₫</span>
          </div>
        </Field>
        {!transaction.internal && (
          <>
            <Field label="Loại giao dịch" id="edit-kind">
              <select
                id="edit-kind"
                name="kind"
                value={draft.kind}
                disabled={apiMode}
                onChange={change}
              >
                <option value="expense">Chi tiêu</option>
                <option value="income">Thu nhập</option>
              </select>
            </Field>
            <Field label="Ví nguồn" id="edit-source">
              <select
                id="edit-source"
                name="sourceId"
                value={manualSources.length > 0 ? draft.sourceId : ''}
                onChange={change}
              >
                <SourceOptions
                  state={ledger}
                  sources={manualSources}
                  showBalance={false}
                />
              </select>
            </Field>
          </>
        )}
        {!transaction.internal && (!apiMode || draft.kind === 'expense') && (
          <Field
            label="Mục đích hoặc mục tiêu (tùy chọn)"
            id="edit-target"
            className="full"
          >
            <select
              id="edit-target"
              className="transaction-target"
              name="target"
              value={draft.target}
              disabled={apiMode && Boolean(transaction.goalId)}
              onChange={change}
            >
              <option value="">Không chọn mục đích</option>
              <TargetOptions
                amountLabel={
                  /** Show funds for eligible goals. @param id Choice identifier. @param goal Whether this is a goal. @returns Held amount label. */
                  (id, goal) => {
                    if (!goal) return undefined;
                    const item = ledger.goals.find(
                      /** Match the current option. @param g Candidate. @returns Match. */ (
                        g,
                      ) => g.id === id,
                    );
                    return item
                      ? 'Đang dành ' + formatMoney(item.held)
                      : undefined;
                  }
                }
                purposes={
                  !apiMode || !transaction.goalId ? matchingPurposes : []
                }
                goals={
                  draft.kind === 'expense' &&
                  (!apiMode || Boolean(transaction.goalId))
                    ? ledger.goals.filter(
                        /** Keep active or currently assigned goals. @param goal Savings goal. @returns Eligibility flag. */ (
                          goal,
                        ) =>
                          goal.status === 'active' ||
                          goal.id === transaction.goalId,
                      )
                    : []
                }
              />
            </select>
          </Field>
        )}
        <Field label="Ngày giao dịch" id="edit-date">
          <span className="history-date">
            <input
              id="edit-date"
              name="date"
              type="date"
              max={getScenarioDate()}
              value={draft.date}
              onChange={change}
            />
            <span aria-hidden="true">
              {formatDate(draft.date) || 'dd/mm/yyyy'}
            </span>
          </span>
        </Field>
        <Field label="Giờ giao dịch" id="edit-time">
          <input
            id="edit-time"
            name="time"
            type="text"
            inputMode="numeric"
            placeholder="HH:mm"
            maxLength={5}
            value={draft.time}
            onChange={change}
          />
        </Field>
      </div>
      <Field label="Ghi chú" id="edit-note">
        <input
          id="edit-note"
          name="note"
          value={draft.note}
          maxLength={apiMode ? 500 : 200}
          onChange={change}
        />
      </Field>
      <TransactionFormFooter
        error={error}
        pending={pending}
        submitLabel="Lưu thay đổi"
        onCancel={onClose}
      />
    </form>
  );
}
