/** Purpose: Provide a single Strategy-driven WorkspaceProvider decoupling React UI from HTTP or Sandbox persistence. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import {
  ApiError,
  PostLoginHydrateError,
  type PostWriteRecoveryAction,
  PostWriteRefreshError,
} from './data/api-client';
import { clearAvatarCache } from './platform/avatar-cache';
import { clearAllStoredPumiChats } from '../features/pumi/pumi-chat-context';
import type { AccountCommand, AccountResult } from './domain/phase2-accounts';
import type { FinanceCommand } from './domain/phase2-finance';
import type { RecurringCommand } from './domain/phase2-recurring';
import type { TestScenario } from './data/phase2-test-fixtures';
import type {
  AllocationInput,
  ExpenseInput,
  LedgerState,
} from './models/index';
import type {
  IWorkspaceGateway,
  WorkspaceSnapshot,
} from './ports/workspace-gateway';
import { WorkspaceContext } from './workspace-context';

const EMPTY_SNAPSHOT: WorkspaceSnapshot = {
  state: null,
  account: null,
  ledger: null,
  token: '',
  migrationRaw: null,
};

const DEFAULT_STALE_MESSAGE =
  'Dữ liệu đã thay đổi ở tab khác. Tải lại trước khi ghi tiếp.';
const DEFAULT_PARTIAL_WRITE_MESSAGE =
  'Thao tác đã được máy chủ ghi nhận, nhưng chưa tải lại được dữ liệu mới. Bấm "Tải lại dữ liệu" để đồng bộ.';

interface ProviderProps {
  gateway: IWorkspaceGateway;
  children: ReactNode;
}

/** Owns the active workspace snapshot and routes all commands through the injected IWorkspaceGateway.
 * @returns Rendered interface.
 */
