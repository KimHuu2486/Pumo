/** Purpose: Render pre-confirmation balance and budget impact previews before mutating ledger state. */
import type { JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { LedgerState } from '../../app/models/index';
import { computeImpactPreview } from './wallet-preview';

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
  const {
    original,
    next,
    pausedPurposeName,
    pausedRemaining,
    explanation,
    sourceDiffs,
    budgetDiffs,
    goalDiffs,
  } = computeImpactPreview({ before, after, command, isApiMode: apiMode });

  return (
    <div className="expense-preview phase2-impact">
      {pausedPurposeName && pausedRemaining > 0 && (
        <p id={warningId} className="warning">
          Cảnh báo: Ví mục đích &ldquo;{pausedPurposeName}&rdquo; đang còn dư{' '}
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
      {sourceDiffs.map(
        /** Renders one changed source wallet balance row. @param row Balance delta row. @returns Paragraph element. */ (
          row,
        ) => (
          <p key={row.id}>
            {row.name}: {formatMoney(row.current)} →{' '}
            <strong>{formatMoney(row.changed)}</strong>
          </p>
        ),
      )}
      {budgetDiffs.map(
        /** Renders one changed purpose budget remaining row. @param row Budget delta row. @returns Paragraph element. */ (
          row,
        ) => (
          <p key={row.id}>
            Ngân sách {row.name}: {formatMoney(row.current)} →{' '}
            <strong>{formatMoney(row.changed)}</strong>
          </p>
        ),
      )}
      {goalDiffs.map(
        /** Renders one changed savings goal held balance row. @param row Goal delta row. @returns Paragraph element. */ (
          row,
        ) => (
          <p key={row.id}>
            Mục tiêu {row.name}: {formatMoney(row.current)} →{' '}
            <strong>{formatMoney(row.changed)}</strong>
          </p>
        ),
      )}
    </div>
  );
}
