/** Purpose: Turn budget amounts typed in a Pumi answer into the planning commands the app already has. */
import type {
  ApiPumiPlanDto,
  ApiPumiVisualDto,
} from '../../app/adapters/http/pumi-api';
import { getScenarioDate } from '../../app/domain/dates';
import { MAX_API_MONEY_VND } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import type { LedgerState } from '../../app/models/index';
import { daysApart, fullFigure } from './pumi-visual-scale';

export interface PumiBudgetDraft {
  /** Changes the open period instead of planning the next one. */
  current: boolean;
  from: string;
  until: string;
  cadence: 'week' | 'month';
  goalsVnd: number;
  usualIncomeVnd: number;
  rows: { id: string; name: string; usualVnd: number }[];
  /** Starting amounts by purpose. */
  amounts: Record<string, number>;
}

export interface PumiBudgetRow {
  id: string;
  name: string;
  color: string;
  icon: string;
  amount: number;
  /** Present budget, zero when planning the next period. */
  limit: number;
  spent: number;
  usualVnd: number;
  error?: string;
}

export interface PumiBudgetCheck {
  rows: PumiBudgetRow[];
  /** Days that the unspent amounts must last. */
  days: number;
  total: number;
  /** Unallocated money after saving. Open period only. */
  left?: number;
  /** Reason why nothing can be saved now. */
  problem?: string;
  /** Empty when nothing changed or something is wrong. */
  commands: FinanceCommand[];
}

/** Starts a draft from a proposal of the backend.
 * @param plan Proposal.
 * @returns Editable draft.
 */
export function draftFromPlan(plan: ApiPumiPlanDto): PumiBudgetDraft {
  return {
    current: plan.current,
    from: plan.from,
    until: plan.until,
    cadence: plan.cadence === 'week' ? 'week' : 'month',
    goalsVnd: plan.goalsVnd,
    usualIncomeVnd: plan.usualIncomeVnd,
    rows: plan.lines,
    amounts: Object.fromEntries(
      plan.lines.map(
        /** Pairs a purpose with its amount. @param line Proposed line. @returns Entry. */ (
          line,
        ) => [line.id, line.proposedVnd],
      ),
    ),
  };
}

/** Starts a draft from the budget chart, which always shows the open period.
 * The chart may leave purposes out, so the others follow in ledger order.
 * @param visual Visual of kind budget.
 * @param ledger Owner ledger.
 * @returns Editable draft with the present budgets.
 */
export function draftFromVisual(
  visual: ApiPumiVisualDto,
  ledger: LedgerState,
): PumiBudgetDraft {
  const shown = visual.items.map(
    /** Reads the purpose. @param item Mark. @returns Purpose identity, if any. */ (
      item,
    ) => item.walletId,
  );
  /** Places a purpose of the chart before the others. @param id Purpose. @returns Position. */
  const place = (id: string) =>
    shown.includes(id) ? shown.indexOf(id) : shown.length;
  const rows = ledger.purposes
    .filter(
      /** Keeps purposes that take a budget. @param item Wallet. @returns Keep flag. */ (
        item,
      ) => item.kind === 'expense' && item.active && item.status === 'active',
    )
    .sort(
      /** Follows the chart. @param a First wallet. @param b Second wallet. @returns Order. */ (
        a,
        b,
      ) => place(a.id) - place(b.id),
    )
    .map(
      /** Makes a row. @param item Wallet. @returns Row. */ (item) => ({
        id: item.id,
        name: item.name,
        usualVnd: 0,
      }),
    );
  return {
    current: true,
    from: ledger.period.start,
    until: ledger.period.end,
    cadence: 'month',
    goalsVnd: 0,
    usualIncomeVnd: 0,
    rows,
    amounts: Object.fromEntries(
      rows.map(
        /** Pairs a purpose with its present budget. @param row Purpose. @returns Entry. */ (
          row,
        ) => [row.id, getLedgerBudget(ledger, row.id).limit],
      ),
    ),
  };
}

/** Reads a typed amount as whole đồng, including the short forms 50k and 1,5tr.
 * @param text Input text, with or without separators.
 * @returns Amount within the accepted range.
 */
