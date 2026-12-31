/** Purpose: Render the internal transfer form between active manual source wallets. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode, businessTime } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { parseMoney } from '../../app/domain/money';
import { Field } from '../../components/FormField';
import { SourceOptions, TransactionFormFooter } from './TransactionFormCore';
import { failureMessage, getAvailableManualSources } from './wallet-helpers';
import type { WorkflowProps } from './wallet-types';

/** Renders the transfer form component. @param props Ledger state and form persistence callbacks. @returns Rendered interface. */
export function TransferForm({
  ledger,
  destinationId,
  onSave,
  onClose,
}: WorkflowProps & { destinationId?: string }): JSX.Element {
  const eligible = getAvailableManualSources(ledger);
  const destination =
    eligible.find(
      /** Match the requested receiving wallet. @param source Eligible wallet. @returns Whether selected. */
      (source) => source.id === destinationId,
    ) ?? eligible[1];
  const [draft, setDraft] = useState({
    from:
      eligible.find(
        /** Prevent a transfer back to its origin. @param source Eligible wallet. @returns Whether distinct. */
        (source) => source.id !== destination?.id,
      )?.id ?? '',
    to: destination?.id ?? '',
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
    operationIdRef.current = crypto.randomUUID();
    const { name, value } = event.target;
    setDraft(
      /** Computes next transfer draft while auto-swapping duplicate wallets. @param current Previous draft state. @returns Next draft state. */ (
        current,
      ) => {
        if (name === 'from' && value === current.to) {
          const fallbackTo =
            eligible.find(
              /** Pick a different destination wallet. @param item Candidate source wallet. @returns Match flag. */ (
                item,
              ) => item.id !== value,
            )?.id ?? '';
          return {
            ...current,
            from: value,
            to: current.from !== value ? current.from : fallbackTo,
          };
        }
        if (name === 'to' && value === current.from) {
          const fallbackFrom =
            eligible.find(
              /** Pick a different source wallet. @param item Candidate source wallet. @returns Match flag. */ (
                item,
              ) => item.id !== value,
            )?.id ?? '';
          return {
            ...current,
            from: current.to !== value ? current.to : fallbackFrom,
            to: value,
          };
        }
        return { ...current, [name]: value };
      },
    );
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

  const sourceOptions = (
    <SourceOptions state={ledger} sources={eligible} showBalance />
  );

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
            value={eligible.length > 0 ? draft.from : ''}
            onChange={change}
          >
            {sourceOptions}
          </select>
        </Field>
        <Field label="Ví nhận" id="transfer-to">
          <select
            id="transfer-to"
            name="to"
            value={eligible.length > 0 ? draft.to : ''}
            onChange={change}
          >
            <SourceOptions
              state={ledger}
              sources={
                eligible.length >= 2
                  ? eligible.filter(
                      /** Exclude the selected source wallet from destinations. @param item Candidate wallet. @returns Keep flag. */ (
                        item,
                      ) => item.id !== draft.from,
                    )
                  : eligible
              }
              showBalance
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
