/** Purpose: Provide a single Strategy-driven WorkspaceProvider decoupling React UI from HTTP or Sandbox persistence. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import {
  ApiError,
  PostLoginHydrateError,
  type PostWriteRecoveryAction,
  PostWriteRefreshError,
} from './data/api-client';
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
    /** Clears persisted session credentials and transitions to unauthenticated state.
     * @returns Promise that settles when local session is cleared.
     */
    async (): Promise<void> => {
      if (gateway.clearSession) {
        const cleared = await gateway.clearSession();
        publish(cleared);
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
          try {
            const activeRecovery = pendingRecoveryRef.current;
            const loaded =
              activeRecovery && gateway.retryPendingRecovery
                ? await gateway.retryPendingRecovery(
                    activeRecovery,
                    snapshotRef.current.token,
                  )
                : await gateway.load();
            publish(loaded);
            setStale(false);
            setStaleMessage('');
            updatePendingRecovery(null);
            updateErrorPhase('');
          } catch (failure) {
            if (failure instanceof ApiError && failure.status === 401) {
              await clearSession();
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

  const refreshAfterWrite = useCallback(
    /** Refreshes the workspace after a direct adapter write without replacing the UI on read failure.
     * @returns Promise settling after refresh or marking workspace stale.
     */
    async (): Promise<void> => {
      try {
        const loaded = await gateway.load();
        publish(loaded);
        setStale(false);
        setStaleMessage('');
        setError('');
        updateErrorPhase('');
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSession();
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
        /** Runs the callback for the current operation.
         * @param externalState External state used by this operation.
         * @returns No value.
         */
        (externalState) => {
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
          void clearSession();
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

  useEffect(
    /** Synchronizes this view with external state. @returns Cleanup callback when needed. */ () => {
      if (
        !gateway.supportsNotificationsPolling ||
        !gateway.pollNotifications ||
        !snapshot.token ||
        snapshot.account?.role !== 'user'
      ) {
        return;
      }

      let active = true;
      let busy = false;
      const poll = gateway.pollNotifications.bind(gateway);
      const activeToken = snapshot.token;

      /** Refreshes notifications.
       * @returns Promise that settles when the operation finishes.
       */
      async function refreshNotifications(): Promise<void> {
        if (document.hidden || busy) {
          return;
        }
        busy = true;
        const epochAtStart = mutationEpochRef.current;
        try {
          const notifications = await poll(activeToken);
          if (
            active &&
            epochAtStart === mutationEpochRef.current &&
            snapshotRef.current.ledger
          ) {
            const updated: WorkspaceSnapshot = {
              ...snapshotRef.current,
              ledger: { ...snapshotRef.current.ledger, notifications },
            };
            snapshotRef.current = updated;
            setSnapshot(updated);
          }
        } catch (failure) {
          if (active && failure instanceof ApiError && failure.status === 401) {
            await clearSession();
          }
        } finally {
          busy = false;
        }
      }

      const timer = window.setInterval(
        /** Runs the callback for the current operation. @returns No value. */ () => {
          void refreshNotifications();
        },
        15000,
      );
      /** Handles on focus for the current view.
       * @returns No value.
       */
      const onFocus = () => {
        void refreshNotifications();
      };
      window.addEventListener('focus', onFocus);

      return /** Runs the callback for the current operation. @returns No value. */ () => {
        active = false;
        window.clearInterval(timer);
        window.removeEventListener('focus', onFocus);
      };
    },
    [
      gateway,
      clearSession,
      snapshot.token,
      snapshot.account?.id,
      snapshot.account?.role,
      snapshot.ledger?.transactions,
      snapshot.ledger?.occurrences,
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
        await clearSession();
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
        await clearSession();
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
        await clearSession();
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
