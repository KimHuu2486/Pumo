/** Purpose: Preview and save profile information, change passwords, inspect logged-in devices and revoke active sessions. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import {
  type ApiActiveSessionDto,
  fetchActiveSessions,
} from '../../app/adapters/http/identity-api';
import { apiMode } from '../../app/data/api-client';
import type { LocalAccount } from '../../app/models/index';
import type {
  AccountCommand,
  AccountDispatch,
  AccountResult,
} from '../../app/domain/phase2-accounts';
import { useWorkspace } from '../../app/use-workspace';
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

const vietnamDateTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Formats an ISO timestamp into Vietnam date-time (`HH:mm DD/MM/YYYY`).
 * @param iso ISO-8601 timestamp string.
 * @returns Formatted local timestamp string.
 */
function formatSessionTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return iso;
  }
  return vietnamDateTimeFormatter.format(new Date(parsed));
}

/** Checks whether a device label describes a mobile phone or tablet.
 * @param label Human-readable device label.
 * @returns True when the label represents a mobile/tablet device.
 */
function isMobileDeviceLabel(label: string): boolean {
  return /iPhone|iPad|iOS|Android|Di động|Ứng dụng Pumo/i.test(label);
}

/** Render an editable account profile with cancel, save-failure preservation and active device management.
 * @param props Current account and identity operations.
 * @returns Profile, security and active-session controls.
 */
