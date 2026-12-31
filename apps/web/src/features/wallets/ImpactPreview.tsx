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

  const deltaRows: {
    key: string;
    label: string;
    before: number;
    after: number;
  }[] = [
    ...sourceDiffs.map(
      /** Maps one source wallet balance delta row. @param row Balance delta. @returns Display row. */ (
        row,
      ) => ({
        key: `src-${row.id}`,
        label: row.name,
        before: row.current,
        after: row.changed,
      }),
    ),
    ...budgetDiffs.map(
      /** Maps one budget remaining delta row. @param row Budget delta. @returns Display row. */ (
        row,
      ) => ({
        key: `bud-${row.id}`,
        label: `Ngân sách ${row.name}`,
        before: row.current,
        after: row.changed,
      }),
    ),
    ...goalDiffs.map(
      /** Maps one goal held delta row. @param row Goal delta. @returns Display row. */ (
        row,
      ) => ({
        key: `goal-${row.id}`,
        label: `Mục tiêu ${row.name}`,
        before: row.current,
        after: row.changed,
      }),
    ),
  ];

  if (!apiMode || after) {
    if (
      original.assets !== next.assets &&
      (sourceDiffs.length === 0 ||
        before.sources.filter(
          /** Counts active source wallets. @param s Source wallet. @returns Active flag. */ (
            s,
          ) => s.status === 'active',
        ).length > 1)
    ) {
      deltaRows.push({
        key: 'assets',
        label: 'Tổng tài sản',
        before: original.assets,
        after: next.assets,
      });
    }
    if (original.reserved !== next.reserved) {
      deltaRows.push({
        key: 'reserved',
        label: 'Tiền đang dành',
        before: original.reserved,
        after: next.reserved,
      });
    }
    if (
      original.unallocated !== next.unallocated &&
      (original.reserved > 0 ||
        next.reserved > 0 ||
        original.assets === next.assets)
    ) {
      deltaRows.push({
        key: 'unallocated',
        label: 'Chưa phân bổ',
        before: original.unallocated,
        after: next.unallocated,
      });
    }
  }

  return (
    <div className="phase2-impact-wrap phase2-impact">
      {command.type === 'deleteArchivedWallet' && (
        <p id={warningId} className="warning">
          Ví nguồn sẽ bị xóa vĩnh viễn và không thể khôi phục. Lịch sử giao dịch
          vẫn được giữ lại dưới nhãn &ldquo;Ví đã xóa&rdquo;; tên ví và liên kết
          ngân hàng sẽ được giải phóng ngay.
        </p>
      )}
      {command.type === 'deleteUnusedPurpose' && (
        <p id={warningId} className="warning">
          Ví mục đích chưa có giao dịch, phân bổ hay lịch định kỳ sẽ bị xóa hẳn
          khỏi hệ thống. Thao tác này không thể hoàn tác.
        </p>
      )}
      {pausedPurposeName && pausedRemaining > 0 && (
        <p id={warningId} className="warning">
          Ví &ldquo;{pausedPurposeName}&rdquo; còn{' '}
          <strong>{formatMoney(pausedRemaining)}</strong> ngân sách chưa chi; số
          tiền này sẽ thu hồi về Chưa phân bổ.
        </p>
      )}
      {explanation && <p className="dialog-lead">{explanation}</p>}
      {apiMode && !after && (
        <p className="caption">Số liệu chính thức được tính khi bạn lưu.</p>
      )}
      {deltaRows.length > 0 && (
        <dl className="impact-delta-list">
          {deltaRows.map(
            /** Renders one changed balance/budget/total delta row. @param row Changed metric row. @returns Definition row. */ (
              row,
            ) => (
              <div key={row.key} className="impact-delta-row">
                <dt>{row.label}</dt>
                <dd>
                  <span className="expense-preview-before">
                    {formatMoney(row.before)}
                  </span>{' '}
                  <span aria-hidden="true">→</span>{' '}
                  <strong>{formatMoney(row.after)}</strong>
                </dd>
              </div>
            ),
          )}
        </dl>
      )}
      {next.shortfall > 0 && next.shortfall !== original.shortfall && (
        <p className="warning">
          Thiếu hụt sau thay đổi: {formatMoney(next.shortfall)}
        </p>
      )}
    </div>
  );
}
