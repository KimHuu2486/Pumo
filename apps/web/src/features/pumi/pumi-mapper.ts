/** Purpose: Provide pure Pumi assistant prompt normalization, target inference, suggestion presets, and server DTO mapping helpers. */
import type {
  ApiPumiAssistantResponseDto,
  ApiPumiDraftDto,
} from '../../app/adapters/http/pumi-api';
import { getScenarioDate } from '../../app/domain/dates';
import {
  formatAnswerFromPayload,
  formatCompareFromPayload,
  formatSuggestionFromPayload,
  type PumiResult,
} from '../../app/domain/phase2-pumi';
import type { LedgerState } from '../../app/models/index';
import { checkedMessage } from './pumi-message-check';

export const PUMI_DAILY_LIMIT = 15;

export const sandboxSuggestions = [
  'Hôm nay chi 50.000 tiền mặt ăn trưa',
  'Ví Tiền mặt còn bao nhiêu?',
  'Gợi ý ngân sách Ăn uống',
];

/** Builds API-mode sample prompts, comparing two equal parts of the current month.
 * @param today Current business date in YYYY-MM-DD.
 * @returns Sample prompts, without the comparison on the first day of a month.
 */
export function buildApiSuggestions(today: string): string[] {
  const [, month, day] = today.split('-');
  const half = Math.floor(Number(day) / 2);
  /** Formats a day range of the current month. @param from First day. @param to Last day. @returns Text such as 01–05/11. */
  const range = (from: number, to: number) =>
    `${String(from).padStart(2, '0')}–${String(to).padStart(2, '0')}/${month}`;
  return [
    'Hôm nay chi 50.000 tiền mặt ăn trưa',
    'Tổng thu chi tháng này',
    'Tháng này mình tiêu bất thường ở đâu?',
    'Tháng tới có khoản định kỳ nào sắp đến hạn?',
    ...(half > 0
      ? [`So sánh chi ${range(1, half)} và ${range(half + 1, half * 2)}`]
      : []),
    'Gợi ý ngân sách Ăn uống',
  ];
}

/** Normalizes Vietnamese prompt whitespace and casing.
 * @param value Value supplied by the caller.
 * @returns Computed text.
 */
export function normalizePrompt(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

/** Suggests a unique manual source and expense purpose for a receipt.
 * @param ledger Current ledger snapshot.
 * @param rawText Receipt merchant, note, or an empty string if both are missing.
 * @returns Matched unique source and purpose IDs.
 */
function inferReceiptTargets(ledger: LedgerState, rawText: string) {
  const lower = normalizePrompt(rawText);
  const manualSources = ledger.sources.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => item.status === 'active' && item.mode === 'manual',
  );
  const sourceId = manualSources.length === 1 ? manualSources[0]!.id : '';

  const activePurposes = ledger.purposes.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) =>
      item.status === 'active' && item.active && item.kind === 'expense',
  );
  const matchedPurposes = activePurposes.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => {
      const name = normalizePrompt(item.name);
      if (!name) return false;
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const phrase = new RegExp(
        `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`,
        'u',
      );
      return (
        phrase.test(lower) ||
        (name === 'ăn uống' &&
          /(?<![\p{L}\p{N}])(ăn|phở|cơm|bún|cà phê|trà sữa|bữa sáng|ăn sáng|ăn trưa|ăn tối)(?![\p{L}\p{N}])/u.test(
            lower,
          ))
      );
    },
  );
  const purposeId =
    matchedPurposes.length === 1 ? matchedPurposes[0]!.id : undefined;

  return { sourceId, purposeId };
}

/** Maps a backend DraftSummary DTO into the UI draft result model.
 * @param ledger Current owner ledger snapshot.
 * @param draft Server draft DTO.
 * @param fallbackText Original prompt or receipt label used only as a fallback note.
 * @param customMessage Optional override message from assistant.
 * @param origin Only receipt drafts allow local target hints.
 * @returns Mapped draft result.
 */