export function AccountPage({
  account,
  dispatch,
  onSignedOut,
  onLogout,
  onRecover,
}: AccountPageProps): JSX.Element {
  const { token, state } = useWorkspace();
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
  const [apiSessions, setApiSessions] = useState<ApiActiveSessionDto[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(apiMode);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const busy = useRef(false);

  const loadSessions = useCallback(
    /** Loads active sessions owned by the current account when running in API mode.
     * @returns Promise settling once sessions are refreshed.
     */
    async (): Promise<void> => {
      if (!apiMode || !token) {
        setSessionsLoading(false);
        return;
      }
      setSessionsLoading(true);
      try {
        const list = await fetchActiveSessions(token);
        setApiSessions(list);
      } catch (cause) {
        setError(
          cause instanceof Error && cause.message
            ? cause.message
            : 'Chưa tải được danh sách thiết bị đăng nhập.',
        );
      } finally {
        setSessionsLoading(false);
      }
    },
    [token],
  );

  useEffect(
    /** Loads active sessions on mount and refreshes whenever the browser tab regains focus. @returns Cleanup callback when needed. */ () => {
      if (!apiMode || !token) return;
      let cancelled = false;

      /** Fetches active sessions without synchronous state updates in effect body. @returns No value. */
      const syncFromServer = (): void => {
        void fetchActiveSessions(token)
          .then(
            /** Updates active sessions when still mounted. @param list Active sessions from API. @returns No value. */ (
              list,
            ) => {
              if (!cancelled) {
                setApiSessions(list);
              }
            },
          )
          .catch(
            /** Surfaces session fetch error when still mounted. @param cause Error thrown by API. @returns No value. */ (
              cause: unknown,
            ) => {
              if (!cancelled) {
                setError(
                  cause instanceof Error && cause.message
                    ? cause.message
                    : 'Chưa tải được danh sách thiết bị đăng nhập.',
                );
              }
            },
          )
          .finally(
            /** Clears initial loading indicator when still mounted. @returns No value. */ () => {
              if (!cancelled) {
                setSessionsLoading(false);
              }
            },
          );
      };

      syncFromServer();
      window.addEventListener('focus', syncFromServer);
      return /** Removes window focus listener and cancels pending updates. @returns No value. */ () => {
        cancelled = true;
        window.removeEventListener('focus', syncFromServer);
      };
    },
    [token],
  );

  const activeSessions = useMemo<ApiActiveSessionDto[]>(
    /** Projects active sessions across HTTP API mode and local Sandbox mode. @returns Normalized active session list. */ () => {
      if (apiMode) {
        return apiSessions;
      }
      const localList = state?.identities.sessions ?? [];
      return localList
        .filter(
          /** Keeps active-generation sessions belonging to the current account. @param item Local session record. @returns Keep flag. */ (
            item,
          ) =>
            item.accountId === account.id &&
            item.generation === account.sessionGeneration,
        )
        .sort(
          /** Sorts newest sessions first with current device pinned to top. @param a First session. @param b Second session. @returns Sort order. */ (
            a,
            b,
          ) => {
            const aCurrent = a.token === token ? 1 : 0;
            const bCurrent = b.token === token ? 1 : 0;
            if (aCurrent !== bCurrent) return bCurrent - aCurrent;
            return Date.parse(b.createdAt) - Date.parse(a.createdAt);
          },
        )
        .map(
          /** Maps a local session record to the shared session display DTO. @param item Local session record. @returns Display DTO. */ (
            item,
          ) => ({
            id: item.id,
            deviceLabel: item.deviceLabel || 'Trình duyệt Web',
            createdAt: item.createdAt,
            expiresAt: item.expiresAt,
            isCurrent: item.token === token,
          }),
        );
    },
    [
      apiSessions,
      state?.identities.sessions,
      account.id,
      account.sessionGeneration,
      token,
    ],
  );

  const otherSessionsCount = activeSessions.filter(
    /** Counts active sessions other than the current device. @param item Active session. @returns True when non-current. */ (
      item,
    ) => !item.isCurrent,
  ).length;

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

  /** Revokes one non-current logged-in device session.
   * @param sessionId Target session identifier.
   * @returns Promise settling once revocation finishes.
   */
  async function handleRevokeDevice(sessionId: string): Promise<void> {
    if (busy.current) return;
    setRevokingId(sessionId);
    try {
      const result = await run({
        type: 'account.revokeSession',
        scope: 'single',
        sessionId,
      });
      if (result && !result.error && apiMode) {
        setApiSessions(
          /** Removes the revoked session optimistically. @param prev Previous session list. @returns Filtered list. */ (
            prev,
          ) =>
            prev.filter(
              /** Keeps remaining sessions. @param item Session entry. @returns Keep flag. */ (
                item,
              ) => item.id !== sessionId,
            ),
        );
        await loadSessions();
      }
    } finally {
      setRevokingId(null);
    }
  }

  /** Revokes all other active sessions while keeping the current device signed in.
   * @returns Promise settling once revocation finishes.
   */
  async function handleRevokeOtherDevices(): Promise<void> {
    if (busy.current || otherSessionsCount === 0) return;
    setRevokingId('others');
    try {
      const result = await run({
        type: 'account.revokeSession',
        scope: 'others',
      });
      if (result && !result.error && apiMode) {
        setApiSessions(
          /** Retains only the current session optimistically. @param prev Previous session list. @returns Current session only. */ (
            prev,
          ) =>
            prev.filter(
              /** Keeps current session. @param item Session entry. @returns Keep flag. */ (
                item,
              ) => item.isCurrent,
            ),
        );
        await loadSessions();
      }
    } finally {
      setRevokingId(null);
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
      <div className="phase2-card">
        <div className="session-card-header">
          <div>
            <h2>Thiết bị đang đăng nhập</h2>
            <p className="session-card-subtitle">
              {sessionsLoading && activeSessions.length === 0
                ? 'Đang tải danh sách phiên hoạt động…'
                : `${activeSessions.length} thiết bị đang có phiên hợp lệ`}
            </p>
          </div>
          <div className="session-header-actions">
            {apiMode && (
              <button
                type="button"
                className="secondary"
                disabled={sessionsLoading || pending}
                onClick={
                  /** Reloads active sessions from the server. @returns No value. */ () => {
                    void loadSessions();
                  }
                }
              >
                Làm mới
              </button>
            )}
            {otherSessionsCount > 0 && (
              <button
                type="button"
                className="secondary"
                disabled={pending || revokingId !== null}
                onClick={
                  /** Revokes all other active sessions. @returns No value. */ () => {
                    void handleRevokeOtherDevices();
                  }
                }
              >
                {revokingId === 'others'
                  ? 'Đang đăng xuất…'
                  : `Đăng xuất các thiết bị khác (${otherSessionsCount})`}
              </button>
            )}
          </div>
        </div>
        {activeSessions.length === 0 && !sessionsLoading ? (
          <p className="phase2-empty">Chưa ghi nhận phiên hoạt động nào.</p>
        ) : (
          <ul className="session-device-list">
            {activeSessions.map(
              /** Renders one active device session row. @param session Active session DTO. @returns List item JSX. */ (
                session,
              ) => {
                const mobile = isMobileDeviceLabel(session.deviceLabel);
                const isRevokingThis = revokingId === session.id;
                return (
                  <li
                    key={session.id}
                    className={`session-device-item${session.isCurrent ? ' is-current' : ''}`}
                  >
                    <div className="session-device-main">
                      <span className="session-device-icon" aria-hidden="true">
                        {mobile ? (
                          <svg
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <rect
                              width="14"
                              height="20"
                              x="5"
                              y="2"
                              rx="2"
                              ry="2"
                            />
                            <path d="M12 18h.01" />
                          </svg>
                        ) : (
                          <svg
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <rect
                              width="18"
                              height="12"
                              x="3"
                              y="4"
                              rx="2"
                              ry="2"
                            />
                            <line x1="2" x2="22" y1="20" y2="20" />
                          </svg>
                        )}
                      </span>
                      <div className="session-device-info">
                        <div className="session-device-title">
                          <span>
                            {session.deviceLabel || 'Trình duyệt Web'}
                          </span>
                          {session.isCurrent && (
                            <span className="session-current-badge">
                              Thiết bị này
                            </span>
                          )}
                        </div>
                        <div className="session-device-meta">
                          Đăng nhập: {formatSessionTime(session.createdAt)} ·
                          Hết hạn: {formatSessionTime(session.expiresAt)}
                        </div>
                      </div>
                    </div>
                    {!session.isCurrent && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={pending || revokingId !== null}
                        onClick={
                          /** Revokes this specific device session. @returns No value. */ () => {
                            void handleRevokeDevice(session.id);
                          }
                        }
                      >
                        {isRevokingThis
                          ? 'Đang đăng xuất…'
                          : 'Đăng xuất thiết bị'}
                      </button>
                    )}
                  </li>
                );
              },
            )}
          </ul>
        )}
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
