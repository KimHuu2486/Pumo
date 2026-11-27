/** Purpose: Render the Budgets tab KPI summary strip, period selector and per-purpose spending progress list. */
import type { JSX, RefObject } from 'react';
import { formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { getLedgerBudget } from '../../app/domain/phase2-selectors';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import type { LedgerState } from '../../app/models/index';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import type { LedgerSummary, PlanningMode } from './planning-preview';

interface BudgetsTabProps {
  ledger: LedgerState;
  summary: LedgerSummary;
  periodId: string;
  viewedPeriodStatus: { label: string; tone: string };
  initialPurposeId?: string;
  focusedPurposeRef: RefObject<HTMLElement | null>;
  onPeriodChange: (periodId: string) => void;
  onQuickAllocate?: (purposeId?: string) => void;
  onOpenMode: (mode: PlanningMode, id?: string) => void;
}

/** Renders the budget monitoring overview and per-purpose allocation controls.
 * @param props Current ledger, summary metrics, period state and action handlers.
 * @returns Budgets tab JSX element.
 */
export function BudgetsTab({
  ledger,
  summary,
  periodId,
  viewedPeriodStatus,
  initialPurposeId,
  focusedPurposeRef,
  onPeriodChange,
  onQuickAllocate,
  onOpenMode,
}: BudgetsTabProps): JSX.Element {
  return (
    <>
      <section className="card kpi-strip-card">
        <div className="kpi-strip-item">
          <span className="caption">Tiền chưa phân bổ</span>
          <strong className="large-money">
            {formatMoney(summary.unallocated)}
          </strong>
        </div>
        <div className="kpi-strip-item">
          <span className="caption">Ngân sách còn lại kỳ này</span>
          <strong>{formatMoney(summary.budgetRemaining)}</strong>
        </div>
        <div className="kpi-strip-item">
          <span className="caption">Quỹ mục tiêu đang dành</span>
          <strong>{formatMoney(ledger.reservedGoalAmount)}</strong>
        </div>
      </section>

      <section className="card budget-list">
        <div className="budget-list-heading">
          <h2>Ngân sách theo mục đích</h2>
          <div className="budget-period-select">
            <span className={`phase2-badge ${viewedPeriodStatus.tone}`.trim()}>
              {viewedPeriodStatus.label}
            </span>
            <label htmlFor="budget-period-choice" className="sr-only">
              Kỳ ngân sách
            </label>
            <select
              id="budget-period-choice"
              aria-label="Kỳ ngân sách"
              value={periodId}
              onChange={
                /** Selects the displayed budget period. @param event Change event. @returns No value. */ (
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
          </div>
        </div>

        {ledger.purposes
          .filter(
            /** Keeps active expense purpose wallets. @param purpose Purpose wallet. @returns Keep flag. */ (
              purpose,
            ) => purpose.kind === 'expense' && purpose.status === 'active',
          )
          .map(
            /** Renders one purpose budget row. @param purpose Purpose wallet. @returns Article element. */ (
              purpose,
            ) => {
              const budget = getLedgerBudget(ledger, purpose.id, periodId);
              const statusLabel =
                budget.status === 'normal'
                  ? 'Trong hạn mức'
                  : budget.status === 'near'
                    ? 'Gần hết'
                    : budget.status === 'exhausted'
                      ? 'Đã hết'
                      : budget.status === 'over'
                        ? 'Vượt hạn mức'
                        : 'Chưa cấp';
              const isCurrentPeriod = periodId === ledger.period.id;
              const isFocused = purpose.id === initialPurposeId;

              return (
                <article
                  ref={isFocused ? focusedPurposeRef : undefined}
                  className={`budget-row ${budget.status}${isFocused ? ' is-focused-target' : ''}`}
                  key={purpose.id}
                >
                  <div className="budget-purpose-icon">
                    <Icon name={getWalletIconName(purpose)} />
                  </div>
                  <div className="budget-row-main">
                    <div className="budget-row-title">
                      <h3>{purpose.name}</h3>
                      {budget.status !== 'normal' && (
                        <span className={`status-badge ${budget.status}`}>
                          {statusLabel}
                        </span>
                      )}
                    </div>
                    <div className="budget-usage">
                      <span>
                        Đã dùng <strong>{formatMoney(budget.spent)}</strong> /{' '}
                        {formatMoney(budget.limit)}
                      </span>
                    </div>
                    <div className="progress">
                      <i
                        style={{
                          width: `${Math.min((budget.ratio ?? 0) * 100, 100)}%`,
                          background: purpose.color,
                        }}
                      />
                    </div>
                  </div>
                  <div className="budget-row-end">
                    <strong className={budget.over ? 'negative' : ''}>
                      {budget.over
                        ? `Vượt ${formatMoney(budget.over)}`
                        : `Còn ${formatMoney(budget.remaining)}`}
                    </strong>
                    {isCurrentPeriod && purpose.active && (
                      <div className="budget-row-actions">
                        <button
                          type="button"
                          className="secondary compact-button"
                          onClick={
                            /** Opens quick allocation for this purpose. @returns No value. */ () =>
                              onQuickAllocate
                                ? onQuickAllocate(purpose.id)
                                : onOpenMode('allocate', purpose.id)
                          }
                        >
                          + Phân bổ
                        </button>
                        <ActionPopover
                          label={`Tùy chọn ngân sách ${purpose.name}`}
                        >
                          {
                            /** Renders budget adjustment menu items. @param closeMenu Popover close callback. @returns Menu list. */ (
                              closeMenu,
                            ) => (
                              <div className="popover-action-list">
                                <button
                                  type="button"
                                  className="popover-action-item"
                                  onClick={
                                    /** Opens budget transfer dialog from this purpose. @returns No value. */ () => {
                                      closeMenu();
                                      onOpenMode('transfer', purpose.id);
                                    }
                                  }
                                >
                                  Điều chuyển sang mục đích khác
                                </button>
                                <button
                                  type="button"
                                  className="popover-action-item"
                                  onClick={
                                    /** Opens budget reclaim dialog for this purpose. @returns No value. */ () => {
                                      closeMenu();
                                      onOpenMode('reclaim', purpose.id);
                                    }
                                  }
                                >
                                  Thu hồi về chưa phân bổ
                                </button>
                              </div>
                            )
                          }
                        </ActionPopover>
                      </div>
                    )}
                  </div>
                </article>
              );
            },
          )}
      </section>
    </>
  );
}
