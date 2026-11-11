/** Purpose: Show current-period budget consumption and additive allocation entrypoint. Input: shared financial snapshot. Output: budget page. */
import type { JSX } from 'react';
import type { PrototypeState } from '@pumo/shared';
import { getBudget, getSummary } from '../../app/domain/prototype-selectors';
import { formatMoney } from '../../app/domain/money';
import { Icon, Unavailable } from '../../components/Button';
interface BudgetsProps {
  state: PrototypeState;
  onAllocate: () => void;
}
/** Render the approved current period without introducing goal management. @param props Snapshot and allocation trigger. @returns Budget screen. */
export function BudgetsPage({ state, onAllocate }: BudgetsProps): JSX.Element {
  const summary = getSummary(state);
  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Kế hoạch</h1>
          <p className="muted">Theo dõi ngân sách và mục tiêu của bạn.</p>
        </div>
      </div>
      <div className="page-tabs">
        <span className="active">Ngân sách</span>
        <Unavailable>Mục tiêu</Unavailable>
        <span className="budget-period caption">01–30/11/2026</span>
      </div>
      <section className="card unallocated-card">
        <div>
          <h2>Tiền chưa phân bổ</h2>
          <p className="large-money">{formatMoney(summary.unallocated)}</p>
        </div>
        <button className="primary" onClick={onAllocate}>
          Phân bổ thêm
        </button>
      </section>
      <section className="card budget-list">
        <div className="budget-list-heading">
          <h2>Ngân sách theo mục đích</h2>
          <span className="caption">Còn lại</span>
        </div>
        {state.purposes
          .filter(
            /** Select expense budgets. @param purpose Purpose entity. @returns Whether expense. */ (
              purpose,
            ) => purpose.kind === 'expense',
          )
          .map(
            /** Render full budget metrics. @param purpose Purpose entity. @returns Budget row. */ (
              purpose,
            ) => {
              const budget = getBudget(state, purpose.id);
              const status =
                budget.status === 'normal'
                  ? 'Trong hạn mức'
                  : budget.status === 'near'
                    ? 'Gần hết ngân sách'
                    : budget.status === 'exhausted'
                      ? 'Đã hết ngân sách'
                      : budget.status === 'over'
                        ? 'Vượt ngân sách'
                        : 'Chưa được cấp ngân sách';
              return (
                <article
                  className={`budget-row ${budget.status}`}
                  key={purpose.id}
                >
                  <div className="budget-purpose-icon">
                    <Icon
                      name={
                        purpose.id === 'purpose-home'
                          ? 'house'
                          : purpose.id === 'purpose-food'
                            ? 'fork'
                            : 'car'
                      }
                    />
                  </div>
                  <div className="budget-row-main">
                    <div className="budget-row-title">
                      <h3>{purpose.name}</h3>
                      {budget.status !== 'normal' && (
                        <span className={`status-badge ${budget.status}`}>
                          {status}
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
                    <span>
                      {budget.over
                        ? `Vượt ${formatMoney(budget.over)}`
                        : formatMoney(budget.remaining)}
                    </span>
                    <span className="sr-only">
                      {budget.ratio === null
                        ? '—'
                        : `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(budget.ratio * 100)}%`}
                    </span>
                  </div>
                </article>
              );
            },
          )}
      </section>
      <p className="caption">
        Tiền đang dành gồm ngân sách chưa chi và quỹ để dành{' '}
        {formatMoney(state.reservedGoalAmount)}.
      </p>
    </div>
  );
}
