/** Purpose: Render the edit/delete form for persisted manual transactions. */
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { parseMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { LedgerTransaction } from '../../app/models/index';
import { Field } from '../../components/FormField';
import { failureMessage } from './wallet-helpers';
import type { WorkflowProps } from './wallet-types';

/** Renders the edit transaction form component.
 * @returns Rendered interface.
 */
export function EditTransactionForm({
  ledger,
  transaction,
  onSave,
  onClose,
}: WorkflowProps & { transaction: LedgerTransaction }): JSX.Element {
  const closed = ledger.goals.some(
    /** Checks whether this entry meets the condition.
     * @param goal Savings goal.
     * @returns Whether the entry matches.
     */
    (goal) => goal.id === transaction.goalId && goal.status !== 'active',
  );
  const [draft, setDraft] = useState({
    kind: transaction.type,
    sourceId: transaction.sourceId,
    amount: String(transaction.amount),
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

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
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

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      const command: Extract<FinanceCommand, { type: 'updateTransaction' }> = {
        type: 'updateTransaction',
        transactionId: transaction.id,
        date: draft.date,
        time: draft.time,
        note: draft.note,
        operationId: crypto.randomUUID(),
      };
      if (!closed) command.amount = parseMoney(draft.amount);
      if (!transaction.internal) {
        command.sourceId = draft.sourceId;
        if (!closed) {
          command.transactionType = draft.kind;
          const [kind, id] = draft.target.split(':');
          command.purposeId = kind === 'purpose' ? id : '';
          command.goalId = kind === 'goal' ? id : '';
        }
      }
      await onSave(command);
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  return (
    <form className="phase2-form" onSubmit={submit} noValidate>
      {transaction.internal && (
        <p className="caption">
          Khoản chuyển nội bộ: số tiền, ngày giờ và ghi chú được cập nhật đồng
          thời cho cả hai phía.
        </p>
      )}
      {closed && (
        <p className="caption">
          Mục tiêu đã đóng: giữ nguyên số tiền, loại và đích. Bạn vẫn có thể sửa
          ví nguồn, ngày giờ hoặc ghi chú.
        </p>
      )}
      <div className="phase2-fields">
        {!transaction.internal && (
          <>
            <Field label="Loại giao dịch" id="edit-kind">
              <select
                id="edit-kind"
                name="kind"
                value={draft.kind}
                disabled={closed || apiMode}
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
                value={draft.sourceId}
                onChange={change}
              >
                {ledger.sources
                  .filter(
                    /** Filters entries for this view.
                     * @param source Source wallet.
                     * @returns Whether to keep the entry.
                     */
                    (source) =>
                      source.status === 'active' && source.mode === 'manual',
                  )
                  .map(
                    /** Transforms one element for the caller. @param source Source wallet. @returns Transformed element. */ (
                      source,
                    ) => (
                      <option key={source.id} value={source.id}>
                        {source.name}
                      </option>
                    ),
                  )}
              </select>
            </Field>
          </>
        )}
        <Field label="Số tiền" id="edit-amount">
          <div className="money-input">
            <input
              id="edit-amount"
              name="amount"
              inputMode="numeric"
              value={draft.amount}
              disabled={closed}
              onChange={change}
            />
            <span>₫</span>
          </div>
        </Field>
        {!transaction.internal && (!apiMode || draft.kind === 'expense') && (
          <Field label="Mục đích hoặc mục tiêu" id="edit-target">
            <select
              id="edit-target"
              name="target"
              value={draft.target}
              disabled={closed || (apiMode && Boolean(transaction.goalId))}
              onChange={change}
            >
              <option value="">Không chọn</option>
              {(!apiMode || !transaction.goalId) &&
                ledger.purposes
                  .filter(
                    /** Filters entries for this view.
                     * @param purpose Purpose wallet.
                     * @returns Whether to keep the entry.
                     */
                    (purpose) =>
                      purpose.kind === draft.kind &&
                      ((purpose.active && purpose.status === 'active') ||
                        purpose.id === transaction.purposeId),
                  )
                  .map(
                    /** Transforms one element for the caller. @param purpose Purpose wallet. @returns Transformed element. */ (
                      purpose,
                    ) => (
                      <option key={purpose.id} value={`purpose:${purpose.id}`}>
                        {purpose.name}
                      </option>
                    ),
                  )}
              {draft.kind === 'expense' &&
                (!apiMode || Boolean(transaction.goalId)) &&
                ledger.goals
                  .filter(
                    /** Filters entries for this view.
                     * @param goal Savings goal.
                     * @returns Whether to keep the entry.
                     */
                    (goal) =>
                      goal.status === 'active' ||
                      goal.id === transaction.goalId,
                  )
                  .map(
                    /** Transforms one element for the caller. @param goal Savings goal. @returns Transformed element. */ (
                      goal,
                    ) => (
                      <option key={goal.id} value={`goal:${goal.id}`}>
                        Mục tiêu: {goal.name}
                      </option>
                    ),
                  )}
            </select>
          </Field>
        )}
        <Field label="Ngày giao dịch" id="edit-date">
          <input
            id="edit-date"
            name="date"
            type="date"
            max={getScenarioDate()}
            value={draft.date}
            onChange={change}
          />
        </Field>
        <Field label="Giờ giao dịch" id="edit-time">
          <input
            id="edit-time"
            name="time"
            type="time"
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
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button className="secondary" type="button" onClick={onClose}>
          Hủy
        </button>
        <button className="primary" type="submit">
          Xem trước sửa giao dịch
        </button>
      </div>
    </form>
  );
}
