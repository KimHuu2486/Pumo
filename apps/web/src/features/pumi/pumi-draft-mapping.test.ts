/** Purpose: Verify that client-side draft mapping never overrides the target decisions made by the backend. */
import { describe, expect, it } from 'vitest';
import type { ApiPumiDraftDto } from '../../app/adapters/http/pumi-api';
import type { LedgerState } from '../../app/models/index';
import { mapServerDraftToResult } from './PumiConversation';

const FOOD_ID = 'purpose-food';
const SOURCE_ID = 'source-cash';

/** Builds the smallest ledger snapshot that the draft mapper reads.
 * @returns Ledger with one active manual source and one active expense purpose named "Ăn uống".
 */
function makeLedger(): LedgerState {
  return {
    sources: [
      {
        id: SOURCE_ID,
        name: 'Tiền mặt công ty',
        status: 'active',
        mode: 'manual',
        sourceType: 'cash',
      },
    ],
    purposes: [
      {
        id: FOOD_ID,
        name: 'Ăn uống',
        status: 'active',
        active: true,
        kind: 'expense',
      },
    ],
    lastSourceId: SOURCE_ID,
  } as unknown as LedgerState;
}

/** Builds a draft DTO as returned by the backend.
 * @param overrides Fields that differ from the base draft.
 * @returns Draft DTO.
 */
function makeDraft(overrides: Partial<ApiPumiDraftDto>): ApiPumiDraftDto {
  return {
    id: 'draft-1',
    amountVnd: 85_000,
    isExpense: true,
    cancelled: false,
    transactionId: null,
    note: 'Chi 85k từ ví Tiền mặt công ty vào Ăn uống cuối tuần',
    sourceWalletId: SOURCE_ID,
    ...overrides,
  };
}

