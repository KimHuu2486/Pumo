/** Purpose: Apply named finance operations atomically to an owner ledger without storage or UI dependencies. */
import { dateSchema, moneySchema } from '../models/index';
import { apiMode, businessNow } from '../data/api-client';
import { addCalendarDays } from './dates';
import { MAX_API_MONEY_VND } from './money';
import { reconcileOccurrenceLinks } from './phase2-recurring';
import { INCOME_PURPOSE_COLOR, nextPaletteColor } from './palette';
import {
  apiLedgerStateSchema,
  ledgerStateSchema,
  getFinanceFingerprint,
  type LedgerState,
  type LedgerSource,
  type LedgerPurpose,
  type LedgerTransaction,
  type LedgerGoal,
  type BudgetPlan,
} from '../models/index';
import {
  getLedgerBudget,
  getLedgerSourceBalance,
  getLedgerSummary,
  getManualUsage,
} from './phase2-selectors';
type Identity = { operationId?: string };
type TransactionInput = {
  amount: number;
  sourceId: string;
  purposeId?: string;
  goalId?: string;
  date: string;
  time?: string;
  note: string;
  origin?: 'manual' | 'pumi';
};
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
      }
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
/** Validate and atomically apply a finance operation. @param ledger Current committed ledger. @param command Named operation. @returns New candidate, or unchanged ledger on exact retry/no work. */
export function applyFinance(
  ledger: LedgerState,
  command: FinanceCommand,
): LedgerState {
  const fingerprint =
    command.type === 'recordExpense' || command.type === 'recordIncome'
      ? getFinanceFingerprint({
          type: command.type,
          amount: command.amount,
          sourceId: command.sourceId,
          purposeId: command.purposeId ?? '',
          goalId: command.goalId,
          date: command.date,
          time: command.time ?? '18:00',
          note: command.note.trim(),
          origin: command.origin ?? 'manual',
        })
      : getFinanceFingerprint(command);
  if (command.operationId)
    for (const receipt of ledger.receipts)
      if (receipt.operationId === command.operationId) {
        if (receipt.fingerprint !== fingerprint)
          fail('conflict', 'Mã thao tác đã dùng cho nội dung khác');
        return ledger;
      }
  const state = structuredClone(ledger);
  const before = JSON.stringify(state);
  execute(state, command);
  synchronizeGoalTotal(state);
  const reconciled = reconcileOccurrenceLinks(state);
  if (JSON.stringify(reconciled) === before) return ledger;
  if (command.operationId)
    reconciled.receipts.push({
      operationId: command.operationId,
      fingerprint,
    });
  reconciled.revision += 1;
  const checked = (
    apiMode ? apiLedgerStateSchema : ledgerStateSchema
  ).safeParse(reconciled);
  if (!checked.success)
    throw new FinanceError('invalid-state', 'Dữ liệu tài chính không hợp lệ');
  return checked.data;
}
/** Execute one validated command on a private candidate. @param state Candidate. @param command Operation. @returns Nothing. */
function execute(state: LedgerState, command: FinanceCommand): void {
  switch (command.type) {
    case 'recordExpense':
    case 'recordIncome':
      record(
        state,
        command,
        command.type === 'recordExpense' ? 'expense' : 'income',
      );
      return;
    case 'transferSources':
      transfer(state, command);
      return;
    case 'deleteTransferSources':
      deleteTransferSources(state, command.transferId);
      return;
    case 'updateTransaction':
      updateTransaction(state, command);
      return;
    case 'deleteTransaction':
      deleteTransaction(state, command.transactionId);
      return;
    case 'createSource':
      createSource(state, command);
      return;
    case 'updateSource': {
      const source = findSource(state, command.sourceId);
      if (source.status !== 'active') fail('read-only', 'Ví không hoạt động');
      if (command.name !== undefined) source.name = name(command.name);
      if (command.sourceType !== undefined) {
        if (source.mode === 'linked')
          fail('read-only', 'Ví liên kết chỉ được đổi tên');
        source.sourceType = command.sourceType;
      }
      if (command.confirmedBalanceVnd !== undefined) {
        // BUG-07 (#118): only the owner's confirmed balance releases a SePay reconciliation lock.
        if (source.mode !== 'linked' || source.provider !== 'sepay')
          fail('validation', 'Chỉ xác nhận số dư cho ví SePay đã liên kết');
        if (
          !Number.isSafeInteger(command.confirmedBalanceVnd) ||
          command.confirmedBalanceVnd < 0 ||
          command.confirmedBalanceVnd > MAX_SOURCE_BALANCE_VND
        )
          fail('validation', 'Số dư xác nhận không hợp lệ');
        source.linkedBalance = command.confirmedBalanceVnd;
        source.balanceConfirmedAt = currentBusinessNow(state);
        source.awaitingReconciliation = false;
        delete source.excludeBalanceUntil;
      }
      if (command.active === false) archiveWallet(state, source.id);
      return;
    }
    case 'createPurpose':
      createPurpose(state, command);
      return;
    case 'updatePurpose':
      updatePurpose(state, command);
      return;
    case 'customizeWallet': {
      const wallet = findWallet(state, command.walletId);
      if (wallet.status !== 'active') fail('read-only', 'Ví không hoạt động');
      if (!command.color.trim() || !command.icon.trim())
        fail('validation', 'Chọn biểu tượng và màu');
      wallet.color = command.color;
      wallet.icon = command.icon;
      return;
    }
    case 'archiveWallet':
      archiveWallet(state, command.walletId);
      return;
    case 'restoreWallet':
      restoreWallet(state, command.walletId, command.name);
      return;
    case 'unlinkSource': {
      const source = findSource(state, command.walletId);
      // BUG-07 (#118): a SePay wallet awaiting reconciliation may unlink with the owner's bank balance.
      const sePayReconciling =
        source.provider === 'sepay' && source.awaitingReconciliation;
      if (
        source.status !== 'active' ||
        source.mode !== 'linked' ||
        (source.awaitingReconciliation && !sePayReconciling) ||
        source.linkedAccountId !== command.accountId ||
        (!sePayReconciling && source.linkedBalance !== command.balance) ||
        !Number.isSafeInteger(command.balance) ||
        command.balance < 0 ||
        command.balance > MAX_SOURCE_BALANCE_VND
      )
        fail(
          'conflict',
          'Đồng bộ và kiểm tra lại số dư trước khi ngắt liên kết.',
        );
      source.mode = 'manual';
      const net =
        getLedgerSourceBalance(state, source.id) - source.openingBalance;
      source.openingBalance = command.balance - net;
      source.unlinkedAt = currentBusinessNow(state);
      delete source.linkedAt;
      delete source.linkedAccountId;
      delete source.linkedBalance;
      delete source.balanceConfirmedAt;
      delete source.excludeBalanceUntil;
      source.awaitingReconciliation = false;
      if (!state.lastSourceId) state.lastSourceId = source.id;
      return;
    }
    case 'expireWallets':
      for (const wallet of [...state.sources, ...state.purposes])
        if (
          wallet.status === 'archived' &&
          wallet.expiresAt &&
          Date.parse(wallet.expiresAt) <= Date.parse(currentBusinessNow(state))
        ) {
          wallet.status = 'deleted';
          wallet.active = false;
        }
      return;
    case 'convertLegacyReserve': {
      const held = state.legacyReservedGoalAmount;
      if (held <= 0) fail('validation', 'Không có khoản dành cũ để chuyển');
      if (command.target < held)
        fail('validation', 'Mốc mục tiêu phải ít nhất bằng khoản dành cũ');
      execute(state, { ...command, type: 'createGoal' });
      const goal = findGoal(state, command.id);
      goal.held = held;
      state.legacyReservedGoalAmount = 0;
      return;
    }
    case 'createGoal': {
      assertNewId(state, command.id);
      amount(command.target);
      if (command.color !== undefined && !command.color.trim())
        fail('validation', 'Chọn màu mục tiêu');
      if (command.icon !== undefined && !command.icon.trim())
        fail('validation', 'Chọn biểu tượng mục tiêu');
      state.goals.push({
        id: command.id,
        name: name(command.name),
        target: command.target,
        held: 0,
        used: 0,
        status: 'active',
        auto: command.auto ?? false,
        priority: command.priority ?? state.goals.length,
        plannedAmount: command.plannedAmount ?? 0,
        color: command.color ?? nextPaletteColor(activePaletteColors(state)),
        icon: command.icon ?? 'target',
        ...(command.dueDate ? { dueDate: command.dueDate } : {}),
      });
      return;
    }
    case 'updateGoal': {
      const goal = activeGoal(state, command.goalId);
      if (command.name !== undefined) goal.name = name(command.name);
      // BUG-17 / CHG-08 (#118): an unchanged target never blocks editing an overspent goal's appearance.
      if (command.target !== undefined && command.target !== goal.target) {
        amount(command.target);
        if (command.target < goal.held + goal.used)
          fail(
            'validation',
            'Hạn mức mục tiêu không được thấp hơn số tiền đã tích lũy và đã chi',
          );
        goal.target = command.target;
      }
      if (command.color !== undefined) {
        if (!command.color.trim()) fail('validation', 'Chọn màu mục tiêu');
        goal.color = command.color;
      }
      if (command.icon !== undefined) {
        if (!command.icon.trim())
          fail('validation', 'Chọn biểu tượng mục tiêu');
        goal.icon = command.icon;
      }
      if (command.dueDate !== undefined)
        goal.dueDate = dateSchema.parse(command.dueDate);
      if (command.auto !== undefined) goal.auto = command.auto;
      if (command.priority !== undefined) goal.priority = command.priority;
      if (command.plannedAmount !== undefined)
        goal.plannedAmount = command.plannedAmount;
      return;
    }
    case 'fundGoal': {
      const goal = activeGoal(state, command.goalId);
      amount(command.amount);
      requireAvailable(state, command.amount);
      goal.held += command.amount;
      goalAllocation(
        state,
        goal.id,
        command.amount,
        'supplement',
        command.operationId,
      );
      return;
    }
    case 'withdrawGoal': {
      const goal = activeGoal(state, command.goalId);
      amount(command.amount);
      if (command.amount > goal.held)
        fail('validation', 'Số tiền vượt phần đang dành');
      goal.held -= command.amount;
      goalAllocation(
        state,
        goal.id,
        -command.amount,
        'reclaim',
        command.operationId,
      );
      return;
    }
    case 'completeGoal':
    case 'cancelGoal': {
      const goal = findGoal(state, command.goalId);
      if (goal.status !== 'active') return;
      goalAllocation(
        state,
        goal.id,
        -goal.held,
        'reclaim',
        command.operationId,
      );
      goal.held = 0;
      goal.auto = false;
      goal.status = command.type === 'completeGoal' ? 'completed' : 'cancelled';
      disablePlanTarget(state, goal.id);
      const today = currentBusinessNow(state).slice(0, 10);
      for (const schedule of state.schedules) {
        if (schedule.targetType === 'goal' && schedule.targetId === goal.id) {
          schedule.targetType = 'none';
          delete schedule.targetId;
        }
      }
      for (const occurrence of state.occurrences) {
        if (
          occurrence.targetType === 'goal' &&
          occurrence.targetId === goal.id &&
          occurrence.status === 'pending' &&
          occurrence.dueDate > today
        ) {
          occurrence.targetType = 'none';
          delete occurrence.targetId;
        }
      }
      return;
    }
    case 'deleteGoal': {
      const goal = findGoal(state, command.goalId, true);
      if (goal.deletedAt) return;
      if (goal.status !== 'cancelled')
        fail('validation', 'Chỉ xóa được mục tiêu đã hủy.');
      if (goal.held !== 0)
        fail('validation', 'Không thể xóa mục tiêu còn tiền đang dành.');
      goal.deletedAt = currentBusinessNow(state);
      return;
    }
    case 'allocateBudget': {
      const purpose = activePurpose(state, command.purposeId, 'expense');
      amount(command.amount);
      requireAvailable(state, command.amount);
      if (command.periodId && command.periodId !== state.period.id)
        fail('validation', 'Chỉ cấp thêm vào kỳ hiện tại');
      allocation(
        state,
        purpose.id,
        command.amount,
        'supplement',
        command.operationId,
      );
      return;
    }
    case 'reclaimAllocation': {
      activePurpose(state, command.purposeId, 'expense');
      amount(command.amount);
      if (command.amount > getLedgerBudget(state, command.purposeId).remaining)
        fail('validation', 'Chỉ thu hồi phần chưa chi');
      allocation(
        state,
        command.purposeId,
        -command.amount,
        'reclaim',
        command.operationId,
      );
      return;
    }
    case 'transferAllocation': {
      activePurpose(state, command.fromPurposeId, 'expense');
      activePurpose(state, command.toPurposeId, 'expense');
      amount(command.amount);
      if (command.fromPurposeId === command.toPurposeId)
        fail('validation', 'Chọn hai mục đích khác nhau');
      if (
        command.amount > getLedgerBudget(state, command.fromPurposeId).remaining
      )
        fail('validation', 'Ngân sách không đủ');
      allocation(
        state,
        command.fromPurposeId,
        -command.amount,
        'transfer',
        command.operationId,
      );
      allocation(
        state,
        command.toPurposeId,
        command.amount,
        'transfer',
        command.operationId,
      );
      return;
    }
    case 'rebalanceBudget':
      rebalance(state, false);
      return;
    case 'saveBudgetPlan':
      saveBudgetPlan(state, command.plan);
      return;
    case 'processDuePeriods':
      processDuePeriods(state);
      return;
    case 'linkSource':
      linkSource(state, command);
      return;
    case 'receiveSyncBatch':
      receiveSyncBatch(state, command);
      return;
    case 'classifyTransaction':
      classify(state, command);
      return;
    case 'pairLinkedManual':
      pairManual(state, command);
      return;
    case 'pairLinkedTransactions':
      pairLinked(state, command);
      return;
  }
}
/** Throw a typed error. @param code Category. @param message Explanation. @returns Never. */
function fail(code: FinanceError['code'], message: string): never {
  throw new FinanceError(code, message);
}
/** Per-wallet balance ceiling shared with the .NET API (10^15 VND). */
const MAX_SOURCE_BALANCE_VND = 1_000_000_000_000_000;

