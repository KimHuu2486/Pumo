/** Purpose: Verify persistence atomicity, retries and command invariants. */
import { describe, expect, it, vi } from 'vitest';
import { createDemoFixture } from './demo-fixture';
import {
  LocalPrototypeRepository,
  STATE_KEY,
} from './local-prototype-repository';
import {
  getBudget,
  getReport,
  getSourceBalance,
  getSummary,
} from '../domain/prototype-selectors';
/** Verify writes, duplicate detection and failed persistence. @returns Completion. */
async function verifyRepository() {
  let raw: string | null = null;
  let fail = false;
  const storage = { getItem, setItem, removeItem };
  /** Read snapshot. @returns Stored text. */
  function getItem() {
    return raw;
  }
  /** Persist snapshot. @param _key Storage key. @param value Serialized snapshot. @returns Nothing. */
  function setItem(_key: string, value: string) {
    if (fail) throw new Error('quota');
    raw = value;
  }
  /** Remove snapshot. @returns Nothing. */
  function removeItem() {
    raw = null;
  }
  const repo = new LocalPrototypeRepository(storage);
  await repo.loadState();
  const allocation = {
    operationId: 'a',
    expectedRevision: 0,
    amount: 200000,
    purposeId: 'purpose-food',
  };
  await repo.allocateBudget(allocation);
  const expense = {
    operationId: 'e',
    expectedRevision: 1,
    amount: 50000,
    purposeId: 'purpose-food',
    sourceId: 'source-cash',
    date: '2026-11-11',
    note: 'Ăn trưa',
  };
  const saved = await repo.recordExpense(expense);
  expect(getSummary(saved)).toEqual({
    assets: 3905000,
    budgetRemaining: 1705000,
    reserved: 2205000,
    unallocated: 1700000,
    shortfall: 0,
  });
  expect(getBudget(saved, 'purpose-food')).toMatchObject({
    limit: 1400000,
    spent: 810000,
    remaining: 590000,
  });
  expect(getSourceBalance(saved, 'source-cash')).toBe(870000);
  expect(
    getReport(saved, { from: '2026-11-01', to: '2026-11-11' }),
  ).toMatchObject({ income: 2450000, expense: 1995000, net: 455000 });
  expect((await repo.allocateBudget(allocation)).revision).toBe(2);
  await expect(repo.recordExpense({ ...expense, amount: 1 })).rejects.toThrow();
  fail = true;
  await expect(
    repo.recordExpense({
      ...expense,
      operationId: 'failed',
      expectedRevision: 2,
    }),
  ).rejects.toThrow();
  expect((await repo.loadState()).revision).toBe(2);
}
/** Register persistence behavior. @returns Nothing. */
function suite() {
  it(
    'persists once and preserves old data when writing fails',
    verifyRepository,
  );
}
describe('local repository', suite);
/** Verify corrupt snapshots stay untouched and reset is key-scoped. @returns Completion. */
async function verifyCorruption() {
  const values = new Map<string, string>([
    ['pumo.prototype.state.v1', '{bad'],
    ['other', 'keep'],
  ]);
  const storage = { getItem, setItem, removeItem };
  /** Read key. @param key Key. @returns Value. */
  function getItem(key: string) {
    return values.get(key) ?? null;
  }
  /** Write key. @param key Key. @param value Value. @returns Nothing. */
  function setItem(key: string, value: string) {
    values.set(key, value);
  }
  /** Delete key. @param key Key. @returns Nothing. */
  function removeItem(key: string) {
    values.delete(key);
  }
  const repo = new LocalPrototypeRepository(storage);
  await expect(repo.loadState()).rejects.toThrow();
  expect(values.get('pumo.prototype.state.v1')).toBe('{bad');
  await repo.resetDemo();
  expect(values.get('other')).toBe('keep');
  const state = await repo.loadState();
  state.transactions[0]!.sourceId = 'unknown';
  values.set('pumo.prototype.state.v1', JSON.stringify(state));
  await expect(repo.loadState()).rejects.toThrow();
}
it(
  'preserves corrupt data until explicit reset and validates relationships',
  verifyCorruption,
);
/** Verify stale, overdraft, invalid date and simultaneous submissions. @returns Completion. */
async function verifyBoundaries() {
  let raw: string | null = null;
  const storage = { getItem, setItem, removeItem };
  /** Read snapshot. @returns Raw snapshot. */
  function getItem() {
    return raw;
  }
  /** Write snapshot. @param _key Key. @param value Value. @returns Nothing. */
  function setItem(_key: string, value: string) {
    raw = value;
  }
  /** Remove snapshot. @returns Nothing. */
  function removeItem() {
    raw = null;
  }
  const repo = new LocalPrototypeRepository(storage);
  await repo.loadState();
  const command = {
    operationId: 'boundary',
    expectedRevision: 0,
    amount: 920000,
    sourceId: 'source-cash',
    purposeId: 'purpose-food',
    date: '2026-11-06',
    note: '',
  };
  await expect(
    repo.recordExpense({ ...command, amount: 920001 }),
  ).rejects.toThrow();
  await expect(
    repo.recordExpense({ ...command, date: '2026-12-01' }),
  ).rejects.toThrow();
  await expect(
    repo.recordExpense({ ...command, expectedRevision: 1 }),
  ).rejects.toThrow();
  const results = await Promise.all([
    repo.recordExpense(command),
    repo.recordExpense(command),
  ]);
  expect(results[0]!.transactions.length).toBe(
    createDemoFixture().transactions.length + 1,
  );
  expect(results[1]!.transactions.length).toBe(
    createDemoFixture().transactions.length + 1,
  );
  expect(getSummary(results[1]!).assets).toBe(3035000);
  await expect(
    repo.allocateBudget({
      operationId: 'too-much',
      expectedRevision: 1,
      purposeId: 'purpose-food',
      amount: 3000000,
    }),
  ).rejects.toThrow();
}
it(
  'allows exact source balance while rejecting invalid and stale writes',
  verifyBoundaries,
);
/** Verify initialization and reset failures never publish replacements. @returns Completion. */
async function verifyWriteFailures() {
  let raw: string | null = null;
  let blocked = true;
  const repo = new LocalPrototypeRepository({ getItem, setItem, removeItem });
  /** Read persisted state. @returns Value. */
  function getItem() {
    return raw;
  }
  /** Write persisted state. @param _key Key. @param value Value. @returns Nothing. */
  function setItem(_key: string, value: string) {
    if (blocked) throw new Error('blocked');
    raw = value;
  }
  /** Remove state. @returns Nothing. */
  function removeItem() {
    raw = null;
  }
  await expect(repo.loadState()).rejects.toMatchObject({
    code: 'storage-unavailable',
  });
  expect(raw).toBeNull();
  blocked = false;
  await repo.loadState();
  await repo.allocateBudget({
    operationId: 'first',
    expectedRevision: 0,
    purposeId: 'purpose-food',
    amount: 1,
  });
  blocked = true;
  const old = raw;
  await expect(repo.resetDemo()).rejects.toMatchObject({
    code: 'storage-unavailable',
  });
  expect(raw).toBe(old);
}
it(
  'preserves absent or prior data on initialization and reset write errors',
  verifyWriteFailures,
);
/** Verify persisted schema rejects unsafe arithmetic and malformed timestamps. @returns Completion. */
async function verifyStoredInvariants() {
  let raw: string | null = null;
  const repo = new LocalPrototypeRepository({ getItem, setItem, removeItem });
  /** Read raw snapshot. @returns Snapshot text. */
  function getItem() {
    return raw;
  }
  /** Save snapshot. @param _key Key. @param value Text. @returns Nothing. */
  function setItem(_key: string, value: string) {
    raw = value;
  }
  /** Remove snapshot. @returns Nothing. */
  function removeItem() {
    raw = null;
  }
  const baseline = await repo.loadState();
  for (const variant of [
    'hour',
    'minute',
    'revision',
    'opening',
    'reserved',
    'sum',
    'allocation',
    'purpose',
    'version',
    'clock',
    'period',
    'negative',
  ]) {
    const state = structuredClone(baseline);
    switch (variant) {
      case 'hour':
        state.transactions[0]!.occurredAt = '2026-11-02T24:00:00+07:00';
        break;
      case 'minute':
        state.transactions[0]!.occurredAt = '2026-11-02T09:60:00+07:00';
        break;
      case 'revision':
        state.revision = Number.MAX_SAFE_INTEGER + 1;
        break;
      case 'opening':
        state.sources[0]!.openingBalance = Number.MAX_SAFE_INTEGER + 1;
        break;
      case 'reserved':
        state.reservedGoalAmount = Number.MAX_SAFE_INTEGER + 1;
        break;
      case 'sum':
        state.sources[0]!.openingBalance = Number.MAX_SAFE_INTEGER;
        state.sources[1]!.openingBalance = Number.MAX_SAFE_INTEGER;
        break;
      case 'allocation':
        state.allocations[0]!.periodId = 'missing';
        break;
      case 'purpose':
        state.transactions[0]!.purposeId = 'purpose-food';
        break;
      case 'clock':
        Object.assign(state, { demoNow: '2026-11-07T18:00:00+07:00' });
        break;
      case 'period':
        Object.assign(state.period, { end: '2026-12-31' });
        break;
      case 'negative':
        state.sources[2]!.openingBalance = 0;
        break;
      case 'version':
        Object.assign(state, { version: 2 });
        break;
    }
    raw = JSON.stringify(state);
    await expect(repo.loadState()).rejects.toMatchObject({
      code: variant === 'version' ? 'unsupported-version' : 'invalid-state',
    });
    expect(raw).toBe(JSON.stringify(state));
  }
}
it(
  'rejects unsafe integers, numeric sums, invalid timestamp parts and references',
  verifyStoredInvariants,
);
/** Verify queued commands retain submitted values and failed writes can retry. @returns Completion. */
async function verifyCapturedInput() {
  let raw: string | null = null;
  let fail = false;
  const repo = new LocalPrototypeRepository({ getItem, setItem, removeItem });
  /** Read state. @returns Serialized state. */
  function getItem() {
    return raw;
  }
  /** Persist state. @param _key Key. @param value State. @returns Nothing. */
  function setItem(_key: string, value: string) {
    if (fail) throw new Error('quota');
    raw = value;
  }
  /** Remove state. @returns Nothing. */
  function removeItem() {
    raw = null;
  }
  await repo.loadState();
  const allocation = {
    operationId: 'capture-a',
    expectedRevision: 0,
    purposeId: 'purpose-food',
    amount: 200000,
  };
  const pendingAllocation = repo.allocateBudget(allocation);
  allocation.amount = 1;
  expect((await pendingAllocation).allocations.at(-1)?.amount).toBe(200000);
  const expense = {
    operationId: 'capture-e',
    expectedRevision: 1,
    purposeId: 'purpose-food',
    sourceId: 'source-cash',
    date: '2026-11-06',
    note: '',
    amount: 50000,
  };
  const pendingExpense = repo.recordExpense(expense);
  expense.amount = 1;
  expect((await pendingExpense).transactions.at(-1)?.amount).toBe(50000);
  const retry = {
    ...expense,
    operationId: 'retry',
    expectedRevision: 2,
    amount: 1000,
  };
  fail = true;
  await expect(repo.recordExpense(retry)).rejects.toMatchObject({
    code: 'storage-unavailable',
  });
  fail = false;
  expect((await repo.recordExpense(retry)).revision).toBe(3);
  const remaining = getSummary(await repo.loadState()).unallocated;
  const final = await repo.allocateBudget({
    operationId: 'exact',
    expectedRevision: 3,
    purposeId: 'purpose-food',
    amount: remaining,
  });
  expect(getSummary(final).unallocated).toBe(0);
}
it(
  'captures both queued command payloads and retries failed writes without losing exact allocation boundaries',
  verifyCapturedInput,
);