export function WorkspaceProvider({
  gateway,
  children,
}: ProviderProps): JSX.Element {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorPhase, setErrorPhase] = useState<'' | 'post-login' | 'reload'>(
    '',
  );
  const [stale, setStale] = useState(false);
  const [staleMessage, setStaleMessage] = useState('');
  const [pendingRecovery, setPendingRecovery] =
    useState<PostWriteRecoveryAction | null>(null);
  const snapshotRef = useRef<WorkspaceSnapshot>(EMPTY_SNAPSHOT);
  const errorPhaseRef = useRef<'' | 'post-login' | 'reload'>('');
  const pendingRecoveryRef = useRef<PostWriteRecoveryAction | null>(null);
  const reloadPromiseRef = useRef<Promise<void> | null>(null);
  const mutationEpochRef = useRef(0);

  /** Handles publish for the current view.
   * @param next Value to apply after the update.
   * @returns No value.
   */
  function publish(next: WorkspaceSnapshot): void {
    mutationEpochRef.current += 1;
    if (
      next.token !== snapshotRef.current.token ||
      next.account?.id !== snapshotRef.current.account?.id ||
      next.account?.avatarUpdatedAt !==
        snapshotRef.current.account?.avatarUpdatedAt
    ) {
      clearAvatarCache();
    }
    clearAllStoredPumiChats(
      next.account?.role === 'user' ? next.account.id : undefined,
    );
    snapshotRef.current = next;
    setSnapshot(next);
  }

  /** Updates both state and ref for the active fatal error phase.
   * @param next Next error phase value.
   * @returns No value.
   */
  function updateErrorPhase(next: '' | 'post-login' | 'reload'): void {
    errorPhaseRef.current = next;
    setErrorPhase(next);
  }

  /** Updates both state and ref for any pending post-write recovery action.
   * @param next Pending recovery action or null.
   * @returns No value.
   */
  function updatePendingRecovery(next: PostWriteRecoveryAction | null): void {
    pendingRecoveryRef.current = next;
    setPendingRecovery(next);
  }

  const clearSession = useCallback(
    /** Clears persisted session credentials when matching the rejected token, or reloads if another tab signed in.
     * @param rejectedToken Optional token that received a 401 or expired in this tab.
     * @returns Promise that settles when local session cleanup or rehydration completes.
     */
    async (rejectedToken?: string): Promise<void> => {
      clearAllStoredPumiChats();
      if (gateway.clearSession) {
        const next = await gateway.clearSession(
          rejectedToken ?? snapshotRef.current.token,
        );
        publish(next);
      } else {
        publish({
          ...snapshotRef.current,
          token: '',
          account: null,
          ledger: null,
        });
      }
      setError('');
      updateErrorPhase('');
      setStale(false);
      setStaleMessage('');
      updatePendingRecovery(null);
    },
    [gateway],
  );

  const reload = useCallback(
    /** Runs the callback for the current operation. @returns Promise that settles when the operation finishes. */ (): Promise<void> => {
      if (reloadPromiseRef.current) {
        return reloadPromiseRef.current;
      }
      const initialLoad = snapshotRef.current.state === null;
      if (initialLoad) {
        setLoading(true);
      }
      setError('');
      const pendingReload = (
        /** Runs the callback for the current operation. @returns Promise that settles when the operation finishes. */ async () => {
          const activeToken = snapshotRef.current.token;
          try {
            const activeRecovery = pendingRecoveryRef.current;
            const loaded =
              activeRecovery && gateway.retryPendingRecovery
                ? await gateway.retryPendingRecovery(
                    activeRecovery,
                    activeToken,
                  )
                : await gateway.load();
            publish(loaded);
            setStale(false);
            setStaleMessage('');
            updatePendingRecovery(null);
            updateErrorPhase('');
          } catch (failure) {
            if (failure instanceof ApiError && failure.status === 401) {
              await clearSession(activeToken || undefined);
              return;
            }
            if (
              failure instanceof PostWriteRefreshError &&
              snapshotRef.current.state !== null
            ) {
              setStale(true);
              setStaleMessage(failure.message);
              updatePendingRecovery(failure.recoveryAction ?? null);
              return;
            }
            setError(
              failure instanceof Error
                ? failure.message
                : 'Chưa tải được dữ liệu.',
            );
            updateErrorPhase(
              errorPhaseRef.current === 'post-login' ? 'post-login' : 'reload',
            );
          } finally {
            reloadPromiseRef.current = null;
            if (initialLoad) {
              setLoading(false);
            }
          }
        }
      )();
      reloadPromiseRef.current = pendingReload;
      return pendingReload;
    },
    [gateway, clearSession],
  );

  const searchModerationAccounts = useCallback(
    /** Searches Moderator Portal accounts on the server and clears expired sessions on HTTP 401.
     * @param query Search query string.
     * @returns Matching user accounts.
     */
    async (query: string) => {
      if (!gateway.searchModerationAccounts) {
        throw new Error('Tìm kiếm máy chủ chưa được hỗ trợ.');
      }
      const activeToken = snapshotRef.current.token;
      try {
        return await gateway.searchModerationAccounts(activeToken, query);
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSession(activeToken || undefined);
        }
        throw failure;
      }
    },
    [gateway, clearSession],
  );

  const searchModerationActivity = useCallback(
    /** Queries sanitized Moderator Portal activity logs on the server and clears expired sessions on HTTP 401.
     * @param userId Optional target User ID filter.
     * @param eventKind Optional activity event kind filter.
     * @returns Matching sanitized user activity records.
     */
    async (
      userId?: string,
      eventKind?: import('./models/index').AccountActivity['event'],
    ) => {
      if (!gateway.searchModerationActivity) {
        throw new Error('Truy vấn nhật ký máy chủ chưa được hỗ trợ.');
      }
      const activeToken = snapshotRef.current.token;
      try {
        return await gateway.searchModerationActivity(
          activeToken,
          userId,
          eventKind,
        );
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSession(activeToken || undefined);
        }
        throw failure;
      }
    },
    [gateway, clearSession],
  );

  const refreshAfterWrite = useCallback(
    /** Refreshes the workspace after a direct adapter write without replacing the UI on read failure.
     * @returns Promise settling after refresh or marking workspace stale.
     */
    async (): Promise<void> => {
      const activeToken = snapshotRef.current.token;
      try {
        mutationEpochRef.current += 1;
        const loaded = await gateway.load();
        publish(loaded);
        setStale(false);
        setStaleMessage('');
        setError('');
        updateErrorPhase('');
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSession(activeToken || undefined);
          return;
        }
        setStale(true);
        setStaleMessage(DEFAULT_PARTIAL_WRITE_MESSAGE);
      }
    },
    [gateway, clearSession],
  );

  useEffect(
    /** Synchronizes this view with external state. @returns Cleanup callback when needed. */ () => {
      void Promise.resolve().then(reload);
      if (!gateway.subscribeExternalChanges) {
        return;
      }

      return gateway.subscribeExternalChanges(
        /** Synchronizes external cross-tab sandbox mutations or API session changes.
         * @param externalState External state used by this operation.
         * @param sessionSnapshot Optional synchronized workspace snapshot from another tab's login or logout.
         * @returns No value.
         */
        (externalState, sessionSnapshot) => {
          if (sessionSnapshot !== undefined) {
            publish(sessionSnapshot);
            setError('');
            updateErrorPhase('');
            setStale(false);
            setStaleMessage('');
            updatePendingRecovery(null);
            return;
          }
          setStale(true);
          setStaleMessage(DEFAULT_STALE_MESSAGE);
          const current = snapshotRef.current;
          publish({ ...current, state: externalState });
        },
        /** Runs the callback for the current operation.
         * @param message Message to display.
         * @returns No value.
         */
        (message) => {
          setError(message);
          updateErrorPhase('reload');
        },
      );
    },
    [gateway, reload],
  );

  useEffect(
    /** Synchronizes this view with external state. @returns Cleanup callback when needed. */ () => {
      const session = snapshot.state?.identities.sessions.find(
        /** Matches the record being looked up.
         * @param item Current item in the collection.
         * @returns Whether the record matches.
         */
        (item) => item.token === snapshot.token,
      );
      if (!session || !snapshot.token) {
        return;
      }

      const expiresAtMs = Date.parse(session.expiresAt);
      if (Number.isNaN(expiresAtMs)) {
        return;
      }

      let timer = 0;
      const maxDelayMs = 2147483647;

      /** Schedules the next timeout slice so 30-day sessions do not expire early at the 24.85-day 32-bit timer limit.
       * @returns No value.
       */
      function scheduleExpirySlice(): void {
        const remainingMs = expiresAtMs - Date.now();
        if (remainingMs <= 0) {
          void clearSession(snapshot.token);
          return;
        }
        timer = window.setTimeout(
          scheduleExpirySlice,
          Math.min(remainingMs, maxDelayMs),
        );
      }

      scheduleExpirySlice();

      return /** Runs the callback for the current operation. @returns No value. */ () =>
        window.clearTimeout(timer);
    },
    [snapshot.state, snapshot.token, clearSession],
  );

  const hasLedger = Boolean(snapshot.ledger);

  useEffect(
    /** Polls live workspace changes (incoming bank webhooks, multi-device updates, and notifications) without requiring a manual page reload. @returns Cleanup callback when needed. */ () => {
      if (
        !gateway.supportsNotificationsPolling ||
        (!gateway.pollLiveLedger && !gateway.pollNotifications) ||
        !snapshot.token ||
        snapshot.account?.role !== 'user'
      ) {
        return;
      }

      let active = true;
      let busy = false;
      let pendingReload = false;
      let lastForcedReload = -Infinity;
      const activeToken = snapshot.token;

      /** Applies a refreshed LedgerState onto the current WorkspaceSnapshot while keeping Phase2State synchronized.
       * @param nextLedger Fresh LedgerState read from the server.
       * @returns No value.
       */
      function applyLiveLedger(nextLedger: LedgerState): void {
        const current = snapshotRef.current;
        if (!current.ledger || !current.account) {
          return;
        }
        const nextState = current.state
          ? {
              ...current.state,
              ledgers: {
                ...current.state.ledgers,
                [current.account.id]: nextLedger,
              },
            }
          : null;
        const updated: WorkspaceSnapshot = {
          ...current,
          state: nextState,
          ledger: nextLedger,
        };
        snapshotRef.current = updated;
        setSnapshot(updated);
      }

      /** Polls server-side financial and notification changes if the tab is visible and idle.
       * @param onReturn Whether the window gained focus or the tab became visible.
       * @returns Promise that settles when the poll finishes.
       */
      async function refreshLiveWorkspace(onReturn = false): Promise<void> {
        if (document.hidden) return;
        const now = Date.now();
        const forceReload =
          onReturn &&
          !!gateway.pollLiveLedger &&
          now - lastForcedReload >= 60_000;
        if (busy) {
          pendingReload ||= forceReload;
          return;
        }
        busy = true;
        const epochAtStart = mutationEpochRef.current;
        try {
          if (gateway.pollLiveLedger) {
            if (forceReload) lastForcedReload = now;
            const nextLedger = await gateway.pollLiveLedger(
              activeToken,
              snapshotRef.current,
              forceReload,
            );
            if (
              active &&
              nextLedger &&
              epochAtStart === mutationEpochRef.current
            ) {
              applyLiveLedger(nextLedger);
            }
          } else if (gateway.pollNotifications) {
            const notifications = await gateway.pollNotifications(activeToken);
            if (
              active &&
              epochAtStart === mutationEpochRef.current &&
              snapshotRef.current.ledger
            ) {
              applyLiveLedger({
                ...snapshotRef.current.ledger,
                notifications,
              });
            }
          }
        } catch (failure) {
          if (active && failure instanceof ApiError && failure.status === 401) {
            await clearSession(activeToken);
          }
        } finally {
          busy = false;
          if (pendingReload) {
            pendingReload = false;
            if (active && epochAtStart === mutationEpochRef.current) {
              void refreshLiveWorkspace(true);
            }
          }
        }
      }

      const hasActiveSePayWallet = Boolean(
        snapshotRef.current.ledger?.sources.some(
          /** Checks whether the user owns an active SePay-linked source wallet. @param item Source wallet. @returns True when active and SePay-linked. */ (
            item,
          ) =>
            item.status === 'active' &&
            item.mode === 'linked' &&
            item.provider === 'sepay',
        ),
      );
      if (hasActiveSePayWallet && gateway.ensureBankWebhookHealth) {
        void gateway
          .ensureBankWebhookHealth(activeToken)
          .then(
            /** Refreshes workspace state after SePay webhook health check and backfill complete. @returns Promise settling after live poll. */ () =>
              refreshLiveWorkspace(),
          )
          .catch(
            /** Ignores transient background SePay health-check errors. @returns No value. */ () => {
              // ignore background health check error
            },
          );
      }

      const timer = window.setInterval(
        /** Triggers periodic live workspace polling. @returns No value. */ () => {
          void refreshLiveWorkspace();
        },
        8000,
      );

      /** Refreshes when the window regains focus or the tab becomes visible.
       * @returns No value.
       */
      const onFocus = () => {
        void refreshLiveWorkspace(true);
      };

      window.addEventListener('focus', onFocus);
      document.addEventListener('visibilitychange', onFocus);

      return /** Releases live workspace polling timers and listeners. @returns No value. */ () => {
        active = false;
        window.clearInterval(timer);
        window.removeEventListener('focus', onFocus);
        document.removeEventListener('visibilitychange', onFocus);
      };
    },
    [
      gateway,
      clearSession,
      snapshot.token,
      snapshot.account?.id,
      snapshot.account?.role,
      hasLedger,
    ],
  );

  /** Handles ensure writable for the current view.
   * @returns No value.
   */
  function ensureWritable(): void {
    if (stale) {
      throw new Error(staleMessage || DEFAULT_STALE_MESSAGE);
    }
  }

  /** Handles upgrade for the current view.
   * @returns Promise that settles when the operation finishes.
   */
  async function upgrade(): Promise<void> {
    if (!snapshotRef.current.migrationRaw || !gateway.upgradeLegacy) {
      return;
    }
    const next = await gateway.upgradeLegacy(snapshotRef.current.migrationRaw);
    publish(next);
    setError('');
    updateErrorPhase('');
  }

  /** Dispatches account.
   * @param command Requested operation.
   * @returns Result of type `Promise<AccountResult>`.
   */
  async function dispatchAccount(
    command: AccountCommand,
  ): Promise<AccountResult> {
    if (command.type !== 'account.logout') {
      ensureWritable();
    }
    mutationEpochRef.current += 1;
    const activeToken = snapshotRef.current.token;
    try {
      const { result, snapshot: next } = await gateway.dispatchAccount(
        command,
        snapshotRef.current,
      );
      publish(next);
      if (command.type === 'account.logout') {
        setStale(false);
        setStaleMessage('');
        updatePendingRecovery(null);
      }
      return result;
    } catch (failure) {
      if (failure instanceof PostLoginHydrateError) {
        publish({ ...snapshotRef.current, token: failure.token });
        setError(failure.message);
        updateErrorPhase('post-login');
        return {
          identities: snapshotRef.current.state?.identities ?? {
            accounts: [],
            sessions: [],
            challenges: [],
            activity: [],
            modActions: [],
            alerts: [],
          },
        };
      }
      if (failure instanceof PostWriteRefreshError) {
        setStale(true);
        setStaleMessage(failure.message);
        updatePendingRecovery(failure.recoveryAction ?? null);
        return {
          identities: snapshotRef.current.state?.identities ?? {
            accounts: [],
            sessions: [],
            challenges: [],
            activity: [],
            modActions: [],
            alerts: [],
          },
          error: failure.message,
        };
      }
      if (failure instanceof ApiError && failure.status === 401) {
        await clearSession(activeToken || undefined);
      }
      throw failure;
    }
  }

  /** Dispatches finance.
   * @param command Requested operation.
   * @returns Result of the operation.
   */
  async function dispatchFinance(
    command: FinanceCommand,
  ): Promise<LedgerState> {
    ensureWritable();
    mutationEpochRef.current += 1;
    const activeToken = snapshotRef.current.token;
    try {
      const next = await gateway.dispatchFinance(command, snapshotRef.current);
      publish(next);
      if (!next.ledger) {
        throw new Error('Không tìm thấy sổ tài chính.');
      }
      return next.ledger;
    } catch (failure) {
      if (failure instanceof PostWriteRefreshError) {
        setStale(true);
        setStaleMessage(failure.message);
        updatePendingRecovery(failure.recoveryAction ?? null);
      } else if (failure instanceof ApiError && failure.status === 401) {
        await clearSession(activeToken || undefined);
      }
      throw failure;
    }
  }

  /** Dispatches recurring.
   * @param command Requested operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function dispatchRecurring(command: RecurringCommand): Promise<void> {
    ensureWritable();
    mutationEpochRef.current += 1;
    const activeToken = snapshotRef.current.token;
    try {
      const next = await gateway.dispatchRecurring(
        command,
        snapshotRef.current,
      );
      publish(next);
    } catch (failure) {
      if (failure instanceof PostWriteRefreshError) {
        setStale(true);
        setStaleMessage(failure.message);
        updatePendingRecovery(failure.recoveryAction ?? null);
      } else if (failure instanceof ApiError && failure.status === 401) {
        await clearSession(activeToken || undefined);
      }
      throw failure;
    }
  }

  /** Records quick expense.
   * @param input Input to validate or process.
   * @returns Result of the operation.
   */
  function recordQuickExpense(input: ExpenseInput): Promise<LedgerState> {
    return dispatchFinance({
      type: 'recordExpense',
      operationId: input.operationId,
      amount: input.amount,
      sourceId: input.sourceId,
      purposeId: input.purposeId,
      date: input.date,
      note: input.note,
    });
  }

  /** Records quick allocation.
   * @param input Input to validate or process.
   * @returns Result of the operation.
   */
  function recordQuickAllocation(input: AllocationInput): Promise<LedgerState> {
    return dispatchFinance({
      type: 'allocateBudget',
      operationId: input.operationId,
      amount: input.amount,
      purposeId: input.purposeId,
    });
  }

  /** Handles reset for the current view.
   * @param scope Scope of the operation.
   * @param scenario Sandbox fixture to load.
   * @returns Promise that settles when the operation finishes.
   */
  async function reset(
    scope: 'ledger' | 'all',
    scenario?: TestScenario,
  ): Promise<void> {
    if (!gateway.resetSandbox) {
      throw new Error(
        'Thao tác này chỉ áp dụng cho môi trường bản mẫu cục bộ.',
      );
    }
    const next = await gateway.resetSandbox(
      scope,
      snapshotRef.current.token,
      scenario,
    );
    publish(next);
    setError('');
    updateErrorPhase('');
    setStale(false);
    setStaleMessage('');
    updatePendingRecovery(null);
  }

  return (
    <WorkspaceContext
      value={{
        state: snapshot.state,
        account: snapshot.account,
        ledger: snapshot.ledger,
        token: snapshot.token,
        loading,
        error,
        errorPhase,
        stale,
        staleMessage,
        pendingRecovery,
        migrationRaw: snapshot.migrationRaw,
        reload,
        refreshAfterWrite,
        clearSession,
        upgrade,
        dispatchAccount,
        searchModerationAccounts: gateway.searchModerationAccounts
          ? searchModerationAccounts
          : undefined,
        searchModerationActivity: gateway.searchModerationActivity
          ? searchModerationActivity
          : undefined,
        dispatchFinance,
        dispatchRecurring,
        recordQuickExpense,
        recordQuickAllocation,
        reset,
      }}
    >
      {children}
    </WorkspaceContext>
  );
}