/** Validate an operation amount. @param value Amount. @returns Nothing. */
function amount(value: number): void {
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
function name(value: string): string {
  const trimmed = value.trim();
  const maxLen = apiMode ? 100 : 80;
  if (trimmed.length < 1 || trimmed.length > maxLen)
    fail('validation', `Tên phải có 1–${maxLen} ký tự`);
  return trimmed;
}
/** Validate a note length against active mode bounds. @param value Raw note. @returns Nothing. */
function checkNoteLength(value: string): void {
  const maxNoteLen = apiMode ? 500 : 200;
  if (value.length > maxNoteLen)
    fail('validation', `Ghi chú tối đa ${maxNoteLen} ký tự`);
}
/** Locate a source regardless of lifecycle. @param state Ledger. @param id Identifier. @returns Source. */
function findSource(state: LedgerState, id: string): LedgerSource {
  for (const source of state.sources) if (source.id === id) return source;
  return fail('validation', 'Không tìm thấy ví nguồn');
}
/** Locate a purpose. @param state Ledger. @param id Identifier. @returns Purpose. */
function findPurpose(state: LedgerState, id: string): LedgerPurpose {
  for (const purpose of state.purposes) if (purpose.id === id) return purpose;
  return fail('validation', 'Không tìm thấy ví mục đích');
}
/** Locate either wallet type. @param state Ledger. @param id Identifier. @returns Wallet. */
function findWallet(
  state: LedgerState,
  id: string,
): LedgerSource | LedgerPurpose {
  for (const wallet of [...state.sources, ...state.purposes])
    if (wallet.id === id) return wallet;
  return fail('validation', 'Không tìm thấy ví');
}
/** Require active manual source for editable money. @param state Ledger. @param id Source identifier. @returns Source. */
function manualSource(state: LedgerState, id: string): LedgerSource {
  const source = findSource(state, id);
  if (!source.active || source.status !== 'active' || source.mode !== 'manual')
    fail('read-only', 'Chỉ ghi vào ví thủ công đang hoạt động');
  return source;
}
/** Require a selectable purpose with matching type. @param state Ledger. @param id Purpose identifier. @param kind Expected type. @returns Purpose. */
function activePurpose(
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
function findGoal(
  state: LedgerState,
  id: string,
  includeDeleted = false,
): LedgerGoal {
  for (const goal of state.goals)
    if (goal.id === id && (includeDeleted || !goal.deletedAt)) return goal;
  return fail('validation', 'Không tìm thấy mục tiêu');
}
/** Require an open goal. @param state Ledger. @param id Identifier. @returns Goal. */
function activeGoal(state: LedgerState, id: string): LedgerGoal {
  const goal = findGoal(state, id);
  if (goal.status !== 'active') fail('read-only', 'Mục tiêu đã đóng');
  return goal;
}
/** Find a transaction. @param state Ledger. @param id Identifier. @returns Transaction. */
function findTransaction(state: LedgerState, id: string): LedgerTransaction {
  for (const tx of state.transactions) if (tx.id === id) return tx;
  return fail('validation', 'Không tìm thấy giao dịch');
}
/** Require a unique never-reused entity identifier. @param state Ledger. @param id New identifier. @returns Nothing. */
function assertNewId(state: LedgerState, id: string): void {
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
function nextId(state: LedgerState, prefix: string): string {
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
function checkWalletCap(state: LedgerState): void {
  let count = 0;
  for (const wallet of [...state.sources, ...state.purposes])
    if (wallet.status !== 'deleted') count++;
  if (count >= 100) fail('quota', 'Đã đạt giới hạn 100 ví');
}
/** Resolve the authoritative Vietnam (UTC+7) timestamp for sandbox or API ledger execution. @param state Ledger snapshot. @returns ISO timestamp with +07:00 offset. */
function currentBusinessNow(state: LedgerState): string {
  return apiMode ? state.demoNow : businessNow();
}
/** Validate supported nonfuture calendar date and run due period rollover when entering a new period. @param state Ledger. @param date Calendar date. @returns Nothing. */
function transactionDate(state: LedgerState, date: string): void {
  if (
    !dateSchema.safeParse(date).success ||
    date > currentBusinessNow(state).slice(0, 10)
  )
    fail('validation', 'Ngày giao dịch không hợp lệ');
  if (apiMode) return;
  for (const period of state.periods)
    if (period.start <= date && period.end >= date) return;
  if (date > state.period.end) {
    processDuePeriods(state);
    for (const period of state.periods)
      if (period.start <= date && period.end >= date) return;
  }
  fail('validation', 'Ngày chưa có kỳ ngân sách');
}
/** Charge successful new manual operation by execution day. @param state Candidate ledger. @returns Nothing. */
function chargeQuota(state: LedgerState): void {
  const day = currentBusinessNow(state).slice(0, 10);
  const used = getManualUsage(state, day);
  if (used >= 200) fail('quota', 'Đã đạt 200 giao dịch thủ công trong ngày');
  state.manualUsage[day] = used + 1;
}
/** Require assets that are not already reserved. @param state Ledger. @param value Amount. @returns Nothing. */
function requireAvailable(state: LedgerState, value: number): void {
  const summary = getLedgerSummary(state);
  if (summary.shortfall > 0 || summary.unallocated < value)
    fail('insufficient-unallocated', 'Tiền chưa phân bổ không đủ');
}
/** Keep legacy display scalar synchronized with authoritative goals. @param state Candidate. @returns Nothing. */
function synchronizeGoalTotal(state: LedgerState): void {
  state.reservedGoalAmount = state.legacyReservedGoalAmount;
  for (const goal of state.goals) state.reservedGoalAmount += goal.held;
}
/** Append a manual transaction and apply its target exactly once. @param state Candidate. @param input Money fields. @param kind Direction. @returns Created row. */
function record(
  state: LedgerState,
  input: Identity & TransactionInput,
  kind: 'expense' | 'income',
): LedgerTransaction {
  amount(input.amount);
  manualSource(state, input.sourceId);
  transactionDate(state, input.date);
  const occurredAt = transactionTimestamp(state, input.date, input.time);
  checkNoteLength(input.note.trim());
  if (input.goalId && input.purposeId)
    fail('validation', 'Chọn một mục đích hoặc mục tiêu');
  if (input.goalId && kind !== 'expense')
    fail('validation', 'Mục tiêu chỉ dùng cho chi');
  if (input.goalId) activeGoal(state, input.goalId);
  else if (input.purposeId) activePurpose(state, input.purposeId, kind);
  else if (kind === 'expense')
    fail('validation', 'Chọn mục đích hoặc mục tiêu');
  if (
    kind === 'expense' &&
    getLedgerSourceBalance(state, input.sourceId) < input.amount
  )
    fail('insufficient-funds', 'Số dư nguồn tiền không đủ');
  chargeQuota(state);
  let sequence = 0;
  for (const tx of state.transactions)
    sequence = Math.max(sequence, tx.sequence);
  const tx: LedgerTransaction = {
    id: nextId(state, kind),
    ...(input.operationId ? { operationId: input.operationId } : {}),
    amount: input.amount,
    type: kind,
    sourceId: input.sourceId,
    purposeId: input.purposeId ?? '',
    ...(input.goalId ? { goalId: input.goalId } : {}),
    occurredAt,
    createdAt: currentBusinessNow(state),
    note: input.note.trim(),
    sequence: sequence + 1,
    internal: false,
    origin: input.origin ?? 'manual',
    classification: 'confirmed',
  };
  applyGoalSpend(state, tx);
  state.transactions.push(tx);
  state.lastSourceId = input.sourceId;
  return tx;
}
/** Apply spending and remember the reserved portion that can be restored. @param state Candidate. @param tx Transaction. @returns Nothing. */
function applyGoalSpend(state: LedgerState, tx: LedgerTransaction): void {
  if (!tx.goalId) return;
  const goal = activeGoal(state, tx.goalId);
  tx.reservedPortion = Math.min(goal.held, tx.amount);
  goal.held -= tx.reservedPortion;
  goal.used += tx.amount;
}
/** Undo only the reserved portion of a goal expense, respecting closed status. @param state Candidate. @param tx Transaction. @returns Nothing. */
function undoGoalSpend(state: LedgerState, tx: LedgerTransaction): void {
  if (!tx.goalId) return;
  const goal = findGoal(state, tx.goalId);
  goal.used -= tx.amount;
  if (goal.status === 'active') goal.held += tx.reservedPortion ?? 0;
}
/** Append both manual transfer legs with a single quota receipt. @param state Candidate. @param command Transfer fields. @returns Nothing. */
function transfer(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'transferSources' }>,
): void {
  amount(command.amount);
  const occurredAt = transactionTimestamp(state, command.date, command.time);
  manualSource(state, command.fromSourceId);
  manualSource(state, command.toSourceId);
  if (command.fromSourceId === command.toSourceId)
    fail('validation', 'Chọn hai ví nguồn khác nhau');
  checkNoteLength(command.note);
  if (getLedgerSourceBalance(state, command.fromSourceId) < command.amount)
    fail('insufficient-funds', 'Số dư nguồn tiền không đủ');
  chargeQuota(state);
  const transferId = nextId(state, 'transfer');
  appendTransferLeg(
    state,
    command.fromSourceId,
    'expense',
    command.amount,
    occurredAt,
    command.note,
    transferId,
    command.operationId,
  );
  appendTransferLeg(
    state,
    command.toSourceId,
    'income',
    command.amount,
    occurredAt,
    command.note,
    transferId,
    command.operationId,
  );
}
/** Append one internal manual leg. @param state Candidate. @param sourceId Source. @param kind Direction. @param value Amount. @param occurredAt Exact transfer timestamp. @param note Note. @param transferId Group. @param operationId Receipt identity. @returns Created leg. */
function appendTransferLeg(
  state: LedgerState,
  sourceId: string,
  kind: 'income' | 'expense',
  value: number,
  occurredAt: string,
  note: string,
  transferId: string,
  operationId?: string,
): LedgerTransaction {
  let sequence = 0;
  for (const tx of state.transactions)
    sequence = Math.max(sequence, tx.sequence);
  const tx: LedgerTransaction = {
    id: nextId(state, 'transfer-leg'),
    ...(operationId ? { operationId } : {}),
    sourceId,
    type: kind,
    amount: value,
    purposeId: '',
    occurredAt,
    createdAt: currentBusinessNow(state),
    note,
    sequence: sequence + 1,
    internal: true,
    transferId,
    origin: 'manual',
    classification: 'confirmed',
  };
  state.transactions.push(tx);
  return tx;
}

/** Finds the outgoing and incoming legs eligible for pair deletion. @param state Current ledger. @param transferId Transfer pair identifier. @returns The manual pair, when eligible. */
export function getManualTransferPair(
  state: LedgerState,
  transferId: string,
): [LedgerTransaction, LedgerTransaction] | undefined {
  const legs = state.transactions.filter(
    /** Matches rows in the requested pair. @param entry Ledger entry. @returns Whether the row belongs to the pair. */
    (entry) => entry.transferId === transferId,
  );
  if (legs.length !== 2) return undefined;
  const outgoing = legs.find(
    /** Identifies the sending leg. @param entry Ledger entry. @returns Whether money leaves the wallet. */
    (entry) => entry.type === 'expense',
  );
  const incoming = legs.find(
    /** Identifies the receiving leg. @param entry Ledger entry. @returns Whether money enters the wallet. */
    (entry) => entry.type === 'income',
  );
  if (
    !outgoing ||
    !incoming ||
    outgoing.sourceId === incoming.sourceId ||
    outgoing.amount !== incoming.amount
  )
    return undefined;

  for (const leg of legs) {
    const wallet = state.sources.find(
      /** Locates the leg's source wallet. @param source Source wallet. @returns Whether it owns the leg. */
      (source) => source.id === leg.sourceId,
    );
    if (
      !leg.internal ||
      leg.origin === 'sync' ||
      leg.externalId ||
      leg.goalId ||
      leg.occurrenceId ||
      !wallet?.active ||
      wallet.status !== 'active' ||
      wallet.mode !== 'manual' ||
      wallet.provider !== undefined ||
      state.occurrences.some(
        /** Identifies an occurrence linked to the leg. @param occurrence Recurring occurrence. @returns Whether it references the leg. */
        (occurrence) => occurrence.transactionId === leg.id,
      )
    )
      return undefined;
  }
  return [outgoing, incoming];
}

/** Reverses a manual transfer by removing both legs and retaining its identifier for retries. @param state Private candidate ledger. @param transferId Transfer pair identifier. @returns Nothing. */
function deleteTransferSources(state: LedgerState, transferId: string): void {
  const pair = getManualTransferPair(state, transferId);
  if (!pair) {
    const exists = state.transactions.some(
      /** Checks for a visible leg with the requested ID. @param entry Ledger entry. @returns Whether the transfer exists. */
      (entry) => entry.transferId === transferId,
    );
    if (exists)
      fail(
        'read-only',
        'Chỉ xóa được khoản chuyển nội bộ giữa hai ví thủ công đang sử dụng.',
      );
    if (state.deletedTransferIds?.includes(transferId)) return;
    fail('validation', 'Không tìm thấy khoản chuyển nội bộ.');
  }

  for (const leg of pair) {
    const balance = getLedgerSourceBalance(state, leg.sourceId);
    const restored =
      balance + (leg.type === 'expense' ? leg.amount : -leg.amount);
    if (
      !Number.isSafeInteger(restored) ||
      restored < 0 ||
      restored > MAX_SOURCE_BALANCE_VND
    )
      fail('insufficient-funds', 'Số dư sau giao dịch không hợp lệ.');
  }
  state.transactions = state.transactions.filter(
    /** Removes both legs and preserves all other rows. @param entry Ledger entry. @returns Whether the entry is kept. */
    (entry) => entry.transferId !== transferId,
  );
  (state.deletedTransferIds ??= []).push(transferId);
}

/** Check all manual balances after edits or deletion. @param state Candidate. @returns Nothing. */
function validateBalances(state: LedgerState): void {
  for (const source of state.sources)
    if (source.mode === 'manual') {
      const balance = getLedgerSourceBalance(state, source.id);
      if (!Number.isSafeInteger(balance) || balance < 0)
        fail('insufficient-funds', 'Số dư nguồn tiền không đủ sau thay đổi');
    }
}
/** Require mutable manual history. @param state Ledger. @param tx Row. @returns Nothing. */
function editable(state: LedgerState, tx: LedgerTransaction): void {
  if (tx.internal || tx.transferId)
    fail(
      'read-only',
      'Giao dịch này không sửa hoặc xóa được qua luồng thu chi thủ công.',
    );
  manualSource(state, tx.sourceId);
  if (tx.origin === 'sync')
    fail('read-only', 'Giao dịch đồng bộ chỉ được phân loại');
}
/** Edit one manual transaction. @param state Candidate. @param command Update fields. @returns Nothing. */
function updateTransaction(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'updateTransaction' }>,
): void {
  const tx = findTransaction(state, command.transactionId);
  editable(state, tx);
  const oldPurposeId = tx.purposeId;
  const oldType = tx.type;
  const targetChange =
    (command.amount !== undefined && command.amount !== tx.amount) ||
    (command.transactionType !== undefined &&
      command.transactionType !== tx.type) ||
    (command.goalId !== undefined && command.goalId !== tx.goalId) ||
    (command.purposeId !== undefined && command.purposeId !== tx.purposeId);
  // BUG-12 (#118): like the .NET API, manual expenses of a closed goal are read-only (FR-2-09, U211 4d).
  const closed = tx.goalId && findGoal(state, tx.goalId).status !== 'active';
  if (closed)
    fail('read-only', 'Khoản chi thuộc mục tiêu đã đóng chỉ được xem');
  const nextOccurredAt =
    command.date !== undefined || command.time !== undefined
      ? transactionTimestamp(
          state,
          command.date ?? tx.occurredAt.slice(0, 10),
          command.time ?? tx.occurredAt.slice(11, 16),
        )
      : undefined;
  if (!closed && targetChange) undoGoalSpend(state, tx);
  if (command.amount !== undefined) {
    amount(command.amount);
    tx.amount = command.amount;
  }
  if (command.sourceId !== undefined) {
    manualSource(state, command.sourceId);
    tx.sourceId = command.sourceId;
  }
  if (command.transactionType !== undefined) tx.type = command.transactionType;
  if (nextOccurredAt !== undefined) tx.occurredAt = nextOccurredAt;
  if (command.note !== undefined) {
    checkNoteLength(command.note.trim());
    tx.note = command.note.trim();
  }
  if (command.goalId !== undefined) {
    if (command.goalId) {
      tx.goalId = command.goalId;
      tx.purposeId = '';
    } else delete tx.goalId;
  }
  if (command.purposeId !== undefined) {
    tx.purposeId = command.purposeId;
    if (command.purposeId) delete tx.goalId;
  }
  if (tx.goalId && tx.type !== 'expense')
    fail('validation', 'Mục tiêu chỉ dùng cho chi');
  if (tx.purposeId && (tx.purposeId !== oldPurposeId || tx.type !== oldType))
    activePurpose(state, tx.purposeId, tx.type);
  else if (tx.purposeId) findPurpose(state, tx.purposeId);
  else if (!tx.goalId && tx.type === 'expense')
    fail('validation', 'Chọn mục đích hoặc mục tiêu');
  if (!closed && targetChange) {
    delete tx.reservedPortion;
    applyGoalSpend(state, tx);
  }
  validateBalances(state);
}
/** Find both legs of an internal transfer. @param state Ledger. @param tx One leg. @returns Entire pair. */
function transferPair(
  state: LedgerState,
  tx: LedgerTransaction,
): LedgerTransaction[] {
  const result = [];
  for (const other of state.transactions)
    if (other.transferId === tx.transferId) result.push(other);
  if (result.length !== 2)
    fail('invalid-state', 'Cặp chuyển tiền không đầy đủ');
  return result;
}
/** Delete manual history without returning operation quota. @param state Candidate. @param id Transaction. @returns Nothing. */
function deleteTransaction(state: LedgerState, id: string): void {
  const tx = findTransaction(state, id);
  editable(state, tx);
  if (tx.goalId && findGoal(state, tx.goalId).status !== 'active')
    fail('read-only', 'Khoản chi thuộc mục tiêu đã đóng chỉ được xem');
  undoGoalSpend(state, tx);
  state.transactions = state.transactions.filter(
    /** Keeps unrelated rows. @param entry Ledger entry. @returns Whether the entry is kept. */
    (entry) => entry.id !== id,
  );
  validateBalances(state);
}
/** Collect hex colors currently assigned to active purpose wallets and active goals. @param state Ledger candidate. @returns Active palette color list. */
function activePaletteColors(state: LedgerState): string[] {
  const colors: string[] = [];
  for (const purpose of state.purposes)
    if (purpose.active && purpose.status === 'active')
      colors.push(purpose.color);
  for (const goal of state.goals)
    if (goal.status === 'active') colors.push(goal.color);
  return colors;
}
/** Create a manual source without manufacturing income. @param state Candidate. @param command Source details. @returns Nothing. */
function createSource(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'createSource' }>,
): void {
  checkWalletCap(state);
  let sourceCount = 0;
  for (const source of state.sources)
    if (source.status !== 'deleted') sourceCount += 1;
  if (sourceCount >= 20) fail('validation', 'Đã đạt giới hạn 20 ví nguồn.');
  assertNewId(state, command.id);
  if (
    !Number.isInteger(command.openingBalance) ||
    command.openingBalance < 0 ||
    command.openingBalance > (apiMode ? MAX_API_MONEY_VND : 999999999)
  )
    fail('validation', 'Số dư ban đầu không hợp lệ');
  state.sources.push({
    id: command.id,
    name: name(command.name),
    openingBalance: command.openingBalance,
    active: true,
    kind: 'manual',
    mode: 'manual',
    status: 'active',
    sourceType: command.sourceType ?? 'cash',
    color: command.color ?? nextPaletteColor(activePaletteColors(state)),
    icon: command.icon ?? 'wallet',
    syncBatchIds: [],
  });
  if (!state.lastSourceId) state.lastSourceId = command.id;
}
/** Check unique normalized purpose names per type. @param state Ledger. @param value Name. @param kind Type. @param except Existing identifier. @returns Nothing. */
function uniquePurposeName(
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
/** Create a selectable purpose. @param state Candidate. @param command Details. @returns Nothing. */
function createPurpose(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'createPurpose' }>,
): void {
  checkWalletCap(state);
  assertNewId(state, command.id);
  uniquePurposeName(state, command.name, command.kind);
  state.purposes.push({
    id: command.id,
    name: name(command.name),
    kind: command.kind,
    active: true,
    color:
      command.color ??
      (command.kind === 'income'
        ? INCOME_PURPOSE_COLOR
        : nextPaletteColor(activePaletteColors(state))),
    icon: command.icon ?? 'wallet',
    status: 'active',
  });
}
/** Edit purpose metadata and disable automatic allocation when paused. @param state Candidate. @param command Details. @returns Nothing. */
function updatePurpose(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'updatePurpose' }>,
): void {
  const purpose = findPurpose(state, command.purposeId);
  if (purpose.status !== 'active') fail('read-only', 'Ví không hoạt động');
  const kind = command.kind ?? purpose.kind;
  if (kind !== purpose.kind) {
    for (const tx of state.transactions)
      if (tx.purposeId === purpose.id)
        fail('validation', 'Mục đích đã có giao dịch không thể đổi loại');
    for (const entry of state.allocations)
      if (entry.purposeId === purpose.id)
        fail('validation', 'Mục đích đã được cấp ngân sách không thể đổi loại');
  }
  uniquePurposeName(state, command.name ?? purpose.name, kind, purpose.id);
  if (command.name !== undefined) purpose.name = name(command.name);
  purpose.kind = kind;
  const wasActive = purpose.active;
  if (command.active !== undefined) {
    purpose.active = command.active;
    if (!purpose.active) {
      disablePlanTarget(state, purpose.id);
      if (wasActive && !state.period.closed && purpose.kind === 'expense') {
        const remaining = getLedgerBudget(state, purpose.id).remaining;
        allocation(
          state,
          purpose.id,
          -remaining,
          'reclaim',
          command.operationId,
        );
      }
    }
  }
}
/** Disable target automation without reenabling it upon restore. @param state Candidate. @param id Target. @returns Nothing. */
function disablePlanTarget(state: LedgerState, id: string): void {
  if (state.budgetPlan)
    for (const item of state.budgetPlan.items)
      if (item.targetId === id) item.auto = false;
  for (const goal of state.goals) if (goal.id === id) goal.auto = false;
}
/** Append a signed budget adjustment. @param state Candidate. @param purposeId Purpose. @param value Signed amount. @param kind History kind. @param operationId Operation. @returns Nothing. */
function allocation(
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
    createdAt: currentBusinessNow(state),
  });
}
/** Determine target priority from the approved plan or entity ordering. @param state Ledger. @param id Target. @returns Priority, smaller first. */
function priority(state: LedgerState, id: string): number {
  if (state.budgetPlan)
    for (const item of state.budgetPlan.items)
      if (item.targetId === id) return item.priority;
  if (apiMode) return Number.MAX_SAFE_INTEGER;
  for (const goal of state.goals) if (goal.id === id) return goal.priority;
  for (let i = 0; i < state.purposes.length; i++)
    if (state.purposes[i]!.id === id) return i;
  return 100000;
}
/** Reallocate existing reservations after archive, or reclaim only a shortfall low priority first. @param state Candidate. @param rebuild Whether to rebuild high priority first. @returns Nothing. */
function rebalance(state: LedgerState, rebuild: boolean): void {
  const entries: {
    id: string;
    kind: 'purpose' | 'goal';
    reserved: number;
    priority: number;
  }[] = [];
  for (const purpose of state.purposes)
    if (purpose.kind === 'expense') {
      const reserved = getLedgerBudget(state, purpose.id).remaining;
      if (reserved > 0)
        entries.push({
          id: purpose.id,
          kind: 'purpose',
          reserved,
          priority: priority(state, purpose.id),
        });
    }
  for (const goal of state.goals)
    if (goal.held > 0)
      entries.push({
        id: goal.id,
        kind: 'goal',
        reserved: goal.held,
        priority: priority(state, goal.id),
      });
  entries.sort(compare);
  /** Sort by priority with stable entity tie break. @param a First entry. @param b Second entry. @returns Order. */
  function compare(
    a: (typeof entries)[number],
    b: (typeof entries)[number],
  ): number {
    return a.priority - b.priority || a.id.localeCompare(b.id);
  }
  let available = Math.max(
    getLedgerSummary(state).assets - state.legacyReservedGoalAmount,
    0,
  );
  if (rebuild) {
    for (const entry of entries) {
      const keep = Math.min(entry.reserved, available);
      available -= keep;
      if (entry.kind === 'purpose')
        allocation(state, entry.id, keep - entry.reserved, 'rebalance');
      else {
        goalAllocation(state, entry.id, keep - entry.reserved, 'rebalance');
        findGoal(state, entry.id).held = keep;
      }
    }
  } else {
    let shortage = getLedgerSummary(state).shortfall;
    for (let i = entries.length - 1; i >= 0 && shortage > 0; i--) {
      const entry = entries[i]!;
      const reclaim = Math.min(entry.reserved, shortage);
      shortage -= reclaim;
      if (entry.kind === 'purpose')
        allocation(state, entry.id, -reclaim, 'rebalance');
      else {
        goalAllocation(state, entry.id, -reclaim, 'rebalance');
        findGoal(state, entry.id).held -= reclaim;
      }
    }
  }
}
/** Archive a wallet with tombstones and atomic reservation rebuilding. @param state Candidate. @param id Wallet. @returns Nothing. */
function archiveWallet(state: LedgerState, id: string): void {
  const wallet = findWallet(state, id);
  if (wallet.status !== 'active') fail('read-only', 'Ví đã ngừng sử dụng');
  let hasTransactions = false;
  for (const tx of state.transactions)
    if (tx.sourceId === id || tx.purposeId === id) hasTransactions = true;
  const isSource = 'mode' in wallet;
  const immediate =
    !hasTransactions && (!isSource || getLedgerSourceBalance(state, id) === 0);
  if (!isSource && wallet.kind === 'expense') {
    const remaining = getLedgerBudget(state, id).remaining;
    allocation(state, id, -remaining, 'reclaim');
  }
  wallet.status = immediate ? 'deleted' : 'archived';
  wallet.active = false;
  if (!immediate) {
    wallet.archivedAt = currentBusinessNow(state);
    wallet.expiresAt = new Date(
      Date.parse(wallet.archivedAt) + 30 * 86400000,
    ).toISOString();
  }
  disablePlanTarget(state, id);
  for (const schedule of state.schedules) {
    if (schedule.sourceId === id) schedule.sourceId = '';
    if (schedule.targetId === id) {
      delete schedule.targetId;
      schedule.targetType = 'none';
    }
  }
  if (isSource) {
    if (!immediate && getLedgerSourceBalance(state, id) !== 0)
      rebalance(state, true);
    for (const occurrence of state.occurrences) {
      if (occurrence.sourceId === id && occurrence.status === 'pending')
        occurrence.sourceId = '';
    }
    if (state.lastSourceId === id) {
      state.lastSourceId = '';
      for (const source of state.sources)
        if (source.active && source.mode === 'manual') {
          state.lastSourceId = source.id;
          break;
        }
    }
  }
}
/** Restore before expiry without restoring old reservations or automation. @param state Candidate. @param id Wallet. @returns Nothing.
 * @param name Display name.
 */