describe(
  'mapServerDraftToResult purpose resolution',
  /** Groups purpose resolution regression tests. @returns No value. */ () => {
    it(
      'keeps the purpose empty when the server returns purpose candidates instead of a target',
      /** Regression for PUMI-BUG-01 scenario 2. @returns No value. */ () => {
        const result = mapServerDraftToResult(
          makeLedger(),
          makeDraft({
            purposeWalletId: null,
            candidatePurposeWallets: [
              { id: FOOD_ID, name: 'Ăn uống', kind: 'purpose' },
            ],
          }),
          'fallback',
        );
        expect(result.draft.purposeId).toBeUndefined();
        expect(result.draft.candidatePurposes).toHaveLength(1);
      },
    );

    it(
      'keeps the purpose empty when the server returns goal candidates',
      /** Goal candidates also mean the server left the target open. @returns No value. */ () => {
        const result = mapServerDraftToResult(
          makeLedger(),
          makeDraft({
            purposeWalletId: null,
            candidateGoals: [{ id: 'goal-1', name: 'Du lịch', kind: 'goal' }],
          }),
          'fallback',
        );
        expect(result.draft.purposeId).toBeUndefined();
      },
    );

    it(
      'leaves the chat purpose empty when the server returns neither a target nor candidates',
      /** A matching purpose name in a chat note is not a server selection. @returns No value. */ () => {
        const result = mapServerDraftToResult(
          makeLedger(),
          makeDraft({ purposeWalletId: null }),
          'fallback',
        );
        expect(result.draft.purposeId).toBeUndefined();
      },
    );

    it(
      'uses the purpose chosen by the server for an expense',
      /** Checks the server-selected expense purpose. @returns No value. */ () => {
        const result = mapServerDraftToResult(
          makeLedger(),
          makeDraft({ purposeWalletId: FOOD_ID }),
          'fallback',
        );
        expect(result.draft.purposeId).toBe(FOOD_ID);
      },
    );

    it.each([false, null])(
      'ignores the server purpose when isExpense is %s',
      /** Covers income and unknown draft types. @param isExpense Server expense flag. @returns No value. */ (
        isExpense,
      ) => {
        const result = mapServerDraftToResult(
          makeLedger(),
          makeDraft({ isExpense, purposeWalletId: FOOD_ID }),
          'fallback',
        );
        expect(result.draft.purposeId).toBeUndefined();
      },
    );

    it(
      'does not infer a purpose from the receipt label',
      /** Checks receipts without a merchant or note. @returns No value. */ () => {
        const ledger = makeLedger();
        ledger.purposes[0]!.name = 'Hóa đơn';
        const result = mapServerDraftToResult(
          ledger,
          makeDraft({ merchant: null, note: null, purposeWalletId: null }),
          'Ảnh hóa đơn',
          undefined,
          'receipt',
        );
        expect(result.draft.purposeId).toBeUndefined();
        expect(result.draft.note).toBe('Ảnh hóa đơn');
      },
    );

    it(
      'requires a manual source for OCR when more than one manual source is available',
      /** Covers the linked lastSourceId and receipt-expiry regressions. @returns No value. */ () => {
        const ledger = makeLedger();
        ledger.sources.push(
          {
            ...ledger.sources[0]!,
            id: 'manual-bank',
            sourceType: 'bank',
            name: 'ACB',
          },
          {
            ...ledger.sources[0]!,
            id: 'sepay',
            sourceType: 'bank',
            name: 'SePay',
            mode: 'linked',
          },
        );
        ledger.lastSourceId = 'sepay';
        const result = mapServerDraftToResult(
          ledger,
          makeDraft({
            sourceWalletId: null,
            note: null,
            expiresAt: '2026-12-05T00:00:00Z',
          }),
          'Ảnh hóa đơn',
          undefined,
          'receipt',
        );
        expect(result.draft.sourceId).toBe('');
        expect(result.draft.missingFields).toContain('ví nguồn');
      },
    );

    it(
      'uses the only manual source for OCR even when the last source is linked',
      /** Verifies receipt source selection ignores linked wallets. @returns No value. */ () => {
        const ledger = makeLedger();
        ledger.sources.push({
          ...ledger.sources[0]!,
          id: 'sepay',
          mode: 'linked',
        });
        ledger.lastSourceId = 'sepay';
        const result = mapServerDraftToResult(
          ledger,
          makeDraft({ sourceWalletId: null, note: null }),
          'Ảnh hóa đơn',
          undefined,
          'receipt',
        );
        expect(result.draft.sourceId).toBe(SOURCE_ID);
        expect(result.draft.missingFields).not.toContain('ví nguồn');
      },
    );

    it.each([
      ['Xe', 'Vé xem phim CGV', undefined],
      ['Xe', 'Gửi xe Vincom', 'purpose-1'],
      ['Ăn (ngoài)', 'Quán Ăn (ngoài)', 'purpose-1'],
      ['Ăn (ngoài)', 'Quán Ăn ngoài', undefined],
    ])(
      'matches receipt purpose "%s" literally in "%s"',
      /** Checks whole phrases in merchant names. @param name Purpose name. @param merchant Receipt merchant. @param expected Expected purpose ID. @returns No value. */ (
        name,
        merchant,
        expected,
      ) => {
        const ledger = makeLedger();
        ledger.purposes[0]!.id = 'purpose-1';
        ledger.purposes[0]!.name = name;
        const result = mapServerDraftToResult(
          ledger,
          makeDraft({ purposeWalletId: null, merchant }),
          'Ảnh hóa đơn',
          undefined,
          'receipt',
        );
        expect(result.draft.purposeId).toBe(expected);
      },
    );

    it(
      'still infers the purpose for a receipt draft without server candidates',
      /** Checks the meal alias in a receipt merchant. @returns No value. */ () => {
        const result = mapServerDraftToResult(
          makeLedger(),
          makeDraft({
            purposeWalletId: null,
            merchant: 'Quán phở Thìn',
            note: null,
            expiresAt: '2026-12-05T00:00:00Z',
          }),
          'fallback',
          undefined,
          'receipt',
        );
        expect(result.draft.purposeId).toBe(FOOD_ID);
      },
    );
  },
);
