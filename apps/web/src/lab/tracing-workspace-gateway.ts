/** Purpose: Decorate LocalSandboxGateway to capture real client observations alongside verified backend contract blueprints. */
import { createLocalSandboxGateway } from '../app/adapters/sandbox/local-sandbox-gateway';
import type {
  AccountCommand,
  AccountResult,
} from '../app/domain/phase2-accounts';
import type { FinanceCommand } from '../app/domain/phase2-finance';
import type { RecurringCommand } from '../app/domain/phase2-recurring';
import { getLedgerSummary } from '../app/domain/phase2-selectors';
import type { TestScenario } from '../app/data/phase2-test-fixtures';
import type {
  IWorkspaceGateway,
  WorkspaceSnapshot,
} from '../app/ports/workspace-gateway';
import {
  resolveAccountBlueprint,
  resolveFinanceBlueprint,
  resolveRecurringBlueprint,
} from './lab-contracts';
import { clearLabEvents, recordLabEvent } from './lab-store';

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

/** Format VND currency consistently for observation summaries.
 * @param value Amount in VND.
 * @returns Localized VND label.
 */
function formatMoney(value: number): string {
  return `${value.toLocaleString('vi-VN')} ₫`;
}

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

/** Summarize real client-observed ledger changes between two snapshots.
 * @param before Snapshot before execution.
 * @param after Snapshot after execution.
 * @param deduplicated Whether revision stayed unchanged for an idempotent replay.
 * @returns Concise Vietnamese observation summary.
 */
function buildDeltaSummary(
  before: WorkspaceSnapshot,
  after: WorkspaceSnapshot,
  deduplicated: boolean,
): string {
  if (deduplicated) {
    return 'Đã chặn ghi trùng · Số dư và revision giữ nguyên.';
  }
  const s0 = before.ledger ? getLedgerSummary(before.ledger) : null;
  const s1 = after.ledger ? getLedgerSummary(after.ledger) : null;
  if (!s0 || !s1) {
    return 'Hoàn tất thao tác cục bộ.';
  }
  const assetDelta = s1.assets - s0.assets;
  const unallocDelta = s1.unallocated - s0.unallocated;
  if (assetDelta === 0 && unallocDelta !== 0) {
    return `Tổng tài sản không đổi (${formatMoney(s1.assets)}) · Chưa phân bổ ${unallocDelta > 0 ? '+' : ''}${formatMoney(unallocDelta)}.`;
  }
  if (assetDelta !== 0) {
    return `Tổng tài sản ${assetDelta > 0 ? '+' : ''}${formatMoney(assetDelta)} → ${formatMoney(s1.assets)}.`;
  }
  return 'Số dư giữ nguyên sau thao tác.';
}

/** Create a namespaced, auto-signed-in local gateway decorated with contract tracing.
 * @param storagePrefix Browser storage namespace prefix (defaults to 'lab:').
 * @returns Decorated IWorkspaceGateway instance.
 */
