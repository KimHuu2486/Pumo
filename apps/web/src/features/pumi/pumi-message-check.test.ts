/** Purpose: Verify which backend sentences may be shown next to typed Pumi figures. */
import { describe, expect, it } from 'vitest';
import type { ApiPumiAssistantResponseDto } from '../../app/adapters/http/pumi-api';
import { checkedMessage } from './pumi-message-check';

const cashflow = {
  kind: 'answer',
  usageToday: 1,
  answer: {
    scopeLabel: 'Tất cả ví',
    asOf: null,
    startOn: '2026-11-10',
    endOnInclusive: '2026-11-10',
    totalIncomeVnd: 500000,
    totalExpenseVnd: 200000,
    unclassifiedExpenseVnd: 0,
    goalExpenseVnd: 0,
    hasUnknownData: false,
    unknownReason: null,
    wallets: [],
  },
};
const budget = {
  kind: 'answer',
  usageToday: 1,
  answer: {
    ...cashflow.answer,
    totalIncomeVnd: null,
    totalExpenseVnd: null,
    wallets: [
      {
        walletId: 'p1',
        name: 'Ăn uống',
        walletKind: 'purpose',
        balanceVnd: null,
        allocatedVnd: 1000000,
        spentVnd: 800000,
        remainingVnd: 200000,
        asOf: null,
        isUnknown: false,
        statusNote: 'Kỳ 01/11–30/11',
      },
    ],
  },
};
const compare = {
  kind: 'compare',
  usageToday: 1,
  compare: {
    firstFrom: '2026-10-01',
    firstTo: '2026-10-05',
    secondFrom: '2026-11-01',
    secondTo: '2026-11-05',
    scopeLabel: 'Tất cả ví',
    sourceWalletId: null,
    purposeWalletId: null,
    firstExpenseVnd: 400000,
    secondExpenseVnd: 600000,
    differenceVnd: 200000,
    changePercent: 50,
    baseIsZero: false,
    unclassifiedExpenseVnd: 0,
    goalExpenseVnd: 0,
    hasIncompleteData: false,
    incompleteReason: null,
    contributions: [],
  },
};
const suggestion = {
  kind: 'suggestion',
  usageToday: 1,
  suggestion: {
    periodId: null,
    periodStart: null,
    periodEnd: null,
    confirmedBalanceVnd: 0,
    availableUnallocatedVnd: 0,
    shortfallVnd: 0,
    canApply: true,
    actionKind: 'allocate',
    fromPurposeId: null,
    fromPurposeName: null,
    targetPurposeId: 'p1',
    targetPurposeName: 'Ăn uống',
    suggestedAmountVnd: 500000,
    basis: 'x',
    lines: [],
  },
};

/** Runs the check on one sentence.
 * @param response Typed response without a sentence.
 * @param message Backend sentence.
 * @returns Sentence to show, or an empty string.
 */
function check(response: object, message: string): string {
  return checkedMessage({
    ...response,
    message,
  } as unknown as ApiPumiAssistantResponseDto);
}

describe(
  'checkedMessage',
  /** Groups sentence checks. @returns No value. */ () => {
    it.each([
      [
        cashflow,
        'Chào bạn, tổng thu là 500.000 ₫ và tổng chi là 200.000 ₫ nhé.',
      ],
      [
        cashflow,
        'Tất cả ví (10/11/2026–10/11/2026): Tổng thu 500.000 ₫, tổng chi 200.000 ₫ (đã loại chuyển nội bộ).',
      ],
      [cashflow, 'Ăn uống có tổng chi 150.000 ₫, nhiều nhất trong ngày.'],
      [cashflow, 'Bạn còn 5.000.000 ₫ trong ví Tiền mặt.'],
      [cashflow, 'Không phát sinh giao dịch trong phạm vi đã chọn.'],
      [
        budget,
        'Ăn uống (Kỳ 01/11–30/11): thực cấp 1.000.000 ₫, đã chi 800.000 ₫, còn lại 200.000 ₫.',
      ],
      [budget, 'Ăn uống đã chi 90.000 ₫ hôm nay.'],
      [
        compare,
        'Phạm vi: Tất cả ví, đã loại chuyển nội bộ. Kỳ đầu (01/10/2026–05/10/2026) chi 400.000 ₫; kỳ sau (01/11/2026–05/11/2026) chi 600.000 ₫; chênh lệch +200.000 ₫. Biến động 50.0%.',
      ],
      [compare, 'Kỳ sau bạn chi nhiều hơn 200.000 ₫, tăng 50.0%.'],
      [suggestion, 'Gợi ý điều chỉnh 500.000 ₫ từ tiền chưa phân bổ.'],
    ])(
      'shows a sentence that agrees with the figures (%#)',
      /** Verifies a safe sentence is kept. @param response Typed response. @param message Sentence. @returns No value. */ (
        response,
        message,
      ) => {
        expect(check(response, message)).toBe(message);
      },
    );

    it.each([
      [cashflow, ' '],
      [cashflow, 'Tổng thu 200.000 ₫, tổng chi 500.000 ₫.'],
      [cashflow, 'Tiền vào là 200.000 ₫.'],
      [cashflow, 'Tổng chi 500.000 ₫.'],
      [
        cashflow,
        'Kỳ 01/10/2026–05/10/2026: tổng thu 500.000 ₫, tổng chi 200.000 ₫.',
      ],
      [budget, 'Ăn uống đã chi 200.000 ₫, còn lại 800.000 ₫.'],
      [budget, 'Ăn uống còn 1.000.000 ₫.'],
      [
        compare,
        'Kỳ đầu (01/10/2026–05/10/2026) chi 600.000 ₫; kỳ sau (01/11/2026–05/11/2026) chi 400.000 ₫.',
      ],
      [compare, 'Chênh lệch -200.000 ₫.'],
      [compare, 'Kỳ này giảm 200.000 ₫.'],
      [compare, 'Từ 01/09/2026 đến 05/09/2026 bạn chi nhiều.'],
      [suggestion, 'Gợi ý điều chỉnh 50.000 ₫ từ tiền chưa phân bổ.'],
    ])(
      'drops a blank or contradicting sentence (%#)',
      /** Verifies the typed fallback is requested. @param response Typed response. @param message Sentence. @returns No value. */ (
        response,
        message,
      ) => {
        expect(check(response, message)).toBe('');
      },
    );
  },
);
