/** Purpose: Render the wallet appearance customization modal form (color and icon). */
import { useState } from 'react';
import type { ChangeEvent, CSSProperties, FormEvent, JSX } from 'react';
import { displayColor } from '../../app/domain/palette';
import { Icon } from '../../components/Button';
import { ColorSwatchRow } from '../../components/ColorSwatchRow';
import { Field } from '../../components/FormField';
import { failureMessage, walletIcon } from './wallet-helpers';
import { walletInitials } from './wallet-initials';
import type { Wallet, WorkflowProps } from './wallet-types';

/** Renders the customize form component.
 * @returns Rendered interface.
 */
export function CustomizeForm({
  wallet,
  pending,
  onSave,
  onClose,
}: Pick<WorkflowProps, 'onSave' | 'onClose'> & {
  wallet: Wallet;
  pending: boolean;
}): JSX.Element {
  const [color, setColor] = useState(wallet.color);
  const [icon, setIcon] = useState(wallet.icon);
  const [error, setError] = useState('');
  const changed =
    color.toLowerCase() !== wallet.color.toLowerCase() || icon !== wallet.icon;

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(event: ChangeEvent<HTMLSelectElement>): void {
    setIcon(event.target.value);
  }

  /** Handles reset for the current view.
   * @returns No value.
   */
  function reset(): void {
    setColor('#00583b');
    setIcon('wallet');
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending || !changed) return;
    setError('');
    try {
      await onSave({
        type: 'customizeWallet',
        walletId: wallet.id,
        color,
        icon,
        operationId: crypto.randomUUID(),
      });
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  const activeTheme =
    typeof document !== 'undefined' &&
    document.documentElement.dataset.theme === 'dark'
      ? 'dark'
      : 'light';
  const shownColor = displayColor(color, activeTheme);
  const previewInitials = walletInitials({ ...wallet, icon });

  return (
    <form className="phase2-form" onSubmit={submit}>
      <div className="phase2-fields" inert={pending}>
        <Field label="Màu nhận diện" id="wallet-color">
          <ColorSwatchRow id="wallet-color" value={color} onSelect={setColor} />
        </Field>
        <Field label="Biểu tượng" id="wallet-icon">
          <select id="wallet-icon" name="icon" value={icon} onChange={change}>
            <option value="wallet">Ví</option>
            <option value="cash">Tiền mặt</option>
            <option value="bank">Ngân hàng</option>
            <option value="ewallet">Ví điện tử</option>
            <option value="food">Ăn uống</option>
            <option value="shopping">Mua sắm</option>
            <option value="home">Nhà ở</option>
            <option value="travel">Đi lại</option>
            <option value="target">Mục tiêu</option>
          </select>
        </Field>
      </div>
      <div className="wallet-customization-preview">
        <div className="wallet-preview-heading">
          <p className="caption">Xem trước thẻ ví</p>
          <button
            type="button"
            className="text-action"
            onClick={reset}
            disabled={pending}
          >
            Mặc định
          </button>
        </div>
        <article
          aria-label={`Xem trước ví ${wallet.name}`}
          className={`card phase2-wallet wallet-card-clean${'kind' in wallet && !wallet.active ? ' phase2-wallet--paused' : ''}`}
          style={{ '--wallet-color': shownColor } as CSSProperties}
        >
          <div className="wallet-card-identity">
            <span className="wallet-icon-pill" style={{ color: shownColor }}>
              {previewInitials ? (
                <span className="wallet-initials" aria-hidden="true">
                  {previewInitials}
                </span>
              ) : (
                <Icon name={walletIcon(icon)} />
              )}
            </span>
            <h2>{wallet.name}</h2>
          </div>
        </article>
      </div>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button
          type="button"
          className="secondary"
          onClick={onClose}
          disabled={pending}
        >
          Hủy
        </button>
        <button
          type="submit"
          className="primary"
          disabled={pending || !changed}
        >
          {pending ? 'Đang lưu…' : 'Lưu giao diện'}
        </button>
      </div>
    </form>
  );
}
