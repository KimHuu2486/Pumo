/** Purpose: Render day-grouped ledger history with daily nets, note search and detailed filter modal. */
import { MetaDivider } from '../../components/MetaDivider';
import { useCallback, useEffect, useRef, useState } from 'react';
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
import { TransactionDetails } from './TransactionDetails';
import { TransactionFilters } from './TransactionFilters';
import { groupTransactionsByDay } from './wallet-series';

interface HistoryProps {
  state: PrototypeState;
  query: URLSearchParams;
  onDeleteTransfer?: (transferId: string) => void;
  onDeleteTransaction?: (id: string) => void;
  onEditTransaction?: (transaction: LedgerTransaction) => void;
  onClassifyTransaction?: (transaction: LedgerTransaction) => void;
}

/** Fold Vietnamese spelling for note search. @param text Note or user query. @returns Case- and accent-insensitive text. */
function foldNote(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('đ', 'd');
}

/** Render inclusive filtered transactions grouped by day with daily external net totals.
 * @param props Snapshot and current route query.
 * @returns Day-grouped history list or empty state.
 */
export function TransactionHistory({
  state,
  query,
  onDeleteTransfer,
  onDeleteTransaction,
  onEditTransaction,
  onClassifyTransaction,
}: HistoryProps): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailId, setDetailId] = useState('');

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
  const needle = foldNote(filter.search ?? '');
  const baseFilter = { ...filter };
  delete baseFilter.search;
  const rows = filterTransactions(state, baseFilter).filter(
    /** Match note. @param row Candidate entry. @returns Whether included. */ (
      row,
    ) => !needle || foldNote(row.note).includes(needle),
  );
  let income = 0,
    expense = 0;
  for (const row of rows) {
    if ('internal' in row && row.internal) continue;
    if (row.type === 'income') income += row.amount;
    else expense += row.amount;
  }
  const net = income - expense;
  const timer = useRef<number | undefined>(undefined);
  const route = query.toString();
  useEffect(
    /** Cancel stale searches when leaving the current filter. @returns Cleanup. */ () => {
      return /** Cancel pending route change. @returns Nothing. */ () =>
        window.clearTimeout(timer.current);
    },
    [route],
  );

  const querySearch = filter.search ?? '';
  const [search, setSearch] = useState(querySearch);
  const [prevQuerySearch, setPrevQuerySearch] = useState(querySearch);
  if (prevQuerySearch !== querySearch) {
    setPrevQuerySearch(querySearch);
    setSearch(querySearch);
  }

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
    if (search !== querySearch) apply({ ...filter, search }, true);
    setFiltersOpen(true);
  }

  /** Persist updated filter parameters in hash query string.
   * @param next Confirmed filter object.
   * @param replace Replace the current search entry.
   * @returns Nothing.
   */
  function apply(next: TransactionFilter, replace = false): void {
    window.clearTimeout(timer.current);
    setSearch(next.search ?? '');
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(next))
      if (value) params.set(key, value);
    navigate('/wallets/transactions', params, replace);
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
    const value = event.target.value;
    setSearch(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      /** Apply settled note query. @returns Nothing. */ () =>
        apply({ ...filter, search: value }, true),
      300,
    );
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
    window.clearTimeout(timer.current);
    setSearch('');
    navigate('/wallets/transactions');
  }

  const chips: { key: keyof TransactionFilter; label: string }[] = [];
  if (filter.sourceId)
    chips.push({
      key: 'sourceId',
      label:
        state.sources.find(
          /** Match source. @param item Wallet. @returns Match. */ (item) =>
            item.id === filter.sourceId,
        )?.name ?? 'Ví nguồn',
    });
  if (filter.purposeId)
    chips.push({
      key: 'purposeId',
      label:
        filter.purposeId === 'unassigned'
          ? 'Chưa phân loại'
          : filter.purposeId === 'pending'
            ? 'Chờ phân loại'
            : (state.purposes.find(
                /** Match purpose. @param item Wallet. @returns Match. */ (
                  item,
                ) => item.id === filter.purposeId,
              )?.name ?? 'Mục đích'),
    });
  if (filter.goalId && 'goals' in state)
    chips.push({
      key: 'goalId',
      label:
        getVisibleGoal(state.goals, filter.goalId)?.name ?? DELETED_GOAL_LABEL,
    });
  if (filter.classification)
    chips.push({
      key: 'classification',
      label:
        filter.classification === 'pending' ? 'Chờ phân loại' : 'Đã xác nhận',
    });
  if (filter.type)
    chips.push({
      key: 'type',
      label:
        filter.type === 'income'
          ? 'Thu'
          : filter.type === 'expense'
            ? 'Chi'
            : 'Chuyển tiền',
    });
  if (filter.from !== state.period.start || filter.to !== latest)
    chips.push({
      key: 'from',
      label:
        filter.to === latest && filter.from === addCalendarDays(latest, -6)
          ? '7 ngày qua'
          : filter.to === latest && filter.from === allFrom
            ? 'Toàn bộ'
            : 'Tùy chỉnh',
    });
  const range =
    filter.from === filter.to
      ? formatDate(filter.from)
      : formatDate(filter.from) + ' – ' + formatDate(filter.to);
  const dateChip = chips.find(
    /** Find the date shortcut. @param chip Filter. @returns Date match. */ (
      chip,
    ) => chip.key === 'from',
  );
  const periodLabel = !dateChip
    ? 'Kỳ này'
    : dateChip.label === 'Tùy chỉnh'
      ? range
      : dateChip.label;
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
            {search && (
              <button
                type="button"
                className="text-link"
                aria-label="Xóa từ khóa"
                onClick={
                  /** Clear note only. @returns Nothing. */ () =>
                    apply({ ...filter, search: '' })
                }
              >
                ×
              </button>
            )}
          </form>

          <button
            type="button"
            className="secondary filter-button"
            aria-label="Lọc"
            title={
              chips
                .map(
                  /** Describe active filters. @param chip Filter. @returns Label. */ (
                    chip,
                  ) => chip.label,
                )
                .join(', ') || 'Lọc giao dịch'
            }
            onClick={openFilters}
          >
            Lọc
            {chips.length > 0 && (
              <span aria-hidden="true"> · {chips.length}</span>
            )}
          </button>
        </div>

        <div className="history-meta-bar">
          <span aria-live="polite" title={range}>
            {periodLabel}
            <MetaDivider />
            {rows.length} giao dịch
          </span>
          {rows.length > 1 && (
            <button
              type="button"
              className="text-link history-summary-toggle"
              aria-expanded={expanded}
              aria-controls="history-totals"
              onClick={
                /** Toggle the selected period totals. @returns Nothing. */ () =>
                  setExpanded(!expanded)
              }
            >
              Tổng kết <Icon name="down" />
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

        {rows.length > 1 && (
          <dl
            id="history-totals"
            hidden={!expanded}
            className="history-totals"
            aria-label="Thu chi theo bộ lọc, không tính chuyển giữa ví"
          >
            <div>
              <dt>Tổng thu</dt>
              <dd>{formatMoney(income)}</dd>
            </div>
            <div>
              <dt>Tổng chi</dt>
              <dd>{formatMoney(expense)}</dd>
            </div>
            <div>
              <dt>Chênh lệch</dt>
              <dd>
                {net > 0 ? '+' : ''}
                {formatMoney(net)}
              </dd>
            </div>
          </dl>
        )}
        {dayGroups.length > 0 ? (
          <div className="history-day-groups">
            {dayGroups.map(
              /** Render one calendar day bucket with its net cashflow and transaction rows. @param group Day bucket. @returns Day group section. */ (
                group,
              ) => (
                <div className="history-day-group" key={group.date}>
                  <div className="history-day-head">
                    <time dateTime={group.date} title={formatDate(group.date)}>
                      {group.date.slice(0, 4) === latest.slice(0, 4)
                        ? formatDate(group.date).slice(0, 5)
                        : formatDate(group.date)}
                    </time>
                    {group.rows.length > 1 && (
                      <span
                        className={`history-day-net${group.net > 0 ? ' is-positive' : ''}`}
                      >
                        {group.net > 0 ? '+' : group.net < 0 ? '−' : ''}
                        {formatMoney(Math.abs(group.net))}
                      </span>
                    )}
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
                        const clock = transaction.occurredAt.slice(11, 16);
                        const mobileLabel = transaction.internal
                          ? direction || subText
                          : filter.sourceId ||
                              !sourceLabel ||
                              transaction.goalId ||
                              transaction.classification === 'pending'
                            ? categoryLabel
                            : sourceLabel;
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
                            title={subText}
                            aria-label={`Chi tiết ${transaction.note || purpose?.name || transactionLabel}, ${formatMoney(transaction.amount)}, ${clock}, ${subText}`}
                          >
                            <time
                              className="history-clock"
                              dateTime={transaction.occurredAt}
                            >
                              {clock}
                            </time>
                            <span
                              className="history-row-icon"
                              style={{ '--c': rowColor } as CSSProperties}
                            >
                              <Icon name={iconName} />
                            </span>
                            <span className="history-row-main">
                              <strong>{transactionLabel}</strong>
                              <small>
                                {clock}
                                <MetaDivider />
                                {mobileLabel}
                              </small>
                            </span>
                            <span className="history-column">
                              {transaction.internal
                                ? transferLegLabel(transaction.type)
                                : categoryLabel}
                            </span>
                            <span className="history-column">
                              {direction || sourceLabel}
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
          <div className="history-empty">
            <h3>Không có giao dịch phù hợp</h3>

            {chips.length > 0 || querySearch ? (
              <button type="button" className="text-link" onClick={clear}>
                Xóa bộ lọc
              </button>
            ) : (
              <button type="button" className="text-link" onClick={openFilters}>
                Đổi bộ lọc
              </button>
            )}
          </div>
        )}
      </section>
      {filtersOpen && (
        <TransactionFilters
          state={state}
          chips={chips}
          earliest={allFrom}
          filter={{ ...filter, search }}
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
          onDelete={
            onDeleteTransaction
              ? /** Open review for this manual transaction. @returns Nothing. */ () => {
                  setDetailId('');
                  onDeleteTransaction(detail.id);
                }
              : undefined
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