export function mapServerDraftToResult(
  ledger: LedgerState,
  draft: ApiPumiDraftDto,
  fallbackText: string,
  customMessage?: string,
  origin: 'chat' | 'receipt' = 'chat',
): Extract<PumiResult, { kind: 'draft' }> {
  const inferred =
    origin === 'receipt'
      ? inferReceiptTargets(ledger, draft.merchant ?? draft.note ?? '')
      : undefined;
  const draftType =
    draft.isExpense === true
      ? ('recordExpense' as const)
      : draft.isExpense === false
        ? ('recordIncome' as const)
        : undefined;
  const hasTargetCandidates =
    (draft.candidatePurposeWallets?.length ?? 0) > 0 ||
    (draft.candidateGoals?.length ?? 0) > 0;
  const resolvedSourceId = draft.sourceWalletId ?? inferred?.sourceId ?? '';
  const missing = draft.missingFields?.length
    ? [...draft.missingFields]
    : ([
        !draft.amountVnd && 'số tiền',
        draftType === undefined && 'loại thu/chi',
      ].filter(Boolean) as string[]);
  if (!resolvedSourceId && !missing.includes('ví nguồn'))
    missing.push('ví nguồn');

  const message =
    customMessage ??
    (missing.length > 0
      ? `Pumi chưa nhận đủ ${missing.join(', ')}. Hãy kiểm tra và bổ sung trước khi xác nhận, hoặc hủy nháp.`
      : 'Kiểm tra giao dịch trước khi ghi sổ.');

  return {
    kind: 'draft',
    message,
    draft: {
      ...(draftType ? { type: draftType } : {}),
      amount: draft.amountVnd ?? 0,
      date: draft.occurredDate ?? draft.receiptDate ?? getScenarioDate(),
      sourceId: resolvedSourceId,
      purposeId:
        draftType === 'recordExpense'
          ? (draft.purposeWalletId ??
            (draft.goalId || hasTargetCandidates
              ? undefined
              : inferred?.purposeId))
          : undefined,
      goalId:
        draftType === 'recordExpense' ? (draft.goalId ?? undefined) : undefined,
      note: draft.note ?? draft.merchant ?? fallbackText.slice(0, 200),
      origin: 'pumi',
      expiresAt: draft.expiresAt ?? null,
      missingFields: missing,
      candidateSources: draft.candidateSourceWallets ?? undefined,
      candidatePurposes: draft.candidatePurposeWallets ?? undefined,
      candidateGoals: draft.candidateGoals ?? undefined,
    },
  };
}

/** Maps a unified backend PumiAssistantResponse into a frontend PumiResult.
 * @param ledger Current owner ledger snapshot.
 * @param response Backend assistant response DTO.
 * @param promptText Original user text.
 * @returns Mapped frontend result and optional prefilled comparison state.
 */
export function mapAssistantResponse(
  ledger: LedgerState,
  response: ApiPumiAssistantResponseDto,
  promptText: string,
): {
  result: PumiResult;
  remoteDraftId?: string;
  comparisonMessage?: string;
} {
  if (response.kind === 'draft' && response.draft) {
    return {
      result: mapServerDraftToResult(
        ledger,
        response.draft,
        promptText,
        response.message,
      ),
      remoteDraftId: response.draft.id,
    };
  }

  const message = checkedMessage(response);

  if (response.kind === 'compare' && response.compare) {
    return {
      result: {
        kind: 'compare',
        message: 'Kiểm tra hai khoảng ngày rồi chọn So sánh.',
        first: {
          from: response.compare.firstFrom,
          to: response.compare.firstTo,
        },
        second: {
          from: response.compare.secondFrom,
          to: response.compare.secondTo,
        },
        sourceId: response.compare.sourceWalletId ?? undefined,
        purposeId: response.compare.purposeWalletId ?? undefined,
        scopeLabel: response.compare.scopeLabel,
        compareFacts: response.compare,
        visual: response.visual ?? undefined,
      },
      comparisonMessage: message || formatCompareFromPayload(response.compare),
    };
  }

  if (response.kind === 'suggestion' && response.suggestion) {
    const sug = response.suggestion;
    const canAllocate =
      sug.canApply &&
      Boolean(
        sug.targetPurposeId &&
        sug.suggestedAmountVnd &&
        sug.suggestedAmountVnd > 0,
      );
    return {
      result: {
        kind: 'answer',
        message: message || formatSuggestionFromPayload(sug),
        canAllocate,
        suggestionFacts: sug,
        visual: response.visual ?? undefined,
        ...(canAllocate && sug.targetPurposeId && sug.suggestedAmountVnd
          ? {
              allocation: {
                purposeId: sug.targetPurposeId,
                amount: sug.suggestedAmountVnd,
                actionKind: sug.actionKind ?? 'allocate',
                ...(sug.fromPurposeId
                  ? { fromPurposeId: sug.fromPurposeId }
                  : {}),
              },
            }
          : {}),
      },
    };
  }

  if (response.kind === 'clarify') {
    const hasCandidates = Boolean(
      response.clarify?.candidateWallets?.length ||
      response.clarify?.candidatePurposes?.length ||
      response.clarify?.candidateGoals?.length,
    );
    return {
      result: {
        kind: 'clarify',
        message: response.message,
        candidateWallets: response.clarify?.candidateWallets,
        candidatePurposes: response.clarify?.candidatePurposes,
        candidateGoals: response.clarify?.candidateGoals,
        ...(!hasCandidates && response.clarify?.missingFields?.length
          ? { missingFields: response.clarify.missingFields }
          : {}),
      },
    };
  }

  return {
    result: {
      kind: 'answer',
      message:
        message ||
        (response.answer ? formatAnswerFromPayload(response.answer) : ''),
      answerFacts: response.answer ?? undefined,
      visual: response.visual ?? undefined,
      plan: response.plan ?? undefined,
    },
  };
}
