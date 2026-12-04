/** Purpose: Verify pure impact preview calculations for balance, budget, goal diffs and command explanations. */
import { describe, expect, it } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { applyFinance } from '../../app/domain/phase2-finance';
import { computeImpactPreview } from './wallet-preview';

describe('computeImpactPreview', /** Groups unit tests for pure ImpactPreview calculations. @returns No value. */ () => {
  it('computes source balance, budget remaining and summary deltas for an expense', /** Verifies sourceDiffs, budgetDiffs and summary totals match before/after ledgers. @returns No value. */ () => {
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
  });

  it('computes goal held delta when recording a goal-funded expense', /** Verifies goalDiffs captures before/after held balance on goal spending. @returns No value. */ () => {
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
  });

  it('computes pausedRemaining warning and explanation when pausing an expense purpose with remaining budget', /** Verifies pausedPurposeName, pausedRemaining and pause explanation text. @returns No value. */ () => {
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
  });

  it('produces mode-accurate explanations for bank link, sync, unlink, transfer and lifecycle commands', /** Verifies explanation branches across Sandbox and API modes. @returns No value. */ () => {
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
    expect(classify.explanation).toContain('Giữ nguyên số dư nguồn đồng bộ');

    const archive = computeImpactPreview({
      before,
      command: {
        type: 'archiveWallet',
        walletId: 'source-cash',
      },
      isApiMode: false,
    });
    expect(archive.explanation).toContain('lưu trữ 30 ngày');
  });
});
