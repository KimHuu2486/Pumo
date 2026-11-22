/** Purpose: Supply explicit opt-in financial fixtures for time boundaries and quota without changing the scenario clock. */
import { createEmptyLedger, type LedgerState } from '../models/index';
import { createPhase2Ledger } from './phase2-fixture';
import { getScenarioDate } from '../domain/dates';
import { applyFinance } from '../domain/phase2-finance';
export type TestScenario =
  'default' | 'first-period' | 'rollover' | 'expired-wallets' | 'quota';
/** Build a selected test ledger only after a reset confirmation. @param scenario Explicit choice. @param profile Existing owner identity. @returns Independent deterministic ledger. */
export function createTestScenario(
  scenario: TestScenario,
  profile: LedgerState['profile'],
): LedgerState {
  const baseline = createPhase2Ledger();
  baseline.profile = { ...profile };
  if (scenario === 'default') return baseline;
  if (scenario === 'quota') {
    baseline.manualUsage[getScenarioDate()] = 199;
    return baseline;
  }
  if (scenario === 'expired-wallets') {
    let next = applyFinance(baseline, {
      type: 'createSource',
      id: 'archived-zero',
      name: 'Ví lưu trữ còn hạn',
      openingBalance: 100000,
    });
    next = applyFinance(next, {
      type: 'archiveWallet',
      walletId: 'archived-zero',
    });
    const archived = next.sources.at(-1)!;
    archived.archivedAt = '2026-11-01T18:00:00+07:00';
    archived.expiresAt = '2026-12-01T18:00:00+07:00';
    next.sources.push({
      ...archived,
      id: 'archived-expired',
      name: 'Ví hết hạn',
      archivedAt: '2026-10-01T18:00:00+07:00',
      expiresAt: '2026-10-31T18:00:00+07:00',
    });
    return next;
  }
  const state = createEmptyLedger(profile);
  state.fixtureId = `phase2-${scenario}`;
  state.purposes = structuredClone(baseline.purposes);
  state.sources = [
    {
      ...baseline.sources[0]!,
      openingBalance: scenario === 'first-period' ? 1000000 : 2000000,
    },
  ];
  state.lastSourceId = 'source-cash';
  state.goals = [
    {
      ...baseline.goals[0]!,
      held: scenario === 'first-period' ? 0 : 200000,
      target: 1000000,
    },
  ];
  state.reservedGoalAmount = scenario === 'first-period' ? 0 : 200000;
  if (scenario === 'first-period') {
    state.period = {
      id: 'first-2026-11-11',
      start: '2026-11-11',
      end: '2026-11-17',
      processed: false,
    };
    state.periods = [structuredClone(state.period)];
    state.budgetPlan = {
      cadence: 'week',
      effectiveFrom: '2026-11-11',
      items: [
        {
          targetId: 'purpose-food',
          targetType: 'purpose',
          amount: 700000,
          priority: 0,
          auto: true,
        },
        {
          targetId: 'purpose-home',
          targetType: 'purpose',
          amount: 600000,
          priority: 1,
          auto: true,
        },
        {
          targetId: 'goal-reserve',
          targetType: 'goal',
          amount: 200000,
          priority: 2,
          auto: true,
        },
      ],
    };
  } else {
    state.period = {
      id: 'week-2026-11-04',
      start: '2026-11-04',
      end: '2026-11-10',
      processed: true,
    };
    state.periods = [structuredClone(state.period)];
    state.budgetPlan = {
      cadence: 'week',
      effectiveFrom: '2026-11-04',
      items: [
        {
          targetId: 'purpose-food',
          targetType: 'purpose',
          amount: 600000,
          priority: 0,
          auto: true,
        },
        {
          targetId: 'purpose-home',
          targetType: 'purpose',
          amount: 400000,
          priority: 1,
          auto: true,
        },
        {
          targetId: 'goal-reserve',
          targetType: 'goal',
          amount: 200000,
          priority: 2,
          auto: true,
        },
      ],
    };
    state.sources.push({
      ...baseline.sources[1]!,
      id: 'linked-rollover',
      openingBalance: 300000,
      mode: 'linked',
      linkedAccountId: 'bank-a',
      linkedBalance: 200000,
      linkedAt: '2026-11-04T00:00:00+07:00',
      syncVersion: 1,
    });
    state.transactions = [
      {
        id: 'rollover-food',
        amount: 100000,
        type: 'expense',
        sourceId: 'source-cash',
        purposeId: 'purpose-food',
        occurredAt: '2026-11-06T12:00:00+07:00',
        note: 'Ăn uống',
        sequence: 1,
        internal: false,
        origin: 'manual',
        classification: 'confirmed',
      },
      {
        id: 'rollover-home',
        amount: 100000,
        type: 'expense',
        sourceId: 'source-cash',
        purposeId: 'purpose-home',
        occurredAt: '2026-11-07T12:00:00+07:00',
        note: 'Hóa đơn',
        sequence: 2,
        internal: false,
        origin: 'manual',
        classification: 'confirmed',
      },
      {
        id: 'rollover-pending',
        amount: 100000,
        type: 'expense',
        sourceId: 'linked-rollover',
        purposeId: '',
        occurredAt: '2026-11-09T12:00:00+07:00',
        note: 'Chi chưa phân loại',
        sequence: 3,
        internal: false,
        origin: 'sync',
        classification: 'pending',
        externalId: 'old-pending',
      },
    ];
    state.allocations = [
      {
        id: 'rollover-allocation-food',
        purposeId: 'purpose-food',
        amount: 500000,
        kind: 'initial',
        periodId: state.period.id,
        createdAt: '2026-11-04T00:00:00+07:00',
      },
      {
        id: 'rollover-allocation-home',
        purposeId: 'purpose-home',
        amount: 300000,
        kind: 'initial',
        periodId: state.period.id,
        createdAt: '2026-11-04T00:00:00+07:00',
      },
    ];
  }
  return state;
}
