/** Purpose: Define the single unified React WorkspaceContext boundary and shared error formatter. */
import { createContext } from 'react';
import type {
  AllocationInput,
  ExpenseInput,
  LedgerState,
  LocalAccount,
  Phase2State,
} from './models/index';
import type { AccountCommand, AccountResult } from './domain/phase2-accounts';
import type { FinanceCommand } from './domain/phase2-finance';
import type { RecurringCommand } from './domain/phase2-recurring';
import type { PostWriteRecoveryAction } from './data/api-client';
import type { TestScenario } from './data/phase2-test-fixtures';

/** Shared workspace state and typed command dispatchers exposed to feature views. */
export interface WorkspaceContextValue {
  state: Phase2State | null;
  account: LocalAccount | null;
  ledger: LedgerState | null;
  token: string;
  loading: boolean;
  error: string;
  errorPhase: '' | 'post-login' | 'reload';
  stale: boolean;
  staleMessage: string;
  pendingRecovery: PostWriteRecoveryAction | null;
  migrationRaw: string | null;
  reload: () => Promise<void>;
  refreshAfterWrite: () => Promise<void>;
  searchModerationAccounts?: (
    query: string,
  ) => Promise<import('./models/index').LocalAccount[]>;
  searchModerationActivity?: (
    userId?: string,
    eventKind?: import('./models/index').AccountActivity['event'],
  ) => Promise<import('./models/index').AccountActivity[]>;
  clearSession: (rejectedToken?: string) => Promise<void>;
  upgrade: () => Promise<void>;
  dispatchAccount: (command: AccountCommand) => Promise<AccountResult>;
  dispatchFinance: (command: FinanceCommand) => Promise<LedgerState>;
  dispatchRecurring: (command: RecurringCommand) => Promise<void>;
  recordQuickExpense: (input: ExpenseInput) => Promise<LedgerState>;
  recordQuickAllocation: (input: AllocationInput) => Promise<LedgerState>;
  reset: (scope: 'ledger' | 'all', scenario?: TestScenario) => Promise<void>;
}

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(
  null,
);

/** Formats an unknown caught value into a Vietnamese user-facing message.
 * @param error Error used by this operation.
 * @returns Computed text.
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'Chưa thể lưu thay đổi. Vui lòng thử lại';
}
