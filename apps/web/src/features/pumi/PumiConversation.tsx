/** Purpose: Provide the shared session-only Pumi conversation thread, draft confirmation, receipt capture and composer for page and floating panel views. */
import { resolveOccurredAt } from '../../app/adapters/http/ledger-api';
import {
  cancelPumiDraft,
  confirmPumiDraft,
  fetchPumiDailyUsage,
  queryPumiAssistant,
  recognizeReceipt,
  type ApiPumiAssistantResponseDto,
  type ApiPumiDraftDto,
} from '../../app/adapters/http/pumi-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { useWorkspace } from '../../app/use-workspace';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type JSX,
} from 'react';
import type { LedgerState } from '../../app/models/index';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import {
  formatAnswerFromPayload,
  formatCompareFromPayload,
  formatSuggestionFromPayload,
  prepareReceiptDraft,
  prepareTextDraft,
  type PumiDraftInput,
  type PumiResult,
} from '../../app/domain/phase2-pumi';
import pumiMascot from '../../assets/pumi-card.png';
import { Icon } from '../../components/Button';
import { PumiDraft } from './PumiDraft';
import { ReceiptInput } from './ReceiptInput';
import { CapturePreview } from './CapturePreview';
import { PumiComparison } from './PumiComparison';
import { rewritePromptWithChoice } from './pumi-prompt';
import { usePumiChat } from './usePumiChat';
import type { PumiTurn } from './pumi-chat-context';

export interface PumiConversationProps {
  variant: 'page' | 'panel';
  ledger: LedgerState;
  dispatchFinance: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring: (command: RecurringCommand) => Promise<void>;
  initialMode?: 'text' | 'receipt' | 'capture';
  prefill?: string;
  onOpenBudget?: (suggestion: {
    purposeId: string;
    amount: number;
    actionKind?: 'allocate' | 'transfer';
    fromPurposeId?: string;
  }) => void;
  onOpenManual?: () => void;
  testTools?: boolean;
}

const PUMI_DAILY_LIMIT = 15;

const sandboxSuggestions = [
  'Hôm nay chi 50.000 tiền mặt ăn trưa',
  'Ví Tiền mặt còn bao nhiêu?',
  'Gợi ý ngân sách Ăn uống',
];
const apiSuggestions = [
  'Hôm nay chi 50.000 tiền mặt ăn trưa',
  'Ví Tiền mặt còn bao nhiêu?',
  'Tổng thu chi tháng này',
  'So sánh chi 01–05/11 và 06–11/11',
  'Gợi ý ngân sách Ăn uống',
];

/** Normalizes Vietnamese prompt whitespace and casing.
 * @param value Value supplied by the caller.
 * @returns Computed text.
 */
