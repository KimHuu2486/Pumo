/** Purpose: Verify non-overlapping budget reconciliation for Overview pace, pending SePay, goal and unbudgeted expenses. */
import { describe, expect, it } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { getReport } from '../../app/domain/prototype-selectors';
import { reconcileOverviewBudgets } from './budget-reconciliation';

describe(
  'reconcileOverviewBudgets',
  /** Group reconciliation unit tests. @returns Nothing. */ () => {
    it(
      'keeps standard November fixture fully reconciled with zero out-of-budget spending',
      /** Confirm baseline demo compatibility. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        const report = getReport(ledger, {
          from: '2026-11-01',
          to: '2026-11-30',
        });
        const rec = reconcileOverviewBudgets(ledger, report, report.expense);
        expect(rec.budgetLimit).toBe(3_500_000);
        expect(rec.budgetSpent).toBe(report.expense);
        expect(rec.nonBudgetTotal).toBe(0);
        expect(rec.hasOutOfBudget).toBe(false);
        expect(rec.budgetIntervals.at(-1)?.cumulativeExpense).toBe(
          rec.budgetSpent,
        );
      },
    );

    it(
      'separates pending SePay, unclassified, goal and zero-limit spending without double counting',
      /** Verify Staging-like ledger reconciliation totals add up cleanly. @returns Nothing. */ () => {
        const ledger = createPhase2Ledger();
        const baselineReport = getReport(ledger, {
          from: '2026-11-01',
          to: '2026-11-30',
        });
        const baselineBudgetSpent = baselineReport.expense;

        // Add an unbudgeted active expense wallet (limit = 0) with 42,000 spending
        ledger.purposes.push({
          id: 'purpose-qa',
          name: 'Chi QA 2712',
          kind: 'expense',
          active: true,
          status: 'active',
          color: '#00583b',
          icon: 'wallet',
        });
        ledger.transactions.push(
          {
            id: 'tx-qa-zero-limit',
            sequence: 1001,
            sourceId: 'source-cash',
            purposeId: 'purpose-qa',
            type: 'expense',
            amount: 42_000,
            occurredAt: '2026-11-10T10:00:00+07:00',
            note: 'Chi không hạn mức',
            origin: 'manual',
            internal: false,
            classification: 'confirmed',
          },
          {
            id: 'tx-pending-sepay',
            sequence: 1002,
            sourceId: 'source-bank',
            purposeId: '',
            type: 'expense',
            amount: 2_000_000,
            occurredAt: '2026-11-11T09:00:00+07:00',
            note: 'Nạp ví MoMo chờ phân loại',
            origin: 'sync',
            internal: false,
            classification: 'pending',
          },
          {
            id: 'tx-unclassified-manual',
            sequence: 1003,
            sourceId: 'source-cash',
            purposeId: '',
            type: 'expense',
            amount: 500_000,
            occurredAt: '2026-11-11T10:00:00+07:00',
            note: 'Chi chưa gắn mục đích',
            origin: 'manual',
            internal: false,
            classification: 'confirmed',
          },
          {
            id: 'tx-goal-expense',
            sequence: 1004,
            sourceId: 'source-bank',
            purposeId: '',
            goalId: 'goal-reserve',
            type: 'expense',
            amount: 300_000,
            occurredAt: '2026-11-11T11:00:00+07:00',
            note: 'Chi từ quỹ dự phòng',
            origin: 'manual',
            internal: false,
            classification: 'confirmed',
          },
          {
            id: 'tx-internal',
            sequence: 1005,
            sourceId: 'source-bank',
            purposeId: '',
            type: 'expense',
            amount: 999_000,
            occurredAt: '2026-11-11T12:00:00+07:00',
            note: 'Chuyển nội bộ',
            origin: 'manual',
            internal: true,
            classification: 'confirmed',
          },
        );

        const report = getReport(ledger, {
          from: '2026-11-01',
          to: '2026-11-30',
        });
        const rec = reconcileOverviewBudgets(ledger, report, report.expense);

        expect(rec.budgetSpent).toBe(baselineBudgetSpent);
        expect(rec.unbudgetedTotal).toBe(42_000);
        expect(rec.pending.count).toBe(1);
        expect(rec.pending.total).toBe(2_000_000);
        expect(rec.unclassified.count).toBe(1);
        expect(rec.unclassified.total).toBe(500_000);
        expect(rec.goal.count).toBe(1);
        expect(rec.goal.total).toBe(300_000);
        expect(rec.nonBudgetTotal).toBe(2_842_000);
        expect(rec.totalAccounted).toBe(baselineBudgetSpent + 2_842_000);
        expect(rec.budgetIntervals.at(-1)?.cumulativeExpense).toBe(
          baselineBudgetSpent,
        );
      },
    );
  },
);
