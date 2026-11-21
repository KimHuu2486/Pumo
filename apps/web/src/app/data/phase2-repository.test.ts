/** Purpose: Verify explicit v1 upgrades and atomic local v2 persistence without replacing existing data. */
import { describe, expect, it } from 'vitest';
import { createDemoFixture } from './demo-fixture';
import { LocalPhase2Repository, PHASE2_STATE_KEY } from './phase2-repository';
import { STATE_KEY, type PrototypeStorage } from './local-prototype-repository';
/** Supply storage with a controlled financial write failure. @returns Storage and observable raw entries. */
function memoryStorage(): {
  storage: PrototypeStorage;
  entries: Map<string, string>;
  reject: () => void;
} {
  const entries = new Map<string, string>();
  let rejected = false;
  return {
    entries,
    storage: {
      /** Read one key. @param key Storage key. @returns Raw value. */
      getItem(key: string): string | null {
        return entries.get(key) ?? null;
      },
      /** Persist one complete envelope. @param key Storage key. @param value Envelope bytes. @returns Nothing. */
      setItem(key: string, value: string): void {
        if (rejected && key === PHASE2_STATE_KEY) throw new Error('quota');
        entries.set(key, value);
      },
      /** Remove the selected key. @param key Storage key. @returns Nothing. */
      removeItem(key: string): void {
        entries.delete(key);
      },
    },
    /** Reject further v2 writes. @returns Nothing. */
    reject(): void {
      rejected = true;
    },
  };
}
/** Preserve raw legacy data until consent, then copy its actual ledger to v2. @returns Completion after independent reads. */
async function explicitUpgrade(): Promise<void> {
  const fake = memoryStorage();
  const legacy = createDemoFixture();
  const raw = JSON.stringify(legacy);
  fake.entries.set(STATE_KEY, raw);
  const repository = new LocalPhase2Repository(fake.storage);
  const before = await repository.load();
  expect(before.migrationRequired).toBe(true);
  expect(fake.entries.has(PHASE2_STATE_KEY)).toBe(false);
  const upgraded = await repository.upgrade(raw);
  expect(upgraded.version).toBe(2);
  expect(fake.entries.get(STATE_KEY)).toBe(raw);
  expect(upgraded.ledgers['demo-kim-huu']?.transactions).toEqual(
    legacy.transactions.map(withMigratedFields),
  );
  const reloaded = await repository.load();
  expect(reloaded.state).toEqual(upgraded);
  expect(reloaded.migrationRequired).toBe(false);
  /** Compare only immutable legacy fields, leaving v2 metadata independent. @param transaction Original transaction. @returns Matching subset. */
  function withMigratedFields(
    transaction: (typeof legacy.transactions)[number],
  ) {
    return expect.objectContaining(transaction);
  }
}
/** Keep all old bytes when the browser refuses migration persistence. @returns Completion after the rejected write. */
async function failedUpgrade(): Promise<void> {
  const fake = memoryStorage();
  const raw = JSON.stringify(createDemoFixture());
  fake.entries.set(STATE_KEY, raw);
  fake.reject();
  await expect(
    new LocalPhase2Repository(fake.storage).upgrade(raw),
  ).rejects.toThrow();
  expect(fake.entries.get(STATE_KEY)).toBe(raw);
  expect(fake.entries.has(PHASE2_STATE_KEY)).toBe(false);
}
/** Refuse a stale upgrade preview rather than copy a different ledger. @returns Completion after conflict detection. */
async function staleUpgrade(): Promise<void> {
  const fake = memoryStorage();
  const raw = JSON.stringify(createDemoFixture());
  fake.entries.set(STATE_KEY, raw + ' ');
  await expect(
    new LocalPhase2Repository(fake.storage).upgrade(raw),
  ).rejects.toThrow();
  expect(fake.entries.has(PHASE2_STATE_KEY)).toBe(false);
}
/** Do not initialize a new fixture over malformed persisted v2 bytes. @returns Completion after rejected parsing. */
async function corruptV2(): Promise<void> {
  const fake = memoryStorage();
  fake.entries.set(PHASE2_STATE_KEY, '{broken');
  await expect(
    new LocalPhase2Repository(fake.storage).load(),
  ).rejects.toThrow();
  expect(fake.entries.get(PHASE2_STATE_KEY)).toBe('{broken');
}
/** Group storage integrity contracts. @returns Nothing. */
function repositoryContracts(): void {
  it(
    'upgrades only with explicit consent and preserves legacy rows and bytes',
    explicitUpgrade,
  );
  it('preserves v1 after a rejected v2 write', failedUpgrade);
  it('refuses stale upgrade previews', staleUpgrade);
  it('does not overwrite corrupt v2 data with a fixture', corruptV2);
}
describe('phase2 repository', repositoryContracts);

/** Prevent StrictMode concurrent initialization from replacing the first confirmed envelope. @returns Completion after serialized bootstrap. */
async function singleBootstrap(): Promise<void> {
  const fake = memoryStorage();
  const repository = new LocalPhase2Repository(fake.storage);
  const [first, second] = await Promise.all([
    repository.load(),
    repository.load(),
  ]);
  expect(second.state).toEqual(first.state);
  expect(fake.entries.get(PHASE2_STATE_KEY)).toBe(JSON.stringify(first.state));
}
it('initializes only once when bootstraps overlap', singleBootstrap);

/** Reject an asynchronous login candidate when another tab commits finance during password verification. @returns Completion with the newer ledger preserved. */
async function concurrentAccountWrite(): Promise<void> {
  const fake = memoryStorage();
  const first = new LocalPhase2Repository(fake.storage);
  const second = new LocalPhase2Repository(fake.storage);
  await first.load();
  const login = await first.account({
    type: 'account.login',
    email: 'kimhuu@example.com',
    password: 'PumoDemo!2026',
    portal: 'user',
  });
  const token = login.result.session!.token;
  const pendingLogin = first.account({
    type: 'account.login',
    email: 'kimhuu@example.com',
    password: 'PumoDemo!2026',
    portal: 'user',
  });
  const payment = second.finance(
    {
      type: 'recordExpense',
      amount: 50000,
      sourceId: 'source-cash',
      purposeId: 'purpose-food',
      date: '2026-11-11',
      note: '',
      operationId: 'other-tab-payment',
    },
    token,
  );
  const outcomes = await Promise.allSettled([pendingLogin, payment]);
  expect(outcomes[1]?.status).toBe('fulfilled');
  expect(outcomes[0]?.status).toBe('rejected');
  const stored = await first.load();
  expect(stored.state!.ledgers['demo-kim-huu']!.transactions).toHaveLength(25);
  expect(
    stored.state!.ledgers['demo-kim-huu']!.transactions.at(-1)?.operationId,
  ).toBe('other-tab-payment');
}
it(
  'does not overwrite a different tab financial write while verifying a password',
  concurrentAccountWrite,
);
