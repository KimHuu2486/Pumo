/** Purpose: Preview and save profile information, change passwords and select local logout scope. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import type { LocalAccount } from '../../app/models/index';
import type {
  AccountCommand,
  AccountDispatch,
  AccountResult,
} from '../../app/domain/phase2-accounts';
import { PageHeader, InfoRows, Actions } from '../../components/FeatureUI';
import avatar from '../../assets/avatar.png';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
interface AccountPageProps {
  account: LocalAccount;
  dispatch: AccountDispatch;
  onSignedOut?: () => void;
  onLogout: () => void;
  onRecover?: () => void;
}
/** Render an editable account profile with cancel and save-failure preservation. @param props Current account and identity operations. @returns Profile and session controls. */
export function AccountPage({
  account,
  dispatch,
  onSignedOut,
  onLogout,
  onRecover,
}: AccountPageProps): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({
    name: account.name,
    phone: account.phone ?? '',
    avatar: account.avatar,
  });
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const busy = useRef(false);
  /** Commit a bounded identity command once. @param command Requested operation. @returns Result or null after storage failure. */
  async function run(command: AccountCommand): Promise<AccountResult | null> {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setError('');
    setMessage('');
    try {
      const result = await dispatch(command);
      if (result.error) setError(result.error);
      else setMessage(result.message ?? '');
      return result;
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Không thể lưu. Vui lòng thử lại.',
      );
      return null;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  /** Validate and read a supported avatar into the draft only. @param event Selected browser file. @returns No value. */
  function readAvatar(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (!file) return;
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 131072
    ) {
      setError('Ảnh phải là JPG, PNG hoặc WebP, tối đa 128 KiB.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload =
      /** Preview without committing. @returns No value. */ () => {
        if (typeof reader.result === 'string') {
          setDraft({ ...draft, avatar: reader.result });
          setError('');
        }
      };
    reader.onerror = /** Show an unreadable upload. @returns No value. */ () =>
      setError('Không đọc được ảnh. Vui lòng chọn lại.');
    reader.readAsDataURL(file);
  }
  /** Save the profile draft. @param event Form submission. @returns Completion. */
  async function saveProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const result = await run({ type: 'account.updateProfile', ...draft });
    if (result && !result.error) setEditing(false);
  }
  /** Confirm password replacement and revoke local sessions. @param event Form submission. @returns Completion. */
  async function savePassword(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (password !== confirmation) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }
    const result = await run({
      type: 'account.changePassword',
      currentPassword,
      password,
    });
    if (result && !result.error) {
      setCurrentPassword('');
      setPassword('');
      setConfirmation('');
      setPasswordOpen(false);
      onSignedOut?.();
    }
  }
  /** Drop unsaved profile edits. @returns No value. */
  function cancelProfile(): void {
    setDraft({
      name: account.name,
      phone: account.phone ?? '',
      avatar: account.avatar,
    });
    setEditing(false);
    setError('');
  }
  return (
    <section className="page phase2-page account-page">
      <PageHeader title="Tài khoản" />
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <div className="phase2-card profile-card">
        {editing && <h2>Hồ sơ cá nhân</h2>}
        {editing ? (
          <form className="phase2-form" onSubmit={saveProfile}>
            {draft.avatar && (
              <img
                className="phase2-avatar"
                src={draft.avatar}
                alt="Ảnh hồ sơ xem trước"
              />
            )}
            <div className="account-profile-fields">
              <Field id="profile-name" label="Tên hiển thị">
                <input
                  id="profile-name"
                  required
                  maxLength={80}
                  value={draft.name}
                  onChange={
                    /** Edit name. @param event Input change. @returns No value. */ (
                      event,
                    ) => setDraft({ ...draft, name: event.target.value })
                  }
                />
              </Field>
              {!apiMode && (
                <Field id="profile-phone" label="Điện thoại (không bắt buộc)">
                  <input
                    id="profile-phone"
                    type="tel"
                    maxLength={20}
                    value={draft.phone}
                    onChange={
                      /** Edit optional phone. @param event Input change. @returns No value. */ (
                        event,
                      ) => setDraft({ ...draft, phone: event.target.value })
                    }
                  />
                </Field>
              )}
            </div>
            {!apiMode && (
              <Field
                id="profile-avatar"
                label="Ảnh hồ sơ — JPG, PNG, WebP; tối đa 128 KiB"
              >
                <input
                  id="profile-avatar"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={readAvatar}
                />
              </Field>
            )}
            {!apiMode && draft.avatar && (
              <button
                className="secondary"
                type="button"
                onClick={
                  /** Remove draft avatar. @returns No value. */ () =>
                    setDraft({ ...draft, avatar: undefined })
                }
              >
                Bỏ ảnh
              </button>
            )}
            <div className="dialog-actions">
              <button
                className="secondary"
                type="button"
                disabled={pending}
                onClick={cancelProfile}
              >
                Hủy
              </button>
              <button className="primary" disabled={pending}>
                Lưu hồ sơ
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="profile-heading">
              <img
                className="phase2-avatar"
                src={account.avatar || avatar}
                alt="Ảnh hồ sơ"
              />
              <div>
                <h2>{account.name}</h2>
              </div>{' '}
              <button
                className="secondary"
                onClick={
                  /** Open draft. @returns No value. */ () => {
                    cancelProfile();
                    setEditing(true);
                  }
                }
              >
                Chỉnh sửa hồ sơ
              </button>
            </div>
            <InfoRows
              items={[
                { label: 'Email', value: account.email },
                ...(!apiMode
                  ? [{ label: 'Điện thoại', value: account.phone || 'Chưa có' }]
                  : []),
                { label: 'Ngôn ngữ', value: 'Tiếng Việt' },
                { label: 'Tiền tệ', value: 'VND' },
              ]}
            />
          </>
        )}
      </div>
      <div className="phase2-card">
        <h2>Bảo mật tài khoản</h2>
        <InfoRows
          items={[
            {
              label: 'Phương thức đăng nhập',
              value: (apiMode ? account.hasPassword : account.password)
                ? account.google
                  ? 'Email/mật khẩu và Google'
                  : 'Email/mật khẩu'
                : account.google
                  ? 'Google'
                  : 'Chưa thiết lập',
            },
            {
              label: 'Trạng thái mật khẩu',
              value: (apiMode ? account.hasPassword : account.password)
                ? 'Đã thiết lập'
                : 'Chưa thiết lập',
            },
          ]}
        />
        <Actions className="security-actions">
          {(apiMode ? account.hasPassword : account.password) ? (
            <button
              className="secondary"
              onClick={
                /** Open password dialog. @returns No value. */ () => {
                  setError('');
                  setPasswordOpen(true);
                }
              }
            >
              Đổi mật khẩu
            </button>
          ) : (
            <>
              <p>
                Tài khoản Google chưa có mật khẩu. Đặt mật khẩu bằng xác minh
                OTP.
              </p>
              <button className="secondary" onClick={onRecover}>
                Đặt mật khẩu qua OTP
              </button>
            </>
          )}
          <button className="secondary" onClick={onLogout}>
            Đăng xuất
          </button>
        </Actions>
      </div>
      {passwordOpen && (
        <Modal
          title="Đổi mật khẩu"
          onClose={
            /** Dismiss unsaved password. @returns No value. */ () => {
              if (!pending) {
                setPasswordOpen(false);
                setCurrentPassword('');
                setPassword('');
                setConfirmation('');
              }
            }
          }
        >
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
                  /** Update current password. @param event Input change. @returns No value. */ (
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
                  /** Update replacement password. @param event Input change. @returns No value. */ (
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
                  /** Update confirmation. @param event Input change. @returns No value. */ (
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
      )}
    </section>
  );
}
