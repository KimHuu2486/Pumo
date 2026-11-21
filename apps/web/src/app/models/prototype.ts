/** Purpose: Validate the complete persisted demo ledger and command contracts. */
import { z } from 'zod';
export const PROTOTYPE_DEMO_NOW = '2026-11-11T18:00:00+07:00';
const MONTH_END_DEMO_NOW = '2026-11-30T18:00:00+07:00';
const LEGACY_DEMO_NOW = '2026-11-06T18:00:00+07:00';
export const moneySchema = z.number().int().min(1).max(999999999);
const id = z.string().min(1);
const safeInteger = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(validDate);
/** Check a calendar date without allowing rollover. @param value Date text. @returns Whether valid. */
function validDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
const timestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/)
  .refine(validTimestamp);
/** Check a local timestamp. @param value Timestamp. @returns Whether valid. */
function validTimestamp(value: string): boolean {
  return (
    Number.isFinite(Date.parse(value)) &&
    validDate(value.slice(0, 10)) &&
    Number(value.slice(11, 13)) < 24 &&
    Number(value.slice(14, 16)) < 60 &&
    Number(value.slice(17, 19)) < 60
  );
}
export const expenseInputSchema = z.object({
  operationId: id,
  expectedRevision: safeInteger,
  amount: moneySchema,
  sourceId: id,
  purposeId: id,
  date: dateSchema,
  note: z.string().trim().max(200),
});
export const allocationInputSchema = z.object({
  operationId: id,
  expectedRevision: safeInteger,
  amount: moneySchema,
  purposeId: id,
});
const stateShape = z.object({
  version: z.literal(1),
  fixtureId: z.enum(['pumo-november-2026', 'pumo-november-2026-daily']),
  revision: safeInteger,
  profile: z.object({
    id: z.literal('demo-kim-huu'),
    name: z.literal('Kim Hữu'),
    email: z.literal('kimhuu@example.com'),
  }),
  demoNow: timestamp,
  period: z.object({
    id: z.literal('2026-11'),
    start: dateSchema.pipe(z.literal('2026-11-01')),
    end: dateSchema.pipe(z.literal('2026-11-30')),
  }),
  sources: z
    .array(
      z.object({
        id: id,
        name: id,
        openingBalance: safeInteger,
        active: z.boolean(),
        kind: z.literal('manual'),
      }),
    )
    .min(1),
  purposes: z
    .array(
      z.object({
        id: id,
        name: id,
        kind: z.enum(['expense', 'income']),
        active: z.boolean(),
        color: id,
      }),
    )
    .min(1),
  transactions: z.array(
    z.object({
      id: id,
      operationId: id.optional(),
      amount: moneySchema,
      type: z.enum(['expense', 'income']),
      sourceId: id,
      purposeId: id,
      occurredAt: timestamp,
      note: z.string().max(200),
      sequence: safeInteger,
    }),
  ),
  allocations: z.array(
    z.object({
      id: id,
      operationId: id.optional(),
      purposeId: id,
      amount: moneySchema,
      kind: z.enum(['initial', 'supplement']),
      periodId: id,
      createdAt: timestamp,
    }),
  ),
  reservedGoalAmount: safeInteger,
  lastSourceId: id,
});
const currentStateShape = stateShape.extend({
  demoNow: timestamp.pipe(
    z.enum([LEGACY_DEMO_NOW, PROTOTYPE_DEMO_NOW, MONTH_END_DEMO_NOW]),
  ),
});
export type PrototypeState = z.infer<typeof currentStateShape>;
export type ExpenseInput = z.infer<typeof expenseInputSchema>;
export type AllocationInput = z.infer<typeof allocationInputSchema>;
export interface TransactionFilter {
  from: string;
  to: string;
  sourceId?: string;
  purposeId?: string;
  type?: 'expense' | 'income' | 'transfer';
  goalId?: string;
  classification?: 'pending' | 'confirmed';
  search?: string;
}
export const prototypeStateSchema =
  currentStateShape.superRefine(checkRelations);
export const legacyPrototypeStateSchema = stateShape
  .extend({ demoNow: timestamp.pipe(z.literal(LEGACY_DEMO_NOW)) })
  .superRefine(checkRelations);
