/** Purpose: Render the create/edit modal form for source and purpose wallets. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatMoney, parseMoney } from '../../app/domain/money';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import { getLedgerSummary } from '../../app/domain/phase2-selectors';
import type { LedgerSource } from '../../app/models/index';
import { Field } from '../../components/FormField';
import { failureMessage } from './wallet-helpers';
import type { Wallet, WorkflowProps } from './wallet-types';

/** Renders the wallet form component.
 * @returns Rendered interface.
 */
export function WalletForm({
  ledger,
  wallet,
  kind,
  onSave,
  onClose,
}: WorkflowProps & {
  wallet?: Wallet;
  kind: 'source' | 'purpose';
}): JSX.Element {
  const [draft, setDraft] = useState({
    name: wallet?.name ?? '',
    balance: '0',
    sourceType: wallet && 'sourceType' in wallet ? wallet.sourceType : 'cash',
    purposeType:
      wallet && 'mode' in wallet ? 'expense' : (wallet?.kind ?? 'expense'),
  });
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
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

  let opening = 0;
  try {
    opening = draft.balance === '0' ? 0 : parseMoney(draft.balance);
  } catch {
    /* Submit reports invalid input. */
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setError('');
    try {
      const operationId = operationIdRef.current;
      let command: FinanceCommand;
      if (kind === 'source')
        command = wallet
          ? {
              type: 'updateSource',
              operationId,
              sourceId: wallet.id,
              name: draft.name,
              ...('mode' in wallet && wallet.mode === 'linked'
                ? {}
                : {
                    sourceType: draft.sourceType as LedgerSource['sourceType'],
                  }),
            }
          : {
              type: 'createSource',
              operationId,
              id: crypto.randomUUID(),
              name: draft.name,
              openingBalance:
                draft.balance === '0' ? 0 : parseMoney(draft.balance),
              sourceType: draft.sourceType as LedgerSource['sourceType'],
            };
      else
        command = wallet
          ? {
              type: 'updatePurpose',
              operationId,
              purposeId: wallet.id,
              name: draft.name,
              kind: draft.purposeType as 'income' | 'expense',
            }
          : {
              type: 'createPurpose',
              operationId,
              id: crypto.randomUUID(),
              name: draft.name,
              kind: draft.purposeType as 'income' | 'expense',
            };
      if (apiMode) {
        if (!draft.name.trim()) {
          throw new Error('Vui lòng nhập tên ví.');
        }
      } else {
        applyFinance(ledger, command);
      }
      setPending(true);
      await onSave(command);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="phase2-form" onSubmit={submit} noValidate>
      <Field label="Tên ví" id="wallet-name">
        <input
          id="wallet-name"
          name="name"
          autoFocus
          value={draft.name}
          maxLength={apiMode ? 100 : 80}
          onChange={change}
          placeholder={
            kind === 'source'
              ? 'Ví dụ: Tiền mặt cá nhân, Vietcombank…'
              : 'Ví dụ: Ăn uống, Di chuyển, Giải trí…'
          }
        />
      </Field>
      {kind === 'source' ? (
        <>
          {!wallet ? (
            <div className="phase2-fields">
              <Field label="Loại ví nguồn" id="wallet-type">
                <select
                  id="wallet-type"
                  name="sourceType"
                  value={draft.sourceType}
                  onChange={change}
                >
                  <option value="cash">Tiền mặt</option>
                  <option value="bank">Ngân hàng</option>
                  <option value="ewallet">Ví điện tử</option>
                </select>
              </Field>
              <Field label="Số dư ban đầu" id="wallet-opening">
                <div className="money-input">
                  <input
                    id="wallet-opening"
                    name="balance"
                    inputMode="numeric"
                    value={draft.balance}
                    onChange={change}
                  />
                  <span>₫</span>
                </div>
              </Field>
            </div>
          ) : (
            <Field label="Loại ví nguồn" id="wallet-type">
              <select
                id="wallet-type"
                name="sourceType"
                value={draft.sourceType}
                disabled={Boolean(
                  wallet && 'mode' in wallet && wallet.mode === 'linked',
                )}
                onChange={change}
              >
                <option value="cash">Tiền mặt</option>
                <option value="bank">Ngân hàng</option>
                <option value="ewallet">Ví điện tử</option>
              </select>
            </Field>
          )}
          <p
            className={
              wallet ? 'caption' : 'expense-preview expense-preview--inline'
            }
          >
            {wallet
              ? 'Số dư không sửa trực tiếp.'
              : `Tài sản sau lưu: ${formatMoney(getLedgerSummary(ledger).assets + opening)}. Số dư ban đầu không tính là thu nhập.`}
          </p>
        </>
      ) : (
        <>
          {!apiMode && (
            <Field label="Loại mục đích" id="wallet-purpose-kind">
              <select
                id="wallet-purpose-kind"
                name="purposeType"
                value={draft.purposeType}
                onChange={change}
              >
                <option value="expense">Chi tiêu</option>
                <option value="income">Thu nhập</option>
              </select>
            </Field>
          )}
          {wallet && (
            <p className="caption">
              Chỉ đổi loại được khi chưa có giao dịch hoặc phân bổ.
            </p>
          )}
        </>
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
          {pending ? 'Đang lưu…' : 'Lưu ví'}
        </button>
      </div>
    </form>
  );
}
