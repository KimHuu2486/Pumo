/** Purpose: Implement IWorkspaceGateway against the authenticated Pumo .NET Modular Monolith REST API. */
import {
  api,
  ApiError,
  businessDate,
  type PostWriteRecoveryAction,
  PostWriteRefreshError,
} from '../../data/api-client';
import type {
  AccountCommand,
  AccountResult,
} from '../../domain/phase2-accounts';
import type { FinanceCommand } from '../../domain/phase2-finance';
import type { RecurringCommand } from '../../domain/phase2-recurring';
import type { LedgerState, Phase2State } from '../../models/index';
import type {
  IWorkspaceGateway,
  WorkspaceSnapshot,
} from '../../ports/workspace-gateway';
import {
  fetchModerationActivity,
  fetchModerationDirectory,
  fetchProfile,
  searchModerationAccounts,
} from './identity-api';
import {
  fetchRecentLedgerEntries,
  fetchSourceWallets,
  healSePayConnection,
  sendLedgerCommand,
} from './ledger-api';
import { fetchNotifications, markNotificationsRead } from './notifications-api';
import { sendPlanningCommand } from './planning-api';
import {
  generateRecurringOccurrences,
  sendRecurringCommand,
} from './recurring-api';
import { loadAssembledLedger } from './workspace-assembler';
import {
  clearSessionTokenIfMatches,
  readSessionToken,
  readSharedSessionToken,
  syncTabSessionToken,
  writeSessionToken,
} from '../../platform/session-storage';
import {
  browserSessionEnabled,
  markerExpiry,
} from '../../platform/browser-session';
import {
  dispatchAccountCommand,
  type PendingOtpChallenge,
} from './http-account-dispatch';
import {
  buildPhase2Envelope,
  emptySignedOutSnapshot,
  hasFinancialHeadChanged,
  haveNotificationsChanged,
  POST_WRITE_REFRESH_MESSAGE,
  subscribeCrossTabSession,
} from './http-session-sync';

/** Creates an HTTP-backed IWorkspaceGateway instance.
 * @returns Result of type `IWorkspaceGateway`.
 */