/** Validate ledger references and persisted invariants. @param state Candidate snapshot. @param context Validation issue sink. @returns Nothing. */
function checkRelations(
  state: z.infer<typeof stateShape>,
  context: z.RefinementCtx,
): void {
  const ids = new Set<string>();
  const operations = new Set<string>();
  const sequences = new Set<number>();
  let invalid =
    (state.fixtureId === 'pumo-november-2026-daily' &&
      state.demoNow !== PROTOTYPE_DEMO_NOW) ||
    state.period.start > state.period.end ||
    state.demoNow.slice(0, 10) < state.period.start ||
    state.demoNow.slice(0, 10) > state.period.end;
  for (const entity of [
    ...state.sources,
    ...state.purposes,
    ...state.transactions,
    ...state.allocations,
  ]) {
    if (ids.has(entity.id)) invalid = true;
    ids.add(entity.id);
  }
  if (!state.sources.some(isLastSource)) invalid = true;
  /** Match last source. @param source Source. @returns Whether selected. */
  function isLastSource(source: PrototypeState['sources'][number]): boolean {
    return source.id === state.lastSourceId && source.active;
  }
  for (const transaction of state.transactions) {
    const source = state.sources.find(matchesSource);
    const purpose = state.purposes.find(matchesPurpose);
    /** Match source. @param value Source. @returns Whether matched. */
    function matchesSource(value: PrototypeState['sources'][number]): boolean {
      return value.id === transaction.sourceId;
    }
    /** Match purpose. @param value Purpose. @returns Whether matched. */
    function matchesPurpose(
      value: PrototypeState['purposes'][number],
    ): boolean {
      return value.id === transaction.purposeId;
    }
    if (
      !source ||
      !purpose ||
      purpose.kind !== transaction.type ||
      transaction.occurredAt > state.demoNow ||
      transaction.occurredAt.slice(0, 10) < state.period.start ||
      sequences.has(transaction.sequence)
    )
      invalid = true;
    sequences.add(transaction.sequence);
    if (transaction.operationId) {
      if (operations.has(transaction.operationId)) invalid = true;
      operations.add(transaction.operationId);
    }
  }
  for (const allocation of state.allocations) {
    const purpose = state.purposes.find(match);
    /** Match allocation purpose. @param value Purpose. @returns Whether matched. */
    function match(value: PrototypeState['purposes'][number]): boolean {
      return value.id === allocation.purposeId;
    }
    if (
      !purpose ||
      purpose.kind !== 'expense' ||
      allocation.periodId !== state.period.id ||
      allocation.createdAt > state.demoNow ||
      allocation.createdAt.slice(0, 10) < state.period.start ||
      (allocation.kind === 'supplement') !== Boolean(allocation.operationId)
    )
      invalid = true;
    if (allocation.operationId) {
      if (operations.has(allocation.operationId)) invalid = true;
      operations.add(allocation.operationId);
    }
  }
  let totalIncome = 0;
  let totalExpense = 0;
  for (const transaction of state.transactions) {
    if (transaction.type === 'income') totalIncome += transaction.amount;
    else totalExpense += transaction.amount;
  }
  if (!Number.isSafeInteger(totalIncome) || !Number.isSafeInteger(totalExpense))
    invalid = true;
  let totalAssets = 0;
  let totalBudget = 0;
  for (const purpose of state.purposes) {
    let allocated = 0;
    let spent = 0;
    for (const item of state.allocations)
      if (item.purposeId === purpose.id) allocated += item.amount;
    for (const item of state.transactions)
      if (item.purposeId === purpose.id && item.type === 'expense')
        spent += item.amount;
    if (!Number.isSafeInteger(allocated) || !Number.isSafeInteger(spent))
      invalid = true;
    totalBudget += Math.max(allocated - spent, 0);
  }
  for (const source of state.sources) {
    let balance = source.openingBalance;
    for (const tx of state.transactions)
      if (tx.sourceId === source.id) {
        balance += tx.type === 'income' ? tx.amount : -tx.amount;
        if (!Number.isSafeInteger(balance)) invalid = true;
      }
    if (!Number.isSafeInteger(balance) || balance < 0) invalid = true;
    if (source.active) totalAssets += balance;
  }
  if (
    !Number.isSafeInteger(totalAssets) ||
    !Number.isSafeInteger(totalBudget + state.reservedGoalAmount)
  )
    invalid = true;
  if (invalid)
    context.addIssue({ code: 'custom', message: 'Dữ liệu không hợp lệ' });
}
