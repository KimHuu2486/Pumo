/** Purpose: Render the internal transfer form between active manual source wallets. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode, businessTime } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { formatMoney, parseMoney } from '../../app/domain/money';
import { getLedgerSourceBalance } from '../../app/domain/phase2-selectors';
import type { LedgerSource } from '../../app/models/index';
import { Field } from '../../components/FormField';
import { failureMessage } from './wallet-helpers';
import type { WorkflowProps } from './wallet-types';

/** Renders the transfer form component.
 * @returns Rendered interface.
 */
export function TransferForm({
  ledger,
  onSave,
  onClose,
}: WorkflowProps): JSX.Element {
  const eligible = ledger.sources.filter(
    /** Filters entries for this view.
     * @param source Source wallet.
     * @returns Whether to keep the entry.
     */
    (source) => source.status === 'active' && source.mode === 'manual',
  );
  const [draft, setDraft] = useState({
    from: eligible[0]?.id ?? '',
    to: eligible[1]?.id ?? '',
    amount: '',
    date: getScenarioDate(),
    time: businessTime(),
    note: '',
  });
  const [error, setError] = useState('');
  const operationIdRef = useRef<string>(crypto.randomUUID());

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    operationIdRef.current = crypto.randomUUID();
    setDraft({ ...draft, [event.target.name]: event.target.value });
    setError('');
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      await onSave({
        type: 'transferSources',
        fromSourceId: draft.from,
        toSourceId: draft.to,
        amount: parseMoney(draft.amount),
        date: draft.date,
        time: draft.time,
        note: draft.note,
        operationId: operationIdRef.current,
      });
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  /** Handles option for the current view.
   * @param source Source wallet.
   * @returns Rendered interface.
   */
  function option(source: LedgerSource): JSX.Element {
    return (
      <option key={source.id} value={source.id}>
        {source.name} ({formatMoney(getLedgerSourceBalance(ledger, source.id))})
      </option>
    );
  }

  return (
    <form className="phase2-form" onSubmit={submit} noValidate>
      {eligible.length < 2 && (
        <p role="alert" className="warning">
          Cần ít nhất hai ví thủ công đang sử dụng để chuyển nội bộ.
        </p>
      )}
      <div className="phase2-fields">
        <Field label="Ví chuyển" id="transfer-from">
          <select
            id="transfer-from"
            name="from"
            value={draft.from}
            onChange={change}
          >
            {eligible.map(option)}
          </select>
        </Field>
        <Field label="Ví nhận" id="transfer-to">
          <select id="transfer-to" name="to" value={draft.to} onChange={change}>
            {eligible.map(option)}
          </select>
        </Field>
        <Field label="Số tiền chuyển" id="transfer-amount">
          <div className="money-input">
            <input
              id="transfer-amount"
              name="amount"
              inputMode="numeric"
              value={draft.amount}
              onChange={change}
              placeholder="0"
            />
            <span>₫</span>
          </div>
        </Field>
        <Field label="Ngày chuyển" id="transfer-date">
          <input
            id="transfer-date"
            name="date"
            type="date"
            max={getScenarioDate()}
            value={draft.date}
            onChange={change}
          />
        </Field>
        <Field label="Giờ chuyển" id="transfer-time">
          <input
            id="transfer-time"
            name="time"
            type="time"
            value={draft.time}
            onChange={change}
          />
        </Field>
      </div>
      <Field label="Ghi chú" id="transfer-note">
        <input
          id="transfer-note"
          name="note"
          value={draft.note}
          maxLength={apiMode ? 500 : 200}
          onChange={change}
        />
      </Field>
      <p className="expense-preview">
        Hai phía ghi nhận cùng số tiền; tổng tài sản được bảo toàn và không tính
        vào thu chi.
      </p>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={onClose}>
          Hủy
        </button>
        <button
          className="primary"
          type="submit"
          disabled={eligible.length < 2}
        >
          Xem trước chuyển tiền
        </button>
      </div>
    </form>
  );
}
