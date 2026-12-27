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
    'Ví Tiền mặt còn bao nhiêu?',
    'Tổng thu chi tháng này',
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

/** Infers draft targets locally when server metadata does not specify them.
 * @param ledger Current ledger snapshot.
 * @param rawText Original text entered by the user.
 * @returns Matched unique source and purpose IDs.
 */
export function inferDraftTargets(ledger: LedgerState, rawText: string) {
  const lower = normalizePrompt(rawText);
  const manualSources = ledger.sources.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => item.status === 'active' && item.mode === 'manual',
  );
  const matchedSources = manualSources.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) =>
      lower.includes(normalizePrompt(item.name)) ||
      (lower.includes('tiền mặt') && item.sourceType === 'cash'),
  );
  const sourceId =
    matchedSources.length === 1
      ? matchedSources[0]!.id
      : matchedSources.length === 0
        ? (manualSources.find(
            /** Finds an eligible previous source. @param source Manual wallet. @returns Match flag. */
            (source) => source.id === ledger.lastSourceId,
          )?.id ?? '')
        : '';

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
    (item) =>
      lower.includes(normalizePrompt(item.name)) ||
      (/(?<![\p{L}\p{N}])(ăn|phở|cơm|bún|cà phê|trà sữa|bữa sáng|ăn sáng|ăn trưa|ăn tối)(?![\p{L}\p{N}])/u.test(
        lower,
      ) &&
        normalizePrompt(item.name) === 'ăn uống'),
  );
  const purposeId =
    matchedPurposes.length === 1 ? matchedPurposes[0]!.id : undefined;

  return { sourceId, purposeId };
}

/** Maps a backend DraftSummary DTO into the UI draft result model.
 * @param ledger Current owner ledger snapshot.
 * @param draft Server draft DTO.
 * @param fallbackText Original text prompt or receipt label.
 * @param customMessage Optional override message from assistant.
 * @returns Mapped draft result.
 */
export function mapServerDraftToResult(
  ledger: LedgerState,
  draft: ApiPumiDraftDto,
  fallbackText: string,
  customMessage?: string,
): Extract<PumiResult, { kind: 'draft' }> {
  const inferred = inferDraftTargets(
    ledger,
    draft.merchant ?? draft.note ?? fallbackText,
  );
  const draftType =
    draft.isExpense === true
      ? ('recordExpense' as const)
      : draft.isExpense === false
        ? ('recordIncome' as const)
        : undefined;
  const candidateSources = draft.candidateSourceWallets ?? undefined;
  const hasTargetCandidates =
    (draft.candidatePurposeWallets?.length ?? 0) > 0 ||
    (draft.candidateGoals?.length ?? 0) > 0;
  const activeManualCount = ledger.sources.filter(
    /** Counts active manual sources for ambiguity safety. @param item Source wallet. @returns Eligibility flag. */ (
      item,
    ) => item.status === 'active' && item.mode === 'manual',
  ).length;
  const explicitMissingSource =
    draft.missingFields?.includes('ví nguồn') ?? false;
  const resolvedSourceId = draft.sourceWalletId
    ? draft.sourceWalletId
    : explicitMissingSource ||
        (candidateSources && candidateSources.length > 0) ||
        (!draft.transactionId && activeManualCount > 1)
      ? ''
      : inferred.sourceId;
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
              : inferred.purposeId))
          : undefined,
      goalId:
        draftType === 'recordExpense' ? (draft.goalId ?? undefined) : undefined,
      note: draft.note ?? draft.merchant ?? fallbackText.slice(0, 200),
      origin: 'pumi',
      expiresAt: draft.expiresAt ?? null,
      missingFields: missing,
      candidateSources,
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
      },
      comparisonMessage: formatCompareFromPayload(response.compare),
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
        message: formatSuggestionFromPayload(sug),
        canAllocate,
        suggestionFacts: sug,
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
    return {
      result: {
        kind: 'clarify',
        message: response.message,
        candidateWallets: response.clarify?.candidateWallets,
        candidatePurposes: response.clarify?.candidatePurposes,
        candidateGoals: response.clarify?.candidateGoals,
      },
    };
  }

  return {
    result: {
      kind: 'answer',
      message: response.answer
        ? formatAnswerFromPayload(response.answer)
        : response.message,
      answerFacts: response.answer ?? undefined,
    },
  };
}