function normalizePrompt(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

/** Infers draft targets locally when server metadata does not specify them.
 * @param ledger Current ledger snapshot.
 * @param rawText Original text entered by the user.
 * @returns Matched unique source and purpose IDs.
 */
function inferDraftTargets(ledger: LedgerState, rawText: string) {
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
      : matchedSources.length > 1
        ? ''
        : ledger.lastSourceId;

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

// Exported only so unit tests can cover the pure mapping without rendering the component.
/** Maps a backend DraftSummary DTO into the UI draft result model.
 * @param ledger Current owner ledger snapshot.
 * @param draft Server draft DTO.
 * @param fallbackText Original text prompt or receipt label.
 * @param customMessage Optional override message from assistant.
 * @returns Mapped draft result.
 */
// eslint-disable-next-line react-refresh/only-export-components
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
        (!draft.expiresAt && !draft.transactionId && activeManualCount > 1)
      ? ''
      : inferred.sourceId;
  const missing =
    draft.missingFields && draft.missingFields.length > 0
      ? draft.missingFields
      : ([
          !draft.amountVnd && 'số tiền',
          draftType === undefined && 'loại thu/chi',
          !resolvedSourceId && 'ví nguồn',
        ].filter(Boolean) as string[]);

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
            (!draft.expiresAt || draft.goalId || hasTargetCandidates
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
function mapAssistantResponse(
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

/** Render retained Pumi conversation turns and composer inside either the full page or floating panel.
 * @param props Variant, ledger snapshot, command dispatchers and optional initial mode or prefill text.
 * @returns Conversation thread, composer and draft confirmation dialog.
 */
export function PumiConversation({
  variant,
  ledger,
  dispatchFinance,
  dispatchRecurring,
  initialMode = 'text',
  prefill,
  onOpenBudget,
  onOpenManual,
  testTools = false,
}: PumiConversationProps): JSX.Element {
  const { token, refreshAfterWrite, clearSession } = useWorkspace();
  const {
    turns,
    setTurns,
    busy,
    setBusy,
    remoteUsage,
    setRemoteUsage,
    draftText,
    setDraftText,
  } = usePumiChat();
  const inputId = useId();
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<'text' | 'receipt' | 'capture'>(initialMode);
  const suggestions = apiMode ? apiSuggestions : sandboxSuggestions;
  const [editing, setEditing] = useState<string>();
  const [nowMs, setNowMs] = useState(
    /** Initialize current wall-clock timestamp outside render. @returns Epoch milliseconds. */ () =>
      Date.now(),
  );
  const pending = useRef(false);
  const receiptRequest = useRef<{ key: string; id: string } | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const appliedPrefillRef = useRef<string | undefined>(undefined);

  const today = getScenarioDate();
  const usedToday = apiMode
    ? (remoteUsage?.used ?? 0)
    : ledger.pumiUsage.filter(
        /** Counts today's sandbox Pumi turns. @param item Usage record. @returns Same-day flag. */ (
          item,
        ) => item.date === today,
      ).length;
  const usageLimit = remoteUsage?.limit ?? PUMI_DAILY_LIMIT;
  const quotaExhausted = usedToday >= usageLimit;

  const active = turns.find(
    /** Find edited turn. @param turn Conversation turn. @returns Match. */ (
      turn,
    ) => turn.id === editing,
  );

  useEffect(
    /** Apply an explicit prefill prompt without sending automatically. @returns Nothing. */ () => {
      if (prefill && prefill !== appliedPrefillRef.current) {
        appliedPrefillRef.current = prefill;
        setDraftText(prefill);
      }
    },
    [prefill, setDraftText],
  );

  useEffect(
    /** Keep draft expiration clock fresh without impure render calls. @returns Cleanup interval. */ () => {
      const timer = window.setInterval(
        /** Refresh wall-clock epoch ms. @returns Nothing. */ () => {
          setNowMs(Date.now());
        },
        30_000,
      );
      return /** Clear clock interval on unmount. @returns Nothing. */ () => {
        window.clearInterval(timer);
      };
    },
    [],
  );

  useEffect(
    /** Synchronize API daily usage count into shared PumiChatContext. @returns Cleanup callback. */ () => {
      if (!apiMode) return;
      let alive = true;
      void fetchPumiDailyUsage(token)
        .then(
          /** Store latest daily usage count. @param count Accepted count today. @returns Nothing. */ (
            count,
          ) => {
            if (alive) setRemoteUsage({ used: count, limit: PUMI_DAILY_LIMIT });
          },
        )
        .catch(
          /** Clears session on 401 and ignores other background usage read errors. @param caught Rejection reason. @returns Undefined. */ (
            caught,
          ) => {
            if (caught instanceof ApiError && caught.status === 401) {
              void clearSession();
            }
            return undefined;
          },
        );
      return /** Mark unmounted to ignore stale fetches. @returns Nothing. */ () => {
        alive = false;
      };
    },
    [token, setRemoteUsage, clearSession],
  );

  useEffect(
    /** Follow new turns only while reader stays near the bottom. @returns Nothing. */ () => {
      if (nearBottom.current && thread.current)
        thread.current.scrollTop = thread.current.scrollHeight;
    },
    [turns],
  );

  /** Patch a single retained turn.
   * @param id Turn identity.
   * @param patch Changed fields.
   * @returns Nothing.
   */
  function update(id: string, patch: Partial<PumiTurn>): void {
    setTurns(
      /** Preserve unrelated messages. @param current Current turns. @returns Updated conversation. */ (
        current,
      ) =>
        current.map(
          /** Patch matching message. @param turn Retained turn. @returns Turn. */ (
            turn,
          ) => (turn.id === id ? { ...turn, ...patch } : turn),
        ),
    );
  }

  /** Persist the same usage receipt on retry and expose only accepted results.
   * @param turn New or failed turn.
   * @param prepared Prepared local response.
   * @returns Completion.
   */
  async function process(turn: PumiTurn, prepared: PumiResult): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    update(turn.id, { status: 'pending', error: undefined });
    try {
      if (apiMode) {
        if (turn.kind === 'receipt')
          throw new Error('Chọn lại ảnh hóa đơn để thử nhận diện.');
        const response = await queryPumiAssistant(token, turn.id, turn.text);
        const mapped = mapAssistantResponse(ledger, response, turn.text);
        setRemoteUsage({ used: response.usageToday, limit: PUMI_DAILY_LIMIT });
        const alreadyConfirmed =
          response.kind === 'draft' && Boolean(response.draft?.transactionId);
        update(turn.id, {
          result: mapped.result,
          status: alreadyConfirmed ? 'saved' : 'ready',
          remoteDraftId: mapped.remoteDraftId,
          ...(mapped.result.kind === 'compare' && mapped.comparisonMessage
            ? {
                comparisonState: {
                  first: mapped.result.first,
                  second: mapped.result.second,
                  comparisonPurpose: mapped.result.purposeId ?? '',
                  comparisonSource: mapped.result.sourceId ?? '',
                  scopeLabel: mapped.result.scopeLabel ?? '',
                  comparison: mapped.comparisonMessage,
                  compareFacts: mapped.result.compareFacts,
                  error: '',
                },
              }
            : {}),
        });
        setMode('text');
        return;
      }
      if (prepared.kind !== 'clarify' || turn.kind === 'receipt')
        await dispatchRecurring({
          type: 'recordPumiUsage',
          kind: turn.kind,
          fingerprint: turn.fingerprint,
          requestId: turn.id,
        });
      update(turn.id, { result: prepared, status: 'ready' });
      setMode('text');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await clearSession();
        return;
      }
      update(turn.id, {
        result: prepared,
        status: 'failed',
        error:
          error instanceof Error ? error.message : 'Chưa xử lý được yêu cầu',
      });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  /** Append one request without storing uploaded bytes.
   * @param label Visible user input.
   * @param prepared Domain response.
   * @param fingerprint Request content identity.
   * @param kind Usage class.
   * @returns Completion.
   */
  async function append(
    label: string,
    prepared: PumiResult,
    fingerprint: string,
    kind: 'text' | 'receipt',
  ): Promise<void> {
    if (pending.current) return;
    const turn: PumiTurn = {
      id: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      text: label,
      result: prepared,
      status: 'pending',
      fingerprint,
      kind,
    };
    setTurns(
      /** Append in chronological order. @param current Retained messages. @returns Updated messages. */ (
        current,
      ) => [...current, turn],
    );
    setMode('text');
    await process(turn, prepared);
  }

  /** Send supported input through the backend assistant or local domain catalog.
   * @param event Form submission.
   * @returns Completion.
   */
  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!draftText.trim() || pending.current) return;
    const value = draftText.trim();
    setDraftText('');
    await append(
      value,
      prepareTextDraft(ledger, value),
      value.replace(/\s+/g, ' ').toLocaleLowerCase('vi'),
      'text',
    );
  }

  /** Recognize receipt content via Gemini API in API mode or sample catalog in sandbox mode.
   * @param sample Catalog identity.
   * @param fingerprint Content hash.
   * @param file Receipt image blob to submit in API mode.
   * @returns Completion.
   */
  async function receipt(
    sample: 'meal' | 'book' | 'unknown',
    fingerprint: string,
    file: Blob,
  ): Promise<void> {
    if (apiMode) {
      if (pending.current) return;
      pending.current = true;
      setBusy(true);
      try {
        const digest = await crypto.subtle.digest(
          'SHA-256',
          await file.arrayBuffer(),
        );
        const key = Array.from(
          new Uint8Array(digest),
          /** Formats one hash byte as two hex characters. @param b Byte value. @returns Two-character hex string. */ (
            b,
          ) => b.toString(16).padStart(2, '0'),
        ).join('');
        if (receiptRequest.current?.key !== key) {
          receiptRequest.current = { key, id: crypto.randomUUID() };
        }
        const id = receiptRequest.current.id;
        const draft = await recognizeReceipt(token, id, file);
        const missing = [
          !draft.amountVnd && 'số tiền',
          !draft.receiptDate && 'ngày',
          draft.isExpense == null && 'loại thu/chi',
          !draft.merchant && 'nơi bán',
        ].filter(Boolean) as string[];
        const result = mapServerDraftToResult(
          ledger,
          draft,
          'Ảnh hóa đơn',
          missing.length
            ? `Chưa đọc được ${missing.join(', ')}. Hãy kiểm tra và bổ sung trước khi ghi sổ.`
            : 'Kiểm tra số tiền, ngày, loại giao dịch và nơi bán trước khi ghi sổ.',
        );
        result.draft.missingFields = missing;
        setTurns(
          /** Appends the recognized receipt turn to the conversation. @param current Retained messages. @returns Updated messages. */ (
            current,
          ) => [
            ...current,
            {
              id,
              operationId: crypto.randomUUID(),
              text: 'Ảnh hóa đơn',
              result,
              remoteDraftId: draft.id,
              status: 'ready',
              fingerprint: key,
              kind: 'receipt',
            },
          ],
        );
        receiptRequest.current = null;
        setMode('text');
        void fetchPumiDailyUsage(token)
          .then(
            /** Sync latest usage count after OCR. @param count Usage count. @returns Nothing. */ (
              count,
            ) => setRemoteUsage({ used: count, limit: PUMI_DAILY_LIMIT }),
          )
          .catch(
            /** Handles a rejected asynchronous operation. @param caught Error. @returns Recovery result, if any. */ (
              caught,
            ) => {
              if (caught instanceof ApiError && caught.status === 401) {
                void clearSession();
              }
              return undefined;
            },
          );
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 401) {
          await clearSession();
          return;
        }
        throw caught;
      } finally {
        pending.current = false;
        setBusy(false);
      }
      return;
    }
    await append(
      'Ảnh hóa đơn',
      prepareReceiptDraft(ledger, sample),
      fingerprint,
      'receipt',
    );
  }

  /** Persist one reviewed command with a stable operation identity.
   * @param turn Draft turn.
   * @param command Shared editor command.
   * @returns Completion; rejects persistence errors.
   */
  async function save(turn: PumiTurn, command: FinanceCommand): Promise<void> {
    if (apiMode) {
      const id = turn.remoteDraftId;
      if (
        !id ||
        (command.type !== 'recordExpense' && command.type !== 'recordIncome')
      )
        throw new Error('Không tìm thấy bản nháp trên máy chủ.');
      let confirmed: ApiPumiDraftDto;
      try {
        confirmed = await confirmPumiDraft(token, id, {
          sourceWalletId: command.sourceId,
          purposeWalletId: command.purposeId || null,
          goalId: command.goalId || null,
          isExpense: command.type === 'recordExpense',
          amountVnd: command.amount,
          note: command.note,
          occurredAt: resolveOccurredAt(command.date, command.time),
        });
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 401) {
          await clearSession();
          return;
        }
        throw caught;
      }
      const recordedDraft: PumiDraftInput = {
        type:
          confirmed.isExpense === false
            ? 'recordIncome'
            : confirmed.isExpense === true
              ? 'recordExpense'
              : command.type,
        amount: confirmed.amountVnd ?? command.amount,
        sourceId: confirmed.sourceWalletId ?? command.sourceId,
        purposeId:
          confirmed.isExpense === false
            ? undefined
            : (confirmed.purposeWalletId ??
              (confirmed.goalId ? undefined : command.purposeId)),
        goalId:
          confirmed.isExpense === false
            ? undefined
            : (confirmed.goalId ?? command.goalId),
        date: confirmed.occurredDate ?? command.date,
        note: confirmed.note ?? command.note,
        origin: 'pumi',
      };
      update(turn.id, {
        status: 'saved',
        ...(turn.result?.kind === 'draft'
          ? {
              result: {
                ...turn.result,
                draft: recordedDraft,
              },
            }
          : {}),
      });
      setEditing(undefined);
      setMode('text');
      await refreshAfterWrite();
      return;
    } else await dispatchFinance({ ...command, operationId: turn.operationId });
    update(turn.id, {
      status: 'saved',
      ...(turn.result?.kind === 'draft' &&
      (command.type === 'recordExpense' || command.type === 'recordIncome')
        ? { result: { ...turn.result, draft: { ...command, origin: 'pumi' } } }
        : {}),
    });
    setEditing(undefined);
    setMode('text');
  }

  /** Cancels the server-side draft and updates the conversation when it succeeds.
   * @param turn Current turn in the Pumi conversation.
   * @returns Promise that settles when the operation finishes.
   */
  async function cancel(turn: PumiTurn): Promise<void> {
    update(turn.id, { error: undefined });
    try {
      if (turn.remoteDraftId) await cancelPumiDraft(token, turn.remoteDraftId);
      update(turn.id, { status: 'cancelled', error: undefined });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await clearSession();
        return;
      }
      update(turn.id, {
        error:
          error instanceof Error ? error.message : 'Chưa hủy được bản nháp.',
      });
    }
  }

  /** Selects a candidate source wallet on an ambiguous draft turn before confirmation.
   * @param turn Draft turn to update.
   * @param sourceId Selected source wallet ID.
   * @returns No value.
   */
  function pickDraftSource(turn: PumiTurn, sourceId: string): void {
    if (turn.result?.kind !== 'draft') return;
    update(turn.id, {
      result: {
        ...turn.result,
        draft: {
          ...turn.result.draft,
          sourceId,
          missingFields: (turn.result.draft.missingFields ?? []).filter(
            /** Removes the resolved wallet field from missing list. @param field Missing field label. @returns Keep flag. */ (
              field,
            ) => field !== 'ví nguồn',
          ),
        },
      },
    });
  }

  /** Selects a candidate purpose wallet on an ambiguous draft turn and clears goalId.
   * @param turn Draft turn to update.
   * @param purposeId Selected purpose wallet ID.
   * @returns No value.
   */
  function pickDraftPurpose(turn: PumiTurn, purposeId: string): void {
    if (turn.result?.kind !== 'draft') return;
    update(turn.id, {
      result: {
        ...turn.result,
        draft: {
          ...turn.result.draft,
          purposeId,
          goalId: undefined,
          missingFields: (turn.result.draft.missingFields ?? []).filter(
            /** Removes resolved purpose/goal fields from missing list. @param field Missing field label. @returns Keep flag. */ (
              field,
            ) =>
              field !== 'ví mục đích' &&
              field !== 'mục đích' &&
              field !== 'mục tiêu',
          ),
        },
      },
    });
  }

  /** Selects a candidate savings goal on an ambiguous draft turn and clears purposeId.
   * @param turn Draft turn to update.
   * @param goalId Selected goal ID.
   * @returns No value.
   */
  function pickDraftGoal(turn: PumiTurn, goalId: string): void {
    if (turn.result?.kind !== 'draft') return;
    update(turn.id, {
      result: {
        ...turn.result,
        draft: {
          ...turn.result.draft,
          goalId,
          purposeId: undefined,
          missingFields: (turn.result.draft.missingFields ?? []).filter(
            /** Removes resolved purpose/goal fields from missing list. @param field Missing field label. @returns Keep flag. */ (
              field,
            ) =>
              field !== 'ví mục đích' &&
              field !== 'mục đích' &&
              field !== 'mục tiêu',
          ),
        },
      },
    });
  }

  /** Rewrites the composer input with a clicked clarify candidate and focuses it without sending.
   * @param prompt Original user prompt.
   * @param candidates Candidate display names in the same group.
   * @param chosen Chosen display name.
   * @returns No value.
   */
  function pickClarifyCandidate(
    prompt: string,
    candidates: string[],
    chosen: string,
  ): void {
    setDraftText(rewritePromptWithChoice(prompt, candidates, chosen));
    composerRef.current?.focus();
  }

  return (
    <>
      <div
        className={`pumi-thread${variant === 'panel' ? ' pumi-thread--panel' : ''}`}
        ref={thread}
        role="log"
        aria-label="Hội thoại với Pumi"
        aria-live="polite"
        onScroll={
          /** Remember whether scrolling should follow a response. @param event Scroll event. @returns Nothing. */ (
            event,
          ) => {
            const node = event.currentTarget;
            nearBottom.current =
              node.scrollHeight - node.scrollTop - node.clientHeight < 96;
          }
        }
      >
        {!turns.length && (
          <div className="pumi-empty">
            <img
              className="pumi-empty-mascot"
              src={pumiMascot}
              alt=""
              width={104}
              height={126}
            />
            <h2>Bạn muốn kiểm tra điều gì?</h2>

            <div className="pumi-samples" aria-label="Câu mẫu">
              {suggestions.map(
                /** Offer concise supported prompts. @param sample Supported text. @returns Control. */ (
                  sample,
                ) => (
                  <button
                    key={sample}
                    type="button"
                    className="button-secondary"
                    onClick={
                      /** Fill an editable prompt. @returns Nothing. */ () =>
                        setDraftText(sample)
                    }
                  >
                    {sample}
                  </button>
                ),
              )}
            </div>
          </div>
        )}
        {turns.map(
          /** Render both sides of one request with retained state. @param turn Conversation turn. @returns Message pair. */ (
            turn,
          ) => {
            const isExpired =
              turn.result?.kind === 'draft' &&
              Boolean(
                turn.result.draft.expiresAt &&
                Date.parse(turn.result.draft.expiresAt) <= nowMs,
              );
            return (
              <div key={turn.id} className="pumi-turn">
                <div className="pumi-message pumi-message--user">
                  <span className="sr-only">Bạn: </span>
                  {turn.text}
                </div>
                <div className="pumi-message pumi-message--assistant pumi-answer">
                  <img
                    className="pumi-bot-avatar"
                    src={pumiMascot}
                    alt=""
                    width={30}
                    height={36}
                  />
                  <div className="pumi-bubble">
                    <span className="sr-only">Pumi: </span>
                    {turn.status === 'pending' ? (
                      <div className="pumi-typing" role="status">
                        <i aria-hidden="true" />
                        <i aria-hidden="true" />
                        <i aria-hidden="true" />
                        <span className="sr-only">Đang xử lý…</span>
                      </div>
                    ) : turn.status === 'failed' ? (
                      <>
                        <p role="alert">{turn.error}</p>
                        <button
                          className="button-secondary"
                          disabled={busy}
                          onClick={
                            /** Retry the same usage identity. @returns Nothing. */ () => {
                              if (turn.result) void process(turn, turn.result);
                            }
                          }
                        >
                          Thử lại yêu cầu
                        </button>
                      </>
                    ) : (
                      turn.result && (
                        <>
                          <p>{turn.result.message}</p>
                          {turn.result.kind === 'draft' && (
                            <div
                              className={`pumi-draft${turn.status === 'cancelled' ? ' pumi-draft--cancelled' : ''}`}
                            >
                              <h2>Giao dịch nháp</h2>
                              <p>
                                {!turn.result.draft.type
                                  ? 'Chưa xác định loại Thu/Chi, '
                                  : ''}
                                {turn.result.draft.amount > 0
                                  ? `${turn.result.draft.amount.toLocaleString('vi-VN')} ₫`
                                  : 'Chưa xác định số tiền'}
                                , {turn.result.draft.note},{' '}
                                {turn.result.draft.date}
                              </p>
                              {turn.status !== 'cancelled' &&
                                turn.result.draft.candidateSources &&
                                (turn.result.draft.candidateSources.length >
                                  1 ||
                                  (!turn.result.draft.sourceId &&
                                    turn.result.draft.candidateSources.length >
                                      0)) && (
                                  <div className="phase2-actions">
                                    {turn.result.draft.candidateSources.map(
                                      /** Renders one selectable wallet option for an ambiguous draft. @param option Wallet option. @returns Selection button. */ (
                                        option,
                                      ) => (
                                        <button
                                          key={option.id}
                                          type="button"
                                          className={
                                            turn.result?.kind === 'draft' &&
                                            turn.result.draft.sourceId ===
                                              option.id
                                              ? 'button-primary'
                                              : 'button-secondary'
                                          }
                                          disabled={
                                            turn.status !== 'ready' ||
                                            busy ||
                                            isExpired
                                          }
                                          onClick={
                                            /** Picks the selected source wallet for this draft. @returns No value. */ () =>
                                              pickDraftSource(turn, option.id)
                                          }
                                        >
                                          Chọn ví: {option.name}
                                        </button>
                                      ),
                                    )}
                                  </div>
                                )}
                              {turn.status !== 'cancelled' &&
                                turn.result.draft.candidatePurposes &&
                                turn.result.draft.candidatePurposes.length >
                                  0 && (
                                  <div className="phase2-actions">
                                    {turn.result.draft.candidatePurposes.map(
                                      /** Renders one selectable purpose option for an ambiguous draft. @param option Purpose option. @returns Selection button. */ (
                                        option,
                                      ) => (
                                        <button
                                          key={option.id}
                                          type="button"
                                          className={
                                            turn.result?.kind === 'draft' &&
                                            turn.result.draft.purposeId ===
                                              option.id
                                              ? 'button-primary'
                                              : 'button-secondary'
                                          }
                                          disabled={
                                            turn.status !== 'ready' ||
                                            busy ||
                                            isExpired
                                          }
                                          onClick={
                                            /** Picks the selected purpose wallet for this draft. @returns No value. */ () =>
                                              pickDraftPurpose(turn, option.id)
                                          }
                                        >
                                          Chọn mục đích: {option.name}
                                        </button>
                                      ),
                                    )}
                                  </div>
                                )}
                              {turn.status !== 'cancelled' &&
                                turn.result.draft.candidateGoals &&
                                turn.result.draft.candidateGoals.length > 0 && (
                                  <div className="phase2-actions">
                                    {turn.result.draft.candidateGoals.map(
                                      /** Renders one selectable goal option for an ambiguous draft. @param option Goal option. @returns Selection button. */ (
                                        option,
                                      ) => (
                                        <button
                                          key={option.id}
                                          type="button"
                                          className={
                                            turn.result?.kind === 'draft' &&
                                            turn.result.draft.goalId ===
                                              option.id
                                              ? 'button-primary'
                                              : 'button-secondary'
                                          }
                                          disabled={
                                            turn.status !== 'ready' ||
                                            busy ||
                                            isExpired
                                          }
                                          onClick={
                                            /** Picks the selected savings goal for this draft. @returns No value. */ () =>
                                              pickDraftGoal(turn, option.id)
                                          }
                                        >
                                          Chọn mục tiêu: {option.name}
                                        </button>
                                      ),
                                    )}
                                  </div>
                                )}
                              {turn.error && <p role="alert">{turn.error}</p>}
                              {turn.status === 'cancelled' ? (
                                <p role="status">
                                  <span className="phase2-badge phase2-badge--closed">
                                    Đã hủy
                                  </span>
                                </p>
                              ) : (
                                <>
                                  <p role="status">
                                    {turn.status === 'saved'
                                      ? 'Đã ghi giao dịch'
                                      : isExpired
                                        ? 'Nháp hóa đơn đã hết hạn (quá 24 giờ)'
                                        : 'Chưa ghi vào sổ'}
                                  </p>
                                  <div className="phase2-actions">
                                    <button
                                      className="button-primary"
                                      disabled={
                                        turn.status !== 'ready' ||
                                        busy ||
                                        isExpired
                                      }
                                      onClick={
                                        /** Require shared validation and explicit confirmation. @returns Nothing. */ () =>
                                          setEditing(turn.id)
                                      }
                                    >
                                      Kiểm tra và xác nhận
                                    </button>
                                    <button
                                      className="button-secondary"
                                      disabled={turn.status !== 'ready' || busy}
                                      onClick={
                                        /** Discard only this draft. @returns Nothing. */ () =>
                                          void cancel(turn)
                                      }
                                    >
                                      Hủy nháp
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          )}
                          {turn.result.kind === 'compare' && (
                            <PumiComparison
                              ledger={ledger}
                              result={turn.result}
                              token={token}
                              onUnauthorized={
                                /** Clears expired session when comparison API returns 401. @returns Nothing. */ () => {
                                  void clearSession();
                                }
                              }
                              onUsageUpdate={
                                /** Update remote usage count from comparison requests. @param count Updated usage count. @returns Nothing. */ (
                                  count,
                                ) =>
                                  setRemoteUsage({
                                    used: count,
                                    limit: PUMI_DAILY_LIMIT,
                                  })
                              }
                              state={
                                turn.comparisonState ?? {
                                  first: turn.result.first,
                                  second: turn.result.second,
                                  comparisonPurpose:
                                    turn.result.purposeId ?? '',
                                  comparisonSource: turn.result.sourceId ?? '',
                                  scopeLabel: turn.result.scopeLabel ?? '',
                                  comparison: '',
                                  compareFacts: turn.result.compareFacts,
                                  error: '',
                                }
                              }
                              onChange={
                                /** Retain comparison edits with the conversation across route changes. @param patch Updated controls or result. @returns Nothing. */ (
                                  patch,
                                ) => {
                                  if (turn.result?.kind === 'compare')
                                    update(turn.id, {
                                      comparisonState: {
                                        first: turn.result.first,
                                        second: turn.result.second,
                                        comparisonPurpose:
                                          turn.result.purposeId ?? '',
                                        comparisonSource:
                                          turn.result.sourceId ?? '',
                                        scopeLabel:
                                          turn.result.scopeLabel ?? '',
                                        comparison: '',
                                        compareFacts: turn.result.compareFacts,
                                        error: '',
                                        ...turn.comparisonState,
                                        ...patch,
                                      },
                                    });
                                }
                              }
                            />
                          )}
                          {turn.result.kind === 'answer' &&
                            turn.result.answerFacts && (
                              <dl
                                className="pumi-facts"
                                aria-label="Dữ kiện tài chính"
                              >
                                <dt>Phạm vi</dt>
                                <dd>{turn.result.answerFacts.scopeLabel}</dd>
                                {turn.result.answerFacts.startOn &&
                                  turn.result.answerFacts.endOnInclusive && (
                                    <>
                                      <dt>Kỳ thống kê</dt>
                                      <dd>
                                        {turn.result.answerFacts.startOn} →{' '}
                                        {turn.result.answerFacts.endOnInclusive}
                                      </dd>
                                    </>
                                  )}
                                {turn.result.answerFacts.totalIncomeVnd !==
                                  null &&
                                  turn.result.answerFacts.totalIncomeVnd !==
                                    undefined && (
                                    <>
                                      <dt>Tổng thu</dt>
                                      <dd>
                                        {turn.result.answerFacts.totalIncomeVnd.toLocaleString(
                                          'vi-VN',
                                        )}{' '}
                                        ₫
                                      </dd>
                                    </>
                                  )}
                                {turn.result.answerFacts.totalExpenseVnd !==
                                  null &&
                                  turn.result.answerFacts.totalExpenseVnd !==
                                    undefined && (
                                    <>
                                      <dt>Tổng chi</dt>
                                      <dd>
                                        {turn.result.answerFacts.totalExpenseVnd.toLocaleString(
                                          'vi-VN',
                                        )}{' '}
                                        ₫
                                      </dd>
                                    </>
                                  )}
                                {turn.result.answerFacts.wallets.map(
                                  /** Renders typed wallet balance or remaining fact. @param w Wallet balance fact DTO. @returns Definition pair. */ (
                                    w,
                                  ) => (
                                    <div
                                      key={w.walletId}
                                      className="pumi-fact-wallet"
                                    >
                                      <dt>{w.name}</dt>
                                      <dd>
                                        {w.isUnknown
                                          ? `Chưa rõ (${w.statusNote ?? 'chờ đối soát'})`
                                          : w.walletKind === 'purpose'
                                            ? `Thực cấp ${(w.allocatedVnd ?? 0).toLocaleString('vi-VN')} ₫, đã chi ${(w.spentVnd ?? 0).toLocaleString('vi-VN')} ₫, còn lại ${(w.remainingVnd ?? 0).toLocaleString('vi-VN')} ₫`
                                            : `${(w.balanceVnd ?? 0).toLocaleString('vi-VN')} ₫`}
                                      </dd>
                                    </div>
                                  ),
                                )}
                                {turn.result.answerFacts.hasUnknownData && (
                                  <>
                                    <dt>Trạng thái dữ liệu</dt>
                                    <dd>
                                      {turn.result.answerFacts.unknownReason ??
                                        'Dữ liệu chưa xác nhận đầy đủ'}
                                    </dd>
                                  </>
                                )}
                              </dl>
                            )}
                          {turn.result.kind === 'answer' &&
                            turn.result.suggestionFacts && (
                              <dl
                                className="pumi-facts"
                                aria-label="Dữ kiện gợi ý ngân sách"
                              >
                                {turn.result.suggestionFacts.periodStart &&
                                  turn.result.suggestionFacts.periodEnd && (
                                    <>
                                      <dt>Kỳ ngân sách</dt>
                                      <dd>
                                        {
                                          turn.result.suggestionFacts
                                            .periodStart
                                        }{' '}
                                        →{' '}
                                        {turn.result.suggestionFacts.periodEnd}
                                      </dd>
                                    </>
                                  )}
                                <dt>Số dư xác nhận</dt>
                                <dd>
                                  {turn.result.suggestionFacts.confirmedBalanceVnd.toLocaleString(
                                    'vi-VN',
                                  )}{' '}
                                  ₫
                                </dd>
                                <dt>Chưa phân bổ khả dụng</dt>
                                <dd>
                                  {turn.result.suggestionFacts.availableUnallocatedVnd.toLocaleString(
                                    'vi-VN',
                                  )}{' '}
                                  ₫
                                </dd>
                                {turn.result.suggestionFacts.shortfallVnd >
                                  0 && (
                                  <>
                                    <dt>Thiếu hụt</dt>
                                    <dd>
                                      {turn.result.suggestionFacts.shortfallVnd.toLocaleString(
                                        'vi-VN',
                                      )}{' '}
                                      ₫
                                    </dd>
                                  </>
                                )}
                                <dt>Đề xuất áp dụng</dt>
                                <dd>
                                  {turn.result.suggestionFacts.canApply &&
                                  turn.result.suggestionFacts.suggestedAmountVnd
                                    ? `${turn.result.suggestionFacts.actionKind === 'transfer' ? 'Điều chuyển' : 'Phân bổ'} ${turn.result.suggestionFacts.suggestedAmountVnd.toLocaleString('vi-VN')} ₫${turn.result.suggestionFacts.fromPurposeName ? ` từ ${turn.result.suggestionFacts.fromPurposeName}` : ''} sang ${turn.result.suggestionFacts.targetPurposeName ?? ''}`
                                    : `Không áp dụng (${turn.result.suggestionFacts.basis})`}
                                </dd>
                              </dl>
                            )}
                          {turn.result.kind === 'answer' &&
                            turn.result.canAllocate &&
                            turn.result.allocation &&
                            onOpenBudget && (
                              <button
                                className="button-primary"
                                onClick={
                                  /** Open existing editable allocation flow. @returns Nothing. */ () => {
                                    if (
                                      turn.result?.kind === 'answer' &&
                                      turn.result.allocation
                                    )
                                      onOpenBudget(turn.result.allocation);
                                  }
                                }
                              >
                                Mở Phân bổ để kiểm tra
                              </button>
                            )}
                          {turn.result.kind === 'clarify' && (
                            <>
                              {turn.result.candidateWallets &&
                                turn.result.candidateWallets.length > 0 && (
                                  <div className="phase2-actions">
                                    {turn.result.candidateWallets.map(
                                      /** Renders one wallet candidate chip for clarify turns. @param option Wallet option. @returns Candidate button. */ (
                                        option,
                                      ) => (
                                        <button
                                          key={option.id}
                                          type="button"
                                          className="button-secondary"
                                          disabled={busy}
                                          onClick={
                                            /** Rewrites composer with chosen wallet name without sending. @returns Nothing. */ () =>
                                              pickClarifyCandidate(
                                                turn.text,
                                                (turn.result?.kind === 'clarify'
                                                  ? (turn.result
                                                      .candidateWallets ?? [])
                                                  : []
                                                ).map(
                                                  /** Extracts option name. @param item Option. @returns Name. */ (
                                                    item,
                                                  ) => item.name,
                                                ),
                                                option.name,
                                              )
                                          }
                                        >
                                          Chọn ví: {option.name}
                                        </button>
                                      ),
                                    )}
                                  </div>
                                )}
                              {turn.result.candidatePurposes &&
                                turn.result.candidatePurposes.length > 0 && (
                                  <div className="phase2-actions">
                                    {turn.result.candidatePurposes.map(
                                      /** Renders one purpose candidate chip for clarify turns. @param option Purpose option. @returns Candidate button. */ (
                                        option,
                                      ) => (
                                        <button
                                          key={option.id}
                                          type="button"
                                          className="button-secondary"
                                          disabled={busy}
                                          onClick={
                                            /** Rewrites composer with chosen purpose name without sending. @returns Nothing. */ () =>
                                              pickClarifyCandidate(
                                                turn.text,
                                                (turn.result?.kind === 'clarify'
                                                  ? (turn.result
                                                      .candidatePurposes ?? [])
                                                  : []
                                                ).map(
                                                  /** Extracts option name. @param item Option. @returns Name. */ (
                                                    item,
                                                  ) => item.name,
                                                ),
                                                option.name,
                                              )
                                          }
                                        >
                                          Chọn mục đích: {option.name}
                                        </button>
                                      ),
                                    )}
                                  </div>
                                )}
                              {turn.result.candidateGoals &&
                                turn.result.candidateGoals.length > 0 && (
                                  <div className="phase2-actions">
                                    {turn.result.candidateGoals.map(
                                      /** Renders one goal candidate chip for clarify turns. @param option Goal option. @returns Candidate button. */ (
                                        option,
                                      ) => (
                                        <button
                                          key={option.id}
                                          type="button"
                                          className="button-secondary"
                                          disabled={busy}
                                          onClick={
                                            /** Rewrites composer with chosen goal name without sending. @returns Nothing. */ () =>
                                              pickClarifyCandidate(
                                                turn.text,
                                                (turn.result?.kind === 'clarify'
                                                  ? (turn.result
                                                      .candidateGoals ?? [])
                                                  : []
                                                ).map(
                                                  /** Extracts option name. @param item Option. @returns Name. */ (
                                                    item,
                                                  ) => item.name,
                                                ),
                                                option.name,
                                              )
                                          }
                                        >
                                          Chọn mục tiêu: {option.name}
                                        </button>
                                      ),
                                    )}
                                  </div>
                                )}
                              {onOpenManual && (
                                <button
                                  className="button-secondary"
                                  onClick={onOpenManual}
                                >
                                  Nhập giao dịch thủ công
                                </button>
                              )}
                            </>
                          )}
                        </>
                      )
                    )}
                  </div>
                </div>
              </div>
            );
          },
        )}
      </div>
      <div
        className={`pumi-composer${variant === 'panel' ? ' pumi-composer--panel' : ''}`}
      >
        {mode === 'receipt' && (
          <ReceiptInput
            onCancel={
              /** Release attachment component and its object URL. @returns Nothing. */ () =>
                setMode('text')
            }
            onRecognize={receipt}
          />
        )}
        {mode === 'capture' && (
          <CapturePreview
            testTools={testTools}
            disabled={quotaExhausted}
            disabledReason="Đã hết 15 lượt Pumi hôm nay"
            onCancel={
              /** Leave capture preview. @returns Nothing. */ () =>
                setMode('text')
            }
            onUpload={
              /** Switch to upload. @returns Nothing. */ () =>
                setMode('receipt')
            }
            onUse={
              /** Prepare the reviewed receipt image. @param sample Known receipt. @param file Captured receipt blob. @returns Completion. */ (
                sample,
                file,
              ) => receipt(sample, `capture:${sample}`, file)
            }
          />
        )}
        <form onSubmit={submit}>
          <label className="sr-only" htmlFor={inputId}>
            Yêu cầu của bạn
          </label>
          <textarea
            ref={composerRef}
            id={inputId}
            rows={2}
            maxLength={500}
            value={draftText}
            onChange={
              /** Edit the current message. @param event Input event. @returns Nothing. */ (
                event,
              ) => setDraftText(event.target.value)
            }
            placeholder={
              apiMode
                ? 'Hôm nay chi 50.000 tiền mặt ăn trưa'
                : 'Ví Tiền mặt còn bao nhiêu?'
            }
          />
          <div className="pumi-composer-actions">
            <button
              type="button"
              className="pumi-attachment-button"
              aria-label="Tải ảnh hóa đơn"
              title="Tải ảnh hóa đơn"
              aria-pressed={mode === 'receipt'}
              disabled={busy}
              onClick={
                /** Attach a local image. @returns Nothing. */ () =>
                  setMode(mode === 'receipt' ? 'text' : 'receipt')
              }
            >
              <Icon name="image" />
            </button>
            <button
              type="button"
              className="pumi-attachment-button"
              aria-label={
                quotaExhausted ? 'Đã hết 15 lượt Pumi hôm nay' : 'Chụp hóa đơn'
              }
              title={
                quotaExhausted ? 'Đã hết 15 lượt Pumi hôm nay' : 'Chụp hóa đơn'
              }
              aria-pressed={mode === 'capture'}
              disabled={busy || quotaExhausted}
              onClick={
                /** Open camera capture preview. @returns Nothing. */ () => {
                  if (quotaExhausted) return;
                  setMode(mode === 'capture' ? 'text' : 'capture');
                }
              }
            >
              <Icon name="camera" />
            </button>
            <button
              className="button-primary"
              disabled={busy || !draftText.trim()}
            >
              {busy ? 'Đang xử lý…' : 'Gửi yêu cầu'}
            </button>
          </div>
        </form>
      </div>
      {active?.result?.kind === 'draft' && active.status === 'ready' && (
        <PumiDraft
          ledger={ledger}
          draft={active.result.draft}
          onClose={
            /** Close editing while retaining the draft card. @returns Nothing. */ () =>
              setEditing(undefined)
          }
          onSave={
            /** Confirm the current draft once. @param command Reviewed command. @returns Completion. */ (
              command,
            ) => save(active, command)
          }
        />
      )}
    </>
  );
}
