/** Purpose: Render day-grouped ledger history with daily nets, sliding type filter, note search and detailed filter modal. */
import { useCallback, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, JSX, MouseEvent } from 'react';
import { getLatestReportDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import {
  filterTransactions,
  formatDate,
  validateRange,
} from '../../app/domain/prototype-selectors';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import { navigate } from '../../app/hash-router';
import type {
  LedgerTransaction,
  FinancialSnapshot as PrototypeState,
  TransactionFilter,
} from '../../app/models/index';
import { Icon } from '../../components/Button';
import { useSlidingIndicator } from '../../hooks/useSlidingIndicator';
import { TransactionDetails } from './TransactionDetails';
import { TransactionFilters } from './TransactionFilters';
import { groupTransactionsByDay } from './wallet-series';

interface HistoryProps {
  state: PrototypeState;
  query: URLSearchParams;
  onDeleteTransfer?: (transferId: string) => void;
}

const TYPE_OPTIONS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'expense', label: 'Chi' },
  { key: 'income', label: 'Thu' },
] as const;

/** Render inclusive filtered transactions grouped by day with daily external net totals.
 * @param props Snapshot and current route query.
 * @returns Day-grouped history list or empty state.
 */
export function TransactionHistory({
  state,
  query,
  onDeleteTransfer,
}: HistoryProps): JSX.Element {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailId, setDetailId] = useState('');
  const segRef = useRef<HTMLDivElement>(null);

  /** Closes the detail and hands the selected transfer to the preview flow. @param transferId Transfer pair identifier. @returns Nothing. */
  function previewTransferDeletion(transferId: string): void {
    setDetailId('');
    onDeleteTransfer?.(transferId);
  }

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
  const querySearch = filter.search ?? '';
  const [search, setSearch] = useState(querySearch);
  const [prevQuerySearch, setPrevQuerySearch] = useState(querySearch);
  if (prevQuerySearch !== querySearch) {
    setPrevQuerySearch(querySearch);
    setSearch(querySearch);
  }
  const activeType =
    filter.type === 'expense' || filter.type === 'income' ? filter.type : 'all';

  useSlidingIndicator(segRef, '[aria-pressed="true"]', activeType);

  const detail = state.transactions.find(
    /** Find selected saved transaction. @param transaction Ledger row. @returns Whether selected. */ (
      transaction,
    ) => transaction.id === detailId,
  );

  const closeFilters = useCallback(
    /** Close the filter modal. @returns Nothing. */ () =>
      setFiltersOpen(false),
    [],
  );
  const closeDetail = useCallback(
    /** Close read-only details modal. @returns Nothing. */ () =>
      setDetailId(''),
    [],
  );

  /** Open the detailed filter dialog. @returns Nothing. */
  function openFilters(): void {
    setFiltersOpen(true);
  }

  /** Persist updated filter parameters in hash query string.
   * @param next Confirmed filter object.
   * @returns Nothing.
   */
  function apply(next: TransactionFilter): void {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(next))
      if (value) params.set(key, value);
    navigate('/wallets/transactions', params);
    setFiltersOpen(false);
  }

  /** Submit note search query through the shared route filter.
   * @param event Form submit event.
   * @returns Nothing.
   */
  function find(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    apply({ ...filter, search });
  }

  /** Update controlled note search input.
   * @param event Input change event.
   * @returns Nothing.
   */
  function changeSearch(event: React.ChangeEvent<HTMLInputElement>): void {
    setSearch(event.target.value);
  }

  /** Switch the quick segmented filter between all, expense and income.
   * @param nextType Target quick-filter key.
   * @returns Nothing.
   */
  function selectQuickType(nextType: 'all' | 'expense' | 'income'): void {
    apply({
      ...filter,
      type: nextType === 'all' ? undefined : nextType,
    });
  }

  /** Open transaction detail dialog for a clicked row.
   * @param event Button click event.
   * @returns Nothing.
   */
  function openDetail(event: MouseEvent<HTMLButtonElement>): void {
    setDetailId(event.currentTarget.dataset.id ?? '');
  }

  /** Clear all active history filters. @returns Nothing. */
  function clear(): void {
    setSearch('');
    navigate('/wallets/transactions');
  }

  const dayGroups = groupTransactionsByDay(
    rows.map(
      /** Normalize phase-1 or phase-2 rows for day grouping. @param row Transaction record. @returns LedgerTransaction-compatible entry. */ (
        row,
      ) =>
        ({
          ...row,
          internal: 'internal' in row ? row.internal : false,
          origin: 'origin' in row ? row.origin : 'manual',
          classification:
            'classification' in row ? row.classification : 'confirmed',
        }) as LedgerTransaction,
    ),
  );

  const activeTheme =
    typeof document !== 'undefined' &&
    document.documentElement.dataset.theme === 'dark'
      ? 'dark'
      : 'light';

  return (
    <>
      <section className="history-card">
        <div className="history-toolbar">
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

          <div
            ref={segRef}
            className="history-segmented"
            role="group"
            aria-label="Lọc loại giao dịch"
          >
            <span
              className="history-segmented-thumb"
              data-sliding-indicator=""
              aria-hidden="true"
            />
            {TYPE_OPTIONS.map(
              /** Render one segmented filter button. @param option Type key and Vietnamese label. @returns Toggle button. */ (
                option,
              ) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={activeType === option.key}
                  onClick={
                    /** Apply quick type filter. @returns Nothing. */ () =>
                      selectQuickType(option.key)
                  }
                >
                  {option.label}
                </button>
              ),
            )}
          </div>

          <button
            type="button"
            className="secondary filter-button"
            onClick={openFilters}
          >
            Lọc
          </button>
        </div>

        <div className="history-meta-bar">
          <span>
            {formatDate(filter.from)} – {formatDate(filter.to)} ({rows.length}{' '}
            giao dịch)
          </span>
          {query.size > 0 && (
            <button type="button" className="text-link" onClick={clear}>
              Xóa bộ lọc
            </button>
          )}
        </div>

        {invalid && (
          <p role="alert" className="warning">
            {invalid}
          </p>
        )}

        {dayGroups.length > 0 ? (
          <div className="history-day-groups">
            {dayGroups.map(
              /** Render one calendar day bucket with its net cashflow and transaction rows. @param group Day bucket. @returns Day group section. */ (
                group,
              ) => (
                <div className="history-day-group" key={group.date}>
                  <div className="history-day-head">
                    <span>{formatDate(group.date)}</span>
                    <span
                      className={`history-day-net${group.net > 0 ? ' is-positive' : ''}`}
                    >
                      {group.net > 0 ? '+' : group.net < 0 ? '−' : ''}
                      {formatMoney(Math.abs(group.net))}
                    </span>
                  </div>
                  <div className="history-day-rows">
                    {group.rows.map(
                      /** Render one clickable transaction row opening TransactionDetails. @param transaction Ledger transaction. @returns Row button. */ (
                        transaction,
                      ) => {
                        const purpose = state.purposes.find(
                          /** Match purpose wallet. @param item Purpose. @returns Match flag. */ (
                            item,
                          ) => item.id === transaction.purposeId,
                        );
                        const goal =
                          'goals' in state && transaction.goalId
                            ? state.goals.find(
                                /** Match linked savings goal. @param item Goal. @returns Match flag. */ (
                                  item,
                                ) => item.id === transaction.goalId,
                              )
                            : undefined;
                        const source = state.sources.find(
                          /** Match source wallet. @param item Source. @returns Match flag. */ (
                            item,
                          ) => item.id === transaction.sourceId,
                        );
                        const sourceLabel =
                          source &&
                          'status' in source &&
                          source.status === 'deleted'
                            ? 'Ví đã xóa'
                            : (source?.name ?? '');
                        const counterpartTx =
                          transaction.internal &&
                          'transferId' in transaction &&
                          transaction.transferId
                            ? state.transactions.find(
                                /** Match the paired leg of an internal transfer. @param item Candidate transaction. @returns Match flag. */ (
                                  item,
                                ) =>
                                  item.id !== transaction.id &&
                                  'transferId' in item &&
                                  item.transferId === transaction.transferId,
                              )
                            : undefined;
                        const counterpartSource = counterpartTx
                          ? state.sources.find(
                              /** Match counterpart source wallet. @param item Source wallet. @returns Match flag. */ (
                                item,
                              ) => item.id === counterpartTx.sourceId,
                            )
                          : undefined;
                        const counterpartLabel = counterpartSource
                          ? 'status' in counterpartSource &&
                            counterpartSource.status === 'deleted'
                            ? 'Ví đã xóa'
                            : counterpartSource.name
                          : '';
                        const categoryLabel = transaction.internal
                          ? counterpartLabel
                            ? `Chuyển tiền nội bộ (${transaction.type === 'expense' ? `${sourceLabel} → ${counterpartLabel}` : `${counterpartLabel} → ${sourceLabel}`})`
                            : `Chuyển tiền nội bộ (${transaction.type === 'expense' ? 'Chuyển đi' : 'Nhận vào'})`
                          : goal
                            ? `Mục tiêu, ${goal.name}`
                            : purpose?.name ||
                              (transaction.classification === 'pending'
                                ? 'Chờ phân loại'
                                : transaction.type === 'income'
                                  ? 'Khoản thu'
                                  : 'Chưa phân loại');
                        const transactionLabel =
                          transaction.note ||
                          (transaction.internal
                            ? 'Chuyển tiền nội bộ'
                            : transaction.type === 'income'
                              ? 'Khoản thu'
                              : 'Khoản chi');
                        const subText =
                          transaction.internal && counterpartLabel
                            ? categoryLabel
                            : [categoryLabel, sourceLabel]
                                .filter(Boolean)
                                .join(', ');
                        const iconName = transaction.internal
                          ? 'swap'
                          : purpose
                            ? getWalletIconName(purpose)
                            : transaction.type === 'income'
                              ? 'income'
                              : 'expense';
                        const rowColor = transaction.internal
                          ? 'var(--ink-3)'
                          : transaction.type === 'income'
                            ? 'var(--pos)'
                            : purpose
                              ? displayColor(purpose.color, activeTheme)
                              : 'var(--brand)';
                        return (
                          <button
                            type="button"
                            className="transaction-row"
                            key={transaction.id}
                            data-id={transaction.id}
                            onClick={openDetail}
                            aria-label={`Chi tiết ${transaction.note || purpose?.name || transactionLabel}, ${formatMoney(transaction.amount)}`}
                          >
                            <span
                              className="history-row-icon"
                              style={{ '--c': rowColor } as CSSProperties}
                            >
                              <Icon name={iconName} />
                            </span>
                            <span className="history-row-main">
                              <strong>{transactionLabel}</strong>
                              <small>{subText}</small>
                            </span>
                            <strong
                              className={`history-row-amount${transaction.type === 'income' && !transaction.internal ? ' income' : ''}`}
                            >
                              {transaction.type === 'income' ? '+' : '−'}
                              {formatMoney(transaction.amount)}
                            </strong>
                          </button>
                        );
                      },
                    )}
                  </div>
                </div>
              ),
            )}
          </div>
        ) : (
          <div className="empty-state">
            <h3>Không có giao dịch phù hợp</h3>

            <button type="button" className="secondary" onClick={openFilters}>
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
          onDeleteTransfer={
            onDeleteTransfer ? previewTransferDeletion : undefined
          }
        />
      )}
    </>
  );
}
