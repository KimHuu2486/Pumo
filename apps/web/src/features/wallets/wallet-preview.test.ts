/** Purpose: Verify O(1) wallet and transaction impact previews match applyFinance deltas and validation rules. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoFixture } from '../../app/data/demo-fixture';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSourceBalance,
  getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import type { LedgerState } from '../../app/models/index';
import { createLedger } from '../../app/models/prototype-ledger';
import { previewWalletCommand } from './wallet-preview';

/** Asserts that `previewWalletCommand` matches `applyFinance` summary and per-entity deltas exactly.
 * @param ledger Committed ledger state.
 * @param command Wallet or transaction command.
 * @returns Computed preview payload.
 */
function expectExactWalletPreviewParity(
  ledger: LedgerState,
  command: FinanceCommand,
) {
  const after = applyFinance(ledger, command);
  const expectedSummary = getLedgerSummary(after);
  const result = previewWalletCommand(ledger, command, undefined, false);

  expect(result.error).toBe('');
  expect(result.preview).not.toBeNull();
  expect(result.preview?.summary).toEqual(expectedSummary);

  const expectedSourceDeltas = ledger.sources
    .map(
      /** Computes before/after source balance pair. @param s Source wallet. @returns Delta or null. */ (
        s,
      ) => {
        const beforeBal = getLedgerSourceBalance(ledger, s.id);
        const afterBal = getLedgerSourceBalance(after, s.id);
        return beforeBal !== afterBal
          ? { id: s.id, name: s.name, before: beforeBal, after: afterBal }
          : null;
      },
    )
    .filter(Boolean);
  expect(result.preview?.sourceDeltas).toEqual(expectedSourceDeltas);

  const expectedPurposeDeltas = ledger.purposes
    .filter(
      /** Keeps expense purposes. @param p Purpose wallet. @returns Keep flag. */ (
        p,
      ) => p.kind === 'expense',
    )
    .map(
      /** Computes before/after budget remaining pair. @param p Purpose wallet. @returns Delta or null. */ (
        p,
      ) => {
        const beforeRem = getLedgerBudget(ledger, p.id).remaining;
        const afterRem = getLedgerBudget(after, p.id).remaining;
        return beforeRem !== afterRem
          ? { id: p.id, name: p.name, before: beforeRem, after: afterRem }
          : null;
      },
    )
    .filter(Boolean);
  expect(result.preview?.purposeDeltas).toEqual(expectedPurposeDeltas);

  const expectedGoalDeltas = ledger.goals
    .map(
      /** Computes before/after goal held pair. @param g Savings goal. @returns Delta or null. */ (
        g,
      ) => {
        const afterGoal = after.goals.find(
          /** Matches goal ID. @param ng Updated goal. @returns Match flag. */ (
            ng,
          ) => ng.id === g.id,
        );
        return afterGoal && afterGoal.held !== g.held
          ? { id: g.id, name: g.name, before: g.held, after: afterGoal.held }
          : null;
      },
    )
    .filter(Boolean);
  expect(result.preview?.goalDeltas).toEqual(expectedGoalDeltas);

  return result.preview!;
}

