/** Purpose: Render the Allocation History tab with period/target filters and disclosure rows. */
import type { JSX } from 'react';
import { formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { LedgerState } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { displayColor } from '../../app/domain/palette';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import type { ActiveTheme } from '../../hooks/useActiveTheme';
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
  activeTheme: ActiveTheme;
  ledger: LedgerState;
  periodId: string;
  purposeId: string;
  targetLookup: PlanningTargetLookup;
  onSelectPeriod: (periodId: string) => void;
  onSelectPurpose: (purposeId: string) => void;
}

/** Render filterable allocation history records for the selected budget period and target. @param props Ledger state, active filters, target lookup map and filter handlers. @returns Allocation history markup. */
export function PlanningHistoryTab({
  activeTheme,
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
      <div className="history-filters">
        <label>
          <Icon name="calendar" />
          <select
            id="allocation-period"
            aria-label="Kỳ ngân sách"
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
        </label>
        <label>
          <Icon name="layers" />
          <select
            id="allocation-purpose"
            aria-label="Mục đích hoặc mục tiêu"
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
        </label>
      </div>

      <div className="ledger-list allocation-history">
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
            const purpose = row.purposeId
              ? targetLookup.purposes.get(row.purposeId)
              : undefined;
            const target = row.goalId
              ? targetLookup.goals.get(row.goalId)
              : purpose?.status !== 'deleted'
                ? purpose
                : undefined;
            const kindLabel = ALLOCATION_KIND_LABELS[row.kind] ?? row.kind;

            return (
              <details className="allocation-record" key={row.id}>
                <summary>
                  <span
                    className="ledger-icon"
                    style={{
                      color: target
                        ? displayColor(target.color, activeTheme)
                        : 'var(--ink-3)',
                    }}
                  >
                    <Icon
                      name={target ? getWalletIconName(target) : 'archive'}
                    />
                  </span>
                  <span className="record-title">
                    <strong>{name}</strong>
                    <small>{kindLabel}</small>
                  </span>
                  <strong className="record-amount">
                    {formatMoney(row.amount)}
                  </strong>
                  <Icon name="down" />
                </summary>
                <dl className="record-details">
                  <div>
                    <dt>Kỳ áp dụng</dt>
                    <dd>
                      {period
                        ? `${formatDate(period.start)} – ${formatDate(period.end)}`
                        : 'Kỳ trước'}
                    </dd>
                  </div>
                  <div>
                    <dt>Ghi nhận</dt>
                    <dd>
                      {new Date(row.createdAt).toLocaleString('vi-VN', {
                        timeZone: 'Asia/Ho_Chi_Minh',
                      })}
                    </dd>
                  </div>
                  {row.planned !== undefined && (
                    <>
                      <div>
                        <dt>Dự kiến</dt>
                        <dd>{formatMoney(row.planned)}</dd>
                      </div>
                      <div>
                        <dt>Thực cấp</dt>
                        <dd>{formatMoney(row.actual ?? 0)}</dd>
                      </div>
                      <div>
                        <dt>Còn thiếu</dt>
                        <dd>{formatMoney(row.missing ?? 0)}</dd>
                      </div>
                    </>
                  )}
                </dl>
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