/** Build an original six-November ledger including user changes. @returns Legacy serialized shape. */
function createLegacyState() {
  const state = createDemoFixture();
  state.sources[0]!.openingBalance = 450000;
  state.sources[1]!.openingBalance = 5750000;
  state.sources[2]!.openingBalance = 850000;
  state.allocations[0]!.amount = 1000000;
  state.allocations[1]!.amount = 2000000;
  state.allocations[2]!.amount = 1200000;
  state.transactions = [
    {
      id: 'fixture-home',
      amount: 300000,
      type: 'expense',
      sourceId: 'source-bank',
      purposeId: 'purpose-home',
      occurredAt: '2026-11-02T09:00:00+07:00',
      note: 'Vật dụng gia đình',
      sequence: 1,
    },
    {
      id: 'fixture-market',
      amount: 350000,
      type: 'expense',
      sourceId: 'source-bank',
      purposeId: 'purpose-food',
      occurredAt: '2026-11-03T09:00:00+07:00',
      note: 'Đi chợ',
      sequence: 2,
    },
    {
      id: 'fixture-book',
      amount: 100000,
      type: 'expense',
      sourceId: 'source-bank',
      purposeId: 'purpose-transport',
      occurredAt: '2026-11-04T09:00:00+07:00',
      note: 'Mua sách',
      sequence: 3,
    },
    {
      id: 'fixture-refund',
      amount: 100000,
      type: 'income',
      sourceId: 'source-cash',
      purposeId: 'purpose-income',
      occurredAt: '2026-11-04T12:00:00+07:00',
      note: 'Hoàn tiền',
      sequence: 4,
    },
    {
      id: 'fixture-coffee',
      amount: 50000,
      type: 'expense',
      sourceId: 'source-cash',
      purposeId: 'purpose-food',
      occurredAt: '2026-11-05T09:00:00+07:00',
      note: 'Cà phê',
      sequence: 5,
    },
    {
      id: 'expense-legacy',
      operationId: 'legacy-expense',
      amount: 1000,
      type: 'expense',
      sourceId: 'source-bank',
      purposeId: 'purpose-food',
      occurredAt: '2026-11-06T18:00:00+07:00',
      note: 'Đã lưu',
      sequence: 6,
    },
  ];
  state.allocations.push({
    id: 'allocation-legacy',
    operationId: 'legacy-allocation',
    purposeId: 'purpose-food',
    amount: 200000,
    kind: 'supplement',
    periodId: '2026-11',
    createdAt: '2026-11-06T18:00:00+07:00',
  });
  state.revision = 2;
  state.lastSourceId = 'source-bank';
  state.sources[0]!.name = 'Tiền mặt của tôi';
  return {
    ...state,
    fixtureId: 'pumo-november-2026' as const,
    demoNow: '2026-11-06T18:00:00+07:00',
  };
}
/** Verify unchanged loading preserves all records, revisions and retry semantics. @returns Completion. */
async function verifyLegacyMigration() {
  const legacy = createLegacyState();
  let raw = JSON.stringify(legacy);
  let writes = 0;
  const repo = new LocalPrototypeRepository({ getItem, setItem, removeItem });
  /** Read old snapshot. @param key Requested storage key. @returns Stored text. */
  function getItem(key: string) {
    expect(key).toBe(STATE_KEY);
    return raw;
  }
  /** Atomically replace only the financial snapshot. @param key Storage key. @param value Serialized state. @returns Nothing. */
  function setItem(key: string, value: string) {
    expect(key).toBe(STATE_KEY);
    raw = value;
    writes += 1;
  }
  /** Prevent destructive migration. @returns Never succeeds. */
  function removeItem() {
    throw new Error('migration must not remove storage');
  }
  const migrated = await repo.loadState();
  expect(migrated).toEqual(legacy);
  expect(raw).toBe(JSON.stringify(legacy));
  expect(JSON.parse(raw)).toEqual(migrated);
  expect(writes).toBe(0);
  await repo.loadState();
  expect(writes).toBe(0);
  const expense = {
    operationId: 'legacy-expense',
    expectedRevision: 0,
    amount: 1000,
    sourceId: 'source-bank',
    purposeId: 'purpose-food',
    date: '2026-11-06',
    note: 'Đã lưu',
  };
  expect((await repo.recordExpense(expense)).revision).toBe(2);
  expect(
    (
      await repo.allocateBudget({
        operationId: 'legacy-allocation',
        expectedRevision: 0,
        purposeId: 'purpose-food',
        amount: 200000,
      })
    ).revision,
  ).toBe(2);
  expect(writes).toBe(0);
  await expect(
    repo.recordExpense({ ...expense, amount: 2 }),
  ).rejects.toMatchObject({ code: 'operation-conflict' });
  await expect(
    repo.recordExpense({ ...expense, operationId: 'stale' }),
  ).rejects.toMatchObject({ code: 'stale-state' });
  const saved = await repo.recordExpense({
    ...expense,
    operationId: 'month-end',
    expectedRevision: 2,
    date: '2026-11-11',
  });
  expect(saved.revision).toBe(3);
  expect(saved.transactions).toHaveLength(7);
  expect(saved.transactions.slice(0, 6)).toEqual(legacy.transactions);
}
it(
  'loads legacy bytes without writing and advances the clock only with a successful command',
  verifyLegacyMigration,
);
/** Verify invalid legacy records are rejected while loading never writes. @returns Completion. */
async function verifyLegacyMigrationFailures() {
  const original = JSON.stringify(createLegacyState());
  let raw = original;
  let blocked = true;
  let writes = 0;
  const repo = new LocalPrototypeRepository({ getItem, setItem, removeItem });
  /** Read persisted data. @returns Snapshot bytes. */
  function getItem() {
    return raw;
  }
  /** Persist migration with quota-failure injection. @param _key Storage key. @param value Candidate bytes. @returns Nothing. */
  function setItem(_key: string, value: string) {
    writes += 1;
    if (blocked) throw new Error('quota');
    raw = value;
  }
  /** Reject data deletion. @returns Never succeeds. */
  function removeItem() {
    throw new Error('must preserve legacy data');
  }
  expect(await repo.loadState()).toEqual(createLegacyState());
  expect(raw).toBe(original);
  expect(writes).toBe(0);
  blocked = false;
  expect((await repo.loadState()).revision).toBe(2);
  expect(writes).toBe(0);
  for (const defect of [
    'future',
    'allocation-future',
    'reference',
    'clock',
    'operation',
  ]) {
    const invalid = createLegacyState();
    if (defect === 'future')
      invalid.transactions[0]!.occurredAt = '2026-11-07T09:00:00+07:00';
    if (defect === 'allocation-future')
      invalid.allocations.at(-1)!.createdAt = '2026-11-07T09:00:00+07:00';
    if (defect === 'reference') invalid.transactions[0]!.sourceId = 'missing';
    if (defect === 'clock') invalid.demoNow = '2026-11-07T18:00:00+07:00';
    if (defect === 'operation')
      invalid.allocations.at(-1)!.operationId = 'legacy-expense';
    raw = JSON.stringify(invalid);
    const before = raw;
    await expect(repo.loadState()).rejects.toMatchObject({
      code: 'invalid-state',
    });
    expect(raw).toBe(before);
    expect(writes).toBe(0);
  }
}
it(
  'validates historical clocks without writing or discarding legacy bytes',
  verifyLegacyMigrationFailures,
);

