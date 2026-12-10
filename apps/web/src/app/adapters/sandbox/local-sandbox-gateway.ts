/** Purpose: Implement IWorkspaceGateway over LocalPhase2Repository for offline browser sandbox and deterministic test fixtures. */
import {
  LocalPhase2Repository,
  PHASE2_SESSION_KEY,
  PHASE2_STATE_KEY,
} from '../../data/phase2-repository';
import type { TestScenario } from '../../data/phase2-test-fixtures';
import {
  resolveAccountSession,
  type AccountCommand,
  type AccountResult,
} from '../../domain/phase2-accounts';
import type { FinanceCommand } from '../../domain/phase2-finance';
import type { RecurringCommand } from '../../domain/phase2-recurring';
import type { Phase2State } from '../../models/index';
import type {
  IWorkspaceGateway,
  WorkspaceSnapshot,
} from '../../ports/workspace-gateway';

const BROWSER_STORAGE = {
  /** Gets item.
   * @param key Key used to index the value.
   * @returns Result of type `string | null`.
   */
  getItem(key: string): string | null {
    return localStorage.getItem(key);
  },
  /** Sets item.
   * @param key Key used to index the value.
   * @param value Value supplied by the caller.
   * @returns No value.
   */
  setItem(key: string, value: string): void {
    localStorage.setItem(key, value);
  },
  /** Handles remove item for the current view.
   * @param key Key used to index the value.
   * @returns No value.
   */
  removeItem(key: string): void {
    localStorage.removeItem(key);
  },
};

/** Creates a browser-persisted sandbox IWorkspaceGateway instance.
 * @returns Result of type `IWorkspaceGateway`.
 */
export function createLocalSandboxGateway(): IWorkspaceGateway {
  const repository = new LocalPhase2Repository(BROWSER_STORAGE);

  /** Handles to snapshot for the current view.
   * @param state State used by this operation.
   * @param token Session token for the authenticated request.
   * @param migrationRaw Stored legacy workspace data.
   * @returns Result of type `WorkspaceSnapshot`.
   */
  function toSnapshot(
    state: Phase2State | null,
    token: string,
    migrationRaw: string | null = null,
  ): WorkspaceSnapshot {
    const account = state
      ? resolveAccountSession(state.identities, token, repository.now())
      : null;
    const ledger =
      state && account?.role === 'user'
        ? (state.ledgers[account.id] ?? null)
        : null;

    return {
      state,
      account,
      ledger,
      token,
      migrationRaw,
    };
  }

  return {
    supportsNotificationsPolling: false,

    /** Handles load for the current view.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async load(): Promise<WorkspaceSnapshot> {
      const loaded = await repository.load();
      const token = sessionStorage.getItem(PHASE2_SESSION_KEY) ?? '';
      return toSnapshot(loaded.state, token, loaded.legacyRaw);
    },

    /** Dispatches account.
     * @param command Requested operation.
     * @param current Workspace snapshot before the operation.
     * @returns Result of the operation.
     */
    async dispatchAccount(
      command: AccountCommand,
      current: WorkspaceSnapshot,
    ): Promise<{ result: AccountResult; snapshot: WorkspaceSnapshot }> {
      const saved = await repository.account(command, current.token);
      let nextToken = current.token;

      if (saved.result.session) {
        try {
          sessionStorage.setItem(
            PHASE2_SESSION_KEY,
            saved.result.session.token,
          );
        } catch {
          throw new Error('Chưa thể lưu phiên đăng nhập. Vui lòng thử lại');
        }
        nextToken = saved.result.session.token;
      } else if (
        !resolveAccountSession(
          saved.state.identities,
          current.token,
          repository.now(),
        )
      ) {
        sessionStorage.removeItem(PHASE2_SESSION_KEY);
        nextToken = '';
      }

      return {
        result: saved.result,
        snapshot: toSnapshot(saved.state, nextToken, current.migrationRaw),
      };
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
      const nextState = await repository.finance(
        command,
        current.token,
        current.state?.revision,
      );
      const snapshot = toSnapshot(
        nextState,
        current.token,
        current.migrationRaw,
      );
      if (!snapshot.ledger) {
        throw new Error('Không tìm thấy sổ tài chính.');
      }
      return snapshot;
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
      const nextState = await repository.recurring(
        command,
        current.token,
        current.state?.revision,
      );
      return toSnapshot(nextState, current.token, current.migrationRaw);
    },

    /** Handles upgrade legacy for the current view.
     * @param migrationRaw Stored legacy workspace data.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async upgradeLegacy(migrationRaw: string): Promise<WorkspaceSnapshot> {
      const nextState = await repository.upgrade(migrationRaw);
      sessionStorage.removeItem(PHASE2_SESSION_KEY);
      return toSnapshot(nextState, '', null);
    },

    /** Handles reset sandbox for the current view.
     * @param scope Scope of the operation.
     * @param token Session token for the authenticated request.
     * @param scenario Sandbox fixture to load.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async resetSandbox(
      scope: 'ledger' | 'all',
      token: string,
      scenario?: TestScenario,
    ): Promise<WorkspaceSnapshot> {
      const nextState = await repository.reset(scope, token, scenario);
      let nextToken = token;
      if (scope === 'all') {
        sessionStorage.removeItem(PHASE2_SESSION_KEY);
        nextToken = '';
      }
      return toSnapshot(nextState, nextToken, null);
    },

    /** Handles subscribe external changes for the current view.
     * @param onExternalChange On external change used by this operation.
     * @param onError On error used by this operation.
     * @returns Result of the operation.
     */
    subscribeExternalChanges(
      onExternalChange: (
        state: Phase2State | null,
        sessionSnapshot?: WorkspaceSnapshot,
      ) => void,
      onError: (message: string) => void,
    ): () => void {
      /** Handles storage.
       * @param event Event dispatched by the current control.
       * @returns No value.
       */
      function handleStorage(event: StorageEvent): void {
        if (event.key === PHASE2_STATE_KEY || event.key === null) {
          void repository
            .load()
            .then(
              /** Handles the resolved result. @param loaded Snapshot returned by the gateway. @returns Value for the next step. */ (
                loaded,
              ) => {
                const token = sessionStorage.getItem(PHASE2_SESSION_KEY);
                if (token) {
                  const snapshot = toSnapshot(
                    loaded.state,
                    token,
                    loaded.legacyRaw,
                  );
                  if (!snapshot.account) {
                    sessionStorage.removeItem(PHASE2_SESSION_KEY);
                    onExternalChange(loaded.state, { ...snapshot, token: '' });
                    return;
                  }
                }
                onExternalChange(loaded.state);
              },
            )
            .catch(
              /** Handles a rejected asynchronous operation. @param failure Error raised by the operation. @returns Recovery result, if any. */ (
                failure: unknown,
              ) =>
                onError(
                  failure instanceof Error
                    ? failure.message
                    : 'Không đọc được dữ liệu.',
                ),
            );
        }
      }

      window.addEventListener('storage', handleStorage);
      return /** Runs the callback for the current operation. @returns No value. */ () =>
        window.removeEventListener('storage', handleStorage);
    },
  };
}
