/** Purpose: Render pre-confirmation impact previews for wallet and transaction mutations from lightweight O(1) deltas. */
import type { JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import type { LedgerState } from '../../app/models/index';
import type { WalletImpactPreview } from './wallet-preview';

interface ImpactPreviewProps {
  before: LedgerState;
  preview: WalletImpactPreview | null;
  command: FinanceCommand;
  warningId?: string | undefined;
}

/** Renders the Vietnamese explanation and asset/budget/goal impact deltas before committing a change.
 * @param props Current ledger snapshot, computed O(1) preview and target command.
 * @returns Impact preview panel JSX element.
 */
export function ImpactPreview({
  before,
  preview,
  command,
  warningId,
}: ImpactPreviewProps): JSX.Element {
  const original = getLedgerSummary(before);
  const next = preview ? preview.summary : original;
  const pausedPurpose =
    command.type === 'updatePurpose' && command.active === false
      ? before.purposes.find(
          /** Matches the paused purpose wallet. @param item Purpose wallet. @returns Match flag. */ (
            item,
          ) => item.id === command.purposeId,
        )
      : undefined;
  const pausedRemaining =
    pausedPurpose && !before.period.closed && pausedPurpose.kind === 'expense'
      ? getLedgerBudget(before, pausedPurpose.id).remaining
      : 0;

  let explanation = 'Dữ liệu chỉ thay đổi sau khi bạn xác nhận.';
  if (command.type === 'updatePurpose' && command.active === false) {
    explanation =
      'Ví mục đích tạm ngưng sẽ ẩn khỏi danh sách ghi chi mới nhưng vẫn giữ nguyên lịch sử giao dịch.';
  }
  if (command.type === 'updatePurpose' && command.active === true) {
    explanation =
      'Kích hoạt lại ví mục đích để tiếp tục ghi nhận khoản chi mới và phân bổ ngân sách.';
  }
  if (command.type === 'unlinkSource') {
    const wallet = before.sources.find(
      /** Matches the linked source wallet. @param item Source wallet. @returns Match flag. */ (
        item,
      ) => item.id === command.walletId,
    );
    explanation = `Chuyển sang ví thủ công với số dư ${formatMoney(command.balance)}${wallet?.balanceConfirmedAt ? ' (đối soát ' + new Date(wallet.balanceConfirmedAt).toLocaleString('vi-VN') + ')' : ''}. Từ bây giờ bạn tự ghi giao dịch. Lịch sử được giữ nguyên.`;
  }
  if (command.type === 'archiveWallet') {
    explanation =
      'Ví rỗng không giao dịch và số dư bằng 0 sẽ được xóa ngay. Ví khác được lưu trữ 30 ngày; nguồn bị loại khỏi tài sản, ngân sách được cấp lại theo ưu tiên, tự động và lịch liên quan được tắt/gỡ ví.';
  }
  if (command.type === 'restoreWallet') {
    explanation =
      'Khôi phục ví và số dư. Ngân sách, phân bổ tự động và cấu hình ví của lịch cũ không được tự khôi phục.';
  }
  if (command.type === 'deleteTransaction') {
    explanation =
      'Hoàn trả tác động của giao dịch; khoản chuyển được xóa cả cặp. Kỳ định kỳ liên quan trở về chưa hoàn thành khi mất giao dịch.';
  }
  if (command.type === 'updateTransaction') {
    explanation =
      'Cập nhật theo chênh lệch, không tạo khoản thu/chi mới. Sửa chuyển nội bộ tác động cả cặp.';
  }
  if (
    command.type === 'pairLinkedManual' ||
    command.type === 'pairLinkedTransactions'
  ) {
    explanation =
      command.type === 'pairLinkedManual'
        ? 'Tạo đối ứng thủ công, cập nhật số dư ví đó và loại cả hai phía khỏi báo cáo thu chi.'
        : 'Ghép hai giao dịch đã có và loại cả hai phía khỏi báo cáo thu chi.';
  }
  if (command.type === 'linkSource') {
    explanation = !apiMode
      ? 'MÔ PHỎNG CỤC BỘ: thay số dư hiện tại bằng snapshot tài khoản mẫu, không tạo thu nhập. Lịch sử thủ công được giữ và chỉ đọc.'
      : command.initialBalance !== undefined
        ? `Liên kết SePay với số dư khởi tạo ${formatMoney(command.initialBalance)} (chỉ thiết lập một lần lúc liên kết). Các giao dịch mới sau thời điểm này sẽ tự cộng/trừ vào số dư ví.`
        : 'Liên kết tài khoản ngân hàng: thay số dư hiện tại bằng số dư xác nhận từ ngân hàng, không tạo thu nhập. Lịch sử thủ công cũ được giữ và chỉ đọc.';
  }
  if (command.type === 'receiveSyncBatch') {
    explanation = apiMode
      ? 'Đồng bộ biến động và số dư mới nhất từ XePay.'
      : `MÔ PHỎNG CỤC BỘ: lô ${command.batchId}, snapshot ${formatMoney(command.balance)}. Lặp lại lô không nhân bản giao dịch.`;
  }
  if (command.type === 'classifyTransaction') {
    explanation =
      'Giữ nguyên số dư nguồn đồng bộ; phân loại đúng kỳ của ngày giao dịch.';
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
      <p className="muted">{explanation}</p>
      {apiMode && !preview ? (
        <p className="caption">
          Ảnh hưởng chính thức sẽ được máy chủ tính toán và xác nhận khi bạn
          lưu.
        </p>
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
      {preview?.sourceDeltas.map(
        /** Renders one changed source wallet balance row. @param row Balance delta. @returns Paragraph element. */ (
          row,
        ) => (
          <p key={row.id}>
            {row.name}: {formatMoney(row.before)} →{' '}
            <strong>{formatMoney(row.after)}</strong>
          </p>
        ),
      )}
      {preview?.purposeDeltas.map(
        /** Renders one changed purpose budget remaining row. @param row Budget delta. @returns Paragraph element. */ (
          row,
        ) => (
          <p key={row.id}>
            Ngân sách {row.name}: {formatMoney(row.before)} →{' '}
            <strong>{formatMoney(row.after)}</strong>
          </p>
        ),
      )}
      {preview?.goalDeltas.map(
        /** Renders one changed savings goal held row. @param row Goal delta. @returns Paragraph element. */ (
          row,
        ) => (
          <p key={row.id}>
            Mục tiêu {row.name}: {formatMoney(row.before)} →{' '}
            <strong>{formatMoney(row.after)}</strong>
          </p>
        ),
      )}
    </div>
  );
}
