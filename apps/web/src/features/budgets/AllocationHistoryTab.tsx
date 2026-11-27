/** Purpose: Render period and target filters together with expandable allocation history records. */
import type { JSX } from 'react';
import { formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { LedgerState } from '../../app/models/index';
import { Field } from '../../components/FormField';
import { isExpensePurpose } from './planning-preview';

interface AllocationHistoryTabProps {
  ledger: LedgerState;
  periodId: string;
  purposeId: string;
  onPeriodChange: (periodId: string) => void;
  onPurposeChange: (purposeId: string) => void;
}

const ALLOCATION_KIND_LABELS: Record<string, string> = {
  initial: 'Đầu kỳ',
  supplement: 'Bổ sung',
  auto: 'Cấp tự động',
  transfer: 'Điều chuyển',
  reclaim: 'Thu hồi',
  rebalance: 'Cấp lại',
};

/** Renders the filtered budget and goal allocation history list.
 * @param props Ledger snapshot, active filter values and filter change handlers.
 * @returns Allocation history tab JSX element.
 */
export function AllocationHistoryTab({
  ledger,
  periodId,
  purposeId,
  onPeriodChange,
  onPurposeChange,
}: AllocationHistoryTabProps): JSX.Element {
  const matchingRows = ledger.allocations.filter(
    /** Filters allocations matching the selected period and optional target. @param row Allocation record. @returns Keep flag. */ (
      row,
    ) =>
      row.periodId === periodId &&
      (!purposeId || row.purposeId === purposeId || row.goalId === purposeId),
  );

  return (
    <>
      <div className="card filter-bar-card">
        <Field label="Kỳ ngân sách" id="allocation-period">
          <select
            id="allocation-period"
            value={periodId}
            onChange={
              /** Updates period filter selection. @param event Select change event. @returns No value. */ (
                event,
              ) => onPeriodChange(event.target.value)
            }
          >
            {ledger.periods.map(
              /** Renders one period option. @param period Budget period. @returns Option element. */ (
                period,
              ) => (
                <option key={period.id} value={period.id}>
                  {formatDate(period.start)} – {formatDate(period.end)}
                </option>
              ),
            )}
          </select>
        </Field>
        <Field label="Mục đích hoặc mục tiêu" id="allocation-purpose">
          <select
            id="allocation-purpose"
            value={purposeId}
            onChange={
              /** Updates target filter selection. @param event Select change event. @returns No value. */ (
                event,
              ) => onPurposeChange(event.target.value)
            }
          >
            <option value="">Tất cả hạng mục</option>
            {ledger.purposes.filter(isExpensePurpose).map(
              /** Renders one purpose filter option. @param purpose Purpose wallet. @returns Option element. */ (
                purpose,
              ) => (
                <option key={purpose.id} value={purpose.id}>
                  {purpose.name}
                </option>
              ),
            )}
            {ledger.goals.map(
              /** Renders one goal filter option. @param goal Savings goal. @returns Option element. */ (
                goal,
              ) => (
                <option key={goal.id} value={goal.id}>
                  Mục tiêu · {goal.name}
                </option>
              ),
            )}
          </select>
        </Field>
      </div>
      <div className="phase2-list">
        {matchingRows.map(
          /** Renders one allocation history disclosure row. @param row Allocation record. @returns Disclosure element. */ (
            row,
          ) => {
            let name = 'Ví đã xóa';
            for (const purpose of ledger.purposes) {
              if (purpose.id === row.purposeId) {
                name =
                  purpose.status === 'deleted' ? 'Ví đã xóa' : purpose.name;
              }
            }
            for (const goal of ledger.goals) {
              if (goal.id === row.goalId) {
                name = goal.name;
              }
            }
            const period = ledger.periods.find(
              /** Matches the period metadata for this allocation row. @param item Budget period. @returns Match flag. */ (
                item,
              ) => item.id === row.periodId,
            );
            const kindLabel = ALLOCATION_KIND_LABELS[row.kind] ?? row.kind;

            return (
              <details
                className="card phase2-card history-disclosure"
                key={row.id}
              >
                <summary>
                  <span className="history-summary-title">
                    <strong>{name}</strong>
                    <span className="phase2-badge">{kindLabel}</span>
                  </span>
                  <strong className="history-summary-amount">
                    {formatMoney(row.amount)}
                  </strong>
                </summary>
                <div className="history-disclosure-body">
                  <p>
                    Kỳ áp dụng:{' '}
                    {period
                      ? `${formatDate(period.start)} – ${formatDate(period.end)}`
                      : 'Kỳ trước'}
                  </p>
                  {row.planned !== undefined && (
                    <p>
                      Dự kiến: {formatMoney(row.planned)} · Thực cấp:{' '}
                      {formatMoney(row.actual ?? 0)} · Còn thiếu:{' '}
                      {formatMoney(row.missing ?? 0)}
                    </p>
                  )}
                  <p className="caption">
                    Thời điểm ghi nhận:{' '}
                    {new Date(row.createdAt).toLocaleString('vi-VN', {
                      timeZone: 'Asia/Ho_Chi_Minh',
                    })}
                  </p>
                </div>
              </details>
            );
          },
        )}
      </div>
      {matchingRows.length === 0 && (
        <div className="phase2-empty">
          Chưa có bản ghi phân bổ nào khớp bộ lọc này.
        </div>
      )}
    </>
  );
}
