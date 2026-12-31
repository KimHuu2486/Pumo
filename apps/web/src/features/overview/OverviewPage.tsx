/** Purpose: Render the redesigned financial overview centered on total assets, allocation strip, cashflow, budgets, recent transactions and Pumi quick-ask. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties, JSX } from 'react';
import {
  budgetChip,
  getPaceRatio,
  paceAmount,
} from '../../app/domain/budget-pace';
import {
  addCalendarDays,
  parseCalendarDate,
  formatDate,
  getLatestReportDate,
  getScenarioDate,
  MIN_REPORT_DATE,
} from '../../app/domain/dates';
import { formatAmountNumber, formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import {
  countsTowardsAssets,
  filterLedgerTransactions,
  getAllocationSegments,
  isActivePendingTransaction,
  type AllocationSegment,
} from '../../app/domain/phase2-selectors';
import {
  getBudget,
  getDefaultReportRange,
  getReport,
  getSourceBalance,
  getSummary,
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
  Occurrence,
  FinancialSnapshot as PrototypeState,
} from '../../app/models/index';
import { shouldPlayIntro } from '../../app/platform/intro-once';
import pumi from '../../assets/pumi-card.png';
import { BudgetBar } from '../../components/BudgetBar';
import { Icon } from '../../components/Button';
import { PageHeader } from '../../components/FeatureUI';
import { FigureRow, KpiFigure, MoneyHero } from '../../components/MoneyHero';
import { Modal } from '../../components/Modal';
import { useCountUp } from '../../hooks/useCountUp';
import { RecurringIcon } from '../../components/RecurringIcon';
import { SpendingPace } from './SpendingPace';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import { ReportRangeDialog } from '../reports/ReportRangeDialog';
import { useServerReport } from '../reports/use-server-report';
import { usePumiPanel } from '../pumi/pumi-panel-context';
import { AllocationStrip } from './AllocationStrip';
import { reconcileOverviewBudgets } from './budget-reconciliation';
import { PendingQueueModal } from './PendingQueueModal';

const OVERVIEW_INTRO_KEY = 'pumo.overview.intro';

interface OverviewProps {
  accountId?: string;
  phase2?: boolean;
  query?: URLSearchParams;
  state: PrototypeState;
  onExpense: () => void;
  onAllocate: () => void;
  onOpenTransaction?: (transactionId: string) => void;
}

/** Check whether the overview intro key has not yet been recorded in sessionStorage.
 * @returns True if this is the first overview visit in the current session.
 */
function canPlayOverviewIntro(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(OVERVIEW_INTRO_KEY) === null;
  } catch {
    return false;
  }
}

/** Build allocation strip segments from either a phase-2 ledger or phase-1 prototype snapshot.
 * @param state Active financial snapshot.
 * @returns Allocation strip dataset compatible with AllocationStrip.
 */
function buildAllocationData(
  state: PrototypeState,
): ReturnType<typeof getAllocationSegments> {
  if ('goals' in state) return getAllocationSegments(state);
  const summary = getSummary(state);
  const segments: AllocationSegment[] = [];
  for (const purpose of state.purposes) {
    if (purpose.kind !== 'expense' || !purpose.active) continue;
    const budget = getBudget(state, purpose.id);
    segments.push({
      id: `purpose:${purpose.id}`,
      label: purpose.name,
      color: purpose.color,
      value: budget.remaining,
      limit: budget.limit,
      spent: budget.spent,
    });
  }
  if (state.reservedGoalAmount > 0) {
    segments.push({
      id: 'other-reserved',
      label: 'Khoản giữ khác',
      color: null,
      value: state.reservedGoalAmount,
      parts: [{ label: 'Mục tiêu tiết kiệm', value: state.reservedGoalAmount }],
    });
  }
  if (summary.unallocated > 0) {
    segments.push({
      id: 'unallocated',
      label: 'Chưa phân bổ',
      color: null,
      value: summary.unallocated,
    });
  }
  const denom = summary.reserved + summary.unallocated;
  return {
    segments,
    reserved: summary.reserved,
    unallocated: summary.unallocated,
    shortfall: summary.shortfall,
    reservedShare: denom > 0 ? summary.reserved / denom : 0,
  };
}

/** Group up to six recent transactions by calendar day (YYYY-MM-DD) with daily net totals.
 * @param transactions Sorted transactions (newest first).
 * @returns Day groups preserving descending chronology.
 */
function groupRecentByDay(transactions: LedgerTransaction[]): {
  day: string;
  net: number;
  items: LedgerTransaction[];
}[] {
  const groups: { day: string; net: number; items: LedgerTransaction[] }[] = [];
  for (const tx of transactions) {
    const day = tx.occurredAt.slice(0, 10);
    let group = groups[groups.length - 1];
    if (!group || group.day !== day) {
      group = { day, net: 0, items: [] };
      groups.push(group);
    }
    group.items.push(tx);
    if (!tx.internal) {
      group.net += tx.type === 'income' ? tx.amount : -tx.amount;
    }
  }
  return groups;
}

