/** Purpose: Compute pure balance, budget, goal and explanation deltas for ImpactPreview without JSX side effects. */
import { formatMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSourceBalance,
  getLedgerSummary,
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
      'Ví mục đích tạm ngưng sẽ ẩn khỏi danh sách ghi chi mới nhưng vẫn giữ nguyên lịch sử giao dịch.';
  if (command.type === 'updatePurpose' && command.active === true)
    explanation =
      'Kích hoạt lại ví mục đích để tiếp tục ghi nhận khoản chi mới và phân bổ ngân sách.';
  if (command.type === 'unlinkSource') {
    const wallet = before.sources.find(
      /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
        item,
      ) => item.id === command.walletId,
    );
    explanation = `Chuyển sang ví thủ công với số dư ${formatMoney(command.balance)}${wallet?.balanceConfirmedAt ? ' (đối soát ' + new Date(wallet.balanceConfirmedAt).toLocaleString('vi-VN') + ')' : ''}. Từ bây giờ bạn tự ghi giao dịch. Lịch sử được giữ nguyên.`;
  }
  if (command.type === 'archiveWallet')
    explanation =
      'Ví rỗng không giao dịch và số dư bằng 0 sẽ được xóa ngay. Ví khác được lưu trữ 30 ngày; nguồn bị loại khỏi tài sản, ngân sách được cấp lại theo ưu tiên, tự động và lịch liên quan được tắt/gỡ ví.';
  if (command.type === 'restoreWallet')
    explanation =
      'Khôi phục ví và số dư. Ngân sách, phân bổ tự động và cấu hình ví của lịch cũ không được tự khôi phục.';
  if (command.type === 'deleteTransaction')
    explanation =
      'Hoàn trả tác động của giao dịch; khoản chuyển được xóa cả cặp. Kỳ định kỳ liên quan trở về chưa hoàn thành khi mất giao dịch.';
  if (command.type === 'updateTransaction')
    explanation =
      'Cập nhật theo chênh lệch, không tạo khoản thu/chi mới. Sửa chuyển nội bộ tác động cả cặp.';
  if (
    command.type === 'pairLinkedManual' ||
    command.type === 'pairLinkedTransactions'
  )
    explanation =
      command.type === 'pairLinkedManual'
        ? 'Tạo đối ứng thủ công, cập nhật số dư ví đó và loại cả hai phía khỏi báo cáo thu chi.'
        : 'Ghép hai giao dịch đã có và loại cả hai phía khỏi báo cáo thu chi.';
  if (command.type === 'linkSource')
    explanation = !isApiMode
      ? 'Mô phỏng cục bộ: thay số dư hiện tại bằng snapshot tài khoản mẫu, không tạo thu nhập. Lịch sử thủ công được giữ và chỉ đọc.'
      : command.initialBalance !== undefined
        ? `Liên kết SePay với số dư khởi tạo ${formatMoney(command.initialBalance)} (chỉ thiết lập một lần lúc liên kết). Các giao dịch mới sau thời điểm này sẽ tự cộng/trừ vào số dư ví.`
        : 'Liên kết tài khoản ngân hàng: thay số dư hiện tại bằng số dư xác nhận từ ngân hàng, không tạo thu nhập. Lịch sử thủ công cũ được giữ và chỉ đọc.';
  if (command.type === 'receiveSyncBatch')
    explanation = isApiMode
      ? 'Đồng bộ biến động và số dư mới nhất từ XePay.'
      : `Mô phỏng cục bộ: lô ${command.batchId}, snapshot ${formatMoney(command.balance)}. Lặp lại lô không nhân bản giao dịch.`;
  if (command.type === 'classifyTransaction')
    explanation =
      'Giữ nguyên số dư nguồn đồng bộ; phân loại đúng kỳ của ngày giao dịch.';

  const sourceDiffs: ImpactDeltaRow[] = [];
  const budgetDiffs: ImpactDeltaRow[] = [];
  const goalDiffs: ImpactDeltaRow[] = [];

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
      const changedGoal = after.goals.find(
        /** Matches the record being looked up.
         * @param nextGoal Next goal used by this operation.
         * @returns Whether the record matches.
         */
        (nextGoal) => nextGoal.id === goal.id,
      );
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
