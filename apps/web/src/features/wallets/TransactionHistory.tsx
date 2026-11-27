/** Purpose: Read ledger history through hash query filters and open transaction details. Input: snapshot and route query. Output: searchable history. */
import { useCallback, useState } from 'react';
import type { FormEvent, JSX, MouseEvent } from 'react';
import type {
  FinancialSnapshot as PrototypeState,
  TransactionFilter,
} from '../../app/models/index';
import { navigate } from '../../app/hash-router';
import {
  filterTransactions,
  formatDate,
  validateRange,
} from '../../app/domain/prototype-selectors';
import { formatMoney } from '../../app/domain/money';
import { getLatestReportDate } from '../../app/domain/dates';
import { Icon } from '../../components/Button';
import { TransactionFilters } from './TransactionFilters';
import { TransactionDetails } from './TransactionDetails';
interface HistoryProps {
  state: PrototypeState;
  query: URLSearchParams;
}
/** Render inclusive filtered transactions without duplicating the source ledger. @param props Snapshot and current query. @returns History table or empty state. */
export function TransactionHistory({
  state,
  query,
}: HistoryProps): JSX.Element {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailId, setDetailId] = useState('');
  const filter: TransactionFilter = {
    from: query.get('from') ?? state.period.start,
    to: query.get('to') ?? getLatestReportDate(state),
    sourceId: query.get('sourceId') ?? undefined,
    purposeId: query.get('purposeId') ?? undefined,
    goalId: query.get('goalId') ?? undefined,
    classification:
      query.get('classification') === 'pending'
        ? 'pending'
        : query.get('classification') === 'confirmed'
          ? 'confirmed'
          : undefined,
    type:
      query.get('type') === 'transfer'
        ? 'transfer'
        : query.get('type') === 'income'
          ? 'income'
          : query.get('type') === 'expense'
            ? 'expense'
            : undefined,
    search: query.get('search') ?? undefined,
  };
  let invalid = '';
  try {
    validateRange(filter.from, filter.to, getLatestReportDate(state));
  } catch {
    invalid =
      'Khoảng ngày trên đường dẫn không hợp lệ. Đang hiển thị kỳ mặc định.';
    filter.from = state.period.start;
    filter.to = getLatestReportDate(state);
  }
  const rows = filterTransactions(state, filter);
  const [searchDraft, setSearchDraft] = useState<{
    querySearch: string;
    value: string;
  }>({
    querySearch: filter.search ?? '',
    value: filter.search ?? '',
  });
  const search =
    searchDraft.querySearch === (filter.search ?? '')
      ? searchDraft.value
      : (filter.search ?? '');
  const detail = state.transactions.find(
    /** Find selected saved transaction. @param transaction Ledger row. @returns Whether selected. */ (
      transaction,
    ) => transaction.id === detailId,
  );
  const closeFilters = useCallback(
    /** Close the filter draft. @returns No value. */ () =>
      setFiltersOpen(false),
    [],
  );
  const closeDetail = useCallback(
    /** Close read-only details. @returns No value. */ () => setDetailId(''),
    [],
  );
  /** Open the filter form. @returns No value. */
  function openFilters(): void {
    setFiltersOpen(true);
  }
  /** Save filters to browser history. @param next Confirmed filter. @returns No value. */
  function apply(next: TransactionFilter): void {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(next))
      if (value) params.set(key, value);
    navigate('/wallets/transactions', params);
    setFiltersOpen(false);
  }
  /** Search note text through the same route filter. @param event Search form submit. @returns No value. */
  function find(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    apply({ ...filter, search });
  }
  /** Change the note search input. @param event Input event. @returns No value. */
  function changeSearch(event: React.ChangeEvent<HTMLInputElement>): void {
    setSearchDraft({
      querySearch: filter.search ?? '',
      value: event.target.value,
    });
  }
  /** Open a selected transaction. @param event Row button click. @returns No value. */
  function openDetail(event: MouseEvent<HTMLButtonElement>): void {
    setDetailId(event.currentTarget.dataset.id ?? '');
  }
  /** Clear every history filter. @returns No value. */
  function clear(): void {
    setSearchDraft({ querySearch: '', value: '' });
    navigate('/wallets/transactions');
  }
  return (
    <>
      <section className="card history-card">
        <div className="history-card-heading">
          <div>
            <h2>Lịch sử giao dịch</h2>
            <p className="caption">
              {formatDate(filter.from)} – {formatDate(filter.to)} ·{' '}
              {query.size ? `${rows.length} giao dịch phù hợp` : 'Tất cả'}
            </p>
          </div>
          <form className="history-search" onSubmit={find}>
            <Icon name="search" />
            <input
              aria-label="Tìm ghi chú"
              placeholder="Tìm theo ghi chú…"
              value={search}
              onChange={changeSearch}
            />
            <button type="submit" className="text-link">
              Tìm
            </button>
          </form>
          <button className="secondary filter-button" onClick={openFilters}>
            Lọc
          </button>
        </div>
        {query.size > 0 && (
          <div className="filter-summary">
            <span>{rows.length} giao dịch</span>
            <button className="text-link" onClick={clear}>
              Xóa bộ lọc
            </button>
          </div>
        )}
        {invalid && (
          <p role="alert" className="warning">
            {invalid}
          </p>
        )}
        <div className="transaction-table-header">
          <span>Nội dung</span>
          <span>Ví nguồn</span>
          <span>Ngày</span>
          <span>Số tiền</span>
        </div>
        {rows.length ? (
          rows.map(
            /** Render the same ledger row as desktop table or mobile card. @param transaction Ledger transaction. @returns Detail trigger row. */ (
              transaction,
            ) => {
              const purpose = state.purposes.find(
                /** Match purpose. @param item Purpose. @returns Whether matched. */ (
                  item,
                ) => item.id === transaction.purposeId,
              );
              const goal =
                'goals' in state && 'goalId' in transaction
                  ? state.goals.find(
                      /** Resolve the goal metadata for a history row. @param item Owner goal. @returns Match flag. */ (
                        item,
                      ) => item.id === transaction.goalId,
                    )
                  : undefined;
              const internal =
                'internal' in transaction && transaction.internal;
              const source = state.sources.find(
                /** Match source. @param item Source. @returns Whether matched. */ (
                  item,
                ) => item.id === transaction.sourceId,
              );
              return (
                <button
                  className="transaction-row"
                  key={transaction.id}
                  data-id={transaction.id}
                  onClick={openDetail}
                  aria-label={`Chi tiết ${transaction.note || purpose?.name}, ${formatMoney(transaction.amount)}`}
                >
                  <span className="transaction-description">
                    <span className="transaction-icon">
                      <Icon
                        name={
                          transaction.type === 'income' ? 'income' : 'expense'
                        }
                      />
                    </span>
                    <span>
                      <strong>
                        {transaction.note ||
                          (internal
                            ? 'Chuyển tiền nội bộ'
                            : transaction.type === 'income'
                              ? 'Khoản thu'
                              : 'Khoản chi')}
                      </strong>
                      <small>
                        {internal
                          ? 'Chuyển tiền nội bộ'
                          : goal
                            ? `Mục tiêu · ${goal.name}`
                            : purpose?.name ||
                              ('classification' in transaction &&
                              transaction.classification === 'pending'
                                ? 'Chờ phân loại'
                                : 'Chưa phân loại')}
                      </small>
                    </span>
                  </span>
                  <span className="transaction-source">
                    {source && 'status' in source && source.status === 'deleted'
                      ? 'Ví đã xóa'
                      : source?.name}
                  </span>
                  <span className="transaction-date">
                    {formatDate(transaction.occurredAt)}
                  </span>
                  <strong className={`transaction-money ${transaction.type}`}>
                    {transaction.type === 'income' ? '+' : '−'}
                    {formatMoney(transaction.amount)}
                  </strong>
                </button>
              );
            },
          )
        ) : (
          <div className="empty-state">
            <h3>Không có giao dịch phù hợp</h3>
            <p>Thử thay đổi khoảng ngày hoặc bộ lọc.</p>
            <button className="secondary" onClick={openFilters}>
              Đổi bộ lọc
            </button>
          </div>
        )}
      </section>
      {filtersOpen && (
        <TransactionFilters
          state={state}
          filter={filter}
          onClose={closeFilters}
          onApply={apply}
        />
      )}
      {detail && (
        <TransactionDetails
          state={state}
          transaction={detail}
          onClose={closeDetail}
        />
      )}
    </>
  );
}
