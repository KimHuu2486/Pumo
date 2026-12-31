/** Purpose: Shared finance error types, validation helpers, entity lookups and allocation primitives. */
import { moneySchema } from '../models/index';
import { apiMode, businessNow } from '../data/api-client';
import { MAX_API_MONEY_VND } from './money';
import type {
  BudgetPlan,
  LedgerGoal,
  LedgerPurpose,
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../models/index';
import {
  getLedgerSourceBalance,
  getLedgerSummary,
  getManualUsage,
} from './phase2-selectors';

export type TransactionInput = {
  amount: number;
  sourceId: string;
  purposeId?: string;
  goalId?: string;
  date: string;
  time?: string;
  note: string;
  origin?: 'manual' | 'pumi';
};

export type Identity = { operationId?: string };
export type FinanceCommand = Identity &
  (
    | ({ type: 'recordExpense' | 'recordIncome' } & TransactionInput)
    | {
        type: 'transferSources';
        time?: string;
        fromSourceId: string;
        toSourceId: string;
        amount: number;
        date: string;
        note: string;
      }
    | { type: 'deleteTransferSources'; transferId: string }
    | {
        type: 'updateTransaction';
        transactionId: string;
        amount?: number;
        sourceId?: string;
        purposeId?: string;
        goalId?: string;
        transactionType?: 'income' | 'expense';
        date?: string;
        time?: string;
        note?: string;
      }
    | { type: 'deleteTransaction'; transactionId: string }
    | {
        type: 'createSource';
        id: string;
        name: string;
        openingBalance: number;
        sourceType?: 'cash' | 'bank' | 'ewallet';
        color?: string;
        icon?: string;
      }
    | {
        type: 'updateSource';
        sourceId: string;
        name?: string;
        active?: boolean;
        sourceType?: 'cash' | 'bank' | 'ewallet';
        confirmedBalanceVnd?: number;
      }
    | {
        type: 'createPurpose';
        id: string;
        name: string;
        kind: 'income' | 'expense';
        color?: string;
        icon?: string;
      }
    | {
        type: 'updatePurpose';
        purposeId: string;
        name?: string;
        kind?: 'income' | 'expense';
        active?: boolean;
      }
    | { type: 'customizeWallet'; walletId: string; color: string; icon: string }
    | { type: 'archiveWallet'; walletId: string }
    | { type: 'deleteArchivedWallet'; walletId: string }
    | { type: 'deleteUnusedPurpose'; purposeId: string }
    | { type: 'restoreWallet'; walletId: string; name?: string }
    | {
        type: 'unlinkSource';
        walletId: string;
        accountId: string;
        balance: number;
      }
    | { type: 'expireWallets' }
    | {
        type: 'convertLegacyReserve';
        id: string;
        name: string;
        target: number;
        dueDate?: string;
      }
    | {
        type: 'createGoal';
        id: string;
        name: string;
        target: number;
        color?: string;
        icon?: string;
        dueDate?: string;
        auto?: boolean;
        priority?: number;
        plannedAmount?: number;
      }
    | {
        type: 'updateGoal';
        goalId: string;
        name?: string;
        target?: number;
        color?: string;
        icon?: string;
        dueDate?: string;
        auto?: boolean;
        priority?: number;
        plannedAmount?: number;
      }
    | { type: 'fundGoal' | 'withdrawGoal'; goalId: string; amount: number }
    | { type: 'completeGoal' | 'cancelGoal'; goalId: string }
    | { type: 'deleteGoal'; goalId: string }
    | {
        type: 'allocateBudget' | 'reclaimAllocation';
        purposeId: string;
        amount: number;
        periodId?: string;
      }
    | {
        type: 'transferAllocation';
        fromPurposeId: string;
        toPurposeId: string;
        amount: number;
      }
    | { type: 'rebalanceBudget' }
    | { type: 'saveBudgetPlan'; plan: BudgetPlan }
    | { type: 'processDuePeriods' }
    | {
        type: 'linkSource';
        id: string;
        name: string;
        linkedAccountId: string;
        balance: number;
        initialBalance?: number;
        sourceType?: 'bank' | 'ewallet';
        provider?: 'sepay' | 'xepay';
      }
    | {
        type: 'receiveSyncBatch';
        sourceId: string;
        batchId: string;
        version: number;
        balance: number;
        transactions: SyncTransaction[];
        confirmedBalanceVnd?: number;
      }
    | {
        type: 'classifyTransaction';
        transactionId: string;
        purposeId?: string;
        goalId?: string;
        skip?: boolean;
        rememberPattern?: string;
      }
    | {
        type: 'batchClassifyTransactions';
        items: {
          transactionId: string;
          purposeId?: string;
          skip?: boolean;
        }[];
      }
    | {
        type: 'upsertClassificationRule';
        pattern: string;
        purposeId: string;
      }
    | { type: 'deleteClassificationRule'; ruleId: string }
    | {
        type: 'pairLinkedManual';
        transactionId: string;
        manualSourceId: string;
      }
    | {
        type: 'pairLinkedTransactions';
        transactionId: string;
        counterpartId: string;
      }
  );

export interface SyncTransaction {
  externalId: string;
  type: 'income' | 'expense';
  amount: number;
  occurredAt: string;
  note: string;
}

export class FinanceError extends Error {
  /** Construct a stable domain error. @param code Category. @param message Explanation. @returns Error instance. */
  constructor(
    public readonly code:
      | 'validation'
      | 'insufficient-funds'
      | 'insufficient-unallocated'
      | 'quota'
      | 'read-only'
      | 'conflict'
      | 'invalid-state',
    message: string,
  ) {
    super(message);
    this.name = 'FinanceError';
  }
}

/** Throw a typed error. @param code Category. @param message Explanation. @returns Never. */
export function fail(code: FinanceError['code'], message: string): never {
  throw new FinanceError(code, message);
}

/** Per-wallet balance ceiling shared with the .NET API (10^15 VND). */
export const MAX_SOURCE_BALANCE_VND = 1_000_000_000_000_000;

/** Validate an operation amount. @param value Amount. @returns Nothing. */
export function amount(value: number): void {
  if (apiMode) {
    if (!Number.isSafeInteger(value) || value < 1 || value > MAX_API_MONEY_VND)
      fail(
        'validation',
        'Số tiền phải là số nguyên từ 1 đến 1.000.000.000.000.000',
      );
    return;
  }
  if (!moneySchema.safeParse(value).success)
    fail('validation', 'Số tiền phải là số nguyên từ 1 đến 999.999.999');
}

/** Validate a trimmed entity name. @param value Input. @returns Trimmed name. */
export function name(value: string): string {
  const trimmed = value.trim();
  const maxLen = apiMode ? 100 : 80;
  if (trimmed.length < 1 || trimmed.length > maxLen)
    fail('validation', `Tên phải có 1–${maxLen} ký tự`);
  return trimmed;
}

/** Validate a note length against active mode bounds. @param value Raw note. @returns Nothing. */
export function checkNoteLength(value: string): void {
  const maxNoteLen = apiMode ? 500 : 200;
  if (value.length > maxNoteLen)
    fail('validation', `Ghi chú tối đa ${maxNoteLen} ký tự`);
}

/** Locate a source regardless of lifecycle. @param state Ledger. @param id Identifier. @returns Source. */
export function findSource(state: LedgerState, id: string): LedgerSource {
  for (const source of state.sources) if (source.id === id) return source;
  return fail('validation', 'Không tìm thấy ví nguồn');
}

/** Locate a purpose. @param state Ledger. @param id Identifier. @returns Purpose. */
export function findPurpose(state: LedgerState, id: string): LedgerPurpose {
  for (const purpose of state.purposes) if (purpose.id === id) return purpose;
  return fail('validation', 'Không tìm thấy ví mục đích');
}

/** Locate either wallet type. @param state Ledger. @param id Identifier. @returns Wallet. */
export function findWallet(
  state: LedgerState,
  id: string,
): LedgerSource | LedgerPurpose {
  for (const wallet of [...state.sources, ...state.purposes])
    if (wallet.id === id) return wallet;
  return fail('validation', 'Không tìm thấy ví');
}

/** Require active manual source for editable money. @param state Ledger. @param id Source identifier. @returns Source. */
export function manualSource(state: LedgerState, id: string): LedgerSource {
  const source = findSource(state, id);
  if (!source.active || source.status !== 'active' || source.mode !== 'manual')
    fail('read-only', 'Chỉ ghi vào ví thủ công đang hoạt động');
  return source;
}

/** Require a selectable purpose with matching type. @param state Ledger. @param id Purpose identifier. @param kind Expected type. @returns Purpose. */
export function activePurpose(
  state: LedgerState,
  id: string,
  kind: 'income' | 'expense',
): LedgerPurpose {
  const purpose = findPurpose(state, id);
  if (!purpose.active || purpose.status !== 'active' || purpose.kind !== kind)
    fail('validation', 'Mục đích không phù hợp');
  return purpose;
}

/** Locate a goal. @param state Ledger. @param id Identifier. @param includeDeleted Whether to allow a deleted goal. @returns Goal. */
export function findGoal(
  state: LedgerState,
  id: string,
  includeDeleted = false,
): LedgerGoal {
  for (const goal of state.goals)
    if (goal.id === id && (includeDeleted || !goal.deletedAt)) return goal;
  return fail('validation', 'Không tìm thấy mục tiêu');
}

/** Require an open goal. @param state Ledger. @param id Identifier. @returns Goal. */
export function activeGoal(state: LedgerState, id: string): LedgerGoal {
  const goal = findGoal(state, id);
  if (goal.status !== 'active') fail('read-only', 'Mục tiêu đã đóng');
  return goal;
}

/** Find a transaction. @param state Ledger. @param id Identifier. @returns Transaction. */
export function findTransaction(
  state: LedgerState,
  id: string,
): LedgerTransaction {
  for (const tx of state.transactions) if (tx.id === id) return tx;
  return fail('validation', 'Không tìm thấy giao dịch');
}

/** Require a unique never-reused entity identifier. @param state Ledger. @param id New identifier. @returns Nothing. */
export function assertNewId(state: LedgerState, id: string): void {
  if (!id) fail('validation', 'Thiếu mã định danh');
  for (const entity of [
    ...state.sources,
    ...state.purposes,
    ...state.goals,
    ...state.transactions,
    ...state.allocations,
  ])
    if (entity.id === id) fail('conflict', 'Mã định danh đã tồn tại');
}

/** Generate deterministic candidate-local IDs. @param state Ledger. @param prefix Namespace. @returns Unique identifier. */
export function nextId(state: LedgerState, prefix: string): string {
  let counter =
    state.transactions.length +
    state.allocations.length +
    state.sources.length +
    state.goals.length +
    state.revision +
    1;
  while (true) {
    const id = `${prefix}-${counter}`;
    let exists = state.deletedTransferIds?.includes(id) ?? false;
    for (const entity of [
      ...state.transactions,
      ...state.allocations,
      ...state.sources,
      ...state.purposes,
      ...state.goals,
    ])
      if (
        entity.id === id ||
        ('transferId' in entity && entity.transferId === id)
      )
        exists = true;
    if (!exists) return id;
    counter++;
  }
}

/** Enforce combined wallet cap including archived wallets. @param state Ledger. @returns Nothing. */
export function checkWalletCap(state: LedgerState): void {
  let count = 0;
  for (const wallet of [...state.sources, ...state.purposes])
    if (wallet.status !== 'deleted') count++;
  if (count >= 100) fail('quota', 'Đã đạt giới hạn 100 ví');
}

/** Charge successful new manual operation by execution day. @param state Candidate ledger. @returns Nothing. */
export function chargeQuota(state: LedgerState): void {
  const day = businessNow().slice(0, 10);
  const used = getManualUsage(state, day);
  if (used >= 200) fail('quota', 'Đã đạt 200 giao dịch thủ công trong ngày');
  state.manualUsage[day] = used + 1;
}

/** Require assets that are not already reserved. @param state Ledger. @param value Amount. @returns Nothing. */
export function requireAvailable(state: LedgerState, value: number): void {
  const summary = getLedgerSummary(state);
  if (summary.shortfall > 0 || summary.unallocated < value)
    fail('insufficient-unallocated', 'Tiền chưa phân bổ không đủ');
}

/** Keep legacy display scalar synchronized with authoritative goals. @param state Candidate. @returns Nothing. */
export function synchronizeGoalTotal(state: LedgerState): void {
  state.reservedGoalAmount = state.legacyReservedGoalAmount;
  for (const goal of state.goals) state.reservedGoalAmount += goal.held;
}

/** Check all manual balances after edits or deletion. @param state Candidate. @returns Nothing. */
export function validateBalances(state: LedgerState): void {
  for (const source of state.sources)
    if (source.mode === 'manual') {
      const balance = getLedgerSourceBalance(state, source.id);
      if (!Number.isSafeInteger(balance) || balance < 0)
        fail('insufficient-funds', 'Số dư nguồn tiền không đủ sau thay đổi');
    }
}

/** Collect hex colors currently assigned to active purpose wallets and active goals. @param state Ledger candidate. @returns Active palette color list. */
export function activePaletteColors(state: LedgerState): string[] {
  const colors: string[] = [];
  for (const purpose of state.purposes)
    if (purpose.active && purpose.status === 'active')
      colors.push(purpose.color);
  for (const goal of state.goals)
    if (goal.status === 'active') colors.push(goal.color);
  return colors;
}

/** Check unique normalized purpose names per type. @param state Ledger. @param value Name. @param kind Type. @param except Existing identifier. @returns Nothing. */
export function uniquePurposeName(
  state: LedgerState,
  value: string,
  kind: 'income' | 'expense',
  except?: string,
): void {
  const normalized = name(value).normalize('NFC').toLocaleLowerCase('vi');
  for (const purpose of state.purposes)
    if (
      purpose.id !== except &&
      purpose.status !== 'deleted' &&
      purpose.kind === kind &&
      purpose.name.normalize('NFC').toLocaleLowerCase('vi') === normalized
    )
      fail('conflict', 'Tên mục đích cùng loại đã tồn tại');
}

/** Disable target automation without reenabling it upon restore. @param state Candidate. @param id Target. @returns Nothing. */
export function disablePlanTarget(state: LedgerState, id: string): void {
  if (state.budgetPlan)
    for (const item of state.budgetPlan.items)
      if (item.targetId === id) item.auto = false;
  for (const goal of state.goals) if (goal.id === id) goal.auto = false;
}

/** Append a signed budget adjustment. @param state Candidate. @param purposeId Purpose. @param value Signed amount. @param kind History kind. @param operationId Operation. @returns Nothing. */
export function allocation(
  state: LedgerState,
  purposeId: string,
  value: number,
  kind: LedgerState['allocations'][number]['kind'],
  operationId?: string,
): void {
  if (value === 0) return;
  state.allocations.push({
    id: nextId(state, 'allocation'),
    ...(operationId ? { operationId } : {}),
    purposeId,
    amount: value,
    kind,
    periodId: state.period.id,
    createdAt: businessNow(),
  });
}

/** Determine target priority from the approved plan or entity ordering. @param state Ledger. @param id Target. @returns Priority, smaller first. */
export function priority(state: LedgerState, id: string): number {
  if (state.budgetPlan)
    for (const item of state.budgetPlan.items)
      if (item.targetId === id) return item.priority;
  if (apiMode) return Number.MAX_SAFE_INTEGER;
  for (const goal of state.goals) if (goal.id === id) return goal.priority;
  for (let i = 0; i < state.purposes.length; i++)
    if (state.purposes[i]!.id === id) return i;
  return 100000;
}

/** Record goal funding/reclaim in the same allocation history without manufacturing cash flow. @param state Candidate ledger. @param goalId Goal. @param value Signed reservation change. @param kind Operation category. @param operationId Optional operation identity. @param planned Optional automatic planned amount. @returns Nothing. */
export function goalAllocation(
  state: LedgerState,
  goalId: string,
  value: number,
  kind: LedgerState['allocations'][number]['kind'],
  operationId?: string,
  planned?: number,
): void {
  if (value === 0 && kind !== 'auto') return;
  state.allocations.push({
    id: nextId(state, 'goal-allocation'),
    purposeId: '',
    goalId,
    amount: value,
    kind,
    periodId: state.period.id,
    createdAt: businessNow(),
    ...(operationId ? { operationId } : {}),
    ...(planned !== undefined
      ? {
          planned,
          actual: Math.max(value, 0),
          missing: Math.max(planned - value, 0),
        }
      : {}),
  });
}
