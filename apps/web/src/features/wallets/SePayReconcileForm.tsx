/** Purpose: Render the owner balance confirmation form for a SePay wallet awaiting reconciliation. */
import { useId, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import type { LedgerSource } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { parseInitialLinkBalance } from './wallet-helpers';

export interface SePayReconcileFormProps {
  source: LedgerSource;
  pending: boolean;
  onConfirm: (confirmedBalanceVnd: number) => void;
}

/** Renders the owner balance confirmation form for a SePay wallet awaiting reconciliation (BUG-07, U209 6c).
 * @param props Component props.
 * @param props.source SePay source wallet awaiting reconciliation.
 * @param props.pending Whether another wallet operation is running.
 * @param props.onConfirm Callback receiving the confirmed balance in VND.
 * @returns Rendered interface.
 */
export function SePayReconcileForm({
  source,
  pending,
  onConfirm,
}: SePayReconcileFormProps): JSX.Element {
  const inputId = useId();
  const [raw, setRaw] = useState('');
  const [invalid, setInvalid] = useState(false);

  /** Validates the entered bank balance and confirms it.
   * @param event Form submit event.
   * @returns No value.
   */
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const value = parseInitialLinkBalance(raw);
    if (value === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onConfirm(value);
  }

  return (
    <details className="source-review">
      <summary>
        Đối soát số dư <Icon name="plus" />
      </summary>
      <form
        className="sepay-reconcile-form"
        aria-label={`Xác nhận số dư ${source.name}`}
        onSubmit={submit}
      >
        <p className="caption">
          Nhập số dư trên ứng dụng ngân hàng để tiếp tục đồng bộ.
          {source.balanceConfirmedAt && (
            <>
              {' '}
              Lần xác nhận trước lúc{' '}
              {new Date(source.balanceConfirmedAt).toLocaleString('vi-VN', {
                timeZone: 'Asia/Ho_Chi_Minh',
              })}
              .
            </>
          )}
        </p>
        <div className="field">
          <label htmlFor={inputId}>Số dư thực tế trên ngân hàng</label>
          <div className="money-input">
            <input
              id={inputId}
              placeholder="Nhập số dư"
              inputMode="numeric"
              value={raw}
              aria-invalid={invalid}
              disabled={pending}
              onChange={
                /** Stores the typed balance. @param e Input change event. @returns No value. */ (
                  e,
                ) => {
                  setRaw(e.target.value);
                  setInvalid(false);
                }
              }
            />
            <span>₫</span>
          </div>
        </div>
        {invalid && (
          <p role="alert" className="error-banner">
            Nhập số dư nguyên từ 0 đến 1.000.000.000.000.000 ₫.
          </p>
        )}
        <button
          type="submit"
          className="secondary compact-button"
          disabled={pending || !raw.trim()}
        >
          Xác nhận số dư
        </button>
      </form>
    </details>
  );
}
