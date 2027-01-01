/** Purpose: Preview and save profile information, change passwords, inspect logged-in devices and revoke active sessions. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import {
  type ApiActiveSessionDto,
  fetchActiveSessions,
  requestEmailLink,
  fetchZaloConfig,
  fetchTelegramConfig,
  startZaloOAuth,
  type ApiTelegramConfigDto,
} from '../../app/adapters/http/identity-api';
import {
  consumeSameTabZaloCompletion,
  getZaloRedirectUri,
  launchZaloOAuthHandshake,
} from '../../app/platform/zalo-oauth';
import {
  consumePendingTelegramOAuthResult,
  launchTelegramOAuthPopup,
} from '../../app/platform/telegram-oauth';
import { ApiError, apiMode } from '../../app/data/api-client';
import type { LocalAccount } from '../../app/models/index';
import type {
  AccountCommand,
  AccountDispatch,
  AccountResult,
} from '../../app/domain/phase2-accounts';
import { useWorkspace } from '../../app/use-workspace';
import { PageHeader, InfoRows, Actions } from '../../components/FeatureUI';
import { SvgIcon } from '../../components/icons';
import { Avatar } from '../../components/Avatar';
import { Field } from '../../components/FormField';
import { PasswordInput } from '../../components/PasswordInput';
import { Modal } from '../../components/Modal';
import { syntheticEmailProvider } from './account-email';
import { GoogleLoginButton } from './GoogleLoginButton';
import { AvatarDialog } from './AvatarDialog';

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

/** Formats the active login methods label for the security summary card.
 * @param hasPassword Whether a local password is configured.
 * @param hasGoogle Whether Google Sign-In is linked.
 * @param hasZalo Whether Zalo Login is linked.
 * @param hasTelegram Whether Telegram Login is linked.
 * @returns Human-readable Vietnamese summary.
 */
