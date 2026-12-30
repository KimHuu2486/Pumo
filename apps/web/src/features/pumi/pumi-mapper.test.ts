/** Purpose: Verify pure Pumi response mapping and server draft normalization across all assistant response kinds. */
import { describe, expect, it } from 'vitest';
import type {
  ApiPumiAssistantResponseDto,
  ApiPumiDraftDto,
} from '../../app/adapters/http/pumi-api';
import { createDemoFixture } from '../../app/data/demo-fixture';
import { createLedger } from '../../app/models/prototype-ledger';
import {
  mapAssistantResponse,
  mapServerDraftToResult,
  normalizePrompt,
} from './pumi-mapper';

/** Builds a baseline server draft DTO with optional field overrides.
 * @param overrides Partial DTO fields to override.
 * @returns Complete ApiPumiDraftDto fixture.
 */
function makeDraftDto(
  overrides: Partial<ApiPumiDraftDto> = {},
): ApiPumiDraftDto {
  return {
    id: 'draft-1',
    amountVnd: 50000,
    isExpense: true,
    receiptDate: null,
    merchant: null,
    expiresAt: '2026-11-12T10:00:00+07:00',
    cancelled: false,
    transactionId: null,
    note: 'Ăn trưa',
    occurredDate: '2026-11-11',
    sourceWalletId: null,
    purposeWalletId: null,
    goalId: null,
    missingFields: null,
    candidateSourceWallets: null,
    candidatePurposeWallets: null,
    candidateGoals: null,
    ...overrides,
  };
}

