/** Purpose: Bank source linking, sync batch ingestion, classification and transfer pairing. */
import { apiMode, businessNow } from '../data/api-client';
import type {
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../models/index';
import { getLedgerSourceBalance } from './phase2-selectors';
import {
  MAX_RULES_PER_USER,
  validateRulePattern,
} from './classification-rules';
import { transactionDate } from './finance-planning';
import {
  activeGoal,
  activePurpose,
  amount,
  chargeQuota,
  fail,
  type FinanceCommand,
  findSource,
  findTransaction,
  manualSource,
  nextId,
} from './finance-shared';
import {
  appendTransferLeg,
  applyGoalSpend,
  transferPair,
} from './finance-transactions';
import { createSource } from './finance-wallets-goals';

/** Link a new or existing source while retaining manual history and accepting a balance snapshot. @param state Candidate. @param command Link metadata. @returns Nothing. */
export function linkSource(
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
  const now = businessNow();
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
export function receiveSyncBatch(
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
        source.balanceConfirmedAt = businessNow();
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
  const now = businessNow();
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
export function classify(
  state: LedgerState,
  command: Extract<FinanceCommand, { type: 'classifyTransaction' }>,
): void {
  const tx = findTransaction(state, command.transactionId);
  const source = findSource(state, tx.sourceId);
  if (source.status !== 'active' || tx.origin !== 'sync' || tx.internal)
    fail('read-only', 'Giao dịch không thể phân loại');
  if (tx.classification === 'confirmed') {
    if (command.skip) {
      if (!tx.purposeId && !tx.goalId) return;
      fail('conflict', 'Giao dịch đã được xác nhận phân loại');
    }
    if (
      tx.purposeId === (command.purposeId ?? '') &&
      tx.goalId === command.goalId
    )
      return;
    fail('conflict', 'Giao dịch đã được xác nhận phân loại');
  }
  if (command.skip) {
    if (command.goalId || command.purposeId)
      fail('validation', 'Bỏ qua không đi kèm ví mục đích hoặc mục tiêu');
    tx.purposeId = '';
    tx.classification = 'confirmed';
    return;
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
    if (command.rememberPattern?.trim() && tx.type === 'expense') {
      upsertRule(state, command.rememberPattern, command.purposeId!);
    }
  }
  tx.classification = 'confirmed';
}

/** Creates or updates a suggest-only keyword rule in sandbox state. @param state Candidate ledger. @param rawPattern Pattern text. @param purposeId Active expense purpose ID. @returns Nothing. */
export function upsertRule(
  state: LedgerState,
  rawPattern: string,
  purposeId: string,
): void {
  const { clean, normalized } = validateRulePattern(rawPattern);
  activePurpose(state, purposeId, 'expense');
  const rules = (state.classificationRules ??= []);
  const existing = rules.find(
    /** Matches existing rule by normalized pattern. @param item Existing rule. @returns Match flag. */ (
      item,
    ) =>
      item.isExpense &&
      item.pattern
        .trim()
        .replace(/\s+/g, ' ')
        .normalize('NFC')
        .toUpperCase() === normalized,
  );
  if (existing) {
    existing.pattern = clean;
    existing.purposeId = purposeId;
    return;
  }
  if (rules.length >= MAX_RULES_PER_USER) {
    fail('validation', `Tối đa ${MAX_RULES_PER_USER} quy tắc gợi ý.`);
  }
  rules.unshift({
    id: crypto.randomUUID(),
    pattern: clean,
    isExpense: true,
    purposeId,
    createdAt: businessNow(),
  });
}

/** Require a selectable linked pending row. @param state Ledger. @param id Transaction. @returns Row. */
export function pendingLinked(
  state: LedgerState,
  id: string,
): LedgerTransaction {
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
export function pairManual(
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
export function pairLinked(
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