export function createHttpWorkspaceGateway(): IWorkspaceGateway {
  let pendingChallenge: PendingOtpChallenge | undefined;
  let currentToken = '';

  /** Hydrates session.
   * @param token Session token for the authenticated request.
   * @param expiresAt Optional explicit expiration timestamp from login.
   * @returns Result of type `Promise<WorkspaceSnapshot>`.
   */
  async function hydrateSession(
    token: string,
    expiresAt?: string,
  ): Promise<WorkspaceSnapshot> {
    if (!token) {
      currentToken = '';
      return emptySignedOutSnapshot();
    }

    try {
      const account = await fetchProfile(token);
      const ledger =
        account.role === 'user'
          ? await loadAssembledLedger(token, account)
          : null;
      const directory =
        account.role === 'mod'
          ? await fetchModerationDirectory(token)
          : { accounts: [], actions: [], activity: [], alerts: [] };

      currentToken = token;
      return {
        state: buildPhase2Envelope(
          account,
          ledger,
          directory,
          token,
          expiresAt,
        ),
        account,
        ledger,
        token,
        migrationRaw: null,
      };
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        await clearSessionTokenIfMatches(token);
        if (currentToken === token) {
          currentToken = '';
        }
        return emptySignedOutSnapshot();
      }
      throw failure;
    }
  }

  return {
    supportsNotificationsPolling: true,
    searchModerationAccounts,
    searchModerationActivity: fetchModerationActivity,

    /** Handles load for the current view.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async load(): Promise<WorkspaceSnapshot> {
      const token = await readSessionToken();
      if (!token || !browserSessionEnabled() || markerExpiry(token))
        return hydrateSession(token);
      try {
        const session = await api<{ accessToken: string }>(
          '/api/v1/identity/session-cookie',
          token,
          'POST',
        );
        if (!markerExpiry(session.accessToken))
          throw new Error('Không thể chuyển phiên đăng nhập.');
        if ((await readSharedSessionToken()) !== token)
          return hydrateSession(await readSharedSessionToken());
        await writeSessionToken(session.accessToken);
        return hydrateSession(session.accessToken);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
        await clearSessionTokenIfMatches(token);
        return emptySignedOutSnapshot();
      }
    },

    /** Clears the persisted session token only if it matches the rejected token; reloads when another tab signed in with a newer token.
     * @param rejectedToken Optional token that received a 401 or expired in this tab.
     * @returns Signed-out workspace snapshot, or a rehydrated snapshot for a newer shared token.
     */
    async clearSession(rejectedToken?: string): Promise<WorkspaceSnapshot> {
      const staleToken = rejectedToken || currentToken;
      const sharedToken = await readSharedSessionToken();
      if (sharedToken && staleToken && sharedToken !== staleToken) {
        syncTabSessionToken(sharedToken);
        try {
          return await hydrateSession(sharedToken);
        } catch {
          return { ...emptySignedOutSnapshot(), token: sharedToken };
        }
      }
      await clearSessionTokenIfMatches(staleToken || undefined);
      currentToken = '';
      return emptySignedOutSnapshot();
    },

    /** Retries a failed post-write follow-up step before reloading workspace projections.
     * @param action Pending follow-up recovery action.
     * @param token Active session token, falling back to persisted storage.
     * @returns Freshly hydrated workspace snapshot.
     */
    async retryPendingRecovery(
      action: PostWriteRecoveryAction,
      token: string,
    ): Promise<WorkspaceSnapshot> {
      const activeToken = token || (await readSessionToken());
      if (!activeToken) {
        return emptySignedOutSnapshot();
      }
      if (action === 'generate-occurrences') {
        try {
          await generateRecurringOccurrences(activeToken);
        } catch (failure) {
          if (failure instanceof ApiError && failure.status === 401) {
            await clearSessionTokenIfMatches(activeToken);
            throw failure;
          }
          throw new PostWriteRefreshError(
            'Lịch định kỳ đã được lưu, nhưng thử sinh lại kỳ phát sinh vẫn chưa thành công. Bấm "Sinh lại kỳ và tải lại dữ liệu" để thử lại.',
            failure,
            'generate-occurrences',
          );
        }
      }
      try {
        return await hydrateSession(activeToken);
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(activeToken);
          throw failure;
        }
        throw new PostWriteRefreshError(
          'Đã sinh kỳ phát sinh mới, nhưng chưa tải lại được dữ liệu. Bấm "Tải lại dữ liệu" để đồng bộ.',
          failure,
        );
      }
    },

    /** Polls notifications.
     * @param token Session token for the authenticated request.
     * @returns Result of the operation.
     */
    pollNotifications(token: string): Promise<LedgerState['notifications']> {
      return fetchNotifications(token);
    },

    /** Polls the ledger head unless a full refresh is requested or a new business day has begun.
     * @param token Session token for the authenticated request.
     * @param current Current workspace snapshot in memory.
     * @param forceReload Skip the lightweight checks and reload the full ledger.
     * @returns Updated LedgerState when server state changed, or null when unchanged.
     */
    async pollLiveLedger(
      token: string,
      current: WorkspaceSnapshot,
      forceReload = false,
    ): Promise<LedgerState | null> {
      if (
        !current.account ||
        current.account.role !== 'user' ||
        !current.ledger
      ) {
        return null;
      }
      if (forceReload || current.ledger.demoNow.slice(0, 10) < businessDate()) {
        return loadAssembledLedger(token, current.account);
      }
      const headLimit = 10;
      const [sources, recentEntries, notifications] = await Promise.all([
        fetchSourceWallets(token),
        fetchRecentLedgerEntries(token, headLimit),
        fetchNotifications(token),
      ]);
      if (
        hasFinancialHeadChanged(
          current.ledger,
          sources,
          recentEntries,
          headLimit,
        )
      ) {
        return loadAssembledLedger(token, current.account);
      }
      if (
        haveNotificationsChanged(current.ledger.notifications, notifications)
      ) {
        return { ...current.ledger, notifications };
      }
      return null;
    },

    /** Ensures SePay webhook registration and initial backfill are healthy when active SePay wallets exist.
     * @param token Session token for the authenticated request.
     * @returns Promise settling after the heal request completes.
     */
    async ensureBankWebhookHealth(token: string): Promise<void> {
      // BUG-08 (#118): /status is read-only; /heal re-registers the webhook and backfills movements.
      await healSePayConnection(token);
    },

    /** Dispatches account.
     * @param command Requested operation.
     * @param current Workspace snapshot before the operation.
     * @returns Result of the operation.
     */
    dispatchAccount(
      command: AccountCommand,
      current: WorkspaceSnapshot,
    ): Promise<{ result: AccountResult; snapshot: WorkspaceSnapshot }> {
      return dispatchAccountCommand(command, current, {
        getPendingChallenge:
          /** Returns the active OTP challenge for resend flows. @returns Pending challenge or undefined. */ () =>
            pendingChallenge,
        setPendingChallenge:
          /** Stores or clears the active OTP challenge. @param challenge Next challenge state. @returns No value. */ (
            challenge,
          ) => {
            pendingChallenge = challenge;
          },
        getCurrentToken:
          /** Returns this tab's current session token. @returns Active token string. */ () =>
            currentToken,
        setCurrentToken:
          /** Updates this tab's current session token. @param token Next token string. @returns No value. */ (
            token,
          ) => {
            currentToken = token;
          },
        hydrateSession,
      });
    },

    /** Dispatches finance.
     * @param command Requested operation.
     * @param current Workspace snapshot before the operation.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async dispatchFinance(
      command: FinanceCommand,
      current: WorkspaceSnapshot,
    ): Promise<WorkspaceSnapshot> {
      if (!current.account || !current.ledger || !current.token) {
        throw new Error('Vui lòng đăng nhập.');
      }

      try {
        const handledByLedger = await sendLedgerCommand(
          current.token,
          current.ledger,
          command,
        );
        if (!handledByLedger) {
          const handledByPlanning = await sendPlanningCommand(
            current.token,
            current.ledger,
            command,
          );
          if (!handledByPlanning) {
            throw new Error(
              'Thao tác này chưa được hỗ trợ khi kết nối máy chủ.',
            );
          }
        }
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(current.token);
        }
        throw failure;
      }

      try {
        const nextLedger = await loadAssembledLedger(
          current.token,
          current.account,
        );
        return {
          ...current,
          ledger: nextLedger,
          state: buildPhase2Envelope(
            current.account,
            nextLedger,
            {
              accounts: [],
              actions: [],
              activity: [],
              alerts: [],
            },
            current.token,
          ),
        };
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(current.token);
          throw failure;
        }
        throw new PostWriteRefreshError(POST_WRITE_REFRESH_MESSAGE, failure);
      }
    },

    /** Dispatches recurring.
     * @param command Requested operation.
     * @param current Workspace snapshot before the operation.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async dispatchRecurring(
      command: RecurringCommand,
      current: WorkspaceSnapshot,
    ): Promise<WorkspaceSnapshot> {
      if (!current.account || !current.ledger || !current.token) {
        throw new Error('Vui lòng đăng nhập.');
      }

      const isNotificationReadOnly =
        command.type === 'markNotificationRead' ||
        command.type === 'markAllNotificationsRead';

      try {
        if (isNotificationReadOnly) {
          await markNotificationsRead(
            current.token,
            command.type === 'markNotificationRead'
              ? command.notificationId
              : null,
          );
        } else {
          const handled = await sendRecurringCommand(
            current.token,
            current.ledger,
            command,
          );
          if (!handled) {
            throw new Error(
              'Thao tác này chưa được hỗ trợ khi kết nối máy chủ.',
            );
          }
        }
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(current.token);
        }
        throw failure;
      }

      try {
        const nextLedger = isNotificationReadOnly
          ? {
              ...current.ledger,
              notifications: await fetchNotifications(current.token),
            }
          : await loadAssembledLedger(current.token, current.account);
        return {
          ...current,
          ledger: nextLedger,
          state: buildPhase2Envelope(
            current.account,
            nextLedger,
            {
              accounts: [],
              actions: [],
              activity: [],
              alerts: [],
            },
            current.token,
          ),
        };
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(current.token);
          throw failure;
        }
        throw new PostWriteRefreshError(POST_WRITE_REFRESH_MESSAGE, failure);
      }
    },

    /** Subscribes to cross-tab `pumo.api.token` storage mutations so sign-out or account switches synchronize immediately across all roles.

    /** Subscribes to cross-tab `pumo.api.token` storage mutations so sign-out or account switches synchronize immediately across all roles.
     * @param onExternalChange Callback receiving null state and the synchronized session snapshot.
     * @param onError Callback receiving cross-tab hydration errors.
     * @returns Unsubscribe function removing the storage listener.
     */
    subscribeExternalChanges(
      onExternalChange: (
        state: Phase2State | null,
        sessionSnapshot?: WorkspaceSnapshot,
      ) => void,
      onError: (message: string) => void,
    ): () => void {
      return subscribeCrossTabSession(
        /** Returns this tab's active session token. @returns Current token string. */ () =>
          currentToken,
        /** Updates this tab's active session token. @param token Next token string. @returns No value. */ (
          token,
        ) => {
          currentToken = token;
        },
        hydrateSession,
        onExternalChange,
        onError,
      );
    },
  };
}
