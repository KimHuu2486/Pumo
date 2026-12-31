/** Purpose: Apply named finance operations atomically to an owner ledger without storage or UI dependencies. */
import { apiMode, businessNow } from '../data/api-client';
import {
  apiLedgerStateSchema,
  dateSchema,
  getFinanceFingerprint,
  ledgerStateSchema,
  type LedgerState,
} from '../models/index';
import { nextPaletteColor } from './palette';
import { reconcileOccurrenceLinks } from './phase2-recurring';
import { getLedgerBudget, getLedgerSourceBalance } from './phase2-selectors';
import {
  processDuePeriods,
  rebalance,
  saveBudgetPlan,
} from './finance-planning';
import {
  activeGoal,
  activePaletteColors,
  activePurpose,
  allocation,
  amount,
  assertNewId,
  disablePlanTarget,
  fail,
  type FinanceCommand,
  FinanceError,
  findGoal,
  findSource,
  findWallet,
  goalAllocation,
  MAX_SOURCE_BALANCE_VND,
  name,
  requireAvailable,
  type SyncTransaction,
  synchronizeGoalTotal,
} from './finance-shared';
import {
  classify,
  linkSource,
  pairLinked,
  pairManual,
  receiveSyncBatch,
  upsertRule,
} from './finance-sync-classify';
import { isUnusedPurposeWallet } from './classification-rules';
import {
  deleteTransaction,
  deleteTransferSources,
  getManualTransferPair,
  record,
  transfer,
  updateTransaction,
} from './finance-transactions';
import {
  archiveWallet,
  createPurpose,
  createSource,
  restoreWallet,
  updatePurpose,
} from './finance-wallets-goals';

export {
  FinanceError,
  getManualTransferPair,
  type FinanceCommand,
  type SyncTransaction,
};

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
        source.balanceConfirmedAt = businessNow();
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
    case 'deleteArchivedWallet': {
      const wallet = findSource(state, command.walletId);
      if (wallet.status === 'deleted') return;
      if (wallet.status !== 'archived')
        fail(
          'read-only',
          'Chỉ có thể xóa vĩnh viễn ví nguồn đang nằm trong Lưu trữ.',
        );
      wallet.status = 'deleted';
      wallet.active = false;
      wallet.name = 'Ví đã xóa';
      delete wallet.provider;
      delete wallet.linkedAccountId;
      delete wallet.linkedBalance;
      wallet.awaitingReconciliation = false;
      return;
    }
    case 'deleteUnusedPurpose': {
      const purpose = findWallet(state, command.purposeId);
      if ('mode' in purpose) fail('validation', 'Không tìm thấy ví mục đích.');
      if (!isUnusedPurposeWallet(state, command.purposeId))
        fail('read-only', 'Ví mục đích đã có lịch sử, chỉ có thể tạm ngưng.');
      state.purposes = state.purposes.filter(
        /** Removes the unused purpose wallet. @param item Purpose wallet. @returns Keep flag. */ (
          item,
        ) => item.id !== command.purposeId,
      );
      if (state.classificationRules) {
        state.classificationRules = state.classificationRules.filter(
          /** Removes rules pointing at the deleted purpose. @param rule Classification rule. @returns Keep flag. */ (
            rule,
          ) => rule.purposeId !== command.purposeId,
        );
      }
      return;
    }
    case 'batchClassifyTransactions':
      for (const item of command.items) {
        classify(state, {
          type: 'classifyTransaction',
          transactionId: item.transactionId,
          purposeId: item.purposeId,
          skip: item.skip,
        });
      }
      return;
    case 'upsertClassificationRule':
      upsertRule(state, command.pattern, command.purposeId);
      return;
    case 'deleteClassificationRule':
      if (state.classificationRules) {
        state.classificationRules = state.classificationRules.filter(
          /** Removes the specified rule. @param rule Classification rule. @returns Keep flag. */ (
            rule,
          ) => rule.id !== command.ruleId,
        );
      }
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
      source.unlinkedAt = businessNow();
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
          Date.parse(wallet.expiresAt) <= Date.parse(businessNow())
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
      const today = businessNow().slice(0, 10);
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
      goal.deletedAt = businessNow();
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
