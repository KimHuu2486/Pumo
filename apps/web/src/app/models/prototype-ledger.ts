/** Purpose: Define the owner ledger, its validated finance records and lossless v1 conversion. */
import { z } from 'zod';
import { dateSchema, type PrototypeState } from './prototype.js';
import {
  ledgerMoneySchema,
  scheduleSchema,
  occurrenceSchema,
  notificationSchema,
  pumiUsageSchema,
  checkPlanningRelations,
  type LedgerValidationOptions,
} from './prototype-planning.js';
const id = z.string().min(1);
const nonnegative = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const signed = z
  .number()
  .int()
  .min(-Number.MAX_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);
const timestamp = z.string().datetime({ offset: true });
const lifecycle = z.enum(['active', 'archived', 'deleted']);
const periodSchema = z.object({
  id,
  start: dateSchema,
  end: dateSchema,
  processed: z.boolean(),
  // R2-WEB-09 (#136): frontend projection metadata, independent of automatic grant execution.
  persisted: z.boolean().optional(),
  closed: z.boolean().optional(),
});
export const ledgerSourceSchema = z.object({
  id,
  name: z.string().trim().min(1).max(100),
  openingBalance: signed,
  active: z.boolean(),
  kind: z.literal('manual'),
  mode: z.enum(['manual', 'linked']),
  status: lifecycle,
  sourceType: z.enum(['cash', 'bank', 'ewallet']),
  color: z.string(),
  icon: z.string(),
  archivedAt: timestamp.optional(),
  expiresAt: timestamp.optional(),
  linkedBalance: nonnegative.optional(),
  awaitingReconciliation: z.boolean().optional(),
  balanceConfirmedAt: timestamp.optional(),
  provider: z.string().optional(),
  linkedAccountId: id.optional(),
  linkedAt: timestamp.optional(),
  excludeBalanceUntil: timestamp.optional(),
  unlinkedAt: timestamp.optional(),
  syncVersion: nonnegative.optional(),
  syncBatchIds: z.array(id),
});
export const ledgerPurposeSchema = z.object({
  id,
  name: z.string().trim().min(1).max(100),
  kind: z.enum(['expense', 'income']),
  active: z.boolean(),
  color: z.string(),
  icon: z.string(),
  status: lifecycle,
  archivedAt: timestamp.optional(),
  expiresAt: timestamp.optional(),
});
export const ledgerTransactionSchema = z.object({
  id,
  operationId: id.optional(),
  amount: ledgerMoneySchema,
  type: z.enum(['expense', 'income']),
  sourceId: id,
  purposeId: z.string(),
  goalId: id.optional(),
  occurredAt: timestamp,
  createdAt: timestamp.optional(),
  note: z.string().max(500),
  sequence: nonnegative,
  internal: z.boolean(),
  transferId: id.optional(),
  origin: z.enum(['manual', 'sync', 'pumi']),
  classification: z.enum(['pending', 'confirmed']),
  externalId: id.optional(),
  reservedPortion: nonnegative.optional(),
  occurrenceId: id.optional(),
});
export const ledgerAllocationSchema = z.object({
  id,
  operationId: id.optional(),
  purposeId: z.string(),
  goalId: id.optional(),
  planned: nonnegative.optional(),
  actual: nonnegative.optional(),
  missing: nonnegative.optional(),
  amount: signed,
  kind: z.enum([
    'initial',
    'supplement',
    'transfer',
    'reclaim',
    'auto',
    'rebalance',
  ]),
  periodId: id,
  createdAt: timestamp,
});
export const ledgerGoalSchema = z.object({
  id,
  name: z.string().trim().min(1).max(100),
  target: ledgerMoneySchema,
  held: nonnegative,
  used: nonnegative,
  status: z.enum(['active', 'completed', 'cancelled']),
  deletedAt: timestamp.optional(),
  auto: z.boolean(),
  priority: nonnegative,
  plannedAmount: nonnegative,
  dueDate: dateSchema.optional(),
  color: z.string(),
  icon: z.string(),
});
export const budgetPlanSchema = z.object({
  cadence: z.enum(['month', 'week']),
  effectiveFrom: dateSchema,
  items: z.array(
    z.object({
      targetId: id,
      targetType: z.enum(['purpose', 'goal']),
      amount: nonnegative,
      priority: nonnegative,
      auto: z.boolean(),
    }),
  ),
});
export const classificationRuleSchema = z.object({
  id,
  pattern: z.string().trim().min(3).max(100),
  isExpense: z.boolean(),
  purposeId: id,
  createdAt: timestamp,
});
export type ClassificationRule = z.infer<typeof classificationRuleSchema>;
const ledgerShape = z.object({
  version: z.literal(1),
  fixtureId: id,
  revision: nonnegative,
  profile: z.object({ id, name: z.string(), email: z.string() }),
  demoNow: timestamp,
  period: periodSchema,
  periods: z.array(periodSchema).min(1),
  hitEntryCap: z.boolean().optional(),
  oldestLoadedDate: dateSchema.optional(),
  periodBundles: z
    .array(
      z.object({
        periodId: id,
        lines: z.array(
          z.object({
            purposeId: id,
            allocatedVnd: signed,
            spentVnd: nonnegative,
            remainingVnd: nonnegative,
            truncatedSpentVnd: nonnegative,
          }),
        ),
      }),
    )
    .optional(),
  sources: z.array(ledgerSourceSchema),
  purposes: z.array(ledgerPurposeSchema),
  transactions: z.array(ledgerTransactionSchema),
  deletedTransferIds: z.array(id).optional(),
  allocations: z.array(ledgerAllocationSchema),
  goals: z.array(ledgerGoalSchema),
  legacyReservedGoalAmount: nonnegative,
  reservedGoalAmount: nonnegative,
  lastSourceId: z.string(),
  budgetPlan: budgetPlanSchema.optional(),
  currentBudgetPlan: budgetPlanSchema.optional(),
  manualUsage: z.record(z.string(), nonnegative),
  receipts: z.array(z.object({ operationId: id, fingerprint: id })),
  schedules: z.array(scheduleSchema),
  occurrences: z.array(occurrenceSchema),
  notifications: z.array(notificationSchema),
  pumiUsage: z.array(pumiUsageSchema),
  classificationRules: z.array(classificationRuleSchema).optional(),
  classificationRulesLoadFailed: z.boolean().optional(),
});
export type LedgerState = z.infer<typeof ledgerShape>;
export type LedgerSource = z.infer<typeof ledgerSourceSchema>;
export type LedgerPurpose = z.infer<typeof ledgerPurposeSchema>;
export type LedgerTransaction = z.infer<typeof ledgerTransactionSchema>;
export type LedgerAllocation = z.infer<typeof ledgerAllocationSchema>;
export type LedgerGoal = z.infer<typeof ledgerGoalSchema>;
export type BudgetPlan = z.infer<typeof budgetPlanSchema>;
export const ledgerStateSchema = ledgerShape.superRefine(checkLedger);
export const apiLedgerStateSchema = ledgerShape.superRefine(
  /** Validate an API-assembled ledger allowing server-supported cross-module states. @param state Candidate ledger. @param context Validation sink. @returns Nothing. */
  (state, context) => checkLedger(state, context, { serverAssembled: true }),
);
/** Check references and money invariants after parsing. @param state Candidate ledger. @param context Validation sink. @param options Validation mode options. @returns Nothing. */
function checkLedger(
  state: LedgerState,
  context: z.RefinementCtx,
  options?: LedgerValidationOptions,
): void {
  const serverAssembled = options?.serverAssembled === true;
  checkPlanningRelations(state, context, options);
  const ids = new Set<string>();
  let invalid = false;
  for (const item of [
    ...state.sources,
    ...state.purposes,
    ...state.transactions,
    ...state.allocations,
    ...state.goals,
  ]) {
    if (ids.has(item.id)) invalid = true;
    ids.add(item.id);
  }
  const sourceIds = new Set<string>();
  for (const source of state.sources) {
    sourceIds.add(source.id);
    if (
      source.active !== (source.status === 'active') ||
      (source.mode === 'linked' &&
        (source.linkedBalance === undefined || !source.linkedAccountId))
    )
      invalid = true;
    let balance =
      source.mode === 'linked' ? source.linkedBalance! : source.openingBalance;
    if (source.mode === 'manual')
      for (const tx of state.transactions)
        if (tx.sourceId === source.id)
          balance += tx.type === 'income' ? tx.amount : -tx.amount;
    if (!Number.isSafeInteger(balance) || balance < 0) invalid = true;
  }
  for (let i = 0; i < state.periods.length; i++) {
    const period = state.periods[i]!;
    if (period.start > period.end) invalid = true;
    for (let j = i + 1; j < state.periods.length; j++) {
      const other = state.periods[j]!;
      if (
        period.id === other.id ||
        (period.start <= other.end && other.start <= period.end)
      )
        invalid = true;
    }
  }
  if (!state.periods.some(matchesCurrentPeriod)) invalid = true;
  /** Match the canonical current period. @param period Period. @returns Whether equal. */
  function matchesCurrentPeriod(period: LedgerState['period']): boolean {
    return (
      period.id === state.period.id &&
      period.start === state.period.start &&
      period.end === state.period.end
    );
  }
  const sequences = new Set<number>();
  const externals = new Set<string>();
  for (const tx of state.transactions) {
    if (
      !sourceIds.has(tx.sourceId) ||
      sequences.has(tx.sequence) ||
      (tx.goalId && tx.purposeId) ||
      (tx.internal && (!tx.transferId || tx.goalId || tx.purposeId))
    )
      invalid = true;
    sequences.add(tx.sequence);
    if (tx.externalId) {
      const key = `${tx.sourceId}:${tx.externalId}`;
      if (externals.has(key)) invalid = true;
      externals.add(key);
    }
    if (tx.purposeId) {
      const purpose = state.purposes.find(matchesPurpose);
      if (!purpose || purpose.kind !== tx.type) invalid = true;
    }
    /** Find referenced purpose. @param purpose Purpose. @returns Whether referenced. */
    function matchesPurpose(purpose: LedgerPurpose): boolean {
      return purpose.id === tx.purposeId;
    }
    if (tx.goalId) {
      const goal = state.goals.find(matchesGoal);
      if (
        (!goal && !serverAssembled) ||
        tx.type !== 'expense' ||
        (tx.reservedPortion ?? 0) > tx.amount
      )
        invalid = true;
    }
    /** Find referenced goal. @param goal Goal. @returns Whether referenced. */
    function matchesGoal(goal: LedgerGoal): boolean {
      return goal.id === tx.goalId;
    }
    if (!serverAssembled && !state.periods.some(containsDate)) invalid = true;
    /** Find occurrence period. @param period Period. @returns Whether containing date. */
    function containsDate(period: LedgerState['period']): boolean {
      return (
        period.start <= tx.occurredAt.slice(0, 10) &&
        period.end >= tx.occurredAt.slice(0, 10)
      );
    }
    if (tx.internal) {
      const pair = state.transactions.filter(samePair);
      if (
        pair.length !== 2 ||
        pair[0]!.amount !== pair[1]!.amount ||
        pair[0]!.type === pair[1]!.type ||
        pair[0]!.sourceId === pair[1]!.sourceId
      )
        invalid = true;
    }
    /** Match transfer group. @param other Transaction. @returns Whether paired. */
    function samePair(other: LedgerTransaction): boolean {
      return other.transferId === tx.transferId;
    }
  }
  for (const allocation of state.allocations) {
    const purpose = state.purposes.find(matchesPurpose);
    if (
      (!allocation.goalId && (!purpose || purpose.kind !== 'expense')) ||
      (allocation.goalId &&
        (allocation.purposeId !== '' ||
          (!serverAssembled && !state.goals.some(matchesAllocationGoal)))) ||
      !state.periods.some(matchesPeriod)
    )
      invalid = true;
    /** Find the goal named by an allocation history record. @param goal Goal. @returns Match flag. */
    function matchesAllocationGoal(goal: LedgerGoal): boolean {
      return goal.id === allocation.goalId;
    }
    /** Match allocation purpose. @param value Purpose. @returns Whether matched. */
    function matchesPurpose(value: LedgerPurpose): boolean {
      return value.id === allocation.purposeId;
    }
    /** Match allocation period. @param value Period. @returns Whether matched. */
    function matchesPeriod(value: LedgerState['period']): boolean {
      return value.id === allocation.periodId;
    }
  }
  let reserved = state.legacyReservedGoalAmount;
  for (const goal of state.goals) {
    let used = 0;
    for (const tx of state.transactions)
      if (tx.goalId === goal.id && !tx.internal) used += tx.amount;
    const usedMismatch = serverAssembled
      ? used > goal.used
      : used !== goal.used;
    if (
      usedMismatch ||
      (goal.status !== 'active' && goal.held !== 0) ||
      (goal.deletedAt && goal.status !== 'cancelled')
    )
      invalid = true;
    reserved += goal.held;
  }
  if (reserved !== state.reservedGoalAmount || !Number.isSafeInteger(reserved))
    invalid = true;
  const operations = new Set<string>();
  for (const receipt of state.receipts) {
    if (operations.has(receipt.operationId)) invalid = true;
    operations.add(receipt.operationId);
  }
  if (invalid)
    context.addIssue({ code: 'custom', message: 'Sổ tài chính không hợp lệ' });
}
/** Convert a validated v1 ledger without inventing created timestamps or quota. @param legacy Original ledger. @returns Extended owner ledger preserving every amount and date. */
export function createLedger(legacy: PrototypeState): LedgerState {
  const current = { ...legacy.period, processed: true };
  const receipts: LedgerState['receipts'] = [];
  for (const tx of legacy.transactions)
    if (tx.operationId)
      receipts.push({
        operationId: tx.operationId,
        fingerprint: getFinanceFingerprint({
          type: tx.type === 'expense' ? 'recordExpense' : 'recordIncome',
          amount: tx.amount,
          sourceId: tx.sourceId,
          purposeId: tx.purposeId,
          goalId: undefined,
          date: tx.occurredAt.slice(0, 10),
          time: tx.occurredAt.slice(11, 16),
          note: tx.note,
          origin: 'manual',
        }),
      });
  for (const item of legacy.allocations)
    if (item.operationId)
      receipts.push({
        operationId: item.operationId,
        fingerprint: getFinanceFingerprint({
          type: 'allocateBudget',
          purposeId: item.purposeId,
          amount: item.amount,
        }),
      });
  return {
    ...structuredClone(legacy),
    period: current,
    periods: [current],
    sources: legacy.sources.map(source),
    purposes: legacy.purposes.map(purpose),
    transactions: legacy.transactions.map(transaction),
    allocations: structuredClone(legacy.allocations),
    goals: [],
    legacyReservedGoalAmount: legacy.reservedGoalAmount,
    manualUsage: {},
    receipts,
    schedules: [],
    occurrences: [],
    notifications: [],
    pumiUsage: [],
  };
  /** Extend a source without changing its balance. @param item Legacy source. @returns Source. */
  function source(item: PrototypeState['sources'][number]): LedgerSource {
    return {
      ...item,
      mode: 'manual',
      status: item.active ? 'active' : 'archived',
      sourceType:
        item.id === 'source-bank'
          ? 'bank'
          : item.id === 'source-ewallet'
            ? 'ewallet'
            : 'cash',
      color: '#24a57f',
      icon:
        item.id === 'source-bank'
          ? 'bank'
          : item.id === 'source-ewallet'
            ? 'ewallet'
            : 'cash',
      syncBatchIds: [],
    };
  }
  /** Extend a purpose without changing its type. @param item Legacy purpose. @returns Purpose. */
  function purpose(item: PrototypeState['purposes'][number]): LedgerPurpose {
    return {
      ...item,
      status: item.active ? 'active' : 'archived',
      icon:
        item.id === 'purpose-home'
          ? 'home'
          : item.id === 'purpose-food'
            ? 'food'
            : item.id === 'purpose-transport'
              ? 'travel'
              : 'wallet',
    };
  }
  /** Preserve legacy chronology and leave creation metadata unknown. @param item Legacy transaction. @returns Transaction. */
  function transaction(
    item: PrototypeState['transactions'][number],
  ): LedgerTransaction {
    return {
      ...item,
      internal: false,
      origin: 'manual',
      classification: 'confirmed',
    };
  }
}
/** Create an empty account ledger using the scenario calendar. @param profile Owner profile. @param demoNow Scenario clock. @returns Empty ledger. */
export function createEmptyLedger(
  profile: LedgerState['profile'],
  demoNow = '2026-11-11T18:00:00+07:00',
): LedgerState {
  const start = `${demoNow.slice(0, 7)}-01`;
  const end = new Date(
    Date.UTC(Number(demoNow.slice(0, 4)), Number(demoNow.slice(5, 7)), 0),
  )
    .toISOString()
    .slice(0, 10);
  const period = { id: demoNow.slice(0, 7), start, end, processed: false };
  return {
    version: 1,
    fixtureId: 'empty-account',
    revision: 0,
    profile: { ...profile },
    demoNow,
    period,
    periods: [period],
    sources: [],
    purposes: [],
    transactions: [],
    allocations: [],
    goals: [],
    legacyReservedGoalAmount: 0,
    reservedGoalAmount: 0,
    lastSourceId: '',
    manualUsage: {},
    receipts: [],
    schedules: [],
    occurrences: [],
    notifications: [],
    pumiUsage: [],
  };
}

/** Serialize a financial payload with stable property order and no operation identity. @param command Serializable command. @returns Stable semantic fingerprint. */
export function getFinanceFingerprint(command: unknown): string {
  return JSON.stringify(stableValue(command));
}
/** Recursively normalize JSON object order. @param value Serializable value. @returns Sorted JSON value. */
function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === 'object') {
    const input = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(input).sort())
      if (
        key !== 'operationId' &&
        key !== 'expectedRevision' &&
        input[key] !== undefined
      )
        output[key] = stableValue(input[key]);
    return output;
  }
  return value;
}
