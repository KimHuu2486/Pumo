/** Purpose: Orchestrate account profile editing, security settings, password updates and active device sessions. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import {
  type ApiActiveSessionDto,
  fetchActiveSessions,
} from '../../app/adapters/http/identity-api';
import { apiMode } from '../../app/data/api-client';
import type {
  AccountCommand,
  AccountDispatch,
  AccountResult,
} from '../../app/domain/phase2-accounts';
import type { LocalAccount } from '../../app/models/index';
import { useWorkspace } from '../../app/use-workspace';
import { PageHeader } from '../../components/FeatureUI';
import { ActiveSessionsCard } from './ActiveSessionsCard';
import { ChangePasswordModal } from './ChangePasswordModal';
import { ProfileCard } from './ProfileCard';
import { SecurityCard } from './SecurityCard';

interface AccountPageProps {
  account: LocalAccount;
  dispatch: AccountDispatch;
  onSignedOut?: () => void;
  onLogout: () => void;
  onRecover?: () => void;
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
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [apiSessions, setApiSessions] = useState<ApiActiveSessionDto[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(apiMode);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const busy = useRef(false);
  const mountedRef = useRef(true);

  useEffect(
    /** Tracks component mount lifecycle to prevent async session updates after unmount. @returns Cleanup callback. */ () => {
      mountedRef.current = true;
      return /** Marks component unmounted. @returns No value. */ () => {
        mountedRef.current = false;
      };
    },
    [],
  );

  const loadSessions = useCallback(
    /** Loads active sessions owned by the current account when running in API mode.
     * @returns Promise settling once sessions are refreshed.
     */
    async (): Promise<void> => {
      if (!apiMode || !token) {
        if (mountedRef.current) setSessionsLoading(false);
        return;
      }
      if (mountedRef.current) setSessionsLoading(true);
      try {
        const list = await fetchActiveSessions(token);
        if (mountedRef.current) {
          setApiSessions(list);
        }
      } catch (cause) {
        if (mountedRef.current) {
          setError(
            cause instanceof Error && cause.message
              ? cause.message
              : 'Chưa tải được danh sách thiết bị đăng nhập.',
          );
        }
      } finally {
        if (mountedRef.current) {
          setSessionsLoading(false);
        }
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

  /** Commits a bounded identity command once with mounted safety.
   * @param command Requested operation.
   * @returns Result or null after failure.
   */
  async function run(command: AccountCommand): Promise<AccountResult | null> {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setError('');
    setMessage('');
    try {
      const result = await dispatch(command);
      if (mountedRef.current) {
        if (result.error) setError(result.error);
        else setMessage(result.message ?? '');
      }
      return result;
    } catch (cause) {
      if (mountedRef.current) {
        setError(
          cause instanceof Error
            ? cause.message
            : 'Không thể lưu. Vui lòng thử lại.',
        );
      }
      return null;
    } finally {
      busy.current = false;
      if (mountedRef.current) {
        setPending(false);
      }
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
      if (result && !result.error && apiMode && mountedRef.current) {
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
      if (mountedRef.current) {
        setRevokingId(null);
      }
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
      if (result && !result.error && apiMode && mountedRef.current) {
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
      if (mountedRef.current) {
        setRevokingId(null);
      }
    }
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
      <ProfileCard
        account={account}
        pending={pending}
        onRunCommand={run}
        onError={setError}
      />
      <SecurityCard
        account={account}
        onOpenPassword={
          /** Opens password replacement modal. @returns No value. */ () => {
            setError('');
            setPasswordOpen(true);
          }
        }
        onLogout={onLogout}
        onRecover={onRecover}
      />
      <ActiveSessionsCard
        sessions={activeSessions}
        otherSessionsCount={otherSessionsCount}
        sessionsLoading={sessionsLoading}
        pending={pending}
        revokingId={revokingId}
        onRefresh={
          /** Reloads active sessions from the server. @returns No value. */ () => {
            void loadSessions();
          }
        }
        onRevokeDevice={
          /** Triggers single device revocation. @param id Target session ID. @returns No value. */ (
            id,
          ) => {
            void handleRevokeDevice(id);
          }
        }
        onRevokeOthers={
          /** Triggers bulk revocation of other devices. @returns No value. */ () => {
            void handleRevokeOtherDevices();
          }
        }
      />
      {passwordOpen && (
        <ChangePasswordModal
          pending={pending}
          error={error}
          onError={setError}
          onClose={
            /** Closes password modal. @returns No value. */ () =>
              setPasswordOpen(false)
          }
          onRunCommand={run}
          onSignedOut={onSignedOut}
        />
      )}
    </section>
  );
}
