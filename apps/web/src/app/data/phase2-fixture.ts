/** Purpose: Create the phase 2 identity envelope without changing the approved 24-record financial scenario. */
import {
  createLedger,
  createEmptyLedger,
  type Phase2State,
  type LedgerState,
} from '../models/index';
import { createDemoFixture } from './demo-fixture';
import { createIdentitySeed } from '../domain/phase2-accounts';
import { seedPlanning } from '../domain/phase2-recurring';
/** Materialize the default goal metadata for new/reset ledgers only. @returns Complete shared ledger with unchanged balances. */
export function createPhase2Ledger(): LedgerState {
  const ledger = createLedger(createDemoFixture());
  ledger.legacyReservedGoalAmount = 0;
  ledger.goals.push({
    id: 'goal-reserve',
    name: 'Quỹ dự phòng',
    target: 1000000,
    held: 500000,
    used: 0,
    status: 'active',
    auto: false,
    priority: 3,
    plannedAmount: 0,
    color: '#00583B',
    icon: 'target',
  });
  return seedPlanning(ledger);
}
/** Build deterministic financial data and local identity verifiers. @param now Authentication clock, separate from the fixed financial date. @returns New versioned envelope. */
export async function createPhase2Fixture(now: string): Promise<Phase2State> {
  const identities = await createIdentitySeed(now);
  const ledgers: Record<string, LedgerState> = {};
  for (const account of identities.accounts)
    if (account.role === 'user') {
      ledgers[account.id] =
        account.id === 'demo-kim-huu'
          ? createPhase2Ledger()
          : createEmptyLedger({
              id: account.id,
              name: account.name,
              email: account.email,
            });
    }
  return { version: 2, revision: 0, identities, ledgers };
}
