/** Purpose: Provide a single Strategy-driven WorkspaceProvider decoupling React UI from HTTP or Sandbox persistence. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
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
  const [stale, setStale] = useState(false);
  const snapshotRef = useRef<WorkspaceSnapshot>(EMPTY_SNAPSHOT);
  const reloadPromiseRef = useRef<Promise<void> | null>(null);

  /** Handles publish for the current view.
   * @param next Value to apply after the update.
   * @returns No value.
   */
  function publish(next: WorkspaceSnapshot): void {
    snapshotRef.current = next;
    setSnapshot(next);
  }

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
            const loaded = await gateway.load();
            publish(loaded);
            setStale(false);
          } catch (failure) {
            setError(
              failure instanceof Error
                ? failure.message
                : 'Chưa tải được dữ liệu.',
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
    [gateway],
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
          const current = snapshotRef.current;
          publish({ ...current, state: externalState });
        },
        /** Runs the callback for the current operation.
         * @param message Message to display.
         * @returns No value.
         */
        (message) => setError(message),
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

      const timeoutMs = Math.min(
        Math.max(0, Date.parse(session.expiresAt) - Date.now()),
        2147483647,
      );
      const timer = window.setTimeout(
        /** Runs the callback for the current operation. @returns No value. */ () => {
          publish({
            ...snapshotRef.current,
            token: '',
            account: null,
            ledger: null,
          });
        },
        timeoutMs,
      );

      return /** Runs the callback for the current operation. @returns No value. */ () =>
        window.clearTimeout(timer);
    },
    [snapshot.state, snapshot.token],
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
        try {
          const notifications = await poll(activeToken);
          if (active && snapshotRef.current.ledger) {
            publish({
              ...snapshotRef.current,
              ledger: { ...snapshotRef.current.ledger, notifications },
            });
          }
        } catch {
          // Transient background poll errors are ignored until the next cycle.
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
      throw new Error('Dữ liệu đã thay đổi ở tab khác. Vui lòng tải lại.');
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
  }

  /** Dispatches account.
   * @param command Requested operation.
   * @returns Result of type `Promise<AccountResult>`.
   */
  async function dispatchAccount(
    command: AccountCommand,
  ): Promise<AccountResult> {
    ensureWritable();
    const { result, snapshot: next } = await gateway.dispatchAccount(
      command,
      snapshotRef.current,
    );
    publish(next);
    return result;
  }

  /** Dispatches finance.
   * @param command Requested operation.
   * @returns Result of the operation.
   */
  async function dispatchFinance(
    command: FinanceCommand,
  ): Promise<LedgerState> {
    ensureWritable();
    const next = await gateway.dispatchFinance(command, snapshotRef.current);
    publish(next);
    if (!next.ledger) {
      throw new Error('Không tìm thấy sổ tài chính.');
    }
    return next.ledger;
  }

  /** Dispatches recurring.
   * @param command Requested operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function dispatchRecurring(command: RecurringCommand): Promise<void> {
    ensureWritable();
    const next = await gateway.dispatchRecurring(command, snapshotRef.current);
    publish(next);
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
        stale,
        migrationRaw: snapshot.migrationRaw,
        reload,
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
