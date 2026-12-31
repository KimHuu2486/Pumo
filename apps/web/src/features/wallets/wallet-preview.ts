/** Purpose: Compute pure balance, budget, goal and explanation deltas for ImpactPreview without JSX side effects. */
import { formatMoney } from '../../app/domain/money';
import {
  getManualTransferPair,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSourceBalance,
  getLedgerSummary,
  getVisibleGoal,
  isVisibleGoal,
} from '../../app/domain/phase2-selectors';
import type { LedgerState } from '../../app/models/index';

export interface ImpactDeltaRow {
  id: string;
  name: string;
  current: number;
  changed: number;
}

export interface ImpactPreviewInput {
  before: LedgerState;
  after?: LedgerState;
  command: FinanceCommand;
  isApiMode: boolean;
}

export interface ImpactPreviewModel {
  original: ReturnType<typeof getLedgerSummary>;
  next: ReturnType<typeof getLedgerSummary>;
  pausedPurposeName?: string;
  pausedRemaining: number;
  explanation: string;
  sourceDiffs: ImpactDeltaRow[];
  budgetDiffs: ImpactDeltaRow[];
  goalDiffs: ImpactDeltaRow[];
}

/** Computes summary totals, per-entity deltas and explanatory copy for a pending finance command.
 * @param input Before/after ledgers, pending command and runtime mode flag.
 * @returns Pure ImpactPreviewModel ready for rendering.
 */
