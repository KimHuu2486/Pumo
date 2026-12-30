/** Purpose: Manual transaction recording, editing, deletion and source-to-source transfer operations. */
import type { LedgerState, LedgerTransaction } from '../models/index';
import { getLedgerSourceBalance } from './phase2-selectors';
import { businessNow } from '../data/api-client';
import { transactionDate, transactionTimestamp } from './finance-planning';
import {
  activeGoal,
  activePurpose,
  amount,
  chargeQuota,
  checkNoteLength,
  fail,
  findGoal,
  findPurpose,
  findTransaction,
  manualSource,
  MAX_SOURCE_BALANCE_VND,
  nextId,
  type FinanceCommand,
  type Identity,
  type TransactionInput,
  validateBalances,
} from './finance-shared';

/** Append a manual transaction and apply its target exactly once. @param state Candidate. @param input Money fields. @param kind Direction. @returns Created row. */
export function record(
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
    createdAt: businessNow(),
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
export function applyGoalSpend(
  state: LedgerState,
  tx: LedgerTransaction,
): void {
  if (!tx.goalId) return;
  const goal = activeGoal(state, tx.goalId);
  tx.reservedPortion = Math.min(goal.held, tx.amount);
  goal.held -= tx.reservedPortion;
  goal.used += tx.amount;
}

/** Undo only the reserved portion of a goal expense, respecting closed status. @param state Candidate. @param tx Transaction. @returns Nothing. */
export function undoGoalSpend(state: LedgerState, tx: LedgerTransaction): void {
  if (!tx.goalId) return;
  const goal = findGoal(state, tx.goalId);
  goal.used -= tx.amount;
  if (goal.status === 'active') goal.held += tx.reservedPortion ?? 0;
}

/** Append both manual transfer legs with a single quota receipt. @param state Candidate. @param command Transfer fields. @returns Nothing. */
export function transfer(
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
export function appendTransferLeg(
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
    createdAt: businessNow(),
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
export function deleteTransferSources(
  state: LedgerState,
  transferId: string,
): void {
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

/** Require mutable manual history. @param state Ledger. @param tx Row. @returns Nothing. */
export function editable(state: LedgerState, tx: LedgerTransaction): void {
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
export function updateTransaction(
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
  if (!closed && targetChange) {
    delete tx.reservedPortion;
    applyGoalSpend(state, tx);
  }
  validateBalances(state);
}

/** Find both legs of an internal transfer. @param state Ledger. @param tx One leg. @returns Entire pair. */
export function transferPair(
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
export function deleteTransaction(state: LedgerState, id: string): void {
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
