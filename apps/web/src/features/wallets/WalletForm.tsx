/** Purpose: Render the create/edit form for source and purpose wallets with lightweight O(1) validation. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatMoney, parseMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import { getLedgerSummary } from '../../app/domain/phase2-selectors';
import type { LedgerSource } from '../../app/models/index';
import { Field } from '../../components/FormField';
import {
  failureMessage,
  type Wallet,
  type WorkflowProps,
} from './wallet-helpers';
import { previewWalletCommand } from './wallet-preview';

interface WalletFormProps extends WorkflowProps {
  wallet?: Wallet;
  kind: 'source' | 'purpose';
}

/** Renders the modal form to create or edit a source or purpose wallet.
 * @param props Ledger snapshot, optional existing wallet, wallet kind and save/close handlers.
 * @returns Wallet form JSX element.
 */
export function WalletForm({
  ledger,
  wallet,
  kind,
  onSave,
  onClose,
}: WalletFormProps): JSX.Element {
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

  /** Updates one draft field and rotates the operation ID.
   * @param event Input or select change event.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    operationIdRef.current = crypto.randomUUID();
    const fieldName = event.target.name;
    const fieldValue = event.target.value;
    setDraft(
      /** Patches the changed draft field. @param prev Previous draft. @returns Updated draft. */ (
        prev,
      ) => ({ ...prev, [fieldName]: fieldValue }),
    );
    setError('');
  }

  let opening = 0;
  try {
    opening = draft.balance === '0' ? 0 : parseMoney(draft.balance);
  } catch {
    /* Submit reports invalid input. */
  }

  /** Validates and dispatches the create/update wallet command.
   * @param event Form submission event.
   * @returns Promise settling after submission finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setError('');
    try {
      const operationId = operationIdRef.current;
      let command: FinanceCommand;
      if (kind === 'source') {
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
      } else {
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
      }
      if (apiMode) {
        if (!draft.name.trim()) {
          throw new Error('Vui lòng nhập tên ví.');
        }
      } else {
        const check = previewWalletCommand(ledger, command);
        if (check.error) {
          throw new Error(check.error);
        }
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
          maxLength={80}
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
          {!wallet && (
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
          )}
          <p className="expense-preview">
            {wallet
              ? 'Số dư không sửa trực tiếp. Ghi thu/chi hoặc chuyển tiền để phản ánh biến động thực tế.'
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
          <p className="expense-preview">
            {wallet
              ? 'Chỉ đổi loại nếu chưa có giao dịch hoặc phân bổ. Sửa tên không làm thay đổi số tiền.'
              : 'Tạo mục đích mới ở trạng thái đang sử dụng. Bạn có thể cấp ngân sách ngay tại mục Kế hoạch.'}
          </p>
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
