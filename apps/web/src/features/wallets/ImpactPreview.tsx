/** Purpose: Render pre-confirmation balance and budget impact previews before mutating ledger state. */
import type { JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import { type FinanceCommand } from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSourceBalance,
  getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import type {
  LedgerPurpose,
  LedgerSource,
  LedgerState,
} from '../../app/models/index';

/** Renders the impact preview component.
 * @returns Rendered interface.
 */
export function ImpactPreview({
  before,
  after,
  command,
  warningId,
}: {
  before: LedgerState;
  after?: LedgerState;
  command: FinanceCommand;
  warningId?: string | undefined;
}): JSX.Element {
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
    explanation = !apiMode
      ? 'Mô phỏng cục bộ: thay số dư hiện tại bằng snapshot tài khoản mẫu, không tạo thu nhập. Lịch sử thủ công được giữ và chỉ đọc.'
      : command.initialBalance !== undefined
        ? `Liên kết SePay với số dư khởi tạo ${formatMoney(command.initialBalance)} (chỉ thiết lập một lần lúc liên kết). Các giao dịch mới sau thời điểm này sẽ tự cộng/trừ vào số dư ví.`
        : 'Liên kết tài khoản ngân hàng: thay số dư hiện tại bằng số dư xác nhận từ ngân hàng, không tạo thu nhập. Lịch sử thủ công cũ được giữ và chỉ đọc.';
  if (command.type === 'receiveSyncBatch')
    explanation = apiMode
      ? 'Đồng bộ biến động và số dư mới nhất từ XePay.'
      : `Mô phỏng cục bộ: lô ${command.batchId}, snapshot ${formatMoney(command.balance)}. Lặp lại lô không nhân bản giao dịch.`;
  if (command.type === 'classifyTransaction')
    explanation =
      'Giữ nguyên số dư nguồn đồng bộ; phân loại đúng kỳ của ngày giao dịch.';

  /** Handles balance row for the current view.
   * @param source Source wallet.
   * @returns Result of type `JSX.Element | null`.
   */
  function balanceRow(source: LedgerSource): JSX.Element | null {
    if (!after) return null;
    const current = getLedgerSourceBalance(before, source.id);
    const changed = getLedgerSourceBalance(after, source.id);
    return current !== changed ? (
      <p key={source.id}>
        {source.name}: {formatMoney(current)} →{' '}
        <strong>{formatMoney(changed)}</strong>
      </p>
    ) : null;
  }

  /** Handles budget row for the current view.
   * @param purpose Purpose wallet.
   * @returns Result of type `JSX.Element | null`.
   */
  function budgetRow(purpose: LedgerPurpose): JSX.Element | null {
    if (!after || purpose.kind !== 'expense') return null;
    const current = getLedgerBudget(before, purpose.id).remaining;
    const changed = getLedgerBudget(after, purpose.id).remaining;
    return current !== changed ? (
      <p key={purpose.id}>
        Ngân sách {purpose.name}: {formatMoney(current)} →{' '}
        <strong>{formatMoney(changed)}</strong>
      </p>
    ) : null;
  }

  return (
    <div className="expense-preview phase2-impact">
      {pausedPurpose && pausedRemaining > 0 && (
        <p id={warningId} className="warning">
          Cảnh báo: Ví mục đích &ldquo;{pausedPurpose.name}&rdquo; đang còn dư{' '}
          <strong>{formatMoney(pausedRemaining)}</strong> ngân sách chưa dùng
          trong kỳ hiện tại. Khi bạn xác nhận tạm ngưng, khoản tiền này sẽ được
          tự động thu hồi về quỹ <strong>Chưa phân bổ</strong>.
        </p>
      )}
      {explanation && <p className="muted">{explanation}</p>}
      {apiMode && !after ? (
        <p className="caption">Số liệu chính thức được tính khi bạn lưu.</p>
      ) : (
        <>
          <p>
            Tài sản: {formatMoney(original.assets)} →{' '}
            <strong>{formatMoney(next.assets)}</strong>
          </p>
          <p>
            Tiền đã dành: {formatMoney(original.reserved)} →{' '}
            <strong>{formatMoney(next.reserved)}</strong>
          </p>
          <p>
            Chưa phân bổ: {formatMoney(original.unallocated)} →{' '}
            <strong>{formatMoney(next.unallocated)}</strong>
          </p>
          {next.shortfall > 0 && (
            <p className="warning">
              Thiếu hụt sau thay đổi: {formatMoney(next.shortfall)}
            </p>
          )}
        </>
      )}
      {before.sources.map(balanceRow)}
      {before.purposes.map(budgetRow)}
      {after &&
        before.goals.map(
          /** Transforms one element for the caller. @param goal Savings goal. @returns Transformed element. */ (
            goal,
          ) => {
            const changed = after.goals.find(
              /** Matches the record being looked up.
               * @param nextGoal Next goal used by this operation.
               * @returns Whether the record matches.
               */
              (nextGoal) => nextGoal.id === goal.id,
            );
            return changed && changed.held !== goal.held ? (
              <p key={goal.id}>
                Mục tiêu {goal.name}: {formatMoney(goal.held)} →{' '}
                <strong>{formatMoney(changed.held)}</strong>
              </p>
            ) : null;
          },
        )}
    </div>
  );
}
