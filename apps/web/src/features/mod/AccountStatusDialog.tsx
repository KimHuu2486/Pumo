/** Purpose: Review a moderator decision, require a reason and confirm its atomic account mutation. */
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import type { ModDirectoryEntry } from '../../app/models/index';
import type { AccountDispatch } from '../../app/domain/phase2-accounts';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
interface AccountStatusDialogProps {
  user: ModDirectoryEntry;
  decision: 'lock' | 'unlock' | 'dismiss';
  alertId?: string;
  dispatch: AccountDispatch;
  onClose: () => void;
}
/** Render a reason and preview before changing an account or resolving an alert. @param props User metadata, decision and dispatcher. @returns Confirmation dialog. */
export function AccountStatusDialog({
  user,
  decision,
  alertId,
  dispatch,
  onClose,
}: AccountStatusDialogProps): JSX.Element {
  const [reason, setReason] = useState('');
  const [review, setReview] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const label =
    decision === 'lock'
      ? 'Khóa tài khoản'
      : decision === 'unlock'
        ? 'Mở khóa tài khoản'
        : 'Bỏ qua cảnh báo';
  /** Apply the reviewed decision through the identity repository. @returns Completion. */
  async function confirm(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      const result = await dispatch(
        alertId
          ? {
              type: 'account.resolveAlert',
              alertId,
              decision: decision === 'lock' ? 'lock' : 'dismiss',
              reason,
            }
          : {
              type: 'account.setStatus',
              targetId: user.id,
              status: decision === 'lock' ? 'locked' : 'active',
              reason,
            },
      );
      if (result.error) setError(result.error);
      else onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Không thể lưu. Trạng thái chưa thay đổi.',
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <Modal
      title={label}
      onClose={
        /** Keep pending mutation contained. @returns No value. */ () => {
          if (!pending) onClose();
        }
      }
    >
      <p>
        <strong>{user.name}</strong>
        <br />
        {user.email}
      </p>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      {review ? (
        <>
          <p>Lý do: {reason.trim()}</p>
          <p>
            {decision === 'lock'
              ? 'Mọi phiên cục bộ của tài khoản sẽ bị thu hồi. Tài khoản không thể đăng nhập cho đến khi được mở khóa.'
              : decision === 'unlock'
                ? 'Tài khoản có thể đăng nhập lại. Các phiên đã thu hồi không được khôi phục.'
                : 'Cảnh báo được đánh dấu đã xử lý. Trạng thái tài khoản giữ nguyên.'}
          </p>
          <div className="dialog-actions">
            <button
              className="secondary"
              disabled={pending}
              onClick={
                /** Return to the reason draft. @returns No value. */ () =>
                  setReview(false)
              }
            >
              Quay lại
            </button>
            <button className="primary" disabled={pending} onClick={confirm}>
              {pending ? 'Đang lưu…' : `Xác nhận ${label.toLowerCase()}`}
            </button>
          </div>
        </>
      ) : (
        <>
          <Field id="mod-reason" label="Lý do">
            <textarea
              id="mod-reason"
              required
              maxLength={200}
              value={reason}
              onChange={
                /** Save the reason draft. @param event Input change. @returns No value. */ (
                  event,
                ) => setReason(event.target.value)
              }
            />
          </Field>
          <div className="dialog-actions">
            <button className="secondary" onClick={onClose}>
              Hủy
            </button>
            <button
              className="primary"
              disabled={!reason.trim()}
              onClick={
                /** Review before committing. @returns No value. */ () =>
                  setReview(true)
              }
            >
              Xem lại
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