describe('wallet-preview O(1) impact calculations', /** Verifies parity between wallet-preview and applyFinance. @returns No value. */ () => {
  beforeEach(
    /** Pins business clock to fixture date. @returns No value. */ () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
    },
  );

  afterEach(
    /** Restores real timers. @returns No value. */ () => {
      vi.useRealTimers();
    },
  );

  it('matches applyFinance across wallet creation, pause, customize, archive with rebalance and restore', /** Verifies wallet lifecycle preview parity. @returns No value. */ () => {
    let ledger = createLedger(createDemoFixture());
    const source = ledger.sources[0]!;
    const expensePurpose = ledger.purposes.find(
      /** Finds an expense purpose with remaining budget. @param p Purpose wallet. @returns Match flag. */ (
        p,
      ) => p.kind === 'expense' && getLedgerBudget(ledger, p.id).remaining > 0,
    )!;

    expectExactWalletPreviewParity(ledger, {
      type: 'createSource',
      id: 'src-new',
      name: 'Ví tiết kiệm',
      openingBalance: 250_000,
      sourceType: 'cash',
    });

    expectExactWalletPreviewParity(ledger, {
      type: 'createPurpose',
      id: 'pur-new',
      name: 'Học tập',
      kind: 'expense',
    });

    expectExactWalletPreviewParity(ledger, {
      type: 'customizeWallet',
      walletId: source.id,
      color: '#123456',
      icon: 'bank',
    });

    // Pausing an expense purpose with remaining budget reclaims it.
    const pausePreview = expectExactWalletPreviewParity(ledger, {
      type: 'updatePurpose',
      purposeId: expensePurpose.id,
      active: false,
    });
    expect(pausePreview.purposeDeltas).toHaveLength(1);

    // Archiving a source with balance removes assets and rebuilds reservations.
    const archiveCmd: FinanceCommand = {
      type: 'archiveWallet',
      walletId: source.id,
    };
    expectExactWalletPreviewParity(ledger, archiveCmd);
    ledger = applyFinance(ledger, archiveCmd);

    // Restoring archived source adds balance back to assets.
    expectExactWalletPreviewParity(ledger, {
      type: 'restoreWallet',
      walletId: source.id,
      name: 'Tiền mặt khôi phục',
    });
  });

  it('matches applyFinance across manual income/expense, goal spend, internal transfers, edits and deletions', /** Verifies transaction mutation preview parity. @returns No value. */ () => {
    let ledger = createPhase2Ledger();
    const [sourceA, sourceB] = ledger.sources;
    const expensePurpose = ledger.purposes.find(
      /** Finds active expense purpose. @param p Purpose wallet. @returns Match flag. */ (
        p,
      ) => p.kind === 'expense' && p.active,
    )!;

    // Create and fund a savings goal so goal-spend deltas are exercised.
    ledger = applyFinance(ledger, {
      type: 'createGoal',
      id: 'goal-laptop',
      name: 'Mua laptop',
      target: 500_000,
    });
    ledger = applyFinance(ledger, {
      type: 'fundGoal',
      goalId: 'goal-laptop',
      amount: 200_000,
    });

    expectExactWalletPreviewParity(ledger, {
      type: 'recordIncome',
      sourceId: sourceA!.id,
      amount: 150_000,
      date: '2026-11-11',
      time: '09:00',
      note: 'Thưởng dự án',
    });

    const expCmd: FinanceCommand = {
      type: 'recordExpense',
      sourceId: sourceA!.id,
      purposeId: expensePurpose.id,
      amount: 75_000,
      date: '2026-11-11',
      time: '12:00',
      note: 'Ăn trưa',
    };
    expectExactWalletPreviewParity(ledger, expCmd);
    ledger = applyFinance(ledger, expCmd);
    const createdExpense = ledger.transactions.at(-1)!;

    expectExactWalletPreviewParity(ledger, {
      type: 'recordExpense',
      sourceId: sourceA!.id,
      goalId: 'goal-laptop',
      amount: 120_000,
      date: '2026-11-11',
      time: '13:00',
      note: 'Mua phụ kiện laptop',
    });

    expectExactWalletPreviewParity(ledger, {
      type: 'updateTransaction',
      transactionId: createdExpense.id,
      amount: 95_000,
      sourceId: sourceB!.id,
      note: 'Ăn trưa cập nhật',
    });

    expectExactWalletPreviewParity(ledger, {
      type: 'deleteTransaction',
      transactionId: createdExpense.id,
    });

    const transferCmd: FinanceCommand = {
      type: 'transferSources',
      fromSourceId: sourceA!.id,
      toSourceId: sourceB!.id,
      amount: 100_000,
      date: '2026-11-11',
      time: '14:00',
      note: 'Chuyển nội bộ',
    };
    expectExactWalletPreviewParity(ledger, transferCmd);
    ledger = applyFinance(ledger, transferCmd);
    const transferLeg = ledger.transactions.at(-1)!;

    expectExactWalletPreviewParity(ledger, {
      type: 'updateTransaction',
      transactionId: transferLeg.id,
      amount: 130_000,
    });
    expectExactWalletPreviewParity(ledger, {
      type: 'deleteTransaction',
      transactionId: transferLeg.id,
    });
  });

  it('matches applyFinance across linked bank sync, classification, manual pairing and unlink', /** Verifies linked bank workflow preview parity. @returns No value. */ () => {
    let ledger = createPhase2Ledger();
    const manualSource = ledger.sources[0]!;
    const expensePurpose = ledger.purposes.find(
      /** Finds active expense purpose. @param p Purpose wallet. @returns Match flag. */ (
        p,
      ) => p.kind === 'expense' && p.active,
    )!;

    const linkCmd: FinanceCommand = {
      type: 'linkSource',
      id: 'src-bank-a',
      name: 'Ngân hàng A',
      linkedAccountId: 'bank-a',
      balance: 500_000,
      sourceType: 'bank',
    };
    expectExactWalletPreviewParity(ledger, linkCmd);
    ledger = applyFinance(ledger, linkCmd);

    const syncCmd: FinanceCommand = {
      type: 'receiveSyncBatch',
      sourceId: 'src-bank-a',
      batchId: 'batch-1',
      version: 1,
      balance: 380_000,
      transactions: [
        {
          externalId: 'ext-1',
          type: 'expense',
          amount: 120_000,
          occurredAt: '2026-11-11T18:00:00+07:00',
          note: 'Rút ATM',
        },
      ],
    };
    expectExactWalletPreviewParity(ledger, syncCmd);
    ledger = applyFinance(ledger, syncCmd);
    const pendingTx = ledger.transactions.at(-1)!;

    expectExactWalletPreviewParity(ledger, {
      type: 'classifyTransaction',
      transactionId: pendingTx.id,
      purposeId: expensePurpose.id,
    });

    expectExactWalletPreviewParity(ledger, {
      type: 'pairLinkedManual',
      transactionId: pendingTx.id,
      manualSourceId: manualSource.id,
    });

    expectExactWalletPreviewParity(ledger, {
      type: 'unlinkSource',
      walletId: 'src-bank-a',
      accountId: 'bank-a',
      balance: 380_000,
    });
  });

  it('rejects invalid commands with localized Vietnamese errors', /** Verifies validation failure reporting. @returns No value. */ () => {
    const ledger = createPhase2Ledger();
    const sourceA = ledger.sources[0]!;

    const sameSource = previewWalletCommand(
      ledger,
      {
        type: 'transferSources',
        fromSourceId: sourceA.id,
        toSourceId: sourceA.id,
        amount: 10_000,
        date: '2026-11-11',
        time: '12:00',
        note: '',
      },
      undefined,
      false,
    );
    expect(sameSource.preview).toBeNull();
    expect(sameSource.error).toBe('Chọn hai ví nguồn khác nhau');

    const emptyName = previewWalletCommand(
      ledger,
      {
        type: 'createSource',
        id: 'src-empty',
        name: '   ',
        openingBalance: 0,
      },
      undefined,
      false,
    );
    expect(emptyName.preview).toBeNull();
    expect(emptyName.error).toBe('Tên phải có 1–80 ký tự');
  });
});
