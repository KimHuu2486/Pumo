/** Purpose: Define the persistence-agnostic Workspace Gateway port unifying HTTP API and local sandbox adapters. */
import type { PostWriteRecoveryAction } from '../data/api-client';
import type { AccountCommand, AccountResult } from '../domain/phase2-accounts';
import type { FinanceCommand } from '../domain/phase2-finance';
import type { RecurringCommand } from '../domain/phase2-recurring';
import type { TestScenario } from '../data/phase2-test-fixtures';
import type {
  AccountActivity,
  LedgerState,
  LocalAccount,
  Phase2State,
} from '../models/index';

/** Snapshot returned when loading or mutating the active workspace session. */
export interface WorkspaceSnapshot {
  state: Phase2State | null;
  account: LocalAccount | null;
  ledger: LedgerState | null;
  token: string;
  migrationRaw: string | null;
}

/** Port abstracting workspace state persistence across REST API and local browser sandbox modes. */
export interface IWorkspaceGateway {
  readonly supportsNotificationsPolling: boolean;

  /** Loads the current session, account profile and ledger/moderation workspace. */
  load(): Promise<WorkspaceSnapshot>;

  searchModerationAccounts?(
    token: string,
    query: string,
  ): Promise<LocalAccount[]>;

  searchModerationActivity?(
    token: string,
    userId?: string,
    eventKind?: AccountActivity['event'],
  ): Promise<AccountActivity[]>;

  /** Executes an authentication, registration, profile or moderation command. */
  dispatchAccount(
    command: AccountCommand,
    currentSnapshot: WorkspaceSnapshot,
  ): Promise<{ result: AccountResult; snapshot: WorkspaceSnapshot }>;

  /** Executes a wallet, transaction, transfer, budget or goal command. */
  dispatchFinance(
    command: FinanceCommand,
    currentSnapshot: WorkspaceSnapshot,
  ): Promise<WorkspaceSnapshot>;

  /** Executes a recurring schedule, occurrence or notification read command. */
  dispatchRecurring(
    command: RecurringCommand,
    currentSnapshot: WorkspaceSnapshot,
  ): Promise<WorkspaceSnapshot>;

  /** Polls latest notifications without reloading the full financial state. */
  pollNotifications?(token: string): Promise<LedgerState['notifications']>;

  /** Polls wallet, transaction and notification changes or reloads the full ledger on request or day rollover. */
  pollLiveLedger?(
    token: string,
    currentSnapshot: WorkspaceSnapshot,
    forceReload?: boolean,
  ): Promise<LedgerState | null>;

  /** Triggers a best-effort SePay connection/webhook health check and backfill when the user owns active SePay wallets. */
  ensureBankWebhookHealth?(token: string): Promise<void>;

  /** Clears the active persisted session token without calling logout API. */
  clearSession?(rejectedToken?: string): Promise<WorkspaceSnapshot>;

  /** Retries a failed post-write follow-up operation (such as occurrence generation) and reloads workspace data. */
  retryPendingRecovery?(
    action: PostWriteRecoveryAction,
    token: string,
  ): Promise<WorkspaceSnapshot>;

  /** Upgrades a legacy v1 local ledger snapshot when running in sandbox mode. */
  upgradeLegacy?(migrationRaw: string): Promise<WorkspaceSnapshot>;

  /** Resets sandbox fixtures for deterministic manual testing. */
  resetSandbox?(
    scope: 'ledger' | 'all',
    token: string,
    scenario?: TestScenario,
  ): Promise<WorkspaceSnapshot>;

  /** Subscribes to external cross-tab mutations when backed by browser storage. */
  subscribeExternalChanges?(
    onExternalChange: (
      state: Phase2State | null,
      sessionSnapshot?: WorkspaceSnapshot,
    ) => void,
    onError: (message: string) => void,
  ): () => void;
}