function restoreWallet(state: LedgerState, id: string, name?: string): void {
  const wallet = findWallet(state, id);
  if (
    wallet.status !== 'archived' ||
    !wallet.expiresAt ||
    Date.parse(wallet.expiresAt) <= Date.parse(currentBusinessNow(state))
  )
    fail('read-only', 'Ví không còn trong hạn khôi phục');
  if ('mode' in wallet) {
    const restoredName = (name ?? wallet.name).trim();
    if (
      !restoredName ||
      restoredName.length > 100 ||
      state.sources.some(
        /** Checks whether this entry meets the condition.
         * @param s Source wallet being considered.
         * @returns Whether the entry matches.
         */
        (s) =>
          s.id !== id &&
          s.status === 'active' &&
          s.name.trim().toLocaleLowerCase('vi') ===
            restoredName.toLocaleLowerCase('vi'),
      )
    )
      fail('conflict', 'Hãy chọn tên ví hợp lệ và chưa được sử dụng.');
    wallet.name = restoredName;
    if (wallet.mode === 'linked') {
      wallet.awaitingReconciliation = true;
      wallet.excludeBalanceUntil = new Date(
        Date.parse(state.period.end + 'T00:00:00+07:00') + 86400000,
      ).toISOString();
    }
  }
  wallet.status = 'active';
  wallet.active = true;
  delete wallet.archivedAt;
  delete wallet.expiresAt;
  if ('mode' in wallet && !state.lastSourceId && wallet.mode === 'manual')
    state.lastSourceId = wallet.id;
}
/** Save next-period automatic priorities without reallocating current money. @param state Candidate. @param plan Proposed plan. @returns Nothing. */
function saveBudgetPlan(state: LedgerState, plan: BudgetPlan): void {
  if (!dateSchema.safeParse(plan.effectiveFrom).success)
    fail('validation', 'Ngày hiệu lực không hợp lệ');
  if (state.period.processed && plan.effectiveFrom <= state.period.end)
    fail('validation', 'Kế hoạch mới có hiệu lực từ kỳ tiếp theo');
  const ids = new Set<string>();
  for (const item of plan.items) {
    if (ids.has(item.targetId))
      fail('validation', 'Mỗi đích chỉ có một mức dự kiến');
    ids.add(item.targetId);
    if (
      !Number.isInteger(item.amount) ||
      item.amount < 0 ||
      item.amount > (apiMode ? MAX_API_MONEY_VND : 999999999) ||
      !Number.isInteger(item.priority) ||
      item.priority < 0
    )
      fail('validation', 'Dự kiến hoặc ưu tiên không hợp lệ');
    if (item.targetType === 'purpose') {
      const purpose = findPurpose(state, item.targetId);
      const retained = Boolean(
        state.budgetPlan?.items.some(
          /** Checks whether the current plan already includes this purpose rule.
           * @param saved Previously saved plan rule.
           * @returns Whether the target matches.
           */
          (saved) =>
            saved.targetType === item.targetType &&
            saved.targetId === item.targetId,
        ),
      );
      if (
        purpose.kind !== 'expense' ||
        purpose.status === 'deleted' ||
        (!purpose.active && !retained)
      )
        fail('validation', 'Mục đích không phù hợp');
    } else activeGoal(state, item.targetId);
  }
  state.budgetPlan = structuredClone(plan);
}
/** Build the next monthly or weekly budget period. @param state Ledger. @returns Next period. */
function followingPeriod(state: LedgerState): LedgerState['period'] {
  const start = addCalendarDays(state.period.end, 1);
  const end =
    state.budgetPlan?.cadence === 'week'
      ? addCalendarDays(start, 6)
      : new Date(
          Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0),
        )
          .toISOString()
          .slice(0, 10);
  return {
    id:
      state.budgetPlan?.cadence === 'week'
        ? `week-${start}`
        : start.slice(0, 7),
    start,
    end,
    processed: false,
  };
}
/** Mark due periods once and allocate each priority before the next target. @param state Candidate. @returns Nothing. */
function processDuePeriods(state: LedgerState): void {
  const today = currentBusinessNow(state).slice(0, 10);
  while (state.period.start <= today) {
    if (!state.period.processed) {
      allocatePeriod(state);
      state.period.processed = true;
      for (const period of state.periods)
        if (period.id === state.period.id) period.processed = true;
    }
    if (state.period.end >= today) break;
    state.period.closed = true;
    for (const period of state.periods)
      if (period.id === state.period.id) period.closed = true;
    const next = followingPeriod(state);
    let existing: LedgerState['period'] | undefined;
    for (const period of state.periods)
      if (period.id === next.id) existing = period;
    if (existing) state.period = structuredClone(existing);
    else {
      state.periods.push(next);
      state.period = structuredClone(next);
    }
  }
}
/** Allocate eligible automation using actual available assets. @param state Candidate. @returns Nothing. */
function allocatePeriod(state: LedgerState): void {
  if (!state.budgetPlan || state.budgetPlan.effectiveFrom > state.period.start)
    return;
  const entries = structuredClone(state.budgetPlan.items).sort(order);
  /** Sort automatic targets. @param a First item. @param b Second item. @returns Order. */
  function order(
    a: BudgetPlan['items'][number],
    b: BudgetPlan['items'][number],
  ): number {
    return a.priority - b.priority || a.targetId.localeCompare(b.targetId);
  }
  let exhausted = false;
  for (const item of entries) {
    if (!item.auto) continue;
    let cap = item.amount;
    if (item.targetType === 'purpose') {
      const purpose = findPurpose(state, item.targetId);
      if (!purpose.active || purpose.status !== 'active') continue;
    } else {
      const goal = findGoal(state, item.targetId);
      if (goal.status !== 'active') continue;
      cap = Math.min(cap, Math.max(goal.target - goal.used - goal.held, 0));
    }
    const summary = getLedgerSummary(state);
    const budget =
      item.targetType === 'purpose'
        ? getLedgerBudget(state, item.targetId)
        : undefined;
    const uncoveredSpent = budget
      ? Math.max(0, budget.spent - budget.limit)
      : 0;
    const available = Math.max(
      0,
      summary.assets - summary.reserved + uncoveredSpent,
    );
    const value = exhausted ? 0 : Math.min(cap, available);
    if (value < cap) exhausted = true;
    const beforeCount = state.allocations.length;
    if (item.targetType === 'purpose') {
      allocation(state, item.targetId, value, 'auto');
      if (state.allocations.length === beforeCount)
        state.allocations.push({
          id: nextId(state, 'allocation'),
          purposeId: item.targetId,
          amount: 0,
          kind: 'auto',
          periodId: state.period.id,
          createdAt: currentBusinessNow(state),
        });
    } else {
      findGoal(state, item.targetId).held += value;
      goalAllocation(state, item.targetId, value, 'auto', undefined, cap);
    }
    const record = state.allocations.at(-1);
    if (record && record.kind === 'auto') {
      record.planned = cap;
      record.actual = value;
      record.missing = cap - value;
    }
  }
}
/** Link a new or existing source while retaining manual history and accepting a balance snapshot. @param state Candidate. @param command Link metadata. @returns Nothing. */
function linkSource(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'linkSource' }>,
): void {
  if (
    !Number.isSafeInteger(command.balance) ||
    command.balance < 0 ||
    (!apiMode && command.balance > 999999999)
  )
    fail('validation', 'Số dư liên kết không hợp lệ');
  if (!command.linkedAccountId.trim())
    fail('validation', 'Chọn tài khoản liên kết');
  for (const item of state.sources)
    if (
      item.id !== command.id &&
      item.status !== 'deleted' &&
      item.linkedAccountId === command.linkedAccountId
    )
      fail('conflict', 'Tài khoản đã liên kết');
  let source: LedgerSource | undefined;
  for (const existing of state.sources)
    if (existing.id === command.id) source = existing;
  if (source) {
    if (source.status !== 'active' || source.mode === 'linked')
      fail('read-only', 'Ví đã liên kết hoặc không hoạt động');
  } else {
    createSource(state, {
      type: 'createSource',
      id: command.id,
      name: command.name,
      openingBalance: 0,
      sourceType: command.sourceType ?? 'bank',
    });
    source = findSource(state, command.id);
  }
  const now = currentBusinessNow(state);
  source.mode = 'linked';
  if (command.provider) source.provider = command.provider;
  source.linkedAccountId = command.linkedAccountId;
  source.linkedBalance = command.balance;
  source.linkedAt = now;
  source.balanceConfirmedAt = now;
  source.syncVersion = 0;
  source.sourceType = command.sourceType ?? 'bank';
  if (state.lastSourceId === source.id) {
    state.lastSourceId = '';
    for (const other of state.sources)
      if (other.mode === 'manual' && other.active) {
        state.lastSourceId = other.id;
        break;
      }
  }
}
/** Receive a complete deterministic external batch without double-counting its rows into balance. @param state Candidate. @param command Batch. @returns Nothing. */
function receiveSyncBatch(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'receiveSyncBatch' }>,
): void {
  const source = findSource(state, command.sourceId);
  if (source.status !== 'active' || source.mode !== 'linked')
    fail('read-only', 'Ví liên kết không hoạt động');
  for (const batch of source.syncBatchIds)
    if (batch === command.batchId) {
      if (
        source.awaitingReconciliation &&
        command.balance === source.linkedBalance
      ) {
        source.awaitingReconciliation = false;
        delete source.excludeBalanceUntil;
        source.balanceConfirmedAt = currentBusinessNow(state);
      }
      return;
    }
  if (
    !command.batchId ||
    !Number.isSafeInteger(command.balance) ||
    command.balance < 0 ||
    command.balance > Number.MAX_SAFE_INTEGER ||
    !Number.isInteger(command.version) ||
    command.version <= (source.syncVersion ?? 0)
  )
    fail('validation', 'Lô đồng bộ cũ hoặc không hợp lệ');
  const now = currentBusinessNow(state);
  let sequence = 0;
  for (const tx of state.transactions)
    sequence = Math.max(sequence, tx.sequence);
  for (const external of command.transactions) {
    amount(external.amount);
    transactionDate(state, external.occurredAt.slice(0, 10));
    if (
      !external.externalId ||
      !Number.isFinite(Date.parse(external.occurredAt)) ||
      Date.parse(external.occurredAt) > Date.parse(now) ||
      (source.linkedAt &&
        Date.parse(external.occurredAt) < Date.parse(source.linkedAt)) ||
      external.note.length > (apiMode ? 500 : 200)
    )
      fail(
        'validation',
        'Biến động ngoài thời gian liên kết hoặc không hợp lệ',
      );
    let existing: LedgerTransaction | undefined;
    for (const tx of state.transactions)
      if (tx.sourceId === source.id && tx.externalId === external.externalId)
        existing = tx;
    if (existing) {
      if (
        existing.amount !== external.amount ||
        existing.type !== external.type ||
        existing.occurredAt !== external.occurredAt ||
        existing.note !== external.note
      )
        fail('conflict', 'External ID đã có nội dung khác');
      continue;
    }
    sequence++;
    state.transactions.push({
      id: nextId(state, 'sync'),
      amount: external.amount,
      type: external.type,
      sourceId: source.id,
      purposeId: '',
      occurredAt: external.occurredAt,
      createdAt: now,
      note: external.note,
      sequence,
      internal: false,
      origin: 'sync',
      classification: 'pending',
      externalId: external.externalId,
    });
  }
  source.linkedBalance = command.balance;
  source.awaitingReconciliation = false;
  delete source.excludeBalanceUntil;
  source.balanceConfirmedAt = now;
  source.syncVersion = command.version;
  source.syncBatchIds.push(command.batchId);
}
/** Classify a pending imported row once without changing its authoritative source balance. @param state Candidate. @param command Classification. @returns Nothing. */
function classify(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'classifyTransaction' }>,
): void {
  const tx = findTransaction(state, command.transactionId);
  const source = findSource(state, tx.sourceId);
  if (source.status !== 'active' || tx.origin !== 'sync' || tx.internal)
    fail('read-only', 'Giao dịch không thể phân loại');
  if (tx.classification === 'confirmed') {
    if (
      tx.purposeId === (command.purposeId ?? '') &&
      tx.goalId === command.goalId
    )
      return;
    fail('conflict', 'Giao dịch đã được xác nhận phân loại');
  }
  if (
    apiMode &&
    tx.type === 'income' &&
    !command.goalId &&
    !command.purposeId
  ) {
    tx.classification = 'confirmed';
    return;
  }
  if (Boolean(command.goalId) === Boolean(command.purposeId))
    fail('validation', 'Chọn một mục đích hoặc mục tiêu');
  if (command.goalId) {
    if (tx.type !== 'expense') fail('validation', 'Mục tiêu chỉ dùng cho chi');
    activeGoal(state, command.goalId);
    tx.goalId = command.goalId;
    applyGoalSpend(state, tx);
  } else {
    activePurpose(state, command.purposeId!, tx.type);
    tx.purposeId = command.purposeId!;
  }
  tx.classification = 'confirmed';
}
/** Require a selectable linked pending row. @param state Ledger. @param id Transaction. @returns Row. */
function pendingLinked(state: LedgerState, id: string): LedgerTransaction {
  const tx = findTransaction(state, id);
  const source = findSource(state, tx.sourceId);
  if (
    source.status !== 'active' ||
    tx.origin !== 'sync' ||
    tx.classification !== 'pending' ||
    tx.internal
  )
    fail('read-only', 'Chọn biến động liên kết chưa phân loại');
  return tx;
}
/** Pair a linked movement with exactly one new manual counterpart. @param state Candidate. @param command Pair fields. @returns Nothing. */
function pairManual(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'pairLinkedManual' }>,
): void {
  const existing = findTransaction(state, command.transactionId);
  if (existing.internal) {
    const pair = transferPair(state, existing);
    for (const tx of pair) if (tx.sourceId === command.manualSourceId) return;
    fail('conflict', 'Biến động đã được ghép với ví khác');
  }
  const tx = pendingLinked(state, command.transactionId);
  manualSource(state, command.manualSourceId);
  if (tx.sourceId === command.manualSourceId)
    fail('validation', 'Chọn hai ví khác nhau');
  if (
    tx.type === 'income' &&
    getLedgerSourceBalance(state, command.manualSourceId) < tx.amount
  )
    fail('insufficient-funds', 'Ví đối ứng không đủ tiền');
  chargeQuota(state);
  const transferId = nextId(state, 'transfer');
  tx.internal = true;
  tx.transferId = transferId;
  tx.classification = 'confirmed';
  tx.purposeId = '';
  appendTransferLeg(
    state,
    command.manualSourceId,
    tx.type === 'income' ? 'expense' : 'income',
    tx.amount,
    tx.occurredAt,
    'Chuyển nội bộ',
    transferId,
    command.operationId,
  );
}
/** Pair two opposite equal linked movements without new rows or balance changes. @param state Candidate. @param command Pair fields. @returns Nothing. */
function pairLinked(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'pairLinkedTransactions' }>,
): void {
  const leftExisting = findTransaction(state, command.transactionId);
  const rightExisting = findTransaction(state, command.counterpartId);
  if (
    leftExisting.internal &&
    rightExisting.internal &&
    leftExisting.transferId === rightExisting.transferId &&
    leftExisting.id !== rightExisting.id
  )
    return;
  const left = pendingLinked(state, command.transactionId);
  const rightSource = findSource(state, rightExisting.sourceId);
  const existingManual =
    apiMode &&
    rightSource.mode === 'manual' &&
    rightSource.active &&
    rightExisting.origin !== 'sync' &&
    !rightExisting.internal &&
    !rightExisting.goalId &&
    !rightExisting.occurrenceId;
  const right = existingManual
    ? rightExisting
    : pendingLinked(state, command.counterpartId);
  if (
    left.sourceId === right.sourceId ||
    left.type === right.type ||
    left.amount !== right.amount
  )
    fail(
      'validation',
      'Chọn hai biến động khác ví, ngược chiều và cùng số tiền',
    );
  const transferId = nextId(state, 'transfer');
  for (const tx of [left, right]) {
    tx.internal = true;
    tx.transferId = transferId;
    tx.classification = 'confirmed';
    tx.purposeId = '';
  }
}
export { getLedgerBudget } from './phase2-selectors';

/** Validate explicit local transaction time against the current UTC+7 clock. @param state Ledger. @param date Date. @param time Optional local hours and minutes. @returns Valid timestamp. */
function transactionTimestamp(
  state: LedgerState,
  date: string,
  time?: string,
): string {
  transactionDate(state, date);
  const now = currentBusinessNow(state);
  const resolvedTime =
    time ?? (date === now.slice(0, 10) ? now.slice(11, 16) : '18:00');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(resolvedTime))
    fail('validation', 'Giờ giao dịch không hợp lệ');
  const timestamp = `${date}T${resolvedTime}:00+07:00`;
  if (Date.parse(timestamp) > Date.parse(now))
    fail('validation', 'Giờ giao dịch không được sau hiện tại');
  return timestamp;
}

/** Record goal funding/reclaim in the same allocation history without manufacturing cash flow. @param state Candidate ledger. @param goalId Goal. @param value Signed reservation change. @param kind Operation category. @param operationId Optional operation identity. @param planned Optional automatic planned amount. @returns Nothing. */
function goalAllocation(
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
    createdAt: currentBusinessNow(state),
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
