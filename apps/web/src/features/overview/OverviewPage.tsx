/** Purpose: Render live financial overview with dual-wallet summaries. Input: current ledger snapshot and dialog callbacks. Output: Version 2 dashboard. */
import type { JSX } from 'react';
import type { PrototypeState } from '@pumo/shared';
import {
  getBudget,
  getDefaultReportRange,
  getReport,
  getSourceBalance,
  getSummary,
} from '../../app/domain/prototype-selectors';
import { formatMoney } from '../../app/domain/money';
import { Icon, Unavailable } from '../../components/Button';
import { CashflowChart } from '../reports/CashflowChart';
import pumi from '../../assets/pumi-card.png';
interface OverviewProps {
  state: PrototypeState;
  onExpense: () => void;
  onAllocate: () => void;
}
/** Render all overview figures from the current persisted snapshot. @param props Shared snapshot and form triggers. @returns Overview page. */
export function OverviewPage({
  state,
  onExpense,
  onAllocate,
}: OverviewProps): JSX.Element {
  const summary = getSummary(state);
  const report = getReport(state, getDefaultReportRange(state));
  let limit = 0;
  for (const purpose of state.purposes)
    if (purpose.kind === 'expense') limit += getBudget(state, purpose.id).limit;
  const sourceOrder = ['source-bank', 'source-cash', 'source-ewallet'];
  return (
    <div className="overview-page">
      <h1 className="sr-only">Tổng quan</h1>
      <div className="overview-top">
        <section className="card budget-summary">
          <h2>
            Ngân sách còn lại <Icon name="info" />
          </h2>
          <p className="large-money">{formatMoney(summary.budgetRemaining)}</p>
          <div className="budget-strip">
            <span>↑</span>Còn khoảng{' '}
            {limit ? Math.round((summary.budgetRemaining / limit) * 100) : 0}%
            hạn mức
          </div>
        </section>
        <section className="card asset-summary">
          <div>
            <Icon name="wallet" />
            <span>Tổng tài sản</span>
            <strong>{formatMoney(summary.assets)}</strong>
          </div>
          <div>
            <Icon name="lock" />
            <span title="Ngân sách chưa chi và quỹ để dành">
              Tiền đang dành
            </span>
            <strong>{formatMoney(summary.reserved)}</strong>
          </div>
          <div>
            <Icon name="lock" />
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
          <div>
            <img src={pumi} alt="Pumi" />
            <div>
              <h2>Pumi gợi ý</h2>
              <p>
                Pumi giúp bạn theo dõi ví và kiểm tra giao dịch trước khi ghi.
              </p>
            </div>
          </div>
          <Unavailable>
            Xem gợi ý chi tiêu <span>→</span>
          </Unavailable>
        </section>
      </div>
      <div className="wallet-heading">
        <h2>Ví kép</h2>
        <div>
          <button className="primary" onClick={onExpense}>
            Ghi chi
          </button>
          <a className="text-link" href="#/wallets/sources">
            Quản lý ví <span>→</span>
          </a>
        </div>
      </div>
      <div className="overview-wallets">
        <section className="card source-summary">
          <h2>Ví nguồn</h2>
          {sourceOrder.map(
            /** Render a main source balance. @param id Source identity. @returns Source row. */ (
              id,
            ) => {
              const source = state.sources.find(
                /** Find the displayed source. @param item Source. @returns Whether selected. */ (
                  item,
                ) => item.id === id,
              );
              return source ? (
                <div className="source-mini" key={id}>
                  <Icon
                    name={
                      id === 'source-bank'
                        ? 'bank'
                        : id === 'source-ewallet'
                          ? 'ewallet'
                          : 'cash'
                    }
                  />
                  <span>{source.name}</span>
                  <strong>{formatMoney(getSourceBalance(state, id))}</strong>
                </div>
              ) : null;
            },
          )}
        </section>
        <section className="card purpose-summary">
          <h2>Ví mục đích</h2>
          {state.purposes
            .filter(
              /** Select expense purposes. @param purpose Fixture purpose. @returns Whether budgeted. */ (
                purpose,
              ) => purpose.kind === 'expense',
            )
            .sort(comparePurposeOrder)
            .map(
              /** Render budget consumption. @param purpose Fixture purpose. @returns Compact progress row. */ (
                purpose,
              ) => {
                const budget = getBudget(state, purpose.id);
                return (
                  <a href="#/budgets" className="purpose-mini" key={purpose.id}>
                    <Icon
                      name={
                        purpose.id === 'purpose-home'
                          ? 'house'
                          : purpose.id === 'purpose-food'
                            ? 'fork'
                            : 'car'
                      }
                    />
                    <span>{purpose.name}</span>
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
                        : `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(budget.ratio * 100)}%`}
                    </small>
                  </a>
                );
              },
            )}
        </section>
        <section className="card quick-actions">
          <h2>Thao tác nhanh</h2>
          <div>
            <Unavailable>
              <Icon name="camera" />
              <span>
                Quét hóa đơn
                <br />
                bằng AI
              </span>
            </Unavailable>
            <Unavailable>
              <Icon name="calendar" />
              <span>
                Tạo lịch
                <br />
                định kỳ
              </span>
            </Unavailable>
            <button onClick={onAllocate}>
              <Icon name="layers" />
              <span>
                Phân bổ
                <br />
                ngân sách
              </span>
            </button>
          </div>
        </section>
      </div>
      <CashflowChart report={report} overview />
    </div>
  );
}

/** Keep overview purposes in their original Version 2 visual order. @param first First purpose. @param second Second purpose. @returns Relative display order. */
function comparePurposeOrder(
  first: PrototypeState['purposes'][number],
  second: PrototypeState['purposes'][number],
): number {
  const order = ['purpose-home', 'purpose-food', 'purpose-transport'];
  return order.indexOf(first.id) - order.indexOf(second.id);
}
