/** Purpose: Render route-scoped workspace modals and define shared dialog state types. */
import type { JSX } from 'react';
import { AllocationDialog } from '../../features/budgets/AllocationDialog';
import {
  buildTargetLookup,
  type PlanningTransferPrefill,
} from '../../features/budgets/planning-helpers';
import { PlanningActionModal } from '../../features/budgets/PlanningActionModal';
import { PendingQueueModal } from '../../features/overview/PendingQueueModal';
import { ExpenseDialog } from '../../features/wallets/ExpenseDialog';
import { TransactionQuickModal } from '../../features/wallets/TransactionQuickModal';
import type { TestScenario } from '../data/phase2-test-fixtures';
import type { FinanceCommand } from '../domain/phase2-finance';
import {
  getLedgerSummary,
  isActionablePendingTransaction,
} from '../domain/phase2-selectors';
import type { LedgerState } from '../models/index';
import { LogoutScopeDialog, ResetSandboxDialog } from './GlobalDialogs';

export type WorkspaceDialogKind =
  | 'expense'
  | 'allocation'
  | 'transfer'
  | 'transaction'
  | 'pending-queue'
  | 'reset'
  | 'logout';

export interface RouteDialogState {
  routeKey: string;
  dialog: WorkspaceDialogKind | null;
  expenseGoalId?: string;
  allocationTargetId?: string;
  fixedAllocationTarget?: boolean;
  allocationAmount?: string;
  transferPrefill?: PlanningTransferPrefill;
  transactionId?: string;
}

/** Renders active route-scoped dialogs for the authenticated user shell.
 * @param props Current ledger, dialog state and action callbacks.
 * @returns Rendered modal elements or null.
 */
export function WorkspaceDialogs({
  ledger,
  routeKey,
  dialog,
  routeDialog,
  allocationTargetId,
  allocationInitialAmount,
  transferPending,
  setTransferPending,
  dispatchFinance,
  onOpenTransaction,
  onClose,
  onSuccess,
  onConfirmReset,
  onConfirmLogout,
}: {
  ledger: LedgerState;
  routeKey: string;
  dialog: WorkspaceDialogKind | null;
  routeDialog: RouteDialogState | null;
  allocationTargetId: string | undefined;
  allocationInitialAmount: string;
  transferPending: boolean;
  setTransferPending: (pending: boolean) => void;
  dispatchFinance: (command: FinanceCommand) => Promise<void>;
  onOpenTransaction: (transactionId: string) => void;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onConfirmReset: (
    scope: 'ledger' | 'all',
    scenario: TestScenario,
  ) => Promise<void>;
  onConfirmLogout: (scope: 'current' | 'all') => Promise<void>;
}): JSX.Element {
  return (
    <>
      {dialog === 'expense' && (
        <ExpenseDialog
          state={ledger}
          initialGoalId={
            routeDialog?.routeKey === routeKey
              ? routeDialog.expenseGoalId
              : undefined
          }
          onClose={onClose}
          onSuccess={onSuccess}
        />
      )}
      {dialog === 'transaction' &&
        routeDialog?.routeKey === routeKey &&
        routeDialog.transactionId && (
          <TransactionQuickModal
            ledger={ledger}
            transactionId={routeDialog.transactionId}
            dispatch={dispatchFinance}
            onClose={onClose}
            onSuccess={onSuccess}
          />
        )}
      {dialog === 'pending-queue' && (
        <PendingQueueModal
          title="Giao dịch chờ phân loại"
          subtitle="Chọn một giao dịch để gán ví mục đích, ghép chuyển khoản nội bộ hoặc mục tiêu ngay tại chỗ."
          transactions={ledger.transactions
            .filter(
              /** Keep actionable pending bank transactions. @param tx Transaction row. @returns Match flag. */ (
                tx,
              ) => isActionablePendingTransaction(ledger, tx),
            )
            .sort(
              /** Sort pending entries newest first. @param a First entry. @param b Second entry. @returns Order value. */ (
                a,
                b,
              ) => b.occurredAt.localeCompare(a.occurredAt),
            )}
          sourceNames={
            new Map(
              ledger.sources.map(
                /** Map source ID to name. @param source Source wallet. @returns Tuple. */ (
                  source,
                ) => [source.id, source.name],
              ),
            )
          }
          onSelectTransaction={onOpenTransaction}
          onClose={onClose}
        />
      )}
      {dialog === 'allocation' && (
        <AllocationDialog
          state={ledger}
          purposeId={allocationTargetId}
          fixedTarget={
            routeDialog?.routeKey === routeKey &&
            routeDialog.fixedAllocationTarget
          }
          initialAmount={allocationInitialAmount}
          onClose={onClose}
          onSuccess={onSuccess}
        />
      )}
      {dialog === 'transfer' &&
        routeDialog?.routeKey === routeKey &&
        routeDialog.transferPrefill && (
          <PlanningActionModal
            mode="transfer"
            selectedId=""
            transferPrefill={routeDialog.transferPrefill}
            ledger={ledger}
            summary={getLedgerSummary(ledger)}
            targetLookup={buildTargetLookup(ledger)}
            dispatch={dispatchFinance}
            onPendingChange={setTransferPending}
            onClose={
              /** Closes transfer modal when no save is in flight. @returns No value. */ () => {
                if (!transferPending) onClose();
              }
            }
            onSuccess={onSuccess}
          />
        )}
      {dialog === 'reset' && (
        <ResetSandboxDialog onClose={onClose} onConfirm={onConfirmReset} />
      )}
      {dialog === 'logout' && (
        <LogoutScopeDialog onClose={onClose} onSelectScope={onConfirmLogout} />
      )}
    </>
  );
}