/** Builds the budget panel heading for weekly or monthly periods (BUG-19, #118).
 * @param start Inclusive period start date (YYYY-MM-DD).
 * @param end Inclusive period end date (YYYY-MM-DD).
 * @param month Month number of the period start.
 * @returns "Ngân sách tuần dd/MM – dd/MM" for periods up to 7 days, otherwise "Ngân sách tháng M".
 */
function budgetPeriodHeading(
  start: string,
  end: string,
  month: number,
): string {
  const startDay = start.slice(0, 10);
  const endDay = end.slice(0, 10);
  const days =
    Math.round(
      (Date.parse(`${endDay}T00:00:00Z`) -
        Date.parse(`${startDay}T00:00:00Z`)) /
        86_400_000,
    ) + 1;
  if (Number.isFinite(days) && days > 0 && days <= 7) {
    return `Ngân sách tuần ${startDay.slice(8, 10)}/${startDay.slice(5, 7)} – ${endDay.slice(8, 10)}/${endDay.slice(5, 7)}`;
  }
  return `Ngân sách tháng ${month}`;
}

/** Render the redesigned Overview dashboard centered on total assets and the allocation strip.
 * @param props Snapshot, query range and modal action callbacks.
 * @returns Rendered overview page.
 */
export function OverviewPage({
  accountId,
  state,
  onExpense,
  onAllocate,
  onOpenTransaction,
  phase2 = false,
  query,
}: OverviewProps): JSX.Element {
  const [intro] = useState<boolean>(canPlayOverviewIntro);
  useEffect(
    /** Persist session intro flag after mount. @returns Nothing. */ () => {
      shouldPlayIntro(
        OVERVIEW_INTRO_KEY,
        typeof window !== 'undefined' ? window.sessionStorage : null,
      );
    },
    [],
  );

  const summary = getSummary(state);
  const allocationData = buildAllocationData(state);
  const defaults = getDefaultReportRange(state);
  const requested = {
    from: query?.get('from') ?? defaults.from,
    to: query?.get('to') ?? defaults.to,
  };
  let rangeError = '';
  try {
    validateRange(requested.from, requested.to, getLatestReportDate(state));
  } catch {
    rangeError = 'Khoảng ngày không hợp lệ. Đang hiển thị kỳ mặc định.';
  }
  const { from, to } = rangeError ? defaults : requested;
  const report = useMemo(
    /** Calculates daily chart data for the selected range. @returns Report snapshot. */
    () => getReport(state, { from, to }),
    [state, from, to],
  );
  const { activeGroups, hitEntryCap, loadingServer } = useServerReport(
    state,
    from,
    to,
  );
  let income = report.income;
  let expense = report.expense;
  if (activeGroups) {
    income = 0;
    expense = 0;
    for (const group of activeGroups) {
      if (group.isExpense) expense += group.totalVnd;
      else income += group.totalVnd;
    }
  }
  const priorDays =
    1 + (parseCalendarDate(to) - parseCalendarDate(from)) / 86400000;
  const priorFrom = addCalendarDays(from, -priorDays);
  const priorTo = addCalendarDays(from, -1);
  const priorExpense = useMemo(
    /** Compare equal date spans only when ledger history is available. @returns Prior spending or zero when unavailable. */
    () =>
      hitEntryCap || priorFrom < MIN_REPORT_DATE
        ? 0
        : getReport(state, { from: priorFrom, to: priorTo }).expense,
    [state, priorFrom, priorTo, hitEntryCap],
  );
  const [rangeOpen, setRangeOpen] = useState<'quick' | 'custom' | null>(null);

  const animatedAssets = useCountUp(summary.assets, {
    from: intro ? 0 : undefined,
    durationMs: 800,
  });
  const animatedIncome = useCountUp(income, {
    from: intro ? 0 : undefined,
    durationMs: 750,
  });
  const animatedExpense = useCountUp(expense, {
    from: intro ? 0 : undefined,
    durationMs: 750,
  });
  const animatedNet = useCountUp(income - expense, {
    from: intro ? 0 : undefined,
    durationMs: 750,
  });

  const closeRange = useCallback(
    /** Close the date range dialog. @returns Nothing. */ () =>
      setRangeOpen(null),
    [],
  );

  /** Apply a newly chosen date range via hash query params.
   * @param start Range start YYYY-MM-DD.
   * @param end Range end YYYY-MM-DD.
   * @returns Nothing.
   */
  function applyRange(start: string, end: string): void {
    navigate('/overview', new URLSearchParams({ from: start, to: end }));
    setRangeOpen(null);
  }

  const recentTransactions: LedgerTransaction[] =
    phase2 && 'goals' in state
      ? filterLedgerTransactions(state, { from, to }).slice(0, 6)
      : [];

  const recentIds = recentTransactions.map(
    /** Extract transaction id. @param tx Transaction row. @returns Transaction id. */ (
      tx,
    ) => tx.id,
  );
  const recentKey = recentIds.join(',');
  const [seenKey, setSeenKey] = useState<string>(recentKey);
  const [knownIds, setKnownIds] = useState<Set<string>>(
    /** Seed initial known transaction IDs. @returns Initial ID set. */ () =>
      new Set(recentIds),
  );
  const [newIds, setNewIds] = useState<Set<string>>(
    /** Seed empty new-transaction set. @returns Empty set. */ () => new Set(),
  );
  if (recentKey !== seenKey) {
    const added = new Set<string>();
    for (const id of recentIds) {
      if (!knownIds.has(id)) added.add(id);
    }
    const merged = new Set(knownIds);
    for (const id of recentIds) merged.add(id);
    setSeenKey(recentKey);
    setKnownIds(merged);
    setNewIds(added);
  }

  const recentGroups = groupRecentByDay(recentTransactions);
  const transferDirections = getTransferDirections(state);

  const pendingOccurrences: Occurrence[] =
    'occurrences' in state
      ? state.occurrences
          .filter(
            /** Select pending recurring occurrences. @param item Occurrence record. @returns True when pending. */ (
              item,
            ) => item.status === 'pending',
          )
          .sort(
            /** Order due occurrences chronologically. @param a First occurrence. @param b Second occurrence. @returns Comparator value. */ (
              a,
              b,
            ) => a.dueDate.localeCompare(b.dueDate),
          )
          .slice(0, 4)
      : [];

  const activeTheme = useActiveTheme();
  const [hidden, setHidden] = useState(false);
  const activeBudgets = state.purposes.filter(
    /** Keep active expense purpose wallets for the budget summary panel. @param purpose Purpose wallet. @returns True when active expense purpose. */ (
      purpose,
    ) =>
      purpose.kind === 'expense' &&
      purpose.active &&
      (!('status' in purpose) || purpose.status === 'active'),
  );
  const [queueModal, setQueueModal] = useState<
    'pending' | 'unclassified' | null
  >(null);
  const isDefaultRange = from === defaults.from && to === defaults.to;
  const periodServer = useServerReport(
    state,
    defaults.from,
    defaults.to,
    !isDefaultRange,
  );
  const periodTotalIncomplete =
    hitEntryCap &&
    (isDefaultRange ? !activeGroups : !periodServer.activeGroups);
  const reconciliation = useMemo(
    /** Reconcile budgeted vs out-of-budget spending for the active period. @returns Non-overlapping breakdown. */ () => {
      if (isDefaultRange)
        return reconcileOverviewBudgets(state, report, expense);
      const periodReport = getReport(state, {
        from: defaults.from,
        to: defaults.to,
      });
      let periodExpense = periodReport.expense;
      if (periodServer.activeGroups) {
        periodExpense = 0;
        for (const group of periodServer.activeGroups) {
          if (group.isExpense) periodExpense += group.totalVnd;
        }
      }
      return reconcileOverviewBudgets(state, periodReport, periodExpense);
    },
    [
      state,
      report,
      expense,
      isDefaultRange,
      defaults.from,
      defaults.to,
      periodServer.activeGroups,
    ],
  );
  const isCurrentPeriod =
    report.intervals[0]?.from === state.period.start &&
    report.intervals.at(-1)?.to === getScenarioDate();
  const visibleBudgetRows =
    reconciliation.budgetedPurposes.length > 0
      ? reconciliation.budgetedPurposes
      : activeBudgets.map(
          /** Wrap active purposes when no limits have been set yet. @param purpose Expense purpose. @returns Row object. */ (
            purpose,
          ) => ({
            purpose,
            budget: getBudget(state, purpose.id),
          }),
        );

  const periodMonth = Number(state.period.start.slice(5, 7));
  const budgetHeading = budgetPeriodHeading(
    state.period.start,
    state.period.end,
    periodMonth,
  );
  const today = getScenarioDate();
  const monthly =
    state.period.start.endsWith('-01') &&
    state.period.end.slice(0, 7) === state.period.start.slice(0, 7) &&
    addCalendarDays(state.period.end, 1).endsWith('-01');
  const weekStart = addCalendarDays(today, -6);
  const presets = [
    {
      ...defaults,
      label: monthly
        ? 'Tháng ' + periodMonth + ', ' + defaults.from.slice(0, 4)
        : 'Kỳ ngân sách hiện tại',
    },
    { from: weekStart, to: today, label: '7 ngày gần nhất' },
    { from: today, to: today, label: 'Hôm nay' },
  ];
  const selected = presets.findIndex(
    /** Keep one check mark even when two ranges coincide. @param preset Inclusive dates. @returns Whether this is the current range. */
    (preset) => preset.from === from && preset.to === to,
  );
  const paceRatio = getPaceRatio(state.period, today);
  const pumiPanel = usePumiPanel();
  const focusBudget = visibleBudgetRows.reduce(
    /** Select the highest used share. @param best Current selection. @param row Budget candidate. @returns Most used budget. */
    (best, row) =>
      row.budget.limit > 0 &&
      (!best ||
        row.budget.spent / row.budget.limit >
          best.budget.spent / best.budget.limit)
        ? row
        : best,
    undefined as (typeof visibleBudgetRows)[number] | undefined,
  );
  const quickPrompt =
    focusBudget && !hitEntryCap && isCurrentPeriod
      ? focusBudget.purpose.name +
        ' đã dùng ' +
        Math.round(
          (focusBudget.budget.spent / focusBudget.budget.limit) * 100,
        ) +
        '% hạn mức. ' +
        (focusBudget.budget.spent > focusBudget.budget.limit
          ? 'Vượt '
          : 'Còn ') +
        formatMoney(
          Math.abs(focusBudget.budget.limit - focusBudget.budget.spent),
        ) +
        ' trong kỳ này.'
      : 'Xem các khoản thu chi và xu hướng chi tiêu trong báo cáo.';
  const totalBudgetLimit = reconciliation.budgetLimit;
  const paceExpense =
    isCurrentPeriod && reconciliation.budgetLimit > 0
      ? reconciliation.budgetSpent
      : expense;
  const paceBudgetDays =
    isCurrentPeriod && reconciliation.budgetLimit > 0
      ? reconciliation.budgetIntervals
      : undefined;
  const sourceSegments = [];
  for (const source of state.sources) {
    if (!('status' in source ? countsTowardsAssets(source) : source.active))
      continue;
    sourceSegments.push({
      id: source.id,
      label: source.name,
      color: 'color' in source ? source.color : '#12884f',
      value: getSourceBalance(state, source.id),
    });
  }

  const sourceNames = new Map(
    state.sources.map(
      /** Map source id to name. @param source Source wallet. @returns Entry tuple. */ (
        source,
      ) => [source.id, source.name],
    ),
  );
  const purposeMap = new Map(
    state.purposes.map(
      /** Map purpose id to record. @param purpose Purpose wallet. @returns Entry tuple. */ (
        purpose,
      ) => [purpose.id, purpose],
    ),
  );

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
                /** Open date range dialog. @returns Nothing. */ () =>
                  setRangeOpen('quick')
              }
              aria-label="Chọn khoảng ngày tổng quan"
            >
              <Icon name="calendar" />
              <span>
                <span className="overview-full-date">
                  {formatDate(from)} – {formatDate(to)}
                </span>
                <span className="overview-short-date">
                  {selected !== -1 && (selected !== 0 || monthly)
                    ? presets[selected]?.label
                    : formatDate(from).slice(0, 5) +
                      ' – ' +
                      formatDate(to).slice(0, 5)}
                </span>
              </span>
              <Icon name="down" />
            </button>
          </>
        }
      />

      {rangeError && (
        <p role="alert" className="warning">
          {rangeError}
        </p>
      )}

      <section className="overview-hero" aria-label="Tổng tài sản">
        <div className="overview-asset-title">
          Tổng tài sản
          <button
            type="button"
            aria-label={hidden ? 'Hiện số dư' : 'Ẩn số dư'}
            onClick={
              /** Hide the asset breakdown together with its total. @returns Nothing. */ () =>
                setHidden(!hidden)
            }
          >
            <Icon name={hidden ? 'eyeOff' : 'eye'} />
          </button>
        </div>
        {hidden ? (
          <div className="overview-masked" aria-label="Đã ẩn số dư">
            ••••••
          </div>
        ) : (
          <>
            <FigureRow
              className="overview-hero-top"
              hero={<MoneyHero label="Tổng tài sản" amount={animatedAssets} />}
            >
              <KpiFigure label="Thu" amount={animatedIncome} tone="pos" />
              <KpiFigure label="Chi" amount={animatedExpense} tone="neg" />
              <KpiFigure
                label="Chênh lệch"
                amount={animatedNet}
                tone={animatedNet > 0 ? 'pos' : animatedNet < 0 ? 'neg' : 'ink'}
              />
            </FigureRow>
            {priorExpense > 0 && (
              <p className="overview-compare">
                Chi{' '}
                {expense === priorExpense
                  ? 'không đổi'
                  : (expense > priorExpense ? 'tăng ' : 'giảm ') +
                    formatMoney(Math.abs(expense - priorExpense))}{' '}
                so với {formatDate(priorFrom)} – {formatDate(priorTo)}
              </p>
            )}

            <AllocationStrip
              accountId={accountId ?? (state.profile.email || 'default')}
              data={allocationData}
              sources={sourceSegments}
              onAllocate={onAllocate}
              intro={intro}
            />
          </>
        )}
      </section>

      <div className="overview-grid">
        <SpendingPace
          key={from + '_' + to}
          report={report}
          budgetedDays={paceBudgetDays}
          period={state.period}
          today={today}
          expense={paceExpense}
          limit={totalBudgetLimit}
          shortfall={summary.shortfall}
          incomplete={hitEntryCap}
          loading={loadingServer}
          pendingTotal={reconciliation.pending.total}
          pendingCount={reconciliation.pending.count}
          unclassifiedTotal={reconciliation.unclassified.total}
          unclassifiedCount={reconciliation.unclassified.count}
          onOpenPending={
            onOpenTransaction
              ? /** Open pending SePay/bank classification queue in place. @returns Nothing. */ () =>
                  setQueueModal('pending')
              : undefined
          }
          onOpenUnclassified={
            onOpenTransaction
              ? /** Open unclassified manual expenses queue in place. @returns Nothing. */ () =>
                  setQueueModal('unclassified')
              : undefined
          }
        />

        <section
          className="overview-panel overview-budgets"
          aria-labelledby="overview-budgets-heading"
        >
          <div className="overview-panel-head">
            <h2 id="overview-budgets-heading">{budgetHeading}</h2>
            <a className="subtle-link" href="#/budgets">
              Mở Kế hoạch
            </a>
          </div>
          {visibleBudgetRows.length > 0 ? (
            <div className="overview-budget-list">
              {visibleBudgetRows.map(
                /** Render one budget row with pace marker and prioritized status chip. @param row Budgeted purpose row. @param index Row index for intro stagger. @returns Budget row element. */ (
                  { purpose, budget },
                  index,
                ) => {
                  const chip = budgetChip(
                    budget.spent,
                    budget.limit,
                    paceRatio,
                  );
                  const color = displayColor(purpose.color, activeTheme);
                  const expected =
                    paceRatio !== null && budget.limit > 0
                      ? paceAmount(budget.limit, paceRatio)
                      : null;
                  return (
                    <div className="overview-budget-row" key={purpose.id}>
                      <div className="overview-budget-top">
                        <i
                          className="overview-tx-icon"
                          style={{ '--c': color } as CSSProperties}
                        >
                          <Icon name={getWalletIconName(purpose)} />
                        </i>
                        <div className="overview-budget-name">
                          <strong>{purpose.name}</strong>
                          {chip && (
                            <span
                              className={`chip ${chip.tone === 'bad' ? 'chip-bad' : 'chip-warn'}`}
                            >
                              {chip.label}
                            </span>
                          )}
                        </div>
                        <span>
                          {formatMoney(budget.spent)} /{' '}
                          {formatMoney(budget.limit)}
                        </span>
                        <strong className="budget-ratio">
                          {budget.limit > 0
                            ? Math.round((budget.spent / budget.limit) * 100) +
                              '%'
                            : '—'}
                        </strong>
                      </div>
                      <BudgetBar
                        label={`Đã dùng ${purpose.name}`}
                        spent={budget.spent}
                        limit={budget.limit}
                        color={color}
                        pace={paceRatio}
                        intro={intro}
                        delayMs={index * 70}
                      />
                      {expected !== null &&
                        chip?.label === 'Chi nhanh hơn nhịp' && (
                          <small className="overview-budget-note">
                            Nhịp hiện tại: {formatAmountNumber(expected)} ₫
                          </small>
                        )}
                    </div>
                  );
                },
              )}
            </div>
          ) : (
            <div className="panel-empty">
              <p className="muted">Chưa có ngân sách trong kỳ.</p>
              <a className="secondary compact-button" href="#/budgets">
                Thiết lập ngân sách
              </a>
            </div>
          )}
          {reconciliation.budgetLimit > 0 &&
            !reconciliation.hasOutOfBudget &&
            !periodTotalIncomplete && (
              <div className="overview-out-total overview-simple-total">
                <span>Tổng chi trong kỳ</span>
                <strong>{formatMoney(reconciliation.totalAccounted)}</strong>
              </div>
            )}
          {reconciliation.budgetLimit > 0 && reconciliation.hasOutOfBudget && (
            <>
              <div className="overview-in-budget">
                <span>Trong ngân sách</span>
                <strong>{formatMoney(reconciliation.budgetSpent)}</strong>
              </div>
              <details className="overview-out-of-budget">
                <summary>
                  <span>
                    <Icon name="down" />
                    Ngoài ngân sách
                  </span>
                  <strong>{formatMoney(reconciliation.nonBudgetTotal)}</strong>
                </summary>
                <div className="overview-out-list">
                  {reconciliation.unbudgetedPurposes
                    .filter(
                      /** Show unbudgeted wallets that recorded spending in this period. @param row Purpose row. @returns True when spent > 0. */ (
                        row,
                      ) => row.budget.spent > 0,
                    )
                    .map(
                      /** Render one unbudgeted expense purpose row. @param row Purpose row. @returns Breakdown row. */ (
                        row,
                      ) => (
                        <div className="overview-out-row" key={row.purpose.id}>
                          <span>{row.purpose.name} (chưa đặt hạn mức)</span>
                          <strong>{formatMoney(row.budget.spent)}</strong>
                        </div>
                      ),
                    )}
                  {reconciliation.pending.count > 0 &&
                    (onOpenTransaction ? (
                      <button
                        type="button"
                        className="overview-out-row overview-out-row--action"
                        onClick={
                          /** Open pending transactions queue in place. @returns Nothing. */ () =>
                            setQueueModal('pending')
                        }
                      >
                        <span>
                          Chờ phân loại{' '}
                          <small>{reconciliation.pending.count}</small>
                        </span>
                        <strong>
                          {formatMoney(reconciliation.pending.total)}
                        </strong>
                      </button>
                    ) : (
                      <a
                        className="overview-out-row overview-out-row--action"
                        href="#/wallets/pending"
                      >
                        <span>
                          Chờ phân loại{' '}
                          <small>{reconciliation.pending.count}</small>
                        </span>
                        <strong>
                          {formatMoney(reconciliation.pending.total)}
                        </strong>
                      </a>
                    ))}
                  {reconciliation.unclassified.count > 0 &&
                    (onOpenTransaction ? (
                      <button
                        type="button"
                        className="overview-out-row overview-out-row--action"
                        onClick={
                          /** Open unclassified transactions queue in place. @returns Nothing. */ () =>
                            setQueueModal('unclassified')
                        }
                      >
                        <span>
                          Chưa gắn mục đích{' '}
                          <small>{reconciliation.unclassified.count}</small>
                        </span>
                        <strong>
                          {formatMoney(reconciliation.unclassified.total)}
                        </strong>
                      </button>
                    ) : (
                      <a
                        className="overview-out-row overview-out-row--action"
                        href="#/wallets/transactions?purposeId=unassigned&type=expense"
                      >
                        <span>
                          Chưa gắn mục đích{' '}
                          <small>{reconciliation.unclassified.count}</small>
                        </span>
                        <strong>
                          {formatMoney(reconciliation.unclassified.total)}
                        </strong>
                      </a>
                    ))}
                  {reconciliation.goal.total > 0 && (
                    <div className="overview-out-row">
                      <span>Chi từ quỹ mục tiêu</span>
                      <strong>{formatMoney(reconciliation.goal.total)}</strong>
                    </div>
                  )}
                  {reconciliation.archived.total > 0 && (
                    <div className="overview-out-row">
                      <span>Ví mục đích đã lưu trữ</span>
                      <strong>
                        {formatMoney(reconciliation.archived.total)}
                      </strong>
                    </div>
                  )}
                  {reconciliation.otherDelta > 0 && (
                    <div className="overview-out-row">
                      <span>Khoản khác trong báo cáo</span>
                      <strong>{formatMoney(reconciliation.otherDelta)}</strong>
                    </div>
                  )}
                </div>
              </details>
              {!periodTotalIncomplete && (
                <div className="overview-out-total">
                  <span>Tổng chi trong kỳ</span>
                  <strong>{formatMoney(reconciliation.totalAccounted)}</strong>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {phase2 && (
        <div className="overview-grid">
          <section
            className="overview-panel"
            aria-labelledby="overview-recent-heading"
          >
            <div className="overview-panel-head">
              <h2 id="overview-recent-heading">Giao dịch gần đây</h2>
              <a className="subtle-link" href="#/wallets/transactions">
                Xem tất cả
              </a>
            </div>
            {recentGroups.length > 0 ? (
              <div className="overview-tx-groups">
                {recentGroups.map(
                  /** Render one day group of recent transactions. @param group Day date, net and rows. @returns Day group markup. */ (
                    group,
                  ) => (
                    <div key={group.day}>
                      <div className="overview-tx-day">
                        <span>{formatDate(group.day)}</span>
                        <span>
                          {group.net > 0 ? '+' : group.net < 0 ? '−' : ''}
                          {formatAmountNumber(Math.abs(group.net))} ₫
                        </span>
                      </div>
                      <ul className="overview-tx-list">
                        {group.items.map(
                          /** Render one recent transaction row. @param tx Transaction record. @returns Interactive transaction list row. */ (
                            tx,
                          ) => {
                            const purpose = purposeMap.get(tx.purposeId);
                            const iconName = tx.internal
                              ? 'swap'
                              : purpose
                                ? getWalletIconName(purpose)
                                : tx.type === 'income'
                                  ? 'income'
                                  : 'expense';
                            const color = tx.internal
                              ? 'var(--ink-3)'
                              : tx.type === 'income'
                                ? 'var(--pos)'
                                : purpose
                                  ? displayColor(purpose.color, activeTheme)
                                  : 'var(--brand)';
                            const sourceLabel =
                              sourceNames.get(tx.sourceId) ?? '';
                            const subLabel = tx.internal
                              ? (transferDirections.get(tx.transferId ?? '') ??
                                sourceLabel)
                              : [purpose?.name, sourceLabel]
                                  .filter(Boolean)
                                  .join(' · ');
                            const pending = isActivePendingTransaction(
                              state,
                              tx,
                            );
                            const label =
                              !tx.internal &&
                              tx.type === 'expense' &&
                              /^MOMO-CASHIN-/i.test(tx.note ?? '')
                                ? 'Nạp tiền MoMo'
                                : !tx.internal &&
                                    tx.type === 'income' &&
                                    /chuyen tien\s+[a-z0-9]+\/\d+$/i.test(
                                      tx.note ?? '',
                                    )
                                  ? 'Nhận chuyển khoản'
                                  : tx.note ||
                                    (tx.internal
                                      ? transferLegLabel(tx.type)
                                      : 'Giao dịch');
                            const signedAmount = `${tx.type === 'income' ? '+' : '−'}${formatMoney(tx.amount)}`;
                            return (
                              <li key={tx.id}>
                                {onOpenTransaction ? (
                                  <button
                                    type="button"
                                    className={`recent-tx-row${newIds.has(tx.id) ? ' is-new' : ''}`}
                                    aria-label={
                                      tx.internal
                                        ? [label, subLabel, signedAmount]
                                            .filter(Boolean)
                                            .join(', ')
                                        : undefined
                                    }
                                    onClick={
                                      /** Open transaction modal in place without leaving Overview. @returns No value. */ () =>
                                        onOpenTransaction(tx.id)
                                    }
                                  >
                                    <span
                                      className="overview-tx-icon"
                                      style={{ '--c': color } as CSSProperties}
                                    >
                                      <Icon name={iconName} />
                                    </span>
                                    <span className="overview-tx-meta">
                                      <strong title={tx.note || undefined}>
                                        {label}
                                      </strong>
                                      {(subLabel || pending) && (
                                        <small>
                                          {[
                                            subLabel,
                                            pending ? 'Chờ phân loại' : '',
                                          ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                        </small>
                                      )}
                                    </span>
                                    <strong
                                      className={`overview-tx-amount${tx.type === 'income' && !tx.internal ? ' income' : ''}`}
                                    >
                                      {signedAmount}
                                    </strong>
                                  </button>
                                ) : (
                                  <a
                                    className={`recent-tx-row${newIds.has(tx.id) ? ' is-new' : ''}`}
                                    aria-label={
                                      tx.internal
                                        ? [label, subLabel, signedAmount]
                                            .filter(Boolean)
                                            .join(', ')
                                        : undefined
                                    }
                                    href={
                                      isActivePendingTransaction(state, tx)
                                        ? `#/wallets/pending?transactionId=${tx.id}`
                                        : `#/wallets/manage?transactionId=${tx.id}`
                                    }
                                  >
                                    <span
                                      className="overview-tx-icon"
                                      style={{ '--c': color } as CSSProperties}
                                    >
                                      <Icon name={iconName} />
                                    </span>
                                    <span className="overview-tx-meta">
                                      <strong title={tx.note || undefined}>
                                        {label}
                                      </strong>
                                      {(subLabel || pending) && (
                                        <small>
                                          {[
                                            subLabel,
                                            pending ? 'Chờ phân loại' : '',
                                          ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                        </small>
                                      )}
                                    </span>
                                    <strong
                                      className={`overview-tx-amount${tx.type === 'income' && !tx.internal ? ' income' : ''}`}
                                    >
                                      {signedAmount}
                                    </strong>
                                  </a>
                                )}
                              </li>
                            );
                          },
                        )}
                      </ul>
                    </div>
                  ),
                )}
              </div>
            ) : (
              <div className="panel-empty">
                <p className="muted">
                  Chưa có giao dịch trong khoảng ngày này.
                </p>
                <button type="button" className="secondary" onClick={onExpense}>
                  Ghi giao dịch
                </button>
              </div>
            )}
          </section>

          <div className="overview-side-stack">
            <section
              className="overview-panel"
              aria-labelledby="overview-recurring-heading"
            >
              <div className="overview-panel-head">
                <h2 id="overview-recurring-heading">Lịch định kỳ chờ xử lý</h2>
                <a className="subtle-link" href="#/recurring">
                  Xử lý
                </a>
              </div>
              {pendingOccurrences.length > 0 ? (
                <ul className="overview-todo-list">
                  {pendingOccurrences.map(
                    /** Render one pending recurring occurrence item. @param item Occurrence record. @returns List item element. */ (
                      item,
                    ) => {
                      const overdue = item.dueDate < today;
                      const upcoming = item.dueDate > today;
                      const sourceLabel = sourceNames.get(item.sourceId) ?? '';
                      return (
                        <li key={item.id}>
                          <RecurringIcon
                            item={item}
                            purposes={purposeMap}
                            theme={activeTheme}
                          />
                          <strong>
                            <a
                              className="overview-due-link"
                              href={
                                '#/recurring?occurrenceId=' +
                                encodeURIComponent(item.id)
                              }
                            >
                              {item.name}
                            </a>
                          </strong>
                          <span
                            className={`overview-todo-amount${item.kind === 'income' ? ' income' : ''}`}
                          >
                            {item.kind === 'income' ? '+' : '−'}
                            {formatMoney(item.amount)}
                          </span>
                          <small>
                            {formatDate(item.dueDate)}
                            {sourceLabel ? `, ${sourceLabel}` : ''}
                          </small>
                          <span
                            className={`chip overview-todo-chip ${overdue ? 'chip-bad' : upcoming ? '' : 'chip-warn'}`}
                          >
                            {overdue
                              ? 'Quá hạn ' +
                                Math.round(
                                  (parseCalendarDate(today) -
                                    parseCalendarDate(item.dueDate)) /
                                    86400000,
                                ) +
                                ' ngày'
                              : upcoming
                                ? 'Sắp tới'
                                : 'Đến hạn'}
                          </span>
                        </li>
                      );
                    },
                  )}
                </ul>
              ) : (
                <p className="muted">Không có khoản chờ xử lý.</p>
              )}
            </section>

            <section
              className="overview-panel overview-pumi-card"
              aria-labelledby="overview-pumi-heading"
            >
              <img src={pumi} alt="" width={56} height={68} />
              <div className="overview-pumi-head">
                <h2 id="overview-pumi-heading">Pumi nhận thấy</h2>
                {phase2 && (
                  <button
                    type="button"
                    className="subtle-link overview-pumi-scan"
                    onClick={
                      /** Open floating Pumi panel in receipt mode over Overview, or fall back to /pumi route. @returns Nothing. */ () => {
                        if (pumiPanel) {
                          pumiPanel.open(undefined, 'receipt');
                        } else {
                          navigate(
                            '/pumi',
                            new URLSearchParams({ action: 'receipt' }),
                          );
                        }
                      }
                    }
                  >
                    <Icon name="camera" />
                    <span>Quét hóa đơn</span>
                  </button>
                )}
              </div>
              <div className="overview-pumi-insight">
                <p>{quickPrompt}</p>
                <a
                  className="subtle-link"
                  href={
                    focusBudget && isCurrentPeriod && !hitEntryCap
                      ? '#/budgets'
                      : '#/reports'
                  }
                >
                  {focusBudget && isCurrentPeriod && !hitEntryCap
                    ? 'Xem ngân sách'
                    : 'Xem báo cáo'}{' '}
                  →
                </a>
              </div>
            </section>
          </div>
        </div>
      )}

      {rangeOpen === 'quick' && (
        <Modal
          title={
            monthly &&
            from.slice(0, 7) === defaults.from.slice(0, 7) &&
            to.slice(0, 7) === from.slice(0, 7)
              ? 'Dòng tiền tháng ' + periodMonth
              : 'Dòng tiền'
          }
          onClose={closeRange}
        >
          <div className="overview-ranges">
            <p className="dialog-lead">
              Lọc thu, chi và giao dịch gần đây. Ngân sách vẫn tính theo cả{' '}
              {monthly ? 'tháng' : 'kỳ'}.
            </p>
            {presets.map(
              /** Apply a calendar shortcut. @param preset Label and inclusive dates. @param index Position. @returns Choice row. */
              (preset, index) => (
                <button
                  type="button"
                  key={preset.label}
                  aria-pressed={index === selected}
                  disabled={
                    preset.from < MIN_REPORT_DATE || preset.from > preset.to
                  }
                  onClick={
                    /** Apply the selected range. @returns Nothing. */ () =>
                      applyRange(preset.from, preset.to)
                  }
                >
                  {preset.label}
                  <Icon name={index === selected ? 'check' : 'down'} />
                </button>
              ),
            )}
            <button
              type="button"
              className="overview-custom-range"
              onClick={
                /** Open the validated date fields. @returns Nothing. */ () =>
                  setRangeOpen('custom')
              }
            >
              Chọn khoảng ngày khác
              <Icon name={selected === -1 ? 'check' : 'calendar'} />
            </button>
          </div>
        </Modal>
      )}
      {rangeOpen === 'custom' && (
        <ReportRangeDialog
          from={from}
          to={to}
          maxDate={getLatestReportDate(state)}
          onClose={closeRange}
          onApply={applyRange}
        />
      )}
      {queueModal && onOpenTransaction && (
        <PendingQueueModal
          title={
            queueModal === 'pending'
              ? 'Giao dịch chờ phân loại'
              : 'Giao dịch chưa gắn mục đích'
          }
          subtitle={
            queueModal === 'pending'
              ? 'Chọn một giao dịch để gán ví mục đích, ghép chuyển khoản nội bộ hoặc mục tiêu ngay tại Tổng quan.'
              : 'Các khoản chi thủ công này chưa được gắn ví mục đích nên không trừ vào ngân sách kỳ.'
          }
          transactions={
            queueModal === 'pending'
              ? reconciliation.pending.transactions
              : reconciliation.unclassified.transactions
          }
          sourceNames={sourceNames}
          onSelectTransaction={
            /** Close the queue list and open the in-place transaction modal. @param id Selected transaction ID. @returns Nothing. */ (
              id,
            ) => {
              setQueueModal(null);
              onOpenTransaction(id);
            }
          }
          onClose={
            /** Close the pending queue modal. @returns Nothing. */ () =>
              setQueueModal(null)
          }
        />
      )}
    </div>
  );
}
