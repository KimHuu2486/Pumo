/** Purpose: Assemble persisted bounded-context API responses into the unified LedgerState view model without N+1 queries. */
import {
  ApiError,
  businessNow,
  businessTimestamp,
} from '../../data/api-client';
import { addCalendarDays, startOfCalendarWeek } from '../../domain/dates';
import {
  createEmptyLedger,
  type LedgerState,
  type LocalAccount,
} from '../../models/index';
import {
  fetchAllLedgerEntries,
  fetchClassificationRules,
  LEDGER_RECENT_ENTRIES_CAP,
  fetchPurposeWallets,
  fetchSourceWallets,
} from './ledger-api';
import { fetchNotifications } from './notifications-api';
import {
  fetchBudgetPlan,
  fetchBudgetSummary,
  fetchGoals,
  fetchPeriodBundles,
  fetchPeriods,
  toTruncatedPeriodBundle,
  type ApiPeriodDto,
} from './planning-api';
import { fetchOccurrences, fetchSchedules } from './recurring-api';

const DEFAULT_GOAL_COLOR = '#00583B';

/** Adds whole calendar months to a YYYY-MM-DD anchor date, clamping short month ends.
 * @param anchorDate Base date in YYYY-MM-DD format.
 * @param months Whole months to add.
 * @returns Clamped date in YYYY-MM-DD format.
 */
