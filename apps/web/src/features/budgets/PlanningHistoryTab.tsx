/** Purpose: Render the Allocation History tab with period/target filters and disclosure rows. */
import type { JSX } from 'react';
import { formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { LedgerState } from '../../app/models/index';
import { Field } from '../../components/FormField';
import {
  isExpensePurpose,
  resolveTargetName,
  type PlanningTargetLookup,
} from './planning-helpers';

const ALLOCATION_KIND_LABELS: Record<string, string> = {
  initial: 'Đầu kỳ',
  supplement: 'Bổ sung',
  auto: 'Cấp tự động',
  transfer: 'Điều chuyển',
  reclaim: 'Thu hồi',
  rebalance: 'Cấp lại',
};

interface PlanningHistoryTabProps {
  ledger: LedgerState;
  periodId: string;
  purposeId: string;
  targetLookup: PlanningTargetLookup;
  onSelectPeriod: (periodId: string) => void;
  onSelectPurpose: (purposeId: string) => void;
}

/** Render filterable allocation history records for the selected budget period and target. @param props Ledger state, active filters, target lookup map and filter handlers. @returns Allocation history markup. */
export function PlanningHistoryTab({
  ledger,
  periodId,
  purposeId,
  targetLookup,
  onSelectPeriod,
  onSelectPurpose,
}: PlanningHistoryTabProps): JSX.Element {
  const periodMap = new Map(
    ledger.periods.map(
      /** Map period id to period record. @param item Budget period. @returns Entry tuple. */ (
        item,
      ) => [item.id, item],
    ),
  );
  const matching = ledger.allocations.filter(
    /** Filter allocation rows by selected period and optional target. @param row Allocation record. @returns Match flag. */ (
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
              /** Update selected period filter. @param event Select change event. @returns No value. */ (
                event,
              ) => onSelectPeriod(event.target.value)
            }
          >
            {ledger.periods.map(
              /** Render one period option. @param period Budget period. @returns Option element. */ (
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
              /** Update selected target filter. @param event Select change event. @returns No value. */ (
                event,
              ) => onSelectPurpose(event.target.value)
            }
          >
            <option value="">Tất cả hạng mục</option>
            {ledger.purposes.filter(isExpensePurpose).map(
              /** Render one expense purpose option. @param purpose Purpose wallet. @returns Option element. */ (
                purpose,
              ) => (
                <option key={purpose.id} value={purpose.id}>
                  {purpose.name}
                </option>
              ),
            )}
            {Array.from(targetLookup.goals.values()).map(
              /** Render one goal option. @param goal Savings goal. @returns Option element. */ (
                goal,
              ) => (
                <option key={goal.id} value={goal.id}>
                  Mục tiêu: {goal.name}
                </option>
              ),
            )}
          </select>
        </Field>
      </div>

      <div className="phase2-list">
        {matching.map(
          /** Render one allocation disclosure card. @param row Allocation record. @returns Disclosure element. */ (
            row,
          ) => {
            const name = resolveTargetName(
              targetLookup,
              { purposeId: row.purposeId, goalId: row.goalId },
              'Ví đã xóa',
              true,
            );
            const period = periodMap.get(row.periodId);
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
                      Dự kiến: {formatMoney(row.planned)}, thực cấp:{' '}
                      {formatMoney(row.actual ?? 0)}, còn thiếu:{' '}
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

      {matching.length === 0 && (
        <div className="phase2-empty">
          Chưa có bản ghi phân bổ nào khớp bộ lọc này.
        </div>
      )}
    </>
  );
}
