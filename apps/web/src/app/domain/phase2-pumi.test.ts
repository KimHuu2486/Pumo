/** Purpose: Verify exact local Pumi samples and content-based receipt matching. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLedger } from '../models/prototype-ledger';
import { createDemoFixture } from '../data/demo-fixture';
import { prepareTextDraft, prepareReceiptDraft } from './phase2-pumi';

beforeEach(
  /** Pin the test clock to 2026-11-11 18:00 +07:00 for deterministic Pumi sample assertions. @returns No value. */ () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
  },
);

afterEach(
  /** Restore real timers after each Pumi test case. @returns No value. */ () => {
    vi.useRealTimers();
  },
);
/** Register Pumi contracts. @returns No value. */
describe('Pumi preparation', /** Pumi preparation. @returns Callback outcome or nothing. */ () => {
  /** Never invent a transaction for unsupported text. @returns No value. */
  it('normalizes exact samples and asks for clarification outside the catalog', /** normalizes exact samples and asks for clarification outside the catalog. @returns Callback outcome or nothing. */ () => {
    const ledger = createLedger(createDemoFixture());
    expect(
      prepareTextDraft(ledger, '  HÔM NAY CHI 50.000 TIỀN MẶT ĂN TRƯA  '),
    ).toMatchObject({
      kind: 'draft',
      draft: { amount: 50000, date: '2026-11-11', type: 'recordExpense' },
    });
    expect(prepareTextDraft(ledger, 'mua một cái gì đó')).toMatchObject({
      kind: 'clarify',
    });
    expect(ledger.transactions).toHaveLength(24);
  });
  /** A filename is not sufficient to recognize a receipt. @returns No value. */
  it('rejects unknown content and creates an editable sample draft for a known hash', /** rejects unknown content and creates an editable sample draft for a known hash. @returns Callback outcome or nothing. */ () => {
    const ledger = createLedger(createDemoFixture());
    expect(prepareReceiptDraft(ledger, 'meal-sample.png')).toMatchObject({
      kind: 'clarify',
    });
    expect(prepareReceiptDraft(ledger, 'meal')).toMatchObject({
      kind: 'draft',
      draft: { amount: 50000 },
    });
  });
});

import { applyFinance } from './phase2-finance';
import { queryPumi, comparePumi } from './phase2-pumi';
/** Register current-state query checks. @returns No value. */
describe('Pumi current finance', /** Pumi current finance. @returns Callback outcome or nothing. */ () => {
  /** Results follow committed finance rather than a fixed sample answer. @returns No value. */
  it('requeries balances after an actual expense and keeps unknown wallet names ambiguous', /** requeries balances after an actual expense and keeps unknown wallet names ambiguous. @returns Callback outcome or nothing. */ () => {
    const ledger = createLedger(createDemoFixture());
    const initial = queryPumi(ledger, 'Ví Tiền mặt còn bao nhiêu?');
    const source = ledger.sources.find(
      /** Find exact cash source. @param item Source. @returns Match flag. */ (
        item,
      ) => item.name === 'Tiền mặt',
    )!;
    const after = applyFinance(ledger, {
      type: 'recordExpense',
      amount: 50000,
      sourceId: source.id,
      purposeId: 'purpose-food',
      date: '2026-11-11',
      note: '',
    });
    expect(queryPumi(after, 'Ví Tiền mặt còn bao nhiêu?')).not.toEqual(initial);
    expect(
      queryPumi(
        {
          ...ledger,
          sources: [...ledger.sources, { ...source, id: 'cash-duplicate' }],
        },
        'Ví Tiền mặt còn bao nhiêu?',
      ).kind,
    ).toBe('clarify');
  });
  /** A true zero base has a money difference without dividing by zero. @returns No value. */
  it('compares zero-spend periods without a percentage', /** compares zero-spend periods without a percentage. @returns Callback outcome or nothing. */ () => {
    const ledger = createLedger(createDemoFixture());
    expect(
      comparePumi(
        ledger,
        { from: '2026-10-01', to: '2026-10-02' },
        { from: '2026-11-01', to: '2026-11-11' },
      ),
    ).toContain('Kỳ gốc bằng 0');
    expect(
      /** Execute the attempted domain operation for the surrounding assertion.. @returns Callback outcome or nothing. */ () =>
        comparePumi(
          ledger,
          { from: '2026-11-12', to: '2026-11-13' },
          { from: '2026-11-01', to: '2026-11-11' },
        ),
    ).toThrow();
  });
});

/** Explain group contributions from the same two filtered report ranges. @returns Verified category deltas without new money records. */
function comparisonContributions(): void {
  const ledger = createLedger(createDemoFixture());
  const answer = comparePumi(
    ledger,
    { from: '2026-11-01', to: '2026-11-05' },
    { from: '2026-11-06', to: '2026-11-11' },
  );
  expect(answer).toContain('Ăn uống');
  expect(answer).toContain('Đóng góp');
  expect(ledger.transactions).toHaveLength(24);
}
it(
  'explains actual category contributions in a period comparison',
  comparisonContributions,
);