function formatLoginMethods(
  hasPassword: boolean,
  hasGoogle: boolean,
  hasZalo: boolean,
  hasTelegram: boolean,
): string {
  const methods: string[] = [];
  if (hasPassword) methods.push('Email/mật khẩu');
  if (hasGoogle) methods.push('Google');
  if (hasZalo) methods.push('Zalo');
  if (hasTelegram) methods.push('Telegram');
  if (methods.length === 0) return 'Chưa thiết lập';
  if (methods.length === 1) return methods[0]!;
  if (methods.length === 2) return `${methods[0]} và ${methods[1]}`;
  return `${methods.slice(0, -1).join(', ')} và ${methods.at(-1)}`;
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
  const { token, state, clearSession } = useWorkspace();
  const provider = syntheticEmailProvider(account.email);
  const [linkDialog, setLinkDialog] = useState<'email' | 'google' | null>(null);
  const [emailDraft, setEmailDraft] = useState('');
  const [sent, setSent] = useState(false);
  /** Leave verification and discard the form. @returns Nothing. */
  function closeLink(): void {
    if (busy.current) return;
    setSent(false);
    setEmailDraft('');
    setLinkDialog(null);
    setError('');
  }
  /** Request or confirm a code for this account. @param event Form submission. @returns Completion. */
  async function verifyEmail(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy.current) return;
    if (sent) {
      const data = new FormData(event.currentTarget);
      const newPassword = String(data.get('password') ?? '');
      if (newPassword !== data.get('confirmation')) {
        setError('Mật khẩu nhập lại chưa khớp.');
        return;
      }
      const result = await run({
        type: 'account.linkEmail',
        email: emailDraft,
        code: String(data.get('code')),
        newPassword: newPassword || undefined,
      });
      if (result?.account && !result.error) closeLink();
      return;
    }
    busy.current = true;
    setPending(true);
    setError('');
    try {
      await requestEmailLink(token, emailDraft.trim());
      setSent(true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401)
        await clearSession(token);
      else
        setError(cause instanceof Error ? cause.message : 'Chưa gửi được mã.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  /** Submit a Google credential without replacing the current session. @param credential Google ID token. @returns Completion. */
  async function linkGoogle(credential: string): Promise<void> {
    const result = await run({ type: 'account.linkGoogle', credential });
    if (result?.account && !result.error) closeLink();
  }
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({
    name: account.name,
    phone: account.phone ?? '',
  });
  const [avatarOpen, setAvatarOpen] = useState(false);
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
  const [zaloEnabled, setZaloEnabled] = useState(!apiMode);
  const [zaloBusy, setZaloBusy] = useState(false);
  const [telegramConfig, setTelegramConfig] =
    useState<ApiTelegramConfigDto | null>(
      !apiMode ? { enabled: true, botId: '0', botUsername: 'PumiBot' } : null,
    );
  const [telegramBusy, setTelegramBusy] = useState(false);
  const busy = useRef(false);
  const dispatchRef = useRef(dispatch);
  useEffect(
    /** Keep OAuth completion dispatch current. @returns Nothing. */ () => {
      dispatchRef.current = dispatch;
    },
    [dispatch],
  );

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
        if (cause instanceof ApiError && cause.status === 401) {
          await clearSession(token);
          return;
        }
        setError(
          cause instanceof Error && cause.message
            ? cause.message
            : 'Chưa tải được danh sách thiết bị đăng nhập.',
        );
      } finally {
        setSessionsLoading(false);
      }
    },
    [token, clearSession],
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
              if (cause instanceof ApiError && cause.status === 401) {
                void clearSession(token);
              } else if (!cancelled) {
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
    [token, clearSession],
  );

  useEffect(
    /** Checks provider availability and resumes a pending account link for this user. @returns Cleanup flag. */ () => {
      if (!apiMode || account.role !== 'user') return;
      let cancelled = false;
      fetchZaloConfig()
        .then(
          /** Stores whether Zalo linking is available on the API. @param config Server Zalo config. @returns No value. */ (
            config,
          ) => {
            if (!cancelled) setZaloEnabled(Boolean(config.enabled));
          },
        )
        .catch(
          /** Keeps Zalo link controls hidden if config fetch fails. @returns No value. */ () => {
            if (!cancelled) setZaloEnabled(false);
          },
        );
      fetchTelegramConfig()
        .then(
          /** Stores whether Telegram linking is available on the API. @param config Server Telegram config. @returns No value. */ (
            config,
          ) => {
            if (!cancelled) setTelegramConfig(config);
          },
        )
        .catch(
          /** Keeps Telegram link controls hidden if config fetch fails. @returns No value. */ () => {
            if (!cancelled) setTelegramConfig({ enabled: false });
          },
        );
      const telegram = consumePendingTelegramOAuthResult({
        mode: 'link',
        accountId: account.id,
      });
      const pending = telegram ? null : consumeSameTabZaloCompletion('link');
      if (pending?.error) {
        const messageText = pending.error;
        void Promise.resolve().then(
          /** Surfaces pending Zalo link callback error asynchronously. @returns No value. */ () => {
            if (!cancelled) setError(messageText);
          },
        );
      } else if (telegram || pending?.completion) {
        const completion = telegram
          ? dispatchRef.current({ type: 'account.linkTelegram', ...telegram })
          : pending?.completion &&
            dispatchRef.current({
              type: 'account.linkZalo',
              ...pending.completion,
            });
        void completion
          ?.then(
            /** Surfaces link completion status. @param result Dispatch result. @returns No value. */ (
              result,
            ) => {
              if (cancelled) return;
              if (result.error) setError(result.error);
              else
                setMessage(
                  result.message ??
                    (telegram
                      ? 'Đã liên kết tài khoản Telegram.'
                      : 'Đã liên kết tài khoản Zalo.'),
                );
            },
          )
          .catch(
            /** Surfaces link completion error. @param cause Failure error. @returns No value. */ (
              cause: unknown,
            ) => {
              if (!cancelled) {
                setError(
                  cause instanceof Error
                    ? cause.message
                    : 'Không thể liên kết tài khoản.',
                );
              }
            },
          );
      }
      return /** Cancels pending Zalo config updates. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [account.role, account.id],
  );

  /** Launches Zalo OAuth v4 (+ PKCE) in link mode or applies Sandbox linking.
   * @returns Promise settling when linking finishes or same-tab redirect starts.
   */
  async function handleLinkZalo(): Promise<void> {
    if (busy.current || zaloBusy) return;
    if (!apiMode) {
      await run({ type: 'account.linkZalo' });
      return;
    }
    setZaloBusy(true);
    setError('');
    setMessage('');
    try {
      const redirectUri = getZaloRedirectUri();
      const started = await startZaloOAuth(redirectUri, 'link', token);
      const completion = await launchZaloOAuthHandshake({
        mode: 'link',
        authorizeUrl: started.authorizeUrl,
        state: started.state,
        codeVerifier: started.codeVerifier,
        redirectUri,
      });
      if (completion) {
        await run({ type: 'account.linkZalo', ...completion });
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Không thể liên kết tài khoản.',
      );
    } finally {
      setZaloBusy(false);
    }
  }

  /** Unlinks Zalo from this account when another sign-in method remains available.
   * @returns Promise settling when unlinking finishes.
   */
  async function handleUnlinkZalo(): Promise<void> {
    if (busy.current || zaloBusy) return;
    await run({ type: 'account.unlinkZalo' });
  }

  /** Launches Telegram Login popup in link mode or applies Sandbox linking.
   * @returns Promise settling once link completes or cancels.
   */
  async function handleLinkTelegram(): Promise<void> {
    if (busy.current || telegramBusy) return;
    if (!apiMode) {
      await run({ type: 'account.linkTelegram' });
      return;
    }
    if (!telegramConfig?.botId) return;
    setTelegramBusy(true);
    setError('');
    setMessage('');
    try {
      const completion = await launchTelegramOAuthPopup(telegramConfig.botId, {
        mode: 'link',
        accountId: account.id,
      });
      if (completion) {
        await run({ type: 'account.linkTelegram', ...completion });
      }
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Không thể liên kết tài khoản Telegram.',
      );
    } finally {
      setTelegramBusy(false);
    }
  }

  /** Unlinks Telegram from this account when another sign-in method remains available.
   * @returns Promise settling once unlink completes.
   */
  async function handleUnlinkTelegram(): Promise<void> {
    if (busy.current || telegramBusy) return;
    await run({ type: 'account.unlinkTelegram' });
  }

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
      if (cause instanceof ApiError && cause.status === 401) {
        await clearSession(token);
        return null;
      }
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

  /** Save the profile draft. @param event Form submission. @returns Completion. */
  async function saveProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const result = await run({
      type: 'account.updateProfile',
      ...draft,
      avatar: account.avatar,
    });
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
    });
    setEditing(false);
    setError('');
  }

  return (
    <section className="page phase2-page account-page">
      <PageHeader title="Tài khoản" />
      {error && !linkDialog && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <div className="phase2-card profile-card">
        {editing && <h2>Hồ sơ cá nhân</h2>}
        {editing ? (
          <form className="phase2-form" onSubmit={saveProfile}>
            <div className="account-profile-fields">
              <Field id="profile-name" label="Tên hiển thị">
                <input
                  id="profile-name"
                  required
                  maxLength={100}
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
              <button
                type="button"
                className="avatar-trigger"
                aria-label="Đổi ảnh đại diện"
                onClick={
                  /** Open the avatar dialog from the large photo. @returns No value. */ () =>
                    setAvatarOpen(true)
                }
              >
                <Avatar account={account} size={64} />
              </button>
              <div>
                <h2>{account.name}</h2>
                <span className="muted">
                  {provider ? `Đăng nhập qua ${provider}` : account.email}
                </span>
              </div>
              <button
                aria-label="Chỉnh sửa hồ sơ"
                title="Chỉnh sửa hồ sơ"
                className="secondary"
                onClick={
                  /** Open draft. @returns No value. */ () => {
                    cancelProfile();
                    setEditing(true);
                  }
                }
              >
                <SvgIcon name="pencil" />
              </button>
            </div>
            <InfoRows
              items={[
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
      {apiMode && provider && account.role === 'user' && (
        <div className="phase2-card account-recovery">
          <div>
            <h2>Thêm email khôi phục</h2>
            <p>
              Nếu mất quyền truy cập {provider}, bạn có thể dùng email để lấy
              lại tài khoản.
            </p>
          </div>
          <button
            className="secondary"
            disabled={pending}
            onClick={
              /** Start verification. @returns Nothing. */ () => {
                setError('');
                setLinkDialog('email');
              }
            }
          >
            Thêm email
          </button>
        </div>
      )}
      {!provider && (
        <div className="phase2-card account-security">
          <h2>Bảo mật tài khoản</h2>
          <InfoRows
            items={[
              {
                label: 'Phương thức đăng nhập',
                value: formatLoginMethods(
                  Boolean(apiMode ? account.hasPassword : account.password),
                  Boolean(account.google),
                  Boolean(account.zalo),
                  Boolean(account.telegram),
                ),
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
                <button className="secondary" onClick={onRecover}>
                  Đặt mật khẩu qua OTP
                </button>
              </>
            )}
          </Actions>
        </div>
      )}
      {account.role === 'user' && (
        <div className="phase2-card account-connections">
          <h2>Tài khoản liên kết</h2>
          {apiMode && (
            <div className="account-method">
              <strong>Google</strong>
              {account.google ? (
                <span>Đã liên kết</span>
              ) : provider ? (
                <span className="muted">Cần thêm email</span>
              ) : (
                <button
                  className="secondary"
                  aria-label="Liên kết Google"
                  disabled={pending}
                  onClick={
                    /** Open Google chooser. @returns Nothing. */ () => {
                      setError('');
                      setLinkDialog('google');
                    }
                  }
                >
                  Liên kết
                </button>
              )}
            </div>
          )}
          {[
            {
              name: 'Zalo',
              linked: account.zalo,
              enabled: zaloEnabled,
              linking: zaloBusy,
              other: account.telegram,
            },
            {
              name: 'Telegram',
              linked: account.telegram,
              enabled: telegramConfig?.enabled,
              linking: telegramBusy,
              other: account.zalo,
            },
          ].map(
            /** Render available providers with their own action. @param method Provider state. @returns Connection row. */ (
              method,
            ) => {
              if (!method.linked && !method.enabled) return null;
              const onlyLogin =
                method.linked &&
                !method.other &&
                !account.google &&
                !(apiMode ? account.hasPassword : account.password);
              return (
                <div className="account-method" key={method.name}>
                  <strong>{method.name}</strong>
                  {onlyLogin ? (
                    <span>Đang sử dụng</span>
                  ) : (
                    <button
                      className="secondary"
                      type="button"
                      disabled={pending || method.linking}
                      aria-label={`${method.linked ? 'Hủy liên kết' : 'Liên kết'} ${method.name}`}
                      onClick={
                        /** Apply only the selected method. @returns Completion. */ () =>
                          method.name === 'Zalo'
                            ? method.linked
                              ? handleUnlinkZalo()
                              : handleLinkZalo()
                            : method.linked
                              ? handleUnlinkTelegram()
                              : handleLinkTelegram()
                      }
                    >
                      {method.linking
                        ? 'Đang mở…'
                        : method.linked
                          ? 'Hủy liên kết'
                          : 'Liên kết'}
                    </button>
                  )}
                </div>
              );
            },
          )}
          {!account.google &&
            !(apiMode ? account.hasPassword : account.password) &&
            Boolean(account.zalo) !== Boolean(account.telegram) && (
              <p className="muted">
                Thêm cách đăng nhập khác trước khi hủy liên kết duy nhất.
              </p>
            )}
        </div>
      )}
      <div className="phase2-card">
        <div className="session-card-header">
          <div>
            <h2>Thiết bị đang đăng nhập</h2>
            <p className="session-card-subtitle">
              {sessionsLoading && activeSessions.length === 0
                ? 'Đang tải…'
                : `${activeSessions.length} thiết bị`}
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
                          <span>
                            Đăng nhập: {formatSessionTime(session.createdAt)}
                          </span>
                          <span>
                            Hết hạn: {formatSessionTime(session.expiresAt)}
                          </span>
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
      <button className="secondary account-logout" onClick={onLogout}>
        Đăng xuất
      </button>
      {linkDialog && (
        <Modal
          title={
            linkDialog === 'google' ? 'Liên kết Google' : 'Thêm email khôi phục'
          }
          onClose={closeLink}
          dismissDisabled={pending}
        >
          {error && (
            <p role="alert" className="error-banner">
              {error}
            </p>
          )}
          {linkDialog === 'google' ? (
            <div className="phase2-form">
              <p>Chọn tài khoản Google có email {account.email}.</p>
              <GoogleLoginButton onCredential={linkGoogle} />
            </div>
          ) : (
            <form className="phase2-form" onSubmit={verifyEmail}>
              {!sent ? (
                <>
                  <p>
                    Bạn cần đăng nhập trong vòng 15 phút gần đây để thêm email.
                  </p>
                  <Field key="email" id="link-email" label="Email">
                    <input
                      id="link-email"
                      type="email"
                      required
                      autoComplete="email"
                      disabled={pending}
                      value={emailDraft}
                      onChange={
                        /** Edit email. @param e Input event. @returns Nothing. */ (
                          e,
                        ) => setEmailDraft(e.target.value)
                      }
                    />
                  </Field>
                </>
              ) : (
                <>
                  <p>
                    Nếu {emailDraft} chưa được sử dụng, bạn sẽ nhận mã có hiệu
                    lực trong 5 phút.
                  </p>
                  <Field key="otp" id="link-code" label="Mã xác minh">
                    <input
                      id="link-code"
                      name="code"
                      autoComplete="one-time-code"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                    />
                  </Field>
                  <Field
                    id="link-password"
                    label="Mật khẩu mới (không bắt buộc)"
                  >
                    <PasswordInput
                      id="link-password"
                      name="password"
                      autoComplete="new-password"
                      minLength={8}
                      maxLength={256}
                    />
                  </Field>
                  <p className="muted">
                    Từ 8 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.
                  </p>
                  <Field id="link-repeat" label="Nhập lại mật khẩu">
                    <PasswordInput
                      id="link-repeat"
                      name="confirmation"
                      autoComplete="new-password"
                    />
                  </Field>
                  <button
                    type="button"
                    className="subtle-button"
                    disabled={pending}
                    onClick={
                      /** Return to email entry. @returns Nothing. */ () => {
                        setSent(false);
                        setError('');
                      }
                    }
                  >
                    Đổi email hoặc gửi lại mã
                  </button>
                </>
              )}
              <button className="primary" disabled={pending}>
                {pending ? 'Đang xử lý…' : sent ? 'Xác minh email' : 'Gửi mã'}
              </button>
            </form>
          )}
        </Modal>
      )}
      {avatarOpen && (
        <AvatarDialog
          account={account}
          onClose={
            /** Dismiss the avatar dialog. @returns No value. */ () =>
              setAvatarOpen(false)
          }
        />
      )}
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
                setError('');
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
              <PasswordInput
                id="current-password"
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
              <PasswordInput
                id="new-password"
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
              {apiMode
                ? 'Sau khi lưu, mọi thiết bị sẽ bị đăng xuất.'
                : 'Sau khi lưu, mọi phiên cục bộ sẽ bị thu hồi.'}
            </p>
            <Field id="confirm-password" label="Nhập lại mật khẩu mới">
              <PasswordInput
                id="confirm-password"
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
