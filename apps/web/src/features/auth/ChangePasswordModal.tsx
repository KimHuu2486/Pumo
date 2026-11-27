/** Purpose: Render the password replacement modal dialog with confirmation matching and session revocation notice. */
import { useState, type FormEvent, type JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import type {
  AccountCommand,
  AccountResult,
} from '../../app/domain/phase2-accounts';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';

interface ChangePasswordModalProps {
  pending: boolean;
  error: string;
  onError: (message: string) => void;
  onClose: () => void;
  onRunCommand: (command: AccountCommand) => Promise<AccountResult | null>;
  onSignedOut?: () => void;
}

/** Renders the modal form to validate and submit a password change.
 * @param props Pending state, error feedback and lifecycle handlers.
 * @returns Change password modal element.
 */
export function ChangePasswordModal({
  pending,
  error,
  onError,
  onClose,
  onRunCommand,
  onSignedOut,
}: ChangePasswordModalProps): JSX.Element {
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');

  /** Closes the modal and clears sensitive input fields when idle.
   * @returns No value.
   */
  function handleClose(): void {
    if (pending) return;
    setCurrentPassword('');
    setPassword('');
    setConfirmation('');
    onClose();
  }

  /** Validates password confirmation and dispatches the password change command.
   * @param event Form submission event.
   * @returns Promise settling after completion.
   */
  async function savePassword(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (password !== confirmation) {
      onError('Mật khẩu xác nhận không khớp.');
      return;
    }
    const result = await onRunCommand({
      type: 'account.changePassword',
      currentPassword,
      password,
    });
    if (result && !result.error) {
      setCurrentPassword('');
      setPassword('');
      setConfirmation('');
      onClose();
      onSignedOut?.();
    }
  }

  return (
    <Modal title="Đổi mật khẩu" onClose={handleClose}>
      <form className="phase2-form" onSubmit={savePassword}>
        {error && (
          <p role="alert" className="error-banner">
            {error}
          </p>
        )}
        <Field id="current-password" label="Mật khẩu hiện tại">
          <input
            id="current-password"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={
              /** Updates current password input. @param event Input change event. @returns No value. */ (
                event,
              ) => setCurrentPassword(event.target.value)
            }
          />
        </Field>
        <Field id="new-password" label="Mật khẩu mới">
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={
              /** Updates replacement password input. @param event Input change event. @returns No value. */ (
                event,
              ) => setPassword(event.target.value)
            }
          />
        </Field>
        <p>
          Ít nhất 8 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.{' '}
          {apiMode
            ? 'Sau khi lưu, mọi thiết bị sẽ bị đăng xuất.'
            : 'Sau khi lưu, mọi phiên cục bộ sẽ bị thu hồi.'}
        </p>
        <Field id="confirm-password" label="Nhập lại mật khẩu mới">
          <input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            required
            value={confirmation}
            onChange={
              /** Updates confirmation input. @param event Input change event. @returns No value. */ (
                event,
              ) => setConfirmation(event.target.value)
            }
          />
        </Field>
        <div className="dialog-actions">
          <button className="primary" disabled={pending}>
            Xác nhận đổi mật khẩu
          </button>
        </div>
      </form>
    </Modal>
  );
}