function addCalendarMonths(anchorDate: string, months: number): string {
  const year = Number(anchorDate.slice(0, 4));
  const month = Number(anchorDate.slice(5, 7)) - 1;
  const day = Number(anchorDate.slice(8, 10));
  const target = new Date(Date.UTC(year, month + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Builds an anchored fallback period when an effective budget plan exists without an opened period for today.
 * @param base Default empty-ledger period template.
 * @param plan Active budget plan whose effectiveFrom is on or before today.
 * @param periods Persisted budget periods returned by Planning API.
 * @param today Current business date in YYYY-MM-DD format.
 * @returns Fallback period whose range matches BudgetPlanProcessor.
 */
function buildAnchoredFallbackPeriod(
  base: LedgerState['period'],
  plan: NonNullable<LedgerState['budgetPlan']>,
  periods: ApiPeriodDto[],
  today: string,
): LedgerState['period'] {
  const anchor = plan.effectiveFrom;
  let offset =
    plan.cadence === 'week'
      ? Math.floor((Date.parse(today) - Date.parse(anchor)) / (7 * 86400000))
      : (Number(today.slice(0, 4)) - Number(anchor.slice(0, 4))) * 12 +
        Number(today.slice(5, 7)) -
        Number(anchor.slice(5, 7));
  if (plan.cadence === 'month' && addCalendarMonths(anchor, offset) > today) {
    offset -= 1;
  }
  let startOn =
    plan.cadence === 'week'
      ? addCalendarDays(anchor, offset * 7)
      : addCalendarMonths(anchor, offset);
  let endOnExclusive =
    plan.cadence === 'week'
      ? addCalendarDays(anchor, (offset + 1) * 7)
      : addCalendarMonths(anchor, offset + 1);
  for (const existing of periods) {
    if (existing.endOnExclusive <= today && existing.endOnExclusive > startOn) {
      startOn = existing.endOnExclusive;
    }
    if (existing.startOn > today && existing.startOn < endOnExclusive) {
      endOnExclusive = existing.startOn;
    }
  }
  return {
    ...base,
    start: startOn,
    end: addCalendarDays(endOnExclusive, -1),
  };
}

/** Formats local time.
 * @param isoTimestamp ISO-8601 date and time.
 * @returns Computed text.
 */
function formatLocalTime(isoTimestamp: string): string {
  return businessTimestamp(Date.parse(isoTimestamp));
}

/** Resolves target.
 * @param purposeId Purpose wallet ID.
 * @param goalId Savings goal ID.
 * @returns Result of the operation.
 */
function resolveTarget(purposeId: string | null, goalId: string | null) {
  return {
    targetType: goalId
      ? ('goal' as const)
      : purposeId
        ? ('purpose' as const)
        : ('none' as const),
    targetId: goalId ?? purposeId ?? undefined,
  };
}

/** Loads all bounded-context projections concurrently in a single flat fan-out (zero N+1 loops).
 * @param token Session token for the authenticated request.
 * @param account Account returned by Identity.
 * @returns Result of the operation.
 */
export async function loadAssembledLedger(
  token: string,
  account: LocalAccount,
): Promise<LedgerState> {
  const state = createEmptyLedger(account, businessNow());

  const [
    sources,
    purposes,
    recentEntries,
    pendingEntries,
    goals,
    periods,
    periodBundles,
    planResult,
    schedules,
    occurrences,
    notifications,
    classificationRules,
  ] = await Promise.all([
    fetchSourceWallets(token),
    fetchPurposeWallets(token),
    fetchAllLedgerEntries(token),
    fetchAllLedgerEntries(token, false),
    fetchGoals(token),
    fetchPeriods(token),
    fetchPeriodBundles(token),
    fetchBudgetPlan(token),
    fetchSchedules(token),
    fetchOccurrences(token),
    fetchNotifications(token),
    fetchClassificationRules(token).then(
      /** Wraps loaded rules with load status. @param items Loaded rule list. @returns Success marker. */ (
        items,
      ) => ({ items, failed: false }),
      /** Preserves auth failures while flagging transient rules load errors. @param error Caught error. @returns Fallback marker. */ (
        error: unknown,
      ) => {
        if (
          error instanceof ApiError &&
          (error.status === 401 || error.status === 403)
        ) {
          throw error;
        }
        return { items: [], failed: true };
      },
    ),
  ]);

  state.hitEntryCap = recentEntries.length >= LEDGER_RECENT_ENTRIES_CAP;
  let oldestLoadedDate: string | undefined;
  if (state.hitEntryCap) {
    for (const entry of recentEntries) {
      const day = formatLocalTime(entry.occurredAt).slice(0, 10);
      if (!oldestLoadedDate || day < oldestLoadedDate) {
        oldestLoadedDate = day;
      }
    }
    state.oldestLoadedDate = oldestLoadedDate;
  }
  state.periodBundles = [];

  // R2-WEB-02 (#136): union both queries by ID before projecting balances and history.
  const entries = [
    ...new Map(
      [...pendingEntries, ...recentEntries].map(
        /** Indexes an entry by its stable ID. @param entry API ledger entry. @returns ID and entry pair. */
        (entry) => [entry.id, entry] as const,
      ),
    ).values(),
  ].sort(
    /** Orders the merged history newest first. @param a First entry. @param b Second entry. @returns Sort order. */
    (a, b) =>
      Date.parse(b.occurredAt) - Date.parse(a.occurredAt) ||
      b.id.localeCompare(a.id),
  );

  state.transactions = entries.map(
    /** Transforms one element for the caller. @param entry Ledger entry. @param index Zero-based position in the input array. @returns Transformed element. */ (
      entry,
      index,
    ) => ({
      id: entry.id,
      amount: entry.amountVnd,
      type: entry.isExpense ? 'expense' : 'income',
      sourceId: entry.sourceWalletId,
      purposeId: entry.purposeWalletId ?? '',
      goalId: entry.goalId ?? undefined,
      occurredAt: formatLocalTime(entry.occurredAt),
      note: entry.note ?? '',
      sequence: entries.length - index,
      internal: !!entry.transferId,
      transferId: entry.transferId ?? undefined,
      origin: entry.providerEventId ? 'sync' : 'manual',
      classification: entry.isClassified ? 'confirmed' : 'pending',
      externalId: entry.providerEventId ?? undefined,
    }),
  );

  const netBySource = new Map<string, number>();
  for (const entry of entries) {
    const net = netBySource.get(entry.sourceWalletId) ?? 0;
    const change = entry.isExpense ? -entry.amountVnd : entry.amountVnd;
    netBySource.set(entry.sourceWalletId, net + change);
  }

  state.sources = sources.map(
    /** Transforms one element for the caller. @param source Source wallet. @returns Transformed element. */ (
      source,
    ) => ({
      id: source.id,
      name: source.name,
      kind: 'manual',
      mode: source.provider ? 'linked' : 'manual',
      openingBalance: source.balanceVnd - (netBySource.get(source.id) ?? 0),
      active: !source.archivedAt && !source.deletedAt,
      status: source.deletedAt
        ? 'deleted'
        : source.archivedAt
          ? 'archived'
          : 'active',
      archivedAt: source.archivedAt ?? undefined,
      expiresAt: source.archivedAt
        ? new Date(Date.parse(source.archivedAt) + 30 * 86400000).toISOString()
        : undefined,
      excludeBalanceUntil: source.excludeBalanceUntil ?? undefined,
      sourceType: source.sourceType,
      color: source.color,
      icon: source.icon,
      linkedBalance: source.provider
        ? (source.confirmedBalanceVnd ?? source.balanceVnd)
        : undefined,
      awaitingReconciliation: source.awaitingReconciliation,
      balanceConfirmedAt: source.balanceConfirmedAt
        ? formatLocalTime(source.balanceConfirmedAt)
        : undefined,
      provider: source.provider ?? undefined,
      linkedAccountId: source.providerAccountId ?? undefined,
      syncBatchIds: [],
    }),
  );

  state.lastSourceId =
    state.sources.find(
      /** Matches the record being looked up. @param source Source wallet. @returns Whether the record matches. */ (
        source,
      ) => source.active && source.mode === 'manual',
    )?.id ?? '';

  state.purposes = purposes.map(
    /** Transforms one element for the caller. @param purpose Purpose wallet. @returns Transformed element. */ (
      purpose,
    ) => ({
      id: purpose.id,
      name: purpose.name,
      kind: 'expense',
      active: purpose.isActive,
      status: 'active',
      color: purpose.color,
      icon: purpose.icon,
    }),
  );

  state.goals = goals.map(
    /** Transforms one element for the caller. @param goal Savings goal. @returns Transformed element. */ (
      goal,
    ) => ({
      id: goal.id,
      name: goal.name,
      target: goal.targetVnd,
      held: goal.savedVnd,
      used: goal.spentVnd,
      status: goal.status,
      auto: false,
      priority: 0,
      plannedAmount: 0,
      color: goal.color || DEFAULT_GOAL_COLOR,
      icon: goal.icon || 'target',
    }),
  );

  state.reservedGoalAmount = goals.reduce(
    /** Combines the current item with the accumulator.
     * @param sum Running total.
     * @param goal Savings goal.
     * @returns Updated accumulator.
     */
    (sum, goal) => sum + goal.savedVnd,
    0,
  );

  if (planResult.plan) {
    state.budgetPlan = planResult.plan;
    if (
      planResult.currentPlan &&
      planResult.plan.effectiveFrom > planResult.currentPlan.effectiveFrom
    )
      state.currentBudgetPlan = planResult.currentPlan;
  }

  state.allocations = periodBundles.flatMap(
    /** Expands one element of the collection. @param bundle Allocations and automatic grants for one budget period. @returns Elements to add to the result. */ (
      bundle,
    ) => {
      const automaticIds = new Set(
        bundle.automaticGrants.map(
          /** Transforms one element for the caller. @param grant Automatic allocation returned by Planning. @returns Transformed element. */ (
            grant,
          ) => grant.id,
        ),
      );
      const manualRows = bundle.allocations.filter(
        /** Filters entries for this view. @param row Current record in the list. @returns Whether to keep the entry. */ (
          row,
        ) => !automaticIds.has(row.requestId),
      );
      const signsByRequest = new Map<
        string,
        { negative: boolean; positive: boolean }
      >();
      for (const row of manualRows) {
        const entry = signsByRequest.get(row.requestId) ?? {
          negative: false,
          positive: false,
        };
        if (row.amountVnd < 0) entry.negative = true;
        if (row.amountVnd > 0) entry.positive = true;
        signsByRequest.set(row.requestId, entry);
      }
      const manual = manualRows.map(
        /** Transforms one element for the caller. @param row Current record in the list. @returns Transformed element. */ (
          row,
        ) => {
          const signs = signsByRequest.get(row.requestId);
          const isTransfer = Boolean(signs?.negative && signs?.positive);
          return {
            id: `${row.requestId}:${row.purposeId}`,
            purposeId: row.purposeId,
            amount: row.amountVnd,
            kind: isTransfer
              ? ('transfer' as const)
              : row.amountVnd < 0
                ? ('reclaim' as const)
                : ('supplement' as const),
            periodId: bundle.periodId,
            createdAt: formatLocalTime(row.createdAt),
          };
        },
      );

      const automatic = bundle.automaticGrants.map(
        /** Transforms one element for the caller. @param grant Automatic allocation returned by Planning. @returns Transformed element. */ (
          grant,
        ) => ({
          id: grant.id,
          purposeId: grant.targetType === 'purpose' ? grant.targetId : '',
          ...(grant.targetType === 'goal' ? { goalId: grant.targetId } : {}),
          amount: grant.grantedVnd,
          kind: 'auto' as const,
          planned: grant.plannedVnd,
          actual: grant.grantedVnd,
          missing: grant.plannedVnd - grant.grantedVnd,
          periodId: bundle.periodId,
          createdAt: formatLocalTime(grant.createdAt),
        }),
      );

      return [...manual, ...automatic];
    },
  );

  const today = state.demoNow.slice(0, 10);
  const mappedPeriods = periods.map(
    /** Transforms one element for the caller. @param period Budget period. @returns Transformed element. */ (
      period,
    ) => ({
      id: period.id,
      persisted: true,
      start: period.startOn,
      end: new Date(Date.parse(period.endOnExclusive) - 86400000)
        .toISOString()
        .slice(0, 10),
      // R2-WEB-09 (#136): PeriodSummary has no processing flag; grants prove execution, including zero grants.
      processed: periodBundles.some(
        /** Finds evidence of automatic processing for this period. @param bundle Period allocation bundle. @returns Whether automatic grants exist. */
        (bundle) =>
          bundle.periodId === period.id && bundle.automaticGrants.length > 0,
      ),
      closed: period.endOnExclusive <= today,
    }),
  );

  const applicablePlan = state.currentBudgetPlan ?? state.budgetPlan;
  const fallbackPeriod =
    applicablePlan && applicablePlan.effectiveFrom <= today
      ? buildAnchoredFallbackPeriod(
          state.period,
          applicablePlan,
          periods,
          today,
        )
      : state.budgetPlan?.cadence === 'week'
        ? {
            ...state.period,
            start: startOfCalendarWeek(today),
            end: addCalendarDays(startOfCalendarWeek(today), 6),
          }
        : state.period;

  state.period =
    mappedPeriods.find(
      /** Matches the record being looked up.
       * @param period Budget period.
       * @returns Whether the record matches.
       */
      (period) => period.start <= today && today <= period.end,
    ) ?? fallbackPeriod;
  state.periods = mappedPeriods.some(
    /** Checks whether this entry meets the condition. @param period Budget period. @returns Whether the entry matches. */ (
      period,
    ) => period.id === state.period.id,
  )
    ? mappedPeriods
    : [...mappedPeriods, state.period];

  const currentPersistedPeriod = periods.find(
    /** Finds the persisted open period covering today. @param period Persisted API period. @returns Whether today falls inside the period. */ (
      period,
    ) => period.startOn <= today && today < period.endOnExclusive,
  );
  if (
    state.hitEntryCap &&
    currentPersistedPeriod &&
    oldestLoadedDate &&
    currentPersistedPeriod.startOn <= oldestLoadedDate
  ) {
    const currentMappedPeriod = mappedPeriods.find(
      /** Matches the mapped period for the persisted current period. @param period Mapped period. @returns Match flag. */ (
        period,
      ) => period.id === currentPersistedPeriod.id,
    );
    const summary = await fetchBudgetSummary(token, currentPersistedPeriod.id);
    state.periodBundles = [
      toTruncatedPeriodBundle(
        summary,
        state.transactions,
        currentMappedPeriod ?? {
          start: currentPersistedPeriod.startOn,
          end: addCalendarDays(currentPersistedPeriod.endOnExclusive, -1),
        },
      ),
    ];
  }

  state.schedules = schedules.map(
    /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
      item,
    ) => ({
      id: item.id,
      name: item.name,
      kind: item.isExpense ? 'expense' : 'income',
      amount: item.expectedAmountVnd,
      sourceId: item.expectedSourceId ?? '',
      ...resolveTarget(item.suggestedPurposeId, item.requiredGoalId),
      startDate: item.firstDueOn,
      nextDueDate: item.nextDueOn,
      unit:
        item.frequency === 'daily'
          ? 'day'
          : item.frequency === 'weekly'
            ? 'week'
            : item.frequency === 'yearly'
              ? 'year'
              : 'month',
      interval: item.interval,
      status: item.status,
    }),
  );

  state.occurrences = occurrences.map(
    /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
      item,
    ) => ({
      id: item.id,
      scheduleId: item.scheduleId,
      dueDate: item.dueOn,
      name:
        item.name ||
        schedules.find(
          /** Matches the record being looked up. @param schedule Recurring schedule. @returns Whether the record matches. */ (
            schedule,
          ) => schedule.id === item.scheduleId,
        )?.name ||
        'Kỳ định kỳ',
      kind: item.isExpense ? 'expense' : 'income',
      amount: item.expectedAmountVnd,
      sourceId: item.expectedSourceId ?? '',
      ...resolveTarget(item.suggestedPurposeId, item.requiredGoalId),
      status: item.isSkipped
        ? 'skipped'
        : item.transactionId
          ? 'confirmed'
          : 'pending',
      transactionId: item.transactionId ?? undefined,
    }),
  );

  const occurrenceByTransaction = new Map(
    occurrences.map(
      /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
        item,
      ) => [item.transactionId, item.id],
    ),
  );
  for (const entry of state.transactions) {
    entry.occurrenceId = occurrenceByTransaction.get(entry.id);
  }

  state.notifications = notifications;
  state.classificationRulesLoadFailed = classificationRules.failed;
  state.classificationRules = classificationRules.items.map(
    /** Maps API classification rule DTO to frontend model. @param rule API rule DTO. @returns Frontend rule. */ (
      rule,
    ) => ({
      id: rule.id,
      pattern: rule.pattern,
      isExpense: rule.isExpense,
      purposeId: rule.purposeWalletId,
      createdAt: rule.createdAt,
    }),
  );
  return state;
}