describe(
  'pumi-mapper',
  /** Groups unit tests for pure Pumi assistant mapping helpers. @returns No value. */ () => {
    it(
      'normalizes whitespace and Vietnamese casing',
      /** Verifies normalizePrompt trims, collapses whitespace, and lowercases in Vietnamese locale. @returns No value. */ () => {
        expect(normalizePrompt('  HÔM NAY   CHI  50.000   TIỀN MẶT  ')).toBe(
          'hôm nay chi 50.000 tiền mặt',
        );
      },
    );

    it(
      'maps draft responses without candidates and with candidates separately',
      /** Verifies mapAssistantResponse handles resolved drafts and ambiguous candidate-wallet drafts. @returns No value. */ () => {
        const ledger = createLedger(createDemoFixture());
        const cashSource = ledger.sources.find(
          /** Matches cash wallet. @param item Source wallet. @returns Match flag. */ (
            item,
          ) => item.name === 'Tiền mặt',
        )!;
        const foodPurpose = ledger.purposes.find(
          /** Matches food purpose. @param item Purpose wallet. @returns Match flag. */ (
            item,
          ) => item.name === 'Ăn uống',
        )!;

        const resolvedResponse: ApiPumiAssistantResponseDto = {
          kind: 'draft',
          message: 'Kiểm tra giao dịch trước khi ghi sổ.',
          usageToday: 3,
          draft: makeDraftDto({
            sourceWalletId: cashSource.id,
            purposeWalletId: foodPurpose.id,
          }),
        };

        const resolved = mapAssistantResponse(
          ledger,
          resolvedResponse,
          'Chi 50.000 tiền mặt ăn trưa',
        );
        expect(resolved.remoteDraftId).toBe('draft-1');
        expect(resolved.result).toMatchObject({
          kind: 'draft',
          message: 'Kiểm tra giao dịch trước khi ghi sổ.',
          draft: {
            type: 'recordExpense',
            amount: 50000,
            sourceId: cashSource.id,
            purposeId: foodPurpose.id,
            missingFields: [],
          },
        });

        const ambiguousResponse: ApiPumiAssistantResponseDto = {
          kind: 'draft',
          message: 'Chọn ví nguồn phù hợp.',
          usageToday: 4,
          draft: makeDraftDto({
            id: 'draft-2',
            sourceWalletId: null,
            candidateSourceWallets: [
              { id: 'src-1', name: 'VCB Lương', kind: 'source' },
              { id: 'src-2', name: 'VCB Phụ', kind: 'source' },
            ],
            candidatePurposeWallets: [
              { id: 'pur-1', name: 'Ăn uống', kind: 'purpose' },
            ],
            candidateGoals: [
              { id: 'goal-1', name: 'Quỹ du lịch', kind: 'goal' },
            ],
          }),
        };

        const ambiguous = mapAssistantResponse(
          ledger,
          ambiguousResponse,
          'Chi 50.000 VCB',
        );
        expect(ambiguous.remoteDraftId).toBe('draft-2');
        expect(ambiguous.result.kind).toBe('draft');
        if (ambiguous.result.kind === 'draft') {
          expect(ambiguous.result.draft.sourceId).toBe('');
          expect(ambiguous.result.draft.missingFields).toContain('ví nguồn');
          expect(ambiguous.result.draft.candidateSources).toHaveLength(2);
          expect(ambiguous.result.draft.candidatePurposes).toHaveLength(1);
          expect(ambiguous.result.draft.candidateGoals).toHaveLength(1);
        }
      },
    );

    it(
      'leaves chat targets empty even with Xe in xem and only one manual source',
      /** Verifies null chat targets stay unresolved. @returns No value. */ () => {
        const ledger = createLedger(createDemoFixture());
        ledger.sources = [ledger.sources[0]!];
        ledger.lastSourceId = ledger.sources[0]!.id;
        ledger.purposes[0]!.name = 'Xe';
        const note = 'mua vé xem phim';
        const { result } = mapAssistantResponse(
          ledger,
          {
            kind: 'draft',
            message: 'Kiểm tra giao dịch.',
            usageToday: 1,
            draft: makeDraftDto({
              note,
              sourceWalletId: null,
              purposeWalletId: null,
            }),
          },
          note,
        );
        expect(result).toMatchObject({
          kind: 'draft',
          draft: {
            purposeId: undefined,
            sourceId: '',
            missingFields: expect.arrayContaining(['ví nguồn']),
          },
        });
      },
    );

    it(
      'maps clarify responses with wallet, purpose, and goal candidates',
      /** Verifies clarify candidate arrays are preserved verbatim. @returns No value. */ () => {
        const ledger = createLedger(createDemoFixture());
        const mapped = mapAssistantResponse(
          ledger,
          {
            kind: 'clarify',
            message: 'Bạn muốn xem ví nào?',
            usageToday: 2,
            clarify: {
              reason: 'ambiguous_wallet',
              missingFields: ['ví nguồn'],
              candidateWallets: [
                { id: 'w-1', name: 'VCB Lương', kind: 'source' },
                { id: 'w-2', name: 'VCB Phụ', kind: 'source' },
              ],
              candidatePurposes: [
                { id: 'p-1', name: 'Ăn uống', kind: 'purpose' },
              ],
              candidateGoals: [{ id: 'g-1', name: 'Mua xe', kind: 'goal' }],
            },
          },
          'Ví VCB còn bao nhiêu?',
        );

        expect(mapped.result).toEqual({
          kind: 'clarify',
          message: 'Bạn muốn xem ví nào?',
          candidateWallets: [
            { id: 'w-1', name: 'VCB Lương', kind: 'source' },
            { id: 'w-2', name: 'VCB Phụ', kind: 'source' },
          ],
          candidatePurposes: [{ id: 'p-1', name: 'Ăn uống', kind: 'purpose' }],
          candidateGoals: [{ id: 'g-1', name: 'Mua xe', kind: 'goal' }],
        });
      },
    );

    it(
      'maps answer responses with and without structured answerFacts',
      /** Verifies the server message is shown for answer kind. @returns No value. */ () => {
        const ledger = createLedger(createDemoFixture());
        const withFacts = mapAssistantResponse(
          ledger,
          {
            kind: 'answer',
            message: 'Câu của máy chủ',
            usageToday: 5,
            answer: {
              scopeLabel: 'Tháng 11/2026',
              asOf: '2026-11-11',
              startOn: '2026-11-01',
              endOnInclusive: '2026-11-30',
              totalIncomeVnd: 15000000,
              totalExpenseVnd: 4500000,
              unclassifiedExpenseVnd: 0,
              goalExpenseVnd: 0,
              hasUnknownData: false,
              unknownReason: null,
              wallets: [],
            },
          },
          'Tổng thu chi tháng này',
        );
        expect(withFacts.result.kind).toBe('answer');
        if (withFacts.result.kind === 'answer') {
          expect(withFacts.result.answerFacts?.scopeLabel).toBe(
            'Tháng 11/2026',
          );
          expect(withFacts.result.message).toBe('Câu của máy chủ');
        }

        const blank = mapAssistantResponse(
          ledger,
          {
            kind: 'answer',
            message: ' ',
            usageToday: 5,
            answer:
              withFacts.result.kind === 'answer'
                ? withFacts.result.answerFacts
                : undefined,
          },
          'Tổng thu chi tháng này',
        );
        expect(blank.result.message).toContain('Tháng 11/2026');

        const plain = mapAssistantResponse(
          ledger,
          {
            kind: 'answer',
            message: 'Chưa có dữ liệu chi tiêu.',
            usageToday: 5,
            answer: null,
          },
          'Tháng trước chi bao nhiêu?',
        );
        expect(plain.result).toEqual({
          kind: 'answer',
          message: 'Chưa có dữ liệu chi tiêu.',
          answerFacts: undefined,
        });
      },
    );

    it(
      'maps compare responses with date ranges, scope filters, and formatted comparison text',
      /** Verifies compare DTO fields and comparisonMessage mapping. @returns No value. */ () => {
        const ledger = createLedger(createDemoFixture());
        const mapped = mapAssistantResponse(
          ledger,
          {
            kind: 'compare',
            message: 'Câu của máy chủ',
            usageToday: 6,
            compare: {
              firstFrom: '2026-11-01',
              firstTo: '2026-11-05',
              secondFrom: '2026-11-06',
              secondTo: '2026-11-11',
              scopeLabel: 'Ăn uống',
              sourceWalletId: 'src-1',
              purposeWalletId: 'pur-1',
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
          },
          'So sánh chi 01-05/11 và 06-11/11',
        );

        expect(mapped.comparisonMessage).toBe('Câu của máy chủ');
        expect(mapped.result).toMatchObject({
          kind: 'compare',
          first: { from: '2026-11-01', to: '2026-11-05' },
          second: { from: '2026-11-06', to: '2026-11-11' },
          sourceId: 'src-1',
          purposeId: 'pur-1',
          scopeLabel: 'Ăn uống',
        });
      },
    );

    it(
      'maps suggestion responses for both applicable transfer and non-applicable cases',
      /** Verifies canAllocate and allocation payload construction for suggestion kind. @returns No value. */ () => {
        const ledger = createLedger(createDemoFixture());
        const applicable = mapAssistantResponse(
          ledger,
          {
            kind: 'suggestion',
            message: 'Câu của máy chủ',
            usageToday: 7,
            suggestion: {
              periodId: 'period-1',
              periodStart: '2026-11-01',
              periodEnd: '2026-11-30',
              confirmedBalanceVnd: 10000000,
              availableUnallocatedVnd: 1000000,
              shortfallVnd: 500000,
              canApply: true,
              actionKind: 'transfer',
              fromPurposeId: 'pur-from',
              fromPurposeName: 'Giải trí',
              targetPurposeId: 'pur-to',
              targetPurposeName: 'Ăn uống',
              suggestedAmountVnd: 500000,
              basis: 'shortfall',
              lines: [],
            },
          },
          'Gợi ý ngân sách Ăn uống',
        );
        expect(applicable.result.kind).toBe('answer');
        if (applicable.result.kind === 'answer') {
          expect(applicable.result.canAllocate).toBe(true);
          expect(applicable.result.message).toBe('Câu của máy chủ');
          expect(applicable.result.allocation).toEqual({
            purposeId: 'pur-to',
            amount: 500000,
            actionKind: 'transfer',
            fromPurposeId: 'pur-from',
          });
        }

        const blocked = mapAssistantResponse(
          ledger,
          {
            kind: 'suggestion',
            message: 'Câu của máy chủ',
            usageToday: 7,
            suggestion: {
              periodId: 'period-1',
              periodStart: '2026-11-01',
              periodEnd: '2026-11-30',
              confirmedBalanceVnd: 10000000,
              availableUnallocatedVnd: 0,
              shortfallVnd: 0,
              canApply: false,
              actionKind: null,
              fromPurposeId: null,
              fromPurposeName: null,
              targetPurposeId: 'pur-to',
              targetPurposeName: 'Ăn uống',
              suggestedAmountVnd: null,
              basis: 'Không đủ số dư khả dụng',
              lines: [],
            },
          },
          'Gợi ý ngân sách Ăn uống',
        );
        expect(blocked.result.kind).toBe('answer');
        if (blocked.result.kind === 'answer') {
          expect(blocked.result.canAllocate).toBe(false);
          expect(blocked.result.allocation).toBeUndefined();
        }
      },
    );

    it(
      'preserves explicit missingFields and derives missing fields in mapServerDraftToResult',
      /** Verifies explicit and derived missingFields handling along with blank type/source safety. @returns No value. */ () => {
        const ledger = createLedger(createDemoFixture());

        const explicitMissing = mapServerDraftToResult(
          ledger,
          makeDraftDto({
            amountVnd: null,
            isExpense: null,
            sourceWalletId: null,
            missingFields: ['số tiền', 'loại thu/chi', 'ví nguồn'],
          }),
          'Ghi giúp giao dịch',
        );
        expect(explicitMissing.draft.type).toBeUndefined();
        expect(explicitMissing.draft.amount).toBe(0);
        expect(explicitMissing.draft.sourceId).toBe('');
        expect(explicitMissing.draft.missingFields).toEqual([
          'số tiền',
          'loại thu/chi',
          'ví nguồn',
        ]);
        expect(explicitMissing.message).toContain(
          'số tiền, loại thu/chi, ví nguồn',
        );

        const derivedMissing = mapServerDraftToResult(
          ledger,
          makeDraftDto({
            amountVnd: null,
            isExpense: null,
            expiresAt: null,
            sourceWalletId: null,
            missingFields: null,
          }),
          'Mua đồ',
        );
        expect(derivedMissing.draft.missingFields).toEqual(
          expect.arrayContaining(['số tiền', 'loại thu/chi', 'ví nguồn']),
        );
      },
    );
  },
);