/** Verify legacy command rejection and failed saves preserve bytes before a successful atomic retry. @returns Completion. */
async function verifyLegacyCommandAtomicity() {
  let raw = JSON.stringify(createLegacyState());
  const original = raw;
  let writes = 0;
  let blocked = true;
  const repo = new LocalPrototypeRepository({ getItem, setItem, removeItem });
  /** Read legacy key. @returns Original or persisted state. */
  function getItem() {
    return raw;
  }
  /** Save the complete migration and mutation together. @param _key Storage key. @param value Candidate serialized state. @returns Nothing. */
  function setItem(_key: string, value: string) {
    writes += 1;
    if (blocked) throw new Error('quota');
    raw = value;
  }
  /** Reject removal. @returns Never succeeds. */
  function removeItem() {
    throw new Error('must not delete');
  }
  const command = {
    operationId: 'atomic-expense',
    expectedRevision: 2,
    amount: 1000,
    sourceId: 'source-bank',
    purposeId: 'purpose-food',
    date: '2026-11-11',
    note: '',
  };
  await expect(
    repo.recordExpense({ ...command, expectedRevision: 0 }),
  ).rejects.toMatchObject({ code: 'stale-state' });
  expect(raw).toBe(original);
  expect(writes).toBe(0);
  await expect(repo.recordExpense(command)).rejects.toMatchObject({
    code: 'storage-unavailable',
  });
  expect(raw).toBe(original);
  expect(writes).toBe(1);
  blocked = false;
  expect((await repo.recordExpense(command)).revision).toBe(3);
  expect(JSON.parse(raw).demoNow).toBe('2026-11-11T18:00:00+07:00');
  expect(JSON.parse(raw).transactions).toHaveLength(7);
  expect(writes).toBe(2);
  raw = original;
  const duplicate = await repo.allocateBudget({
    operationId: 'legacy-allocation',
    expectedRevision: 0,
    purposeId: 'purpose-food',
    amount: 200000,
  });
  expect(duplicate.revision).toBe(2);
  expect(JSON.parse(raw)).toEqual(duplicate);
  expect(writes).toBe(2);
}
it(
  'advances the legacy clock with direct commands atomically and rejects stale writes before touching storage',
  verifyLegacyCommandAtomicity,
);

