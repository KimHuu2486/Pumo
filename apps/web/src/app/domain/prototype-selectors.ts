/** Purpose: Derive balances, budgets and reports from a single ledger. */
import {
  type FinancialSnapshot as PrototypeState,
  type TransactionFilter,
} from '../models/index';
export {
  formatDate,
  validateRange,
  getScenarioDate,
  getLatestReportDate,
} from './dates';
import { formatDate, validateRange, getScenarioDate } from './dates';
import {
  getLedgerSourceBalance,
  getLedgerBudget,
  getLedgerSummary,
  getLedgerReport,
  filterLedgerTransactions,
} from './phase2-selectors';
/** Select the scenario's default chart period without changing persisted clocks or records. @param state Current snapshot supplying calendar bounds. @returns Inclusive report dates; explicit user filters can select another supported range. */
export function getDefaultReportRange(
  state: PrototypeState,
): Pick<TransactionFilter, 'from' | 'to'> {
  const scenarioDate = getScenarioDate();
  const to =
    scenarioDate < state.period.start
      ? state.period.start
      : scenarioDate < state.period.end
        ? scenarioDate
        : state.period.end;
  return { from: state.period.start, to };
}
/** Derive source balance. @param state Snapshot. @param id Source ID. @returns Balance. */
export function getSourceBalance(state: PrototypeState, id: string): number {
  if ('goals' in state) return getLedgerSourceBalance(state, id);
  const source = state.sources.find(match);
  if (!source) throw new Error('Nguồn tiền không tồn tại');
  let balance = source.openingBalance;
  for (const tx of state.transactions)
    if (tx.sourceId === id)
      balance += tx.type === 'income' ? tx.amount : -tx.amount;
  return balance;
  /** Match source. @param source Source entity. @returns Whether selected. */
  function match(source: PrototypeState['sources'][number]): boolean {
    return source.id === id;
  }
}
/** Derive current budget. @param state Snapshot. @param purposeId Purpose ID. @returns Budget metrics. */
export function getBudget(state: PrototypeState, purposeId: string) {
  if ('goals' in state) return getLedgerBudget(state, purposeId);
  let limit = 0;
  let spent = 0;
  for (const item of state.allocations)
    if (item.purposeId === purposeId && item.periodId === state.period.id)
      limit += item.amount;
  for (const tx of state.transactions)
    if (
      tx.type === 'expense' &&
      tx.purposeId === purposeId &&
      tx.occurredAt.slice(0, 10) >= state.period.start &&
      tx.occurredAt.slice(0, 10) <= state.period.end
    )
      spent += tx.amount;
  const ratio = limit > 0 ? spent / limit : null;
  const status =
    ratio === null
      ? 'unallocated'
      : ratio > 1
        ? 'over'
        : ratio === 1
          ? 'exhausted'
          : ratio >= 0.8
            ? 'near'
            : 'normal';
  return {
    limit,
    spent,
    remaining: Math.max(limit - spent, 0),
    over: Math.max(spent - limit, 0),
    ratio,
    status,
  };
}
/** Derive financial summary. @param state Snapshot. @returns Shared financial totals. */
export function getSummary(state: PrototypeState) {
  if ('goals' in state) return getLedgerSummary(state);
  let assets = 0;
  let budgetRemaining = 0;
  for (const source of state.sources)
    if (source.active) assets += getSourceBalance(state, source.id);
  for (const purpose of state.purposes)
    if (purpose.kind === 'expense')
      budgetRemaining += getBudget(state, purpose.id).remaining;
  const reserved = budgetRemaining + state.reservedGoalAmount;
  return {
    assets,
    budgetRemaining,
    reserved,
    unallocated: Math.max(assets - reserved, 0),
    shortfall: Math.max(reserved - assets, 0),
  };
}
/** Filter and stably order the ledger. @param state Snapshot. @param filter Inclusive filters. @returns Matching transactions. */
export function filterTransactions(
  state: PrototypeState,
  filter: TransactionFilter,
) {
  if ('goals' in state) return filterLedgerTransactions(state, filter);
  validateRange(filter.from, filter.to);
  return state.transactions.filter(include).sort(order);
  /** Check transaction filters. @param tx Transaction. @returns Whether included. */
  function include(tx: PrototypeState['transactions'][number]): boolean {
    const day = tx.occurredAt.slice(0, 10);
    return (
      day >= filter.from &&
      day <= filter.to &&
      (!filter.sourceId || tx.sourceId === filter.sourceId) &&
      (!filter.purposeId || tx.purposeId === filter.purposeId) &&
      (!filter.type || tx.type === filter.type) &&
      (!filter.search ||
        tx.note
          .toLocaleLowerCase('vi')
          .includes(filter.search.trim().toLocaleLowerCase('vi')))
    );
  }
  /** Sort newest first. @param a First transaction. @param b Second transaction. @returns Sort order. */
  function order(
    a: PrototypeState['transactions'][number],
    b: PrototypeState['transactions'][number],
  ): number {
    return b.occurredAt.localeCompare(a.occurredAt) || b.sequence - a.sequence;
  }
}
/** Produce report totals, daily intervals and cumulative totals starting at the selected range. @param state Snapshot. @param filter Report filters. @returns Derived report. */
export function getReport(state: PrototypeState, filter: TransactionFilter) {
  if ('goals' in state) return getLedgerReport(state, filter);
  const transactions = filterTransactions(state, filter);
  let income = 0;
  let expense = 0;
  for (const tx of transactions) {
    if (tx.type === 'income') income += tx.amount;
    else expense += tx.amount;
  }
  const breakdown = [];
  for (const purpose of state.purposes) {
    let amount = 0;
    for (const tx of transactions)
      if (tx.type === 'expense' && tx.purposeId === purpose.id)
        amount += tx.amount;
    if (amount > 0)
      breakdown.push({
        purposeId: purpose.id,
        name: purpose.name,
        amount,
        color: purpose.color,
      });
  }
  const days =
    Math.round((Date.parse(filter.to) - Date.parse(filter.from)) / 86400000) +
    1;
  const intervals = [];
  let cumulativeIncome = 0;
  let cumulativeExpense = 0;
  /** Offset a date. @param count Day offset. @returns ISO local calendar date. */
  function day(count: number): string {
    return new Date(Date.parse(filter.from) + count * 86400000)
      .toISOString()
      .slice(0, 10);
  }
  for (let offset = 0; offset < days; offset += 1) {
    const from = day(offset);
    const to = from;
    let groupIncome = 0;
    let groupExpense = 0;
    for (const tx of transactions)
      if (
        tx.occurredAt.slice(0, 10) >= from &&
        tx.occurredAt.slice(0, 10) <= to
      ) {
        if (tx.type === 'income') groupIncome += tx.amount;
        else groupExpense += tx.amount;
      }
    cumulativeIncome += groupIncome;
    cumulativeExpense += groupExpense;
    intervals.push({
      label: formatDate(from),
      from,
      to,
      income: groupIncome,
      expense: groupExpense,
      cumulativeIncome,
      cumulativeExpense,
    });
  }
  return {
    income,
    expense,
    net: income - expense,
    transactions,
    breakdown,
    intervals,
  };
}
