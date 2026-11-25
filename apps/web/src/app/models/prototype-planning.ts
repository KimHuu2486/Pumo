/** Purpose: Validate recurring plans, immutable occurrence expectations and local Pumi usage. */
import { z } from 'zod';
import { dateSchema } from './prototype.js';

export const ledgerMoneySchema = z
  .number()
  .int()
  .min(1)
  .max(Number.MAX_SAFE_INTEGER);

const target = {
  targetType: z.enum(['purpose', 'goal', 'none']),
  targetId: z.string().optional(),
};
export const scheduleSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(100),
  kind: z.enum(['income', 'expense']),
  amount: ledgerMoneySchema,
  sourceId: z.string(),
  ...target,
  startDate: dateSchema,
  unit: z.enum(['day', 'week', 'month', 'year']),
  interval: z.number().int().min(1).max(365),
  nextDueDate: dateSchema,
  status: z.enum(['active', 'paused', 'deleted']),
});
export type Schedule = z.infer<typeof scheduleSchema>;
export const occurrenceSchema = z.object({
  id: z.string().min(1),
  scheduleId: z.string().min(1),
  dueDate: dateSchema,
  name: z.string(),
  kind: z.enum(['income', 'expense']),
  amount: ledgerMoneySchema,
  sourceId: z.string(),
  ...target,
  status: z.enum(['pending', 'confirmed', 'skipped']),
  transactionId: z.string().optional(),
});
export type Occurrence = z.infer<typeof occurrenceSchema>;
export const notificationSchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  type: z.enum(['budget', 'due', 'sync-error', 'security', 'unclassified']),
  targetType: z.string().optional(),
  title: z.string(),
  message: z.string(),
  createdOn: dateSchema,
  read: z.boolean(),
  referenceId: z.string().optional(),
  conditionActive: z.boolean().default(true),
});
export type Notification = z.infer<typeof notificationSchema>;
export const pumiUsageSchema = z.object({
  requestId: z.string().min(1),
  date: dateSchema,
  kind: z.enum(['text', 'receipt', 'query']),
  fingerprint: z.string(),
});
export type PumiUsage = z.infer<typeof pumiUsageSchema>;

interface PlanningRelations {
  schedules: Schedule[];
  occurrences: Occurrence[];
  notifications: Notification[];
  pumiUsage: PumiUsage[];
  transactions: {
    id: string;
    type: 'income' | 'expense';
    purposeId: string;
    goalId?: string;
    internal: boolean;
    classification: 'pending' | 'confirmed';
  }[];
}
export interface LedgerValidationOptions {
  serverAssembled?: boolean;
}

/** Validate planning identity, snapshot linkage and request receipts within one owner ledger. @param state Candidate planning and actual records. @param context Zod issue sink. @param options Validation mode options. @returns No value. */
export function checkPlanningRelations(
  state: PlanningRelations,
  context: z.RefinementCtx,
  options?: LedgerValidationOptions,
): void {
  const serverAssembled = options?.serverAssembled === true;
  let invalid = false;
  const scheduleIds = new Set<string>(),
    occurrenceIds = new Set<string>(),
    linkedTransactions = new Set<string>(),
    notificationKeys = new Set<string>(),
    notificationIds = new Set<string>(),
    requests = new Set<string>();
  for (const schedule of state.schedules) {
    if (scheduleIds.has(schedule.id)) invalid = true;
    scheduleIds.add(schedule.id);
    if (
      (schedule.targetType === 'none' && schedule.targetId) ||
      (schedule.targetType !== 'none' && !schedule.targetId)
    )
      invalid = true;
    if (schedule.kind === 'income' && schedule.targetType === 'goal')
      invalid = true;
  }
  for (const occurrence of state.occurrences) {
    if (
      occurrenceIds.has(occurrence.id) ||
      (!serverAssembled && !scheduleIds.has(occurrence.scheduleId))
    )
      invalid = true;
    occurrenceIds.add(occurrence.id);
    if (occurrence.status === 'confirmed') {
      const tx = state.transactions.find(
        /** Match actual row. @param item Transaction reference. @returns Match flag. */ (
          item,
        ) => item.id === occurrence.transactionId,
      );
      if (
        !tx ||
        tx.internal ||
        (!serverAssembled && tx.classification !== 'confirmed') ||
        tx.type !== occurrence.kind ||
        linkedTransactions.has(tx.id)
      )
        invalid = true;
      if (tx) {
        linkedTransactions.add(tx.id);
        if (
          !serverAssembled &&
          (occurrence.targetType === 'goal'
            ? tx.goalId !== occurrence.targetId || Boolean(tx.purposeId)
            : occurrence.targetType === 'purpose'
              ? tx.purposeId !== occurrence.targetId || Boolean(tx.goalId)
              : Boolean(tx.purposeId) || Boolean(tx.goalId))
        )
          invalid = true;
      }
    } else if (occurrence.transactionId) invalid = true;
  }
  for (const notification of state.notifications) {
    if (
      notificationKeys.has(notification.key) ||
      notificationIds.has(notification.id)
    )
      invalid = true;
    notificationKeys.add(notification.key);
    notificationIds.add(notification.id);
  }
  for (const usage of state.pumiUsage) {
    if (requests.has(usage.requestId)) invalid = true;
    requests.add(usage.requestId);
  }
  if (invalid)
    context.addIssue({
      code: 'custom',
      message: 'Liên kết lịch, thông báo hoặc lượt Pumi không hợp lệ',
    });
}