/** Verify later legacy records survive reads and current-day commands until explicit reset. @returns Completion. */
async function verifyMonthEndPreservation() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
  try {
    const legacy = createLegacyState();
    legacy.demoNow = '2026-11-30T18:00:00+07:00';
    legacy.transactions.at(-1)!.occurredAt = '2026-11-25T18:00:00+07:00';
    legacy.allocations.at(-1)!.createdAt = '2026-11-26T18:00:00+07:00';
    const original = JSON.stringify(legacy, null, 2);
    let raw = original;
    let writes = 0;
    const repo = new LocalPrototypeRepository({ getItem, setItem, removeItem });
    /** Read historical bytes. @returns Snapshot. */
    function getItem() {
      return raw;
    }
    /** Write a complete successful command. @param key Storage key. @param value Serialized state. @returns Nothing. */
    function setItem(key: string, value: string) {
      expect(key).toBe(STATE_KEY);
      raw = value;
      writes += 1;
    }
    /** Reject storage clearing. @returns Never succeeds. */
    function removeItem() {
      throw new Error('must not remove');
    }
    expect(await repo.loadState()).toEqual(legacy);
    expect(raw).toBe(original);
    expect(writes).toBe(0);
    expect(
      await repo.recordExpense({
        operationId: 'legacy-expense',
        expectedRevision: 0,
        amount: 1000,
        sourceId: 'source-bank',
        purposeId: 'purpose-food',
        date: '2026-11-25',
        note: 'Đã lưu',
      }),
    ).toEqual(legacy);
    expect(raw).toBe(original);
    expect(writes).toBe(0);
    const input = {
      operationId: 'current-expense',
      expectedRevision: 2,
      amount: 1000,
      sourceId: 'source-bank',
      purposeId: 'purpose-food',
      date: '2026-11-12',
      note: '',
    };
    await expect(repo.recordExpense(input)).rejects.toMatchObject({
      code: 'validation',
    });
    expect(raw).toBe(original);
    const saved = await repo.recordExpense({ ...input, date: '2026-11-11' });
    expect(saved.demoNow).toBe('2026-11-30T18:00:00+07:00');
    expect(saved.fixtureId).toBe('pumo-november-2026');
    expect(saved.transactions.slice(0, 6)).toEqual(legacy.transactions);
    expect(saved.allocations).toEqual(legacy.allocations);
    const allocated = await repo.allocateBudget({
      operationId: 'current-allocation',
      expectedRevision: 3,
      amount: 1,
      purposeId: 'purpose-food',
    });
    expect(allocated.allocations.at(-1)?.createdAt).toBe(
      '2026-11-11T18:00:00+07:00',
    );
    expect(allocated.allocations.slice(0, -1)).toEqual(legacy.allocations);
    const fresh = await repo.resetDemo();
    expect(fresh.fixtureId).toBe('pumo-november-2026-daily');
    expect(fresh.revision).toBe(0);
    expect(fresh.transactions).toHaveLength(24);
    expect(writes).toBe(3);
  } finally {
    vi.useRealTimers();
  }
}
it(
  'preserves month-end legacy history without load writes and limits new operations to the scenario day',
  verifyMonthEndPreservation,
);
