/** Purpose: Render the internal transfer form between active manual source wallets. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode, businessTime } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { parseMoney } from '../../app/domain/money';
import { Field } from '../../components/FormField';
import { SourceOptions, TransactionFormFooter } from './TransactionFormCore';
import {
  failureMessage,
  getAvailableManualSources,
  getOtherSourceId,
} from './wallet-helpers';
import type { WorkflowProps } from './wallet-types';

/** Renders the transfer form component. @param props Ledger state and form persistence callbacks. @returns Rendered interface. */
export function TransferForm({
  ledger,
  onSave,
  onClose,
}: WorkflowProps): JSX.Element {
  const eligible = getAvailableManualSources(ledger);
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

  /** Update a transfer draft field and rotate operation identity. @param event Change event. @returns No value. */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    const { name, value } = event.target;
    const next = { ...draft, [name]: value };
    if (name === 'from' && value === draft.to) {
      next.to = getOtherSourceId(eligible, value);
    }
    operationIdRef.current = crypto.randomUUID();
    setDraft(next);
    setError('');
  }

  /** Validate and preview the transfer command. @param event Form submit event. @returns Promise settling on completion. */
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

  return (
    <form className="phase2-form" onSubmit={submit} noValidate>
      {eligible.length < 2 && (
        <p role="alert" className="warning">
          Cần ít nhất hai ví thủ công đang sử dụng để chuyển nội bộ.
        </p>
      )}
      <Field label="Số tiền chuyển" id="transfer-amount">
        <div className="money-input money-input--hero">
          <input
            id="transfer-amount"
            name="amount"
            autoFocus
            inputMode="numeric"
            value={draft.amount}
            onChange={change}
            placeholder="0"
          />
          <span>₫</span>
        </div>
      </Field>
      <div className="phase2-fields">
        <Field label="Ví chuyển" id="transfer-from">
          <select
            id="transfer-from"
            name="from"
            value={draft.from}
            onChange={change}
          >
            <SourceOptions state={ledger} sources={eligible} showBalance />
          </select>
        </Field>
        <Field label="Ví nhận" id="transfer-to">
          <select id="transfer-to" name="to" value={draft.to} onChange={change}>
            <SourceOptions
              state={ledger}
              sources={eligible}
              showBalance
              excludeId={draft.from}
            />
          </select>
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
          placeholder="Ví dụ: Rút tiền mặt, nạp ví điện tử…"
        />
      </Field>
      <p className="caption">
        Hai phía ghi nhận cùng số tiền; tổng tài sản được bảo toàn và không tính
        vào thu chi.
      </p>
      <TransactionFormFooter
        error={error}
        submitDisabled={eligible.length < 2}
        submitLabel="Xem trước chuyển tiền"
        onCancel={onClose}
      />
    </form>
  );
}
