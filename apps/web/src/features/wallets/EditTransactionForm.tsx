/** Purpose: Render the edit form for mutable manual transactions and internal transfer pairs. */
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { parseMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { LedgerTransaction } from '../../app/models/index';
import { Field } from '../../components/FormField';
import { failureMessage, type WorkflowProps } from './wallet-helpers';

interface EditTransactionFormProps extends WorkflowProps {
  transaction: LedgerTransaction;
}

/** Renders editable fields for a manual transaction respecting closed-goal and API-mode constraints.
 * @param props Ledger snapshot, target transaction and preview/close handlers.
 * @returns Edit transaction form JSX element.
 */
export function EditTransactionForm({
  ledger,
  transaction,
  onSave,
  onClose,
}: EditTransactionFormProps): JSX.Element {
  const closed = ledger.goals.some(
    /** Checks whether the transaction targets a closed savings goal. @param goal Savings goal. @returns Match flag. */ (
      goal,
    ) => goal.id === transaction.goalId && goal.status !== 'active',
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

  /** Updates one editable field and clears incompatible targets when kind switches.
   * @param event Input or select change event.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    const fieldName = event.target.name;
    const fieldValue = event.target.value;
    setDraft(
      /** Patches the edited field. @param prev Previous draft. @returns Updated draft. */ (
        prev,
      ) => ({
        ...prev,
        [fieldName]: fieldValue,
        ...(fieldName === 'kind' ? { target: '' } : {}),
      }),
    );
    setError('');
  }

  /** Builds and forwards the `updateTransaction` command for impact preview.
   * @param event Form submission event.
   * @returns Promise settling after preview finishes.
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
                    /** Keeps active manual source wallets. @param source Source wallet. @returns Keep flag. */ (
                      source,
                    ) => source.status === 'active' && source.mode === 'manual',
                  )
                  .map(
                    /** Renders one source wallet option. @param source Source wallet. @returns Option element. */ (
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
                    /** Keeps compatible active purposes or the currently assigned purpose. @param purpose Purpose wallet. @returns Keep flag. */ (
                      purpose,
                    ) =>
                      purpose.kind === draft.kind &&
                      ((purpose.active && purpose.status === 'active') ||
                        purpose.id === transaction.purposeId),
                  )
                  .map(
                    /** Renders one purpose option. @param purpose Purpose wallet. @returns Option element. */ (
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
                    /** Keeps active goals or the currently assigned goal. @param goal Savings goal. @returns Keep flag. */ (
                      goal,
                    ) =>
                      goal.status === 'active' ||
                      goal.id === transaction.goalId,
                  )
                  .map(
                    /** Renders one goal option. @param goal Savings goal. @returns Option element. */ (
                      goal,
                    ) => (
                      <option key={goal.id} value={`goal:${goal.id}`}>
                        Mục tiêu · {goal.name}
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
          maxLength={200}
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
