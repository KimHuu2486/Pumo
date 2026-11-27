/** Purpose: Render the financial overview dashboard with scannable KPIs, cashflow chart and dual-wallet summaries. */
import { useCallback, useState } from 'react';
import type { JSX } from 'react';
import { formatDate, getLatestReportDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import {
  getBudget,
  getDefaultReportRange,
  getReport,
  getSourceBalance,
  getSummary,
  validateRange,
} from '../../app/domain/prototype-selectors';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import { navigate } from '../../app/hash-router';
import type {
  LedgerGoal,
  LedgerTransaction,
  Notification,
  Occurrence,
  FinancialSnapshot as PrototypeState,
} from '../../app/models/index';
import pumi from '../../assets/pumi-mascot.webp';
import { Icon, Unavailable } from '../../components/Button';
import { PageHeader } from '../../components/FeatureUI';
import { CashflowChart } from '../reports/CashflowChart';
import { ReportRangeDialog } from '../reports/ReportRangeDialog';

interface OverviewProps {
  phase2?: boolean;
  query?: URLSearchParams;
  state: PrototypeState;
  onExpense: () => void;
  onAllocate: () => void;
}

/** Render all overview figures from the current persisted snapshot.
 * @returns Rendered interface.
 */
export function OverviewPage({
  state,
  onExpense,
  onAllocate,
  phase2 = false,
  query,
}: OverviewProps): JSX.Element {
  const summary = getSummary(state);
  const defaults = getDefaultReportRange(state);
  let from = query?.get('from') ?? defaults.from;
  let to = query?.get('to') ?? defaults.to;
  let rangeError = '';
  try {
    validateRange(from, to, getLatestReportDate(state));
  } catch {
    from = defaults.from;
    to = defaults.to;
    rangeError = 'Khoảng ngày không hợp lệ. Đang hiển thị kỳ mặc định.';
  }
  const report = getReport(state, { from, to });
  const [rangeOpen, setRangeOpen] = useState(false);

  const closeRange = useCallback(
    /** Runs the callback for the current operation. @returns No value. */ () =>
      setRangeOpen(false),
    [],
  );

  /** Applies range.
   * @param start Start of the date range.
   * @param end End of the date range.
   * @returns No value.
   */
  function applyRange(start: string, end: string): void {
    navigate('/overview', new URLSearchParams({ from: start, to: end }));
    setRangeOpen(false);
  }

  let limit = 0;
  for (const purpose of state.purposes) {
    if (purpose.kind === 'expense') {
      limit += getBudget(state, purpose.id).limit;
    }
  }
  const remainingPct = limit
    ? Math.max(
        0,
        Math.min(100, Math.round((summary.budgetRemaining / limit) * 100)),
      )
    : 0;

  const preferredOrder = ['source-bank', 'source-cash', 'source-ewallet'];
  const sourceOrder = state.sources
    .filter(
      /** Filters entries for this view. @param source Source wallet. @returns Whether to keep the entry. */ (
        source,
      ) => source.active && source.id !== 'source-reserve',
    )
    .map(
      /** Transforms one element for the caller. @param source Source wallet. @returns Transformed element. */ (
        source,
      ) => source.id,
    )
    .sort(
      /** Compares entries for display order.
       * @param left First item to compare.
       * @param right Second item to compare.
       * @returns Comparison result.
       */
      (left, right) =>
        (preferredOrder.includes(left) ? preferredOrder.indexOf(left) : 3) -
        (preferredOrder.includes(right) ? preferredOrder.indexOf(right) : 3),
    );

  const pendingOccurrencesCount =
    'occurrences' in state
      ? state.occurrences.filter(
          /** Filters entries for this view.
           * @param item Current item in the collection.
           * @returns Whether to keep the entry.
           */
          (item: Occurrence) => item.status === 'pending',
        ).length
      : 0;
  const unreadNotificationsCount =
    'notifications' in state
      ? state.notifications.filter(
          /** Filters entries for this view. @param item Current item in the collection. @returns Whether to keep the entry. */ (
            item: Notification,
          ) => !item.read,
        ).length
      : 0;

  return (
    <div className="overview-page">
      <PageHeader
        title="Tổng quan"
        actions={
          <>
            <button
              type="button"
              className="secondary range-pill-button"
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  setRangeOpen(true)
              }
              aria-label="Chọn khoảng ngày tổng quan"
            >
              <Icon name="calendar" />
              <span>
                {formatDate(from)} – {formatDate(to)}
              </span>
              <Icon name="down" />
            </button>
            <button type="button" className="secondary" onClick={onAllocate}>
              Phân bổ ngân sách
            </button>
          </>
        }
      />

      {rangeError && (
        <p role="alert" className="warning">
          {rangeError}
        </p>
      )}

      <div className="overview-top">
        <section className="card budget-summary budget-summary--hero">
          <div className="card-header-inline">
            <div className="budget-hero-title">
              <h2>Ngân sách còn lại</h2>
              <span className="caption budget-hero-period">
                Kỳ {formatDate(state.period.start)} –{' '}
                {formatDate(state.period.end)}
              </span>
            </div>
            <a className="subtle-link" href="#/budgets">
              Kế hoạch →
            </a>
          </div>
          <p className="large-money">{formatMoney(summary.budgetRemaining)}</p>
          <div className="progress progress--hero" aria-hidden="true">
            <i
              style={{
                width: `${remainingPct}%`,
                background: 'var(--green)',
              }}
            />
          </div>
          <div className="budget-strip">
            <span>
              Còn khoảng {remainingPct}% trên tổng hạn mức {formatMoney(limit)}
            </span>
          </div>
        </section>

        <section className="card asset-summary">
          <div className="asset-row">
            <span className="asset-icon-wrap">
              <Icon name="wallet" />
            </span>
            <span>Tổng tài sản</span>
            <strong>{formatMoney(summary.assets)}</strong>
          </div>
          <div className="asset-row">
            <span className="asset-icon-wrap">
              <Icon name="lock" />
            </span>
            <span title="Ngân sách chưa chi và quỹ để dành">
              Tiền đang dành
            </span>
            <strong>{formatMoney(summary.reserved)}</strong>
          </div>
          <div className="asset-row asset-row--highlight">
            <span className="asset-icon-wrap">
              <Icon name="layers" />
            </span>
            <span>Chưa phân bổ</span>
            <strong>{formatMoney(summary.unallocated)}</strong>
          </div>
          {summary.shortfall > 0 && (
            <p className="warning">
              Thiếu {formatMoney(summary.shortfall)} để bảo đảm phần đang dành.
            </p>
          )}
        </section>

        <section className="pumi-card">
          <div className="pumi-card-body">
            <img src={pumi} alt="Trợ lý Pumi" width={64} height={78} />
            <div>
              <h2>Trợ lý Pumi</h2>
              <p>
                Ghi thu chi bằng tiếng Việt tự nhiên hoặc kiểm tra ngân sách
                trước khi chi.
              </p>
            </div>
          </div>
          <div className="pumi-card-actions">
            {phase2 ? (
              <>
                <a className="primary" href="#/pumi">
                  Hỏi Pumi <span>→</span>
                </a>
                <a className="secondary" href="#/pumi?action=receipt">
                  <Icon name="camera" />
                  <span>Quét hóa đơn</span>
                </a>
              </>
            ) : (
              <Unavailable>
                Xem gợi ý chi tiêu <span>→</span>
              </Unavailable>
            )}
          </div>
        </section>
      </div>

      {phase2 && (
        <section
          className="card overview-period-bar"
          aria-label="Tóm tắt thu chi theo kỳ"
        >
          <div className="period-kpi">
            <span className="caption">Thu trong khoảng chọn</span>
            <strong className="money-positive">
              {formatMoney(report.income)}
            </strong>
          </div>
          <div className="period-kpi">
            <span className="caption">Chi trong khoảng chọn</span>
            <strong className="money-negative">
              {formatMoney(report.expense)}
            </strong>
          </div>
          <div className="period-kpi">
            <span className="caption">Chênh lệch Thu − Chi</span>
            <strong>{formatMoney(report.net)}</strong>
          </div>
          <div className="period-kpi-actions">
            <a className="subtle-link" href={`#/reports?from=${from}&to=${to}`}>
              Xem báo cáo chi tiết →
            </a>
          </div>
        </section>
      )}

      <CashflowChart report={report} overview />

      <div className="overview-grid-2x2">
        <section className="card dashboard-panel">
          <div className="panel-heading">
            <h2>Ví nguồn</h2>
            <a className="subtle-link" href="#/wallets/sources">
              Quản lý ví →
            </a>
          </div>
          <div className="panel-list">
            {sourceOrder.map(
              /** Transforms one element for the caller. @param id ID of the record being accessed. @returns Transformed element. */ (
                id,
              ) => {
                const source = state.sources.find(
                  /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
                    item,
                  ) => item.id === id,
                );
                return source ? (
                  <div className="source-mini" key={id}>
                    <span className="mini-icon-badge">
                      <Icon name={getWalletIconName(source)} />
                    </span>
                    <span>{source.name}</span>
                    <strong>{formatMoney(getSourceBalance(state, id))}</strong>
                  </div>
                ) : null;
              },
            )}
          </div>
        </section>

        <section className="card dashboard-panel">
          <div className="panel-heading">
            <h2>Ví mục đích</h2>
            <a className="subtle-link" href="#/budgets">
              Xem ngân sách →
            </a>
          </div>
          <div className="panel-list">
            {state.purposes
              .filter(
                /** Filters entries for this view. @param purpose Purpose wallet. @returns Whether to keep the entry. */ (
                  purpose,
                ) => purpose.kind === 'expense' && purpose.active,
              )
              .sort(comparePurposeOrder)
              .map(
                /** Transforms one element for the caller. @param purpose Purpose wallet. @returns Transformed element. */ (
                  purpose,
                ) => {
                  const budget = getBudget(state, purpose.id);
                  return (
                    <a
                      href="#/budgets"
                      className="purpose-mini"
                      key={purpose.id}
                    >
                      <span className="mini-icon-badge">
                        <Icon name={getWalletIconName(purpose)} />
                      </span>
                      <span className="purpose-mini-name">{purpose.name}</span>
                      <span className="progress">
                        <i
                          style={{
                            width: `${Math.min((budget.ratio ?? 0) * 100, 100)}%`,
                            background: purpose.color,
                          }}
                        />
                      </span>
                      <small>
                        {budget.ratio === null
                          ? '—'
                          : `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(budget.ratio * 100)}%`}
                      </small>
                    </a>
                  );
                },
              )}
          </div>
        </section>

        {phase2 && 'goals' in state && (
          <>
            <section className="card dashboard-panel">
              <div className="panel-heading">
                <h2>Giao dịch gần đây</h2>
                <a className="subtle-link" href="#/wallets/transactions">
                  Xem lịch sử →
                </a>
              </div>
              {state.transactions.length > 0 ? (
                <div className="recent-tx-list">
                  {[...state.transactions]
                    .sort(
                      /** Orders transactions newest-first across both API and sandbox snapshots.
                       * @param left First transaction.
                       * @param right Second transaction.
                       * @returns Sort comparator value.
                       */
                      (left, right) =>
                        right.occurredAt.localeCompare(left.occurredAt) ||
                        right.sequence - left.sequence,
                    )
                    .slice(0, 4)
                    .map(
                      /** Transforms one element for the caller. @param tx Ledger transaction. @returns Transformed element. */ (
                        tx: LedgerTransaction,
                      ) => (
                        <a
                          key={tx.id}
                          className="recent-tx-row"
                          href={`#/wallets/manage?transactionId=${tx.id}`}
                        >
                          <span className="mini-icon-badge">
                            <Icon
                              name={tx.type === 'income' ? 'income' : 'expense'}
                            />
                          </span>
                          <span className="recent-tx-meta">
                            <strong>{tx.note || 'Giao dịch'}</strong>
                            <small>{formatDate(tx.occurredAt)}</small>
                          </span>
                          <strong className={`transaction-money ${tx.type}`}>
                            {tx.type === 'income' ? '+' : '−'}
                            {formatMoney(tx.amount)}
                          </strong>
                        </a>
                      ),
                    )}
                </div>
              ) : (
                <div className="panel-empty">
                  <p className="muted">Chưa có giao dịch nào.</p>
                  <button
                    type="button"
                    className="secondary"
                    onClick={onExpense}
                  >
                    Ghi giao dịch đầu tiên
                  </button>
                </div>
              )}
            </section>

            <section className="card dashboard-panel">
              <div className="panel-heading">
                <h2>Mục tiêu & Cần chú ý</h2>
                <a className="subtle-link" href="#/goals">
                  Mục tiêu →
                </a>
              </div>
              <div className="panel-list">
                {state.goals.slice(0, 2).map(
                  /** Transforms one element for the caller. @param goal Savings goal. @returns Transformed element. */ (
                    goal: LedgerGoal,
                  ) => {
                    const pct = goal.target
                      ? Math.min(
                          100,
                          Math.round(
                            ((goal.held + goal.used) / goal.target) * 100,
                          ),
                        )
                      : 0;
                    return (
                      <a href="#/goals" className="goal-mini-row" key={goal.id}>
                        <div className="goal-mini-top">
                          <strong>{goal.name}</strong>
                          <span className="caption">
                            {formatMoney(goal.held + goal.used)} /{' '}
                            {formatMoney(goal.target)}
                          </span>
                        </div>
                        <span className="progress">
                          <i
                            style={{
                              width: `${pct}%`,
                              background: goal.color,
                            }}
                          />
                        </span>
                      </a>
                    );
                  },
                )}
                <div className="attention-tiles">
                  <a className="attention-tile" href="#/recurring">
                    <Icon name="calendar" />
                    <div>
                      <strong>{pendingOccurrencesCount} kỳ định kỳ</strong>
                      <small>Chờ xác nhận hoặc bỏ qua</small>
                    </div>
                  </a>
                  <a className="attention-tile" href="#/notifications">
                    <Icon name="bell" />
                    <div>
                      <strong>{unreadNotificationsCount} thông báo</strong>
                      <small>Chưa đọc trong hộp thư</small>
                    </div>
                  </a>
                </div>
              </div>
            </section>
          </>
        )}
      </div>

      {rangeOpen && (
        <ReportRangeDialog
          from={from}
          to={to}
          maxDate={getLatestReportDate(state)}
          onClose={closeRange}
          onApply={applyRange}
        />
      )}
    </div>
  );
}

/** Handles compare purpose order for the current view.
 * @param first First used by this operation.
 * @param second Second used by this operation.
 * @returns Computed numeric value.
 */
function comparePurposeOrder(
  first: PrototypeState['purposes'][number],
  second: PrototypeState['purposes'][number],
): number {
  const order = ['purpose-home', 'purpose-food', 'purpose-transport'];
  const firstIdx = order.includes(first.id) ? order.indexOf(first.id) : 99;
  const secondIdx = order.includes(second.id) ? order.indexOf(second.id) : 99;
  return firstIdx - secondIdx;
}
