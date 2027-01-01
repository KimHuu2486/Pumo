/** Purpose: Scope the Lab sandbox and supply operation IDs for replayable mutations. */
import { createLocalSandboxGateway } from '../app/adapters/sandbox/local-sandbox-gateway';
import type { FinanceCommand } from '../app/domain/phase2-finance';
import type { IWorkspaceGateway } from '../app/ports/workspace-gateway';

const IDEMPOTENT_TYPES = new Set<FinanceCommand['type']>([
  'recordExpense',
  'recordIncome',
  'transferSources',
  'allocateBudget',
  'reclaimAllocation',
  'transferAllocation',
  'fundGoal',
  'withdrawGoal',
]);

/** Ensure supported finance mutations carry a real UUID operationId for honest idempotency replay.
 * @param command Outgoing finance command.
 * @returns Command guaranteed to carry an operationId when supported.
 */
export function attachOperationId(command: FinanceCommand): FinanceCommand {
  if (!IDEMPOTENT_TYPES.has(command.type) || command.operationId) {
    return command;
  }
  return { ...command, operationId: crypto.randomUUID() };
}

/** Create a scoped sandbox. The activity adapter owns request history.
 * @param storagePrefix Lab storage namespace.
 * @returns Sandbox gateway.
 */
export function createLabSandboxGateway(
  storagePrefix = 'lab:',
): IWorkspaceGateway {
  const inner = createLocalSandboxGateway({ storagePrefix, autoLogin: true });
  return {
    supportsNotificationsPolling: inner.supportsNotificationsPolling,
    load: inner.load,
    dispatchAccount: inner.dispatchAccount,
    dispatchRecurring: inner.dispatchRecurring,
    resetSandbox: inner.resetSandbox,
    /** Supply an ID only for supported commands without one. @param command Finance request. @param current Current workspace. @returns Updated workspace. */
    async dispatchFinance(command, current) {
      return inner.dispatchFinance(attachOperationId(command), current);
    },
  };
}
