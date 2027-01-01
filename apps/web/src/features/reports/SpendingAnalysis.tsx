/** Purpose: Explain spending patterns and open the underlying ledger entries. */
import { formatMoney } from '../../app/domain/money';
import { formatDate } from '../../app/domain/dates';
import { Icon } from '../../components/Button';
import {
  ExpenseBreakdown,
  type ExpenseBreakdownSlice,
} from './ExpenseBreakdown';
import { resolveSlice, spendingStats, type Report } from './report-analysis';
/** Show category totals and inspect the daily distribution of expenses. @param props Selected ledger period. @returns Spend analysis. */
export function SpendingAnalysis({
  report,
  previous,
  from,
  to,
  partial,
  onSelect,
}: {
  report: Report;
  previous: Report | null;
  from: string;
  to: string;
  partial: boolean;
  onSelect: (slice: ExpenseBreakdownSlice) => void;
}) {
  if (!report.expense)
    return <p className="empty-notice">Chưa có khoản chi trong kỳ này.</p>;
  const breakdown = <ExpenseBreakdown report={report} onSelect={onSelect} />;
  if (partial)
    return (
      <>
        {breakdown}
        <p className="empty-notice">
          Chỉ hiển thị cơ cấu chi vì danh sách giao dịch trên thiết bị chưa đầy
          đủ.
        </p>
      </>
    );
  const stats = spendingStats(report.transactions, from, to);
  const parts = [...report.breakdown].sort(
    /** Rank by spending. @param a First group. @param b Second group. @returns Largest first. */ (
      a,
      b,
    ) => b.amount - a.amount,
  );
  const prior = new Map<string, number>();
  for (const part of previous?.breakdown ?? []) {
    const slice = resolveSlice(part);
    prior.set(slice.kind + ':' + slice.id, part.amount);
  }
  const facts = [
    ['Mỗi ngày', formatMoney(stats.average)],
    ['Mỗi khoản chi', formatMoney(stats.perEntry)],
    ['Ngày không chi', stats.quiet + ' / ' + stats.days],
    ['Chi nhiều nhất', stats.weekday],
  ];
  return (
    <div className="inspector-grid">
      <div className="inspector-column">
        <section className="card report-box">
          <h2>Thói quen chi tiêu</h2>
          <p>
            {stats.count} khoản chi trong {stats.days} ngày
          </p>
          <dl className="report-facts">
            {facts.map(
              /** Render a fact. @param pair Label and value. @returns Definition. */ ([
                label,
                value,
              ]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ),
            )}
          </dl>
        </section>
        <section className="card report-box">
          <h2>Khoản chi lớn nhất</h2>
          {stats.expenses[0] && stats.expenses[0].amount > stats.threshold && (
            <p>Đánh dấu khoản chi trên 3 lần trung vị của kỳ.</p>
          )}
          {stats.expenses.map(
            /** Link the day of an expense. @param item Expense. @param index Stable ranking. @returns Ledger link. */ (
              item,
              index,
            ) => (
              <a
                key={index}
                className="report-entry"
                href={
                  '#/wallets/transactions?' +
                  new URLSearchParams({
                    from: item.date,
                    to: item.date,
                    type: 'expense',
                  })
                }
              >
                <span>
                  <strong>{item.name}</strong>
                  <small>
                    {formatDate(item.date)}
                    {item.amount > stats.threshold ? ' · Chi cao' : ''}
                  </small>
                </span>
                <b>{formatMoney(item.amount)}</b>
                <Icon name="arrow" />
              </a>
            ),
          )}
        </section>
      </div>
      <div className="inspector-column">
        <section className="card report-box">
          <h2>Chi theo nhóm</h2>
          <p>
            {formatMoney(report.expense)}
            {previous?.expense ? ' · So với kỳ trước' : ''}
          </p>
          {parts.map(
            /** Show share and change. @param part Category amount. @returns Drill down. */ (
              part,
            ) => {
              const slice = resolveSlice(part);
              const key = slice.kind + ':' + slice.id;
              const delta = part.amount - (prior.get(key) ?? 0);
              return (
                <button
                  type="button"
                  className="report-entry"
                  key={key}
                  onClick={
                    /** Inspect transactions. @returns Nothing. */ () =>
                      onSelect(slice)
                  }
                >
                  <span>
                    <strong>{part.name}</strong>
                    <span
                      className="report-rank"
                      style={{
                        width: (100 * part.amount) / report.expense + '%',
                        background: part.color,
                      }}
                    />
                  </span>
                  <b>
                    {formatMoney(part.amount)}
                    {!!previous?.expense && (
                      <small>
                        {delta === 0
                          ? 'Không đổi'
                          : (delta > 0 ? '+' : '') + formatMoney(delta)}
                      </small>
                    )}
                  </b>
                  <Icon name="arrow" />
                </button>
              );
            },
          )}
        </section>
        <section className="card report-box">
          <h2>Chi lặp lại</h2>
          <p>Nhóm các khoản có cùng ghi chú.</p>
          {!stats.repeated.length && <p>Chưa có ghi chú nào lặp lại.</p>}
          {stats.repeated.map(
            /** Open matching notes. @param group Repeated text. @returns Search link. */ (
              group,
            ) => (
              <a
                key={group.name}
                className="report-entry"
                href={
                  '#/wallets/transactions?' +
                  new URLSearchParams({
                    from,
                    to,
                    type: 'expense',
                    search: group.name,
                  })
                }
              >
                <span>
                  <strong>{group.name}</strong>
                  <small>{group.count} lần</small>
                </span>
                <b>{formatMoney(group.amount)}</b>
                <Icon name="arrow" />
              </a>
            ),
          )}
        </section>
      </div>
    </div>
  );
}
