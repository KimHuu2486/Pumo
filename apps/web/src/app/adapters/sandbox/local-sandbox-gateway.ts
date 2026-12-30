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

export interface LocalSandboxGatewayOptions {
  storagePrefix?: string;
  autoLogin?: boolean;
}

const DEMO_LOGIN_EMAIL = 'kimhuu@example.com';
const DEMO_LOGIN_SECRET = 'PumoDemo!2026';

/** Creates a browser-persisted sandbox IWorkspaceGateway instance with optional namespace isolation and auto-login.
 * @param options Optional storage prefix and automatic demo session sign-in.
 * @returns Result of type `IWorkspaceGateway`.
 */
export function createLocalSandboxGateway(
  options: LocalSandboxGatewayOptions = {},
): IWorkspaceGateway {
  const prefix = options.storagePrefix ?? '';
  const stateKey = `${prefix}${PHASE2_STATE_KEY}`;
  const sessionKey = `${prefix}${PHASE2_SESSION_KEY}`;
  const storage = {
    /** Gets item from the scoped browser storage key.
     * @param key Key used to index the value.
     * @returns Result of type `string | null`.
     */
    getItem(key: string): string | null {
      return localStorage.getItem(`${prefix}${key}`);
    },
    /** Sets item on the scoped browser storage key.
     * @param key Key used to index the value.
     * @param value Value supplied by the caller.
     * @returns No value.
     */
    setItem(key: string, value: string): void {
      localStorage.setItem(`${prefix}${key}`, value);
    },
    /** Removes item from the scoped browser storage key.
     * @param key Key used to index the value.
     * @returns No value.
     */
    removeItem(key: string): void {
      localStorage.removeItem(`${prefix}${key}`);
    },
  };
  const repository = new LocalPhase2Repository(storage);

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

  /** Automatically sign in the public demo user when requested and no active session exists.
   * @param current Current loaded or reset snapshot.
   * @returns Authenticated snapshot or the original snapshot.
   */
  async function ensureAutoLogin(
    current: WorkspaceSnapshot,
  ): Promise<WorkspaceSnapshot> {
    if (
      import.meta.env.VITE_LAB_MODE !== 'true' &&
      import.meta.env.MODE !== 'test'
    ) {
      return current;
    }
    if (!options.autoLogin || !current.state || current.account) {
      return current;
    }
    const saved = await repository.account(
      {
        type: 'account.login',
        email: DEMO_LOGIN_EMAIL,
        password: DEMO_LOGIN_SECRET,
        portal: 'user',
      },
      '',
    );
    const nextToken = saved.result.session?.token ?? '';
    if (nextToken) {
      try {
        sessionStorage.setItem(sessionKey, nextToken);
      } catch {
        return toSnapshot(saved.state, nextToken, current.migrationRaw);
      }
    }
    return toSnapshot(saved.state, nextToken, current.migrationRaw);
  }

  return {
    supportsNotificationsPolling: false,

    /** Handles load for the current view.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async load(): Promise<WorkspaceSnapshot> {
      const loaded = await repository.load();
      const token = sessionStorage.getItem(sessionKey) ?? '';
      return ensureAutoLogin(toSnapshot(loaded.state, token, loaded.legacyRaw));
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
          sessionStorage.setItem(sessionKey, saved.result.session.token);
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
        sessionStorage.removeItem(sessionKey);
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
      sessionStorage.removeItem(sessionKey);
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
        sessionStorage.removeItem(sessionKey);
        nextToken = '';
      }
      return ensureAutoLogin(toSnapshot(nextState, nextToken, null));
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
        if (event.key === stateKey || event.key === null) {
          void repository
            .load()
            .then(
              /** Handles the resolved result. @param loaded Snapshot returned by the gateway. @returns Value for the next step. */ (
                loaded,
              ) => {
                const token = sessionStorage.getItem(sessionKey);
                if (token) {
                  const snapshot = toSnapshot(
                    loaded.state,
                    token,
                    loaded.legacyRaw,
                  );
                  if (!snapshot.account) {
                    sessionStorage.removeItem(sessionKey);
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