export function createTracingSandboxGateway(
  storagePrefix = 'lab:',
): IWorkspaceGateway {
  const inner = createLocalSandboxGateway({
    storagePrefix,
    autoLogin: true,
  });

  return {
    supportsNotificationsPolling: inner.supportsNotificationsPolling,

    /** Load initial scoped demo session into Lab.
     * @returns Authenticated snapshot.
     */
    async load(): Promise<WorkspaceSnapshot> {
      return inner.load();
    },

    /** Dispatch account command and trace Identity contract blueprint.
     * @param command Requested account command.
     * @param current Snapshot before command.
     * @returns Command result and updated snapshot.
     */
    async dispatchAccount(
      command: AccountCommand,
      current: WorkspaceSnapshot,
    ): Promise<{ result: AccountResult; snapshot: WorkspaceSnapshot }> {
      const outcome = await inner.dispatchAccount(command, current);
      recordLabEvent({
        observation: {
          timestamp: new Date().toISOString(),
          deduplicated: false,
          revisionBefore: current.ledger?.revision ?? null,
          revisionAfter: outcome.snapshot.ledger?.revision ?? null,
          assetsBefore: current.ledger
            ? getLedgerSummary(current.ledger).assets
            : null,
          assetsAfter: outcome.snapshot.ledger
            ? getLedgerSummary(outcome.snapshot.ledger).assets
            : null,
          unallocatedBefore: current.ledger
            ? getLedgerSummary(current.ledger).unallocated
            : null,
          unallocatedAfter: outcome.snapshot.ledger
            ? getLedgerSummary(outcome.snapshot.ledger).unallocated
            : null,
          deltaSummary: 'Cập nhật phiên hoặc thông tin tài khoản cục bộ.',
        },
        blueprint: resolveAccountBlueprint(command),
      });
      return outcome;
    },

    /** Dispatch finance command with real UUID operationId and record before/after diffs.
     * @param command Requested finance command.
     * @param current Snapshot before command.
     * @returns Updated snapshot.
     */
    async dispatchFinance(
      command: FinanceCommand,
      current: WorkspaceSnapshot,
    ): Promise<WorkspaceSnapshot> {
      const enriched = attachOperationId(command);
      const next = await inner.dispatchFinance(enriched, current);
      const revBefore = current.ledger?.revision ?? null;
      const revAfter = next.ledger?.revision ?? null;
      const deduplicated =
        Boolean(enriched.operationId) &&
        revBefore !== null &&
        revAfter !== null &&
        revBefore === revAfter;
      const sBefore = current.ledger ? getLedgerSummary(current.ledger) : null;
      const sAfter = next.ledger ? getLedgerSummary(next.ledger) : null;

      recordLabEvent({
        observation: {
          timestamp: new Date().toISOString(),
          operationId: enriched.operationId,
          deduplicated,
          revisionBefore: revBefore,
          revisionAfter: revAfter,
          assetsBefore: sBefore?.assets ?? null,
          assetsAfter: sAfter?.assets ?? null,
          unallocatedBefore: sBefore?.unallocated ?? null,
          unallocatedAfter: sAfter?.unallocated ?? null,
          deltaSummary: buildDeltaSummary(current, next, deduplicated),
          replayableCommand: IDEMPOTENT_TYPES.has(enriched.type)
            ? enriched
            : undefined,
        },
        blueprint: resolveFinanceBlueprint(enriched),
      });
      return next;
    },

    /** Dispatch recurring/notification command and record contract blueprint.
     * @param command Requested recurring or notification command.
     * @param current Snapshot before command.
     * @returns Updated snapshot.
     */
    async dispatchRecurring(
      command: RecurringCommand,
      current: WorkspaceSnapshot,
    ): Promise<WorkspaceSnapshot> {
      const next = await inner.dispatchRecurring(command, current);
      recordLabEvent({
        observation: {
          timestamp: new Date().toISOString(),
          deduplicated: false,
          revisionBefore: current.ledger?.revision ?? null,
          revisionAfter: next.ledger?.revision ?? null,
          assetsBefore: current.ledger
            ? getLedgerSummary(current.ledger).assets
            : null,
          assetsAfter: next.ledger
            ? getLedgerSummary(next.ledger).assets
            : null,
          unallocatedBefore: current.ledger
            ? getLedgerSummary(current.ledger).unallocated
            : null,
          unallocatedAfter: next.ledger
            ? getLedgerSummary(next.ledger).unallocated
            : null,
          deltaSummary: 'Cập nhật lịch định kỳ hoặc trạng thái thông báo.',
        },
        blueprint: resolveRecurringBlueprint(command),
      });
      return next;
    },

    /** Reset Lab sandbox storage and clear recorded events.
     * @param scope Reset scope.
     * @param token Current session token.
     * @param scenario Optional deterministic scenario.
     * @returns Freshly seeded and signed-in snapshot.
     */
    async resetSandbox(
      scope: 'ledger' | 'all',
      token: string,
      scenario?: TestScenario,
    ): Promise<WorkspaceSnapshot> {
      clearLabEvents();
      if (!inner.resetSandbox) {
        return inner.load();
      }
      return inner.resetSandbox(scope, token, scenario);
    },
  };
}