export function computeImpactPreview({
  before,
  after,
  command,
  isApiMode,
}: ImpactPreviewInput): ImpactPreviewModel {
  const original = getLedgerSummary(before);
  const next = after ? getLedgerSummary(after) : original;
  const pausedPurpose =
    command.type === 'updatePurpose' && command.active === false
      ? before.purposes.find(
          /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
            item,
          ) => item.id === command.purposeId,
        )
      : undefined;
  const pausedRemaining =
    pausedPurpose && !before.period.closed && pausedPurpose.kind === 'expense'
      ? getLedgerBudget(before, pausedPurpose.id).remaining
      : 0;

  let explanation = '';
  if (command.type === 'updatePurpose' && command.active === false)
    explanation =
      'Ví tạm ngưng sẽ ẩn khỏi danh sách ghi chi mới; lịch sử cũ được giữ nguyên.';
  if (command.type === 'updatePurpose' && command.active === true)
    explanation =
      'Mở lại ví mục đích để tiếp tục ghi chi và phân bổ ngân sách.';
  if (command.type === 'unlinkSource') {
    const wallet = before.sources.find(
      /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
        item,
      ) => item.id === command.walletId,
    );
    explanation = `Chuyển sang ví thủ công với số dư ${formatMoney(command.balance)}${wallet?.balanceConfirmedAt ? ' (đối soát ' + new Date(wallet.balanceConfirmedAt).toLocaleString('vi-VN') + ')' : ''}. Từ bây giờ bạn tự ghi giao dịch.`;
  }
  if (command.type === 'archiveWallet') {
    const wallet = before.sources.find(
      /** Matches the source wallet being archived or deleted. @param item Source wallet. @returns Whether the record matches. */ (
        item,
      ) => item.id === command.walletId,
    );
    const balance = wallet ? getLedgerSourceBalance(before, wallet.id) : 0;
    const hasTx = before.transactions.some(
      /** Checks whether any transaction references this wallet. @param tx Ledger transaction. @returns Match flag. */ (
        tx,
      ) => tx.sourceId === command.walletId,
    );
    explanation =
      wallet && balance === 0 && !hasTx
        ? `Ví "${wallet.name}" chưa có giao dịch và số dư bằng 0 nên sẽ được xóa ngay.`
        : `${wallet ? `Ví "${wallet.name}"` : 'Ví'} sẽ được lưu trữ 30 ngày và tạm ngưng khỏi tổng tài sản.`;
  }
  if (command.type === 'restoreWallet')
    explanation = 'Khôi phục lại ví và số dư vào tổng tài sản.';
  if (command.type === 'deleteTransaction')
    explanation = 'Xóa giao dịch và hoàn trả số dư liên quan.';
  if (command.type === 'deleteTransferSources')
    explanation =
      'Cả hai giao dịch chuyển đi và nhận vào sẽ bị xóa khỏi lịch sử.';
  if (command.type === 'updateTransaction')
    explanation = 'Cập nhật phần chênh lệch lên số dư liên quan.';
  if (
    command.type === 'pairLinkedManual' ||
    command.type === 'pairLinkedTransactions'
  ) {
    const tx = before.transactions.find(
      /** Find first leg. @param item Transaction. @returns Match. */ (item) =>
        item.id === command.transactionId,
    );
    const otherId =
      command.type === 'pairLinkedManual'
        ? command.manualSourceId
        : before.transactions.find(
            /** Find second leg. @param item Transaction. @returns Match. */ (
              item,
            ) => item.id === command.counterpartId,
          )?.sourceId;
    const first = before.sources.find(
      /** Resolve wallet. @param item Source. @returns Match. */ (item) =>
        item.id === tx?.sourceId,
    );
    const other = before.sources.find(
      /** Resolve wallet. @param item Source. @returns Match. */ (item) =>
        item.id === otherId,
    );
    explanation =
      command.type === 'pairLinkedManual'
        ? 'Tạo giao dịch đối ứng ở ví thủ công, không tính vào thu chi.'
        : 'Ghép hai biến động thành chuyển nội bộ, không tính vào thu chi.';
    if (tx && first && other) {
      const [from, to] =
        tx.type === 'expense' ? [first, other] : [other, first];
      explanation =
        from.name +
        ' → ' +
        to.name +
        ' · ' +
        formatMoney(tx.amount) +
        '. ' +
        explanation;
    }
  }
  if (command.type === 'linkSource')
    explanation = !isApiMode
      ? 'Mô phỏng cục bộ: thay số dư hiện tại bằng snapshot tài khoản mẫu, không tạo thu nhập.'
      : command.initialBalance !== undefined
        ? `Liên kết SePay với số dư khởi tạo ${formatMoney(command.initialBalance)}. Các giao dịch mới sẽ tự cộng/trừ vào số dư ví.`
        : 'Liên kết tài khoản ngân hàng: cập nhật số dư xác nhận từ ngân hàng, không tạo thu nhập.';
  if (command.type === 'receiveSyncBatch')
    explanation = isApiMode
      ? 'Đồng bộ biến động và số dư mới nhất từ XePay.'
      : `Mô phỏng cục bộ: lô ${command.batchId}, snapshot ${formatMoney(command.balance)}.`;
  if (command.type === 'classifyTransaction')
    explanation =
      'Giữ nguyên số dư nguồn đồng bộ; chỉ gắn phân loại cho giao dịch.';

  const sourceDiffs: ImpactDeltaRow[] = [];
  const budgetDiffs: ImpactDeltaRow[] = [];
  const goalDiffs: ImpactDeltaRow[] = [];

  // Retain the proposed wallet balances in the review when the reversal is blocked.
  if (!after && command.type === 'deleteTransferSources') {
    const pair = getManualTransferPair(before, command.transferId);
    for (const source of before.sources) {
      const leg = pair?.find(
        /** Finds the transfer leg for a wallet. @param entry Transfer leg. @returns Whether the leg belongs to the wallet. */
        (entry) => entry.sourceId === source.id,
      );
      if (!leg) continue;
      const current = getLedgerSourceBalance(before, source.id);
      sourceDiffs.push({
        id: source.id,
        name: source.name,
        current,
        changed: current + (leg.type === 'expense' ? leg.amount : -leg.amount),
      });
    }
  }

  if (after) {
    for (const source of before.sources) {
      const current = getLedgerSourceBalance(before, source.id);
      const changed = getLedgerSourceBalance(after, source.id);
      if (current !== changed) {
        sourceDiffs.push({
          id: source.id,
          name: source.name,
          current,
          changed,
        });
      }
    }
    for (const purpose of before.purposes) {
      if (purpose.kind !== 'expense') continue;
      const current = getLedgerBudget(before, purpose.id).remaining;
      const changed = getLedgerBudget(after, purpose.id).remaining;
      if (current !== changed) {
        budgetDiffs.push({
          id: purpose.id,
          name: purpose.name,
          current,
          changed,
        });
      }
    }
    for (const goal of before.goals) {
      if (!isVisibleGoal(goal)) continue;
      const changedGoal = getVisibleGoal(after.goals, goal.id);
      if (changedGoal && changedGoal.held !== goal.held) {
        goalDiffs.push({
          id: goal.id,
          name: goal.name,
          current: goal.held,
          changed: changedGoal.held,
        });
      }
    }
  }

  return {
    original,
    next,
    pausedPurposeName: pausedPurpose?.name,
    pausedRemaining,
    explanation,
    sourceDiffs,
    budgetDiffs,
    goalDiffs,
  };
}