export function readAmount(text: string): number {
  const short = /^([\d.]+)(?:,(\d+))?\s*(k|tr)$/i.exec(text.trim());
  const value = short
    ? Number(`${short[1]!.replace(/\./g, '')}.${short[2] ?? 0}`) *
      (short[3]!.toLowerCase() === 'k' ? 1_000 : 1_000_000)
    : Number(text.replace(/\D/g, ''));
  return Math.min(Math.round(value) || 0, MAX_API_MONEY_VND);
}

/** Compares a draft with the ledger and prepares what saving would do.
 * @param draft Period and purposes.
 * @param ledger Owner ledger, so amounts changed elsewhere are respected.
 * @param amounts Typed amounts by purpose.
 * @returns Rows, totals, a reason that blocks saving, and the commands.
 */
export function checkBudget(
  draft: PumiBudgetDraft,
  ledger: LedgerState,
  amounts: Record<string, number>,
): PumiBudgetCheck {
  const today = getScenarioDate();
  const rows = draft.rows.flatMap(
    /** Joins a draft row with its wallet. @param row Draft row. @returns Row, or nothing for a wallet no longer active. */ (
      row,
    ): PumiBudgetRow[] => {
      const wallet = ledger.purposes.find(
        /** Matches the purpose. @param item Wallet. @returns Match flag. */ (
          item,
        ) => item.id === row.id,
      );
      if (!wallet?.active || wallet.status !== 'active') return [];
      const budget = draft.current
        ? getLedgerBudget(ledger, row.id)
        : { limit: 0, spent: 0 };
      const amount = amounts[row.id] ?? 0;
      const floor = Math.min(budget.limit, budget.spent);
      return [
        {
          id: row.id,
          name: wallet.name,
          color: wallet.color,
          icon: wallet.icon,
          amount,
          limit: budget.limit,
          spent: budget.spent,
          usualVnd: row.usualVnd,
          error:
            amount < floor
              ? `Đã chi ${fullFigure(budget.spent, 'vnd')} nên không giảm dưới ${fullFigure(floor, 'vnd')}.`
              : undefined,
        },
      ];
    },
  );
  const base = {
    rows,
    days: draft.current
      ? Math.max(0, daysApart(today, draft.until))
      : daysApart(draft.from, draft.until) + 1,
    total: rows.reduce(
      /** Adds one amount. @param sum Total so far. @param row Purpose. @returns Total. */ (
        sum,
        row,
      ) => sum + row.amount,
      0,
    ),
    commands: [],
  };
  const invalid = rows.some(
    /** Finds a wrong amount. @param row Purpose. @returns Whether it is wrong. */ (
      row,
    ) => row.error,
  );
  if (!draft.current) {
    const outdated =
      draft.from < today ||
      (ledger.period.end >= today &&
        ledger.period.persisted &&
        draft.from <= ledger.period.end);
    return outdated
      ? {
          ...base,
          problem: 'Kế hoạch này đã cũ. Bạn nhờ Pumi lập lại nhé.',
        }
      : { ...base, commands: planCommands(draft, ledger, rows) };
  }
  if (
    draft.from !== ledger.period.start ||
    draft.until !== ledger.period.end ||
    today > draft.until
  )
    return {
      ...base,
      problem: 'Kỳ ngân sách này đã đổi. Bạn nhờ Pumi xem lại nhé.',
    };
  const result = allocationCommands(ledger, rows);
  return {
    ...base,
    ...result,
    commands: invalid || result.problem ? [] : result.commands,
  };
}

/** Lists the budget changes of the open period in an order the server accepts.
 * @param ledger Owner ledger.
 * @param rows Purposes with their wanted amounts.
 * @returns Commands, money left, and a reason when there is not enough.
 */
