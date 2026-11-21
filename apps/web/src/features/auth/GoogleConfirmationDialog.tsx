/** Purpose: Confirm an explicitly simulated Google sign-in before creating a local session. */
import { useState } from 'react';
import type { JSX } from 'react';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
interface GoogleConfirmationDialogProps {
  pending: boolean;
  onChoose: (
    email: string,
    outcome: 'confirm' | 'cancel' | 'fail',
  ) => Promise<void>;
  onClose: () => void;
}
/** Render the bounded Google mock identity chooser. @param props Integration result and cancellation handlers. @returns Confirmation dialog. */
export function GoogleConfirmationDialog({
  pending,
  onChoose,
  onClose,
}: GoogleConfirmationDialogProps): JSX.Element {
  const [email, setEmail] = useState('newgoogle@example.com');
  return (
    <Modal title="Tiếp tục với Google" onClose={onClose}>
      <p>
        Đăng nhập Google mô phỏng. Chọn email để xác nhận tài khoản trong trình
        duyệt này.
      </p>
      <Field id="google-email" label="Tài khoản Google">
        <input
          id="google-email"
          type="email"
          value={email}
          onChange={
            /** Store selected address. @param event Input change. @returns No value. */ (
              event,
            ) => setEmail(event.target.value)
          }
        />
      </Field>
      <div className="dialog-actions">
        <button
          className="secondary"
          disabled={pending}
          onClick={
            /** Cancel the simulated provider. @returns Completion. */ async () => {
              await onChoose(email, 'cancel');
              onClose();
            }
          }
        >
          Hủy
        </button>
        <button
          className="secondary"
          disabled={pending}
          onClick={
            /** Return the provider failure fixture. @returns Completion. */ async () => {
              await onChoose(email, 'fail');
              onClose();
            }
          }
        >
          Mô phỏng lỗi kết nối
        </button>
        <button
          className="primary"
          disabled={pending || !email.trim()}
          onClick={
            /** Confirm selected identity. @returns Completion. */ async () => {
              await onChoose(email, 'confirm');
            }
          }
        >
          Xác nhận Google
        </button>
      </div>
    </Modal>
  );
}
