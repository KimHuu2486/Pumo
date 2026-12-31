/** Purpose: Verify pure impact preview calculations for balance, budget, goal diffs and command explanations. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '../../app/domain/money';
import { businessNow } from '../../app/data/api-client';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { applyFinance } from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSourceBalance,
  getLedgerSummary,
  getWalletRestoreDaysRemaining,
} from '../../app/domain/phase2-selectors';
import { computeImpactPreview } from './wallet-preview';

const mockApi = vi.hoisted(
  /** Initializes controllable apiMode flag for ImpactPreview tests. @returns Mutable test config. */ () => ({
    apiMode: false,
  }),
);

vi.mock(
  '../../app/data/api-client',
  /** Allows enabling apiMode for capped-ledger ImpactPreview assertions. @returns Mock api-client module. */ async () => ({
    ...(await vi.importActual<typeof import('../../app/data/api-client')>(
      '../../app/data/api-client',
    )),
    get apiMode(): boolean {
      return mockApi.apiMode;
    },
  }),
);

describe(
  'computeImpactPreview',
  /** Groups unit tests for pure ImpactPreview calculations. @returns No value. */ () => {
    beforeEach(
      /** Pins the business clock to the preview fixture date. @returns No value. */ () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-11T18:00:00+07:00'));
      },
    );
    afterEach(
      /** Restores the real clock and Sandbox mode. @returns No value. */ () => {
        vi.useRealTimers();
        mockApi.apiMode = false;
      },
    );
    it(
      'previews a new-day API transaction after Vietnam midnight without reloading',
      /** Checks the command and its asset delta against the live clock. @returns No value. */ () => {
        mockApi.apiMode = true;
        vi.setSystemTime(new Date('2026-11-11T16:59:59Z'));
        const before = { ...createPhase2Ledger(), demoNow: businessNow() };
        vi.advanceTimersByTime(2_000);
        const command = {
          type: 'recordIncome' as const,
          sourceId: 'source-cash',
          amount: 100_000,
          date: '2026-11-12',
          note: 'Income',
        };
        const after = applyFinance(before, command);
        const preview = computeImpactPreview({
          before,
          after,
          command,
          isApiMode: true,
        });
        expect(preview.next.assets).toBe(preview.original.assets + 100_000);
        expect(after.manualUsage['2026-11-12']).toBe(1);
      },
    );

    it(
      'counts an API wallet as soon as its exclusion expires',
      /** Checks both wallet deadlines against the live clock on an unchanged snapshot. @returns No value. */ () => {
        mockApi.apiMode = true;
        vi.setSystemTime(new Date('2026-11-11T16:59:59Z'));
        const ledger = { ...createPhase2Ledger(), demoNow: businessNow() };
        const wallet = ledger.sources[0]!;
        const expiresAt = '2026-11-12T00:00:00+07:00';
        wallet.excludeBalanceUntil = expiresAt;
        const balance = getLedgerSourceBalance(ledger, wallet.id);
        const archived = { status: 'archived' as const, expiresAt };
        const excluded = getLedgerSummary(ledger).assets;
        expect(balance).toBeGreaterThan(0);
        expect(getWalletRestoreDaysRemaining(ledger, archived)).toBe(1);

        vi.advanceTimersByTime(2_000);
        expect(getLedgerSummary(ledger).assets).toBe(excluded + balance);
        expect(getWalletRestoreDaysRemaining(ledger, archived)).toBe(0);
      },
    );

    it(
      'computes source balance, budget remaining and summary deltas for an expense',
      /** Verifies sourceDiffs, budgetDiffs and summary totals match before/after ledgers. @returns No value. */ () => {
        const before = createPhase2Ledger();
        const command = {
          type: 'recordExpense' as const,
          operationId: 'preview-exp-1',
          sourceId: 'source-cash',
          purposeId: 'purpose-food',
          amount: 100_000,
          date: '2026-11-11',
          note: 'Bữa tối',
        };
        const after = applyFinance(before, command);
        const preview = computeImpactPreview({
          before,
          after,
          command,
          isApiMode: false,
        });

        expect(preview.next.assets).toBe(preview.original.assets - 100_000);
        expect(preview.sourceDiffs).toHaveLength(1);
        expect(preview.sourceDiffs[0]).toMatchObject({
          id: 'source-cash',
          changed: preview.sourceDiffs[0]!.current - 100_000,
        });
        expect(preview.budgetDiffs).toHaveLength(1);
        expect(preview.budgetDiffs[0]).toMatchObject({
          id: 'purpose-food',
          changed: preview.budgetDiffs[0]!.current - 100_000,
        });
        expect(preview.goalDiffs).toHaveLength(0);
        expect(preview.pausedRemaining).toBe(0);
      },
    );

    it(
      'computes goal held delta when recording a goal-funded expense',
      /** Verifies goalDiffs captures before/after held balance on goal spending. @returns No value. */ () => {
        const before = createPhase2Ledger();
        const command = {
          type: 'recordExpense' as const,
          operationId: 'preview-goal-exp-1',
          sourceId: 'source-cash',
          goalId: 'goal-reserve',
          amount: 100_000,
          date: '2026-11-11',
          note: 'Chi từ quỹ dự phòng',
        };
        const after = applyFinance(before, command);
        const preview = computeImpactPreview({
          before,
          after,
          command,
          isApiMode: false,
        });

        expect(preview.goalDiffs).toHaveLength(1);
        expect(preview.goalDiffs[0]).toMatchObject({
          id: 'goal-reserve',
          current: 500_000,
          changed: 400_000,
        });
      },
    );

    it(
      'computes pausedRemaining warning and explanation when pausing an expense purpose with remaining budget',
      /** Verifies pausedPurposeName, pausedRemaining and pause explanation text. @returns No value. */ () => {
        const before = createPhase2Ledger();
        const command = {
          type: 'updatePurpose' as const,
          purposeId: 'purpose-food',
          active: false,
        };
        const preview = computeImpactPreview({
          before,
          command,
          isApiMode: true,
        });

        expect(preview.pausedPurposeName).toBe('Ăn uống');
        expect(preview.pausedRemaining).toBeGreaterThan(0);
        expect(preview.explanation).toContain('ẩn khỏi danh sách ghi chi mới');
      },
    );

    it(
      'produces mode-accurate explanations for bank link, sync, unlink, transfer and lifecycle commands',
      /** Verifies explanation branches across Sandbox and API modes. @returns No value. */ () => {
        const before = createPhase2Ledger();

        const sandboxLink = computeImpactPreview({
          before,
          command: {
            type: 'linkSource',
            id: 'linked-1',
            name: 'Ngân hàng A',
            linkedAccountId: 'bank-a',
            balance: 500_000,
            sourceType: 'bank',
          },
          isApiMode: false,
        });
        expect(sandboxLink.explanation).toContain('Mô phỏng cục bộ');

        const sepayLink = computeImpactPreview({
          before,
          command: {
            type: 'linkSource',
            id: 'linked-sepay',
            name: 'OCB',
            linkedAccountId: 'sepay-1',
            balance: 200_000,
            initialBalance: 200_000,
            sourceType: 'bank',
            provider: 'sepay',
          },
          isApiMode: true,
        });
        expect(sepayLink.explanation).toContain(
          'Liên kết SePay với số dư khởi tạo',
        );

        const classify = computeImpactPreview({
          before,
          command: {
            type: 'classifyTransaction',
            transactionId: 'tx-1',
            purposeId: 'purpose-food',
          },
          isApiMode: true,
        });
        expect(classify.explanation).toContain(
          'Giữ nguyên số dư nguồn đồng bộ',
        );

        const archive = computeImpactPreview({
          before,
          command: {
            type: 'archiveWallet',
            walletId: 'source-cash',
          },
          isApiMode: false,
        });
        expect(archive.explanation).toContain('lưu trữ 30 ngày');
      },
    );

    it(
      'preserves budget ±delta in API mode when hitEntryCap is true via truncatedSpentVnd',
      /** Verifies ImpactPreview reflects recordExpense (-delta) and deleteTransaction (+delta) on top of truncatedSpentVnd. @returns No value. */ () => {
        mockApi.apiMode = true;
        const base = createPhase2Ledger();
        const initialLoadedSpent = getLedgerBudget(base, 'purpose-food').spent;
        const truncatedSpentVnd = 500_000;
        const allocations = [
          ...base.allocations,
          {
            id: 'alloc-extra-food',
            purposeId: 'purpose-food',
            amount: 1_000_000,
            kind: 'supplement' as const,
            periodId: base.period.id,
            createdAt: '2026-11-11T08:00:00+07:00',
          },
        ];
        const limit = getLedgerBudget(base, 'purpose-food').limit + 1_000_000;
        const before = {
          ...base,
          allocations,
          hitEntryCap: true,
          oldestLoadedDate: '2026-11-10',
          periodBundles: [
            {
              periodId: base.period.id,
              lines: [
                {
                  purposeId: 'purpose-food',
                  allocatedVnd: limit,
                  spentVnd: initialLoadedSpent + truncatedSpentVnd,
                  remainingVnd: Math.max(
                    limit - (initialLoadedSpent + truncatedSpentVnd),
                    0,
                  ),
                  truncatedSpentVnd,
                },
              ],
            },
          ],
        };

        const beforeBudget = getLedgerBudget(before, 'purpose-food');
        expect(beforeBudget.spent).toBe(initialLoadedSpent + truncatedSpentVnd);

        const recordCommand = {
          type: 'recordExpense' as const,
          operationId: 'preview-capped-exp-1',
          sourceId: 'source-cash',
          purposeId: 'purpose-food',
          amount: 100_000,
          date: '2026-11-11',
          note: 'Chi mới khi đã chạm ngưỡng 5.000 giao dịch',
        };
        const afterRecord = applyFinance(before, recordCommand);
        const recordPreview = computeImpactPreview({
          before,
          after: afterRecord,
          command: recordCommand,
          isApiMode: true,
        });
        expect(recordPreview.budgetDiffs).toEqual([
          {
            id: 'purpose-food',
            name: 'Ăn uống',
            current: beforeBudget.remaining,
            changed: beforeBudget.remaining - 100_000,
          },
        ]);

        const existingFoodTx = before.transactions.find(
          /** Picks an existing loaded food expense to preview deletion. @param tx Transaction. @returns Match flag. */ (
            tx,
          ) =>
            !tx.internal &&
            tx.type === 'expense' &&
            tx.purposeId === 'purpose-food',
        );
        expect(existingFoodTx).toBeDefined();
        const deleteCommand = {
          type: 'deleteTransaction' as const,
          transactionId: existingFoodTx!.id,
        };
        const afterDelete = applyFinance(before, deleteCommand);
        const deletePreview = computeImpactPreview({
          before,
          after: afterDelete,
          command: deleteCommand,
          isApiMode: true,
        });
        expect(deletePreview.budgetDiffs).toEqual([
          {
            id: 'purpose-food',
            name: 'Ăn uống',
            current: beforeBudget.remaining,
            changed: beforeBudget.remaining + existingFoodTx!.amount,
          },
        ]);
      },
    );
  },
);

it(
  'displays the same transfer direction and amount from either leg',
  /** Check transfer labels. @returns Nothing. */ () => {
    const before = createPhase2Ledger();
    const [from, to] = before.sources;
    const debit = {
      ...before.transactions[0]!,
      id: 'out',
      sourceId: from!.id,
      type: 'expense' as const,
      amount: 120000,
    };
    const credit = {
      ...debit,
      id: 'in',
      sourceId: to!.id,
      type: 'income' as const,
    };
    before.transactions = [debit, credit];
    for (const [tx, other] of [
      [debit, credit],
      [credit, debit],
    ] as const) {
      const result = computeImpactPreview({
        before,
        after: before,
        isApiMode: false,
        command: {
          type: 'pairLinkedTransactions',
          transactionId: tx.id,
          counterpartId: other.id,
          operationId: 'pair',
        },
      });
      expect(result.explanation).toContain(
        from!.name + ' → ' + to!.name + ' · ' + formatMoney(120000),
      );
    }
  },
);
