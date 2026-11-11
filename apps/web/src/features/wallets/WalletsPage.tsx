/** Purpose: Render source wallets and the shared transaction history tab. Input: persisted snapshot and active tab. Output: wallet workspace. */
import type { JSX } from 'react';
import type { PrototypeState } from '@pumo/shared';
import {
  getSourceBalance,
  getSummary,
} from '../../app/domain/prototype-selectors';
import { formatMoney } from '../../app/domain/money';
import { Icon, Unavailable } from '../../components/Button';
import { TransactionHistory } from './TransactionHistory';
interface WalletsProps {
  state: PrototypeState;
  transactions: boolean;
  query: URLSearchParams;
  onExpense: () => void;
}
/** Render all manual sources or ledger history. @param props Shared snapshot, selected tab and expense entrypoint. @returns Wallet page. */
export function WalletsPage({
  state,
  transactions,
  query,
  onExpense,
}: WalletsProps): JSX.Element {
  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Ví</h1>
          <p className="muted">Quản lý nguồn tiền và lịch sử thu chi.</p>
        </div>
        <div className="heading-actions">
          <Unavailable className="secondary">Tạo ví</Unavailable>
          <button className="primary" onClick={onExpense}>
            Ghi chi
          </button>
        </div>
      </div>
      <div className="page-tabs">
        <a href="#/wallets/sources" className={!transactions ? 'active' : ''}>
          Nguồn tiền
        </a>
        <a
          href="#/wallets/transactions"
          className={transactions ? 'active' : ''}
        >
          Giao dịch
        </a>
      </div>
      {transactions ? (
        <TransactionHistory state={state} query={query} />
      ) : (
        <>
          <section className="card source-total">
            <span>Tổng số dư nguồn tiền</span>
            <strong className="large-money">
              {formatMoney(getSummary(state).assets)}
            </strong>
          </section>
          <div className="section-heading">
            <h2>Ví nguồn của bạn</h2>
            <span className="caption">{state.sources.length} ví</span>
          </div>
          <section className="card sources-list">
            {state.sources.map(
              /** Render every source including the zero-balance reserve. @param source Fixture source. @returns Read-only wallet row. */ (
                source,
              ) => (
                <article key={source.id} className="source-row">
                  <span className="source-wallet-icon">
                    <Icon
                      name={
                        source.id === 'source-bank'
                          ? 'bank'
                          : source.id === 'source-ewallet'
                            ? 'ewallet'
                            : 'cash'
                      }
                    />
                  </span>
                  <div>
                    <h3>{source.name}</h3>
                    <p className="caption">Thủ công · Chưa liên kết</p>
                  </div>
                  <strong>
                    {formatMoney(getSourceBalance(state, source.id))}
                  </strong>
                  <Unavailable>Quản lý</Unavailable>
                </article>
              ),
            )}
          </section>
        </>
      )}
    </div>
  );
}
