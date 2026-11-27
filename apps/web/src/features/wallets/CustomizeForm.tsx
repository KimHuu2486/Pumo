/** Purpose: Render wallet color and icon customization controls with a live wallet card preview. */
import { useState } from 'react';
import type { ChangeEvent, CSSProperties, FormEvent, JSX } from 'react';
import { Icon } from '../../components/Button';
import { Field } from '../../components/FormField';
import {
  failureMessage,
  walletIcon,
  type Wallet,
  type WorkflowProps,
} from './wallet-helpers';

interface CustomizeFormProps extends WorkflowProps {
  wallet: Wallet;
}

/** Renders color and icon pickers for customizing a wallet card appearance.
 * @param props Target wallet and save/close callbacks.
 * @returns Customization form JSX element.
 */
export function CustomizeForm({
  wallet,
  onSave,
  onClose,
}: CustomizeFormProps): JSX.Element {
  const [color, setColor] = useState(wallet.color);
  const [icon, setIcon] = useState(wallet.icon);
  const [error, setError] = useState('');

  /** Updates the draft color or icon selection.
   * @param event Input or select change event.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    if (event.target.name === 'color') setColor(event.target.value);
    else setIcon(event.target.value);
  }

  /** Resets customization back to Pumo default green and wallet icon.
   * @returns No value.
   */
  function reset(): void {
    setColor('#00583b');
    setIcon('wallet');
  }

  /** Submits the customization command for impact preview.
   * @param event Form submission event.
   * @returns Promise settling after preview request finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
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

  return (
    <form className="phase2-form" onSubmit={submit}>
      <div className="phase2-fields">
        <Field label="Màu nhận diện" id="wallet-color">
          <input
            type="color"
            id="wallet-color"
            name="color"
            value={color}
            onChange={change}
          />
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
        <p className="caption">Xem trước thẻ ví</p>
        <article
          aria-label={`Xem trước ví ${wallet.name}`}
          className={`card phase2-wallet wallet-card-clean${'kind' in wallet && !wallet.active ? ' phase2-wallet--paused' : ''}`}
          style={{ '--wallet-color': color } as CSSProperties}
        >
          <div className="wallet-card-identity">
            <span className="wallet-icon-pill" style={{ color }}>
              <Icon name={walletIcon(icon)} />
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
        <button type="button" className="secondary" onClick={reset}>
          Mặc định
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          Hủy
        </button>
        <button type="submit" className="primary">
          Xem trước thay đổi
        </button>
      </div>
    </form>
  );
}
