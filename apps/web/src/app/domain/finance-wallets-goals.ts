/** Purpose: Source and purpose wallet creation, update, archival and restoration operations. */
import { INCOME_PURPOSE_COLOR, nextPaletteColor } from './palette';
import type { LedgerState } from '../models/index';
import { apiMode, businessNow } from '../data/api-client';
import { MAX_API_MONEY_VND } from './money';
import { getLedgerBudget, getLedgerSourceBalance } from './phase2-selectors';
import { rebalance } from './finance-planning';
import {
  activePaletteColors,
  allocation,
  assertNewId,
  checkWalletCap,
  disablePlanTarget,
  fail,
  type FinanceCommand,
  findPurpose,
  findWallet,
  name,
  uniquePurposeName,
} from './finance-shared';

/** Create a manual source without manufacturing income. @param state Candidate. @param command Source details. @returns Nothing. */
export function createSource(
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

/** Create a selectable purpose. @param state Candidate. @param command Details. @returns Nothing. */
export function createPurpose(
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
export function updatePurpose(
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

/** Archive a wallet with tombstones and atomic reservation rebuilding. @param state Candidate. @param id Wallet. @returns Nothing. */
export function archiveWallet(state: LedgerState, id: string): void {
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
    wallet.archivedAt = businessNow();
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
export function restoreWallet(
  state: LedgerState,
  id: string,
  name?: string,
): void {
  const wallet = findWallet(state, id);
  if (
    wallet.status !== 'archived' ||
    !wallet.expiresAt ||
    Date.parse(wallet.expiresAt) <= Date.parse(businessNow())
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
