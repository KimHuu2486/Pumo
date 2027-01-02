/** Purpose: Render the Allocation History tab with period/target filters and disclosure rows. */
import { MetaDivider } from '../../components/MetaDivider';
import { TargetOptions } from '../../components/TargetOptions';
import { useState, type JSX } from 'react';
import { formatBudgetPeriod } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { LedgerState } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { displayColor } from '../../app/domain/palette';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import type { ActiveTheme } from '../../hooks/useActiveTheme';
import {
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
  const [kind, setKind] = useState('');
  const periodMap = new Map(
    ledger.periods.map(
      /** Map period id to period record. @param item Budget period. @returns Entry tuple. */ (
        item,
      ) => [item.id, item],
    ),
  );
  const periodRows = ledger.allocations.filter(
    /** Limit totals to the selected period. @param row Allocation. @returns Whether in period. */ (
      row,
    ) => row.periodId === periodId,
  );
  // Transfers have equal and opposite entries. Reclaims already carry a negative sign.
  const net = periodRows.reduce(
    /** Sum signed changes. @param sum Running total. @param row Allocation. @returns Updated net amount. */ (
      sum,
      row,
    ) => sum + row.amount,
    0,
  );
  const matching = periodRows.filter(
    /** Filter allocation rows by selected period and optional target. @param row Allocation record. @returns Match flag. */ (
      row,
    ) =>
      (!kind || row.kind === kind) &&
      (!purposeId || row.purposeId === purposeId || row.goalId === purposeId),
  );

  return (
    <>
      <div className="allocation-total">
        <span>Phân bổ ròng trong kỳ</span>
        <strong>{formatMoney(net)}</strong>
      </div>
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
                  {formatBudgetPeriod(period)}
                </option>
              ),
            )}
          </select>
        </label>
        <label>
          <Icon name="layers" />
          <select
            id="allocation-purpose"
            className="transaction-target"
            aria-label="Mục đích hoặc mục tiêu"
            value={purposeId}
            onChange={
              /** Update selected target filter. @param event Select change event. @returns No value. */ (
                event,
              ) => onSelectPurpose(event.target.value)
            }
          >
            <option value="">Tất cả hạng mục</option>
            <TargetOptions
              rawIds
              purposes={ledger.purposes.filter(
                /** Retain historical targets even after suspension. @param item Purpose. @returns Whether an expense wallet. */ (
                  item,
                ) =>
                  item.kind === 'expense' &&
                  (item.active ||
                    ledger.allocations.some(
                      /** Find previous allocations. @param row Allocation. @returns Whether for this wallet. */ (
                        row,
                      ) => row.purposeId === item.id,
                    )),
              )}
              goals={Array.from(targetLookup.goals.values())}
            />
          </select>
        </label>
        <label>
          <Icon name="repeat" />
          <select
            aria-label="Loại thao tác"
            value={kind}
            onChange={
              /** Filter the displayed records. @param event Selected kind. @returns Nothing. */ (
                event,
              ) => setKind(event.target.value)
            }
          >
            <option value="">Tất cả thao tác</option>
            {Object.entries(ALLOCATION_KIND_LABELS).map(
              /** Show one operation type. @param entry Kind and localized text. @returns Option. */ ([
                key,
                label,
              ]) => (
                <option key={key} value={key}>
                  {label}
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
            const kindLabel =
              row.kind === 'transfer'
                ? row.amount < 0
                  ? 'Chuyển đi'
                  : 'Chuyển đến'
                : ALLOCATION_KIND_LABELS[row.kind];
            const recorded = new Date(row.createdAt).toLocaleString('vi-VN', {
              timeZone: 'Asia/Ho_Chi_Minh',
              day: '2-digit',
              month: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            });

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
                    <small>
                      <span className="allocation-kind" data-kind={row.kind}>
                        {kindLabel}
                      </span>
                      <MetaDivider />
                      <time dateTime={row.createdAt}>{recorded}</time>
                    </small>
                  </span>
                  <strong className="record-amount" data-debit={row.amount < 0}>
                    {row.amount > 0 && '+'}
                    {formatMoney(row.amount)}
                  </strong>
                  <Icon name="down" />
                </summary>
                <dl className="record-details">
                  <div>
                    <dt>Kỳ áp dụng</dt>
                    <dd>{period ? formatBudgetPeriod(period) : 'Kỳ trước'}</dd>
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
