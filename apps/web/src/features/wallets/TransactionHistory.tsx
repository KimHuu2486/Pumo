/** Purpose: Render day-grouped ledger history with daily nets, sliding type filter, note search and detailed filter modal. */
import { useCallback, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, JSX, MouseEvent } from 'react';
import {
  addCalendarDays,
  MIN_REPORT_DATE,
  getLatestReportDate,
} from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import {
  DELETED_GOAL_LABEL,
  getVisibleGoal,
} from '../../app/domain/phase2-selectors';
import {
  filterTransactions,
  formatDate,
  validateRange,
} from '../../app/domain/prototype-selectors';
import {
  getTransferDirections,
  transferLegLabel,
} from '../../app/domain/transfer-display';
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
  onEditTransaction?: (transaction: LedgerTransaction) => void;
  onClassifyTransaction?: (transaction: LedgerTransaction) => void;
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
  onEditTransaction,
  onClassifyTransaction,
}: HistoryProps): JSX.Element {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailId, setDetailId] = useState('');
  const segRef = useRef<HTMLDivElement>(null);

  /** Closes the detail and hands the selected transfer to the preview flow. @param transferId Transfer pair identifier. @returns Nothing. */
  function previewTransferDeletion(transferId: string): void {
    setDetailId('');
    onDeleteTransfer?.(transferId);
  }

  const sourceId = query.get('sourceId');
  const purposeId = query.get('purposeId');
  const goalId = query.get('goalId');
  const latest = getLatestReportDate(state);
  let earliest = latest;
  for (const tx of state.transactions) {
    if (sourceId && tx.sourceId !== sourceId) continue;
    const txGoalId = 'goalId' in tx ? tx.goalId : undefined;
    const txClassification =
      'classification' in tx ? tx.classification : undefined;
    if (purposeId) {
      const matched =
        purposeId === 'pending'
          ? txClassification === 'pending'
          : purposeId === 'unassigned'
            ? tx.type === 'expense' && !tx.purposeId && !txGoalId
            : tx.purposeId === purposeId || txGoalId === purposeId;
      if (!matched) continue;
    }
    if (goalId && txGoalId !== goalId) continue;
    const date = tx.occurredAt.slice(0, 10);
    if (date < earliest && date >= MIN_REPORT_DATE) earliest = date;
  }
  const oldestLoaded =
    'hitEntryCap' in state &&
    state.hitEntryCap === true &&
    state.oldestLoadedDate &&
    state.oldestLoadedDate >= MIN_REPORT_DATE
      ? state.oldestLoadedDate
      : undefined;
  const allFrom =
    oldestLoaded && oldestLoaded < earliest ? oldestLoaded : earliest;
  const byWallet = Boolean(sourceId || purposeId || goalId);
  const requestedTo = query.get('to') ?? latest;
  let defaultFrom = byWallet ? allFrom : state.period.start;
  if (
    !query.get('from') &&
    /^\d{4}-\d{2}-\d{2}$/.test(requestedTo) &&
    requestedTo >= MIN_REPORT_DATE &&
    requestedTo < defaultFrom
  )
    defaultFrom = requestedTo;
  const filter: TransactionFilter = {
    from: query.get('from') ?? defaultFrom,
    to: requestedTo,
    sourceId: sourceId ?? undefined,
    purposeId: purposeId ?? undefined,
    goalId: goalId ?? undefined,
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

  const transferDirections = getTransferDirections(state);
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

          <select
            className="wallet-period"
            aria-label="Khoảng thời gian"
            value={
              filter.to !== latest
                ? 'custom'
                : filter.from === state.period.start
                  ? 'period'
                  : filter.from === allFrom
                    ? 'all'
                    : filter.from === addCalendarDays(latest, -6)
                      ? 'week'
                      : 'custom'
            }
            onChange={
              /** Apply a shortcut and retain existing filters. @param event Selected range. @returns Nothing. */ (
                event,
              ) => {
                const value = event.target.value;
                if (value === 'custom') {
                  openFilters();
                  return;
                }
                apply({
                  ...filter,
                  from:
                    value === 'all'
                      ? allFrom
                      : value === 'week'
                        ? addCalendarDays(latest, -6)
                        : state.period.start,
                  to: latest,
                });
              }
            }
          >
            <option value="period">Kỳ này</option>
            <option value="week">7 ngày qua</option>
            <option value="all">Toàn bộ</option>
            <option value="custom">Tùy chỉnh</option>
          </select>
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

        {'hitEntryCap' in state &&
          state.hitEntryCap === true &&
          state.oldestLoadedDate &&
          filter.from <= state.oldestLoadedDate && (
            <p className="empty-notice" role="status">
              Danh sách chỉ gồm 5.000 giao dịch gần nhất và các giao dịch chờ
              phân loại. Từ ngày {formatDate(state.oldestLoadedDate)} trở về
              trước có thể thiếu giao dịch.
            </p>
          )}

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
                            ? getVisibleGoal(state.goals, transaction.goalId)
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
                        const direction =
                          transaction.internal && transaction.transferId
                            ? transferDirections.get(transaction.transferId)
                            : undefined;
                        const categoryLabel = transaction.internal
                          ? `Chuyển tiền nội bộ (${direction ?? transferLegLabel(transaction.type)})`
                          : transaction.goalId
                            ? goal
                              ? `Mục tiêu, ${goal.name}`
                              : DELETED_GOAL_LABEL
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
                        const subText = direction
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
          onEdit={
            onEditTransaction
              ? /** Close details and open the in-place transaction editor. @param tx Transaction to edit. @returns No value. */ (
                  tx,
                ) => {
                  setDetailId('');
                  onEditTransaction(tx);
                }
              : undefined
          }
          onClassify={
            onClassifyTransaction
              ? /** Close details and open the in-place classification dialog. @param tx Pending transaction. @returns No value. */ (
                  tx,
                ) => {
                  setDetailId('');
                  onClassifyTransaction(tx);
                }
              : undefined
          }
        />
      )}
    </>
  );
}