function allocationCommands(
  ledger: LedgerState,
  rows: PumiBudgetRow[],
): { commands: FinanceCommand[]; left: number; problem?: string } {
  const summary = getLedgerSummary(ledger);
  let free = summary.unallocated - summary.shortfall;
  const commands: FinanceCommand[] = [];
  const raises: { id: string; amount: number; cost: number }[] = [];
  for (const row of rows) {
    const change = row.amount - row.limit;
    if (change < 0) {
      // Money comes back first so that it can be given to another purpose.
      commands.push({
        type: 'reclaimAllocation',
        purposeId: row.id,
        amount: -change,
      });
      free -= change;
    } else if (change > 0) {
      const before = Math.max(0, row.limit - row.spent);
      raises.push({
        id: row.id,
        amount: change,
        cost: Math.max(0, row.amount - row.spent) - before,
      });
    }
  }
  // Covering an overspend costs less than it needs up front, so it goes first.
  raises.sort(
    /** Orders by money that stays free. @param a First raise. @param b Second raise. @returns Order. */ (
      a,
      b,
    ) => b.amount - b.cost - (a.amount - a.cost),
  );
  let problem: string | undefined;
  for (const raise of raises) {
    if (raise.amount > free)
      problem ??= `Tiền chưa phân bổ không đủ, còn thiếu ${fullFigure(raise.amount - free, 'vnd')}.`;
    free -= raise.cost;
    commands.push({
      type: 'allocateBudget',
      purposeId: raise.id,
      amount: raise.amount,
    });
  }
  return {
    commands,
    left: free,
    problem:
      free < 0
        ? `Tiền chưa phân bổ không đủ, còn thiếu ${fullFigure(-free, 'vnd')}.`
        : problem,
  };
}

/** Builds the saved plan of the next period. Goals, priorities and other targets stay as they are.
 * @param draft Period of the plan.
 * @param ledger Owner ledger with the saved plan.
 * @param rows Purposes with their wanted amounts.
 * @returns One command, or none when the same plan is already saved.
 */
function planCommands(
  draft: PumiBudgetDraft,
  ledger: LedgerState,
  rows: PumiBudgetRow[],
): FinanceCommand[] {
  const saved = ledger.budgetPlan;
  const wanted = new Map(
    rows.map(
      /** Pairs a purpose with its amount. @param row Purpose. @returns Entry. */ (
        row,
      ) => [row.id, row.amount] as const,
    ),
  );
  const kept = (saved?.items ?? []).map(
    /** Replaces the amount of an edited purpose. @param item Saved rule. @returns Rule. */ (
      item,
    ) => {
      const amount =
        item.targetType === 'purpose' ? wanted.get(item.targetId) : undefined;
      wanted.delete(item.targetId);
      return amount === undefined ? item : { ...item, amount };
    },
  );
  let priority = Math.max(
    -1,
    ...kept.map(
      /** Reads a priority. @param item Rule. @returns Priority. */ (item) =>
        item.priority,
    ),
  );
  const added = [...wanted]
    .filter(
      /** Skips purposes without money. @param entry Purpose and amount. @returns Whether to add it. */ ([
        ,
        amount,
      ]) => amount > 0,
    )
    .map(
      /** Adds a rule that is granted when the period starts. @param entry Purpose and amount. @returns Rule. */ ([
        targetId,
        amount,
      ]) => ({
        targetId,
        targetType: 'purpose' as const,
        amount,
        priority: ++priority,
        auto: true,
      }),
    );
  const items = [...kept, ...added];
  if (
    saved?.effectiveFrom === draft.from &&
    saved.cadence === draft.cadence &&
    JSON.stringify(saved.items) === JSON.stringify(items)
  )
    return [];
  return [
    {
      type: 'saveBudgetPlan',
      plan: { cadence: draft.cadence, effectiveFrom: draft.from, items },
    },
  ];
}

/** Turns an amount per day into the amount of the period.
 * @param daily Amount for one day.
 * @param days Days it must last.
 * @param spent Money already spent in the period.
 * @returns Whole amount of the period.
 */
export function fromDaily(daily: number, days: number, spent: number): number {
  return Math.min(spent + daily * days, MAX_API_MONEY_VND);
}

/** Turns the amount of the period into an amount per day.
 * @param amount Amount of the period.
 * @param days Days it must last.
 * @param spent Money already spent in the period.
 * @returns Whole amount for one day.
 */
export function toDaily(amount: number, days: number, spent: number): number {
  return days > 0 ? Math.floor(Math.max(0, amount - spent) / days) : 0;
}

/** Names the days a plan covers.
 * @param from First day.
 * @param until Last day.
 * @returns Vietnamese range.
 */
export function planRange(from: string, until: string): string {
  /** Writes a date the Vietnamese way. @param day ISO date. @returns Text. */
  const text = (day: string) => day.split('-').reverse().join('/');
  return `${text(from)}–${text(until)}`;
}
