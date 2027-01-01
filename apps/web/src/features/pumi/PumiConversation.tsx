/** Purpose: Provide the shared session-only Pumi conversation thread, draft confirmation, receipt capture and composer for page and floating panel views. */
import { flushSync } from 'react-dom';
import { resolveOccurredAt } from '../../app/adapters/http/ledger-api';
import {
  cancelPumiDraft,
  confirmPumiDraft,
  fetchPumiDailyUsage,
  forgetPumiConversation,
  queryPumiAssistant,
  recognizeReceipt,
  type ApiPumiDraftDto,
} from '../../app/adapters/http/pumi-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { resolveDemoTools } from '../../app/platform/demo-tools';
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
  getLedgerPumiStreak,
  prepareReceiptDraft,
  prepareTextDraft,
  type PumiDraftInput,
  type PumiResult,
} from '../../app/domain/phase2-pumi';
import { Icon } from '../../components/Button';
import { PumiDraft } from './PumiDraft';
import { PumiInsightStrip } from './PumiInsightStrip';
import { PumiStreak } from './PumiStreak';
import { ReceiptInput } from './ReceiptInput';
import { CapturePreview } from './CapturePreview';
import { PumiTurnCard, type PumiDraftTarget } from './PumiTurnCard';
import {
  PUMI_DAILY_LIMIT,
  buildApiSuggestions,
  mapAssistantResponse,
  mapServerDraftToResult,
  sandboxSuggestions,
} from './pumi-mapper';
import { rewritePromptWithChoice } from './pumi-prompt';
import { usePumiChat } from './usePumiChat';
import type { PumiTurn } from './pumi-chat-context';

// Exported only so unit tests can cover the pure mapping without rendering the component.
// eslint-disable-next-line react-refresh/only-export-components
export { mapServerDraftToResult };

export interface PumiConversationProps {
  variant: 'page' | 'panel';
  ledger: LedgerState;
  dispatchFinance: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring: (command: RecurringCommand) => Promise<void>;
  initialMode?: 'text' | 'receipt' | 'capture';
  modeRequestSeq?: number;
  prefill?: string;
  onOpenBudget?: (suggestion: {
    purposeId: string;
    amount: number;
    actionKind?: 'allocate' | 'transfer';
    fromPurposeId?: string;
  }) => void;
  onOpenManual?: () => void;
  onOpenTransaction?: (transactionId: string) => void;
  onOpenPendingQueue?: () => void;
  testTools?: boolean;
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
  modeRequestSeq,
  prefill,
  onOpenBudget,
  onOpenManual,
  onOpenTransaction,
  onOpenPendingQueue,
  testTools = false,
}: PumiConversationProps): JSX.Element {
  const { token, refreshAfterWrite, clearSession } = useWorkspace();
  const {
    conversationId,
    setConversationId,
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
  const receiptInputRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<'text' | 'receipt' | 'capture'>(initialMode);
  const [uploadPromptVisible, setUploadPromptVisible] = useState(
    initialMode === 'receipt',
  );
  const [prevModeRequestSeq, setPrevModeRequestSeq] = useState(modeRequestSeq);
  if (modeRequestSeq !== prevModeRequestSeq) {
    setPrevModeRequestSeq(modeRequestSeq);
    if (modeRequestSeq && modeRequestSeq > 0) {
      setMode(initialMode);
      setUploadPromptVisible(initialMode === 'receipt');
    }
  }
  const [pendingCameraStream, setPendingCameraStream] = useState<
    Promise<MediaStream> | undefined
  >(undefined);
  const showTestTools =
    !apiMode &&
    (testTools ||
      resolveDemoTools(apiMode, [
        typeof window === 'undefined' ? '' : window.location.search,
      ]));
  const [editing, setEditing] = useState<string>();
  const [lastConfirmedId, setLastConfirmedId] = useState<string>();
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
  const suggestions = apiMode ? buildApiSuggestions(today) : sandboxSuggestions;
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
      if (!turns.length) {
        nearBottom.current = true;
        if (thread.current) thread.current.scrollTop = 0;
      } else if (nearBottom.current && thread.current)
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
        const response = await queryPumiAssistant(
          token,
          turn.id,
          turn.text,
          conversationId,
        );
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
                  visual: mapped.result.visual,
                  error: '',
                },
              }
            : {}),
        });
        setMode('text');
        const uiAction = response.visual?.action;
        if (uiAction?.autoOpen) {
          if (uiAction.kind === 'open_transaction' && uiAction.transactionId) {
            onOpenTransaction?.(uiAction.transactionId);
          } else if (uiAction.kind === 'open_pending_queue') {
            onOpenPendingQueue?.();
          }
        }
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

  /** Clears the thread and makes Pumi forget it. Saved drafts and quota stay unchanged.
   * @returns Nothing.
   */
  function startNewConversation(): void {
    if (busy) return;
    if (apiMode)
      void forgetPumiConversation(token, conversationId).catch(
        /** Ignores a failed request because the next turn already uses a new ID. @returns Nothing. */ () =>
          undefined,
      );
    setConversationId(crypto.randomUUID());
    setTurns([]);
    setEditing(undefined);
    composerRef.current?.focus();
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
      let refreshUsage = false;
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
          'receipt',
        );
        result.draft.missingFields = [
          ...new Set([...(result.draft.missingFields ?? []), ...missing]),
        ];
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
        refreshUsage = true;
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 401) {
          await clearSession(token);
          return;
        }
        refreshUsage = caught instanceof ApiError && caught.status === 422;
        throw caught;
      } finally {
        if (refreshUsage) {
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
                  void clearSession(token);
                }
                return undefined;
              },
            );
        }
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
      setLastConfirmedId(id);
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

  /** Sends the reviewed budget changes one by one and stops at the first failure.
   * @param turn Answer that holds the table.
   * @param commands Planning commands in a safe order.
   * @param amounts Amounts by purpose shown after saving.
   * @returns Completion; rejects when a change was not saved.
   */
  async function saveBudget(
    turn: PumiTurn,
    commands: FinanceCommand[],
    amounts: Record<string, number>,
  ): Promise<void> {
    for (const command of commands) await dispatchFinance(command);
    update(turn.id, {
      budgetSaved: amounts,
      budgetEdits:
        turn.result?.kind === 'answer' && turn.result.plan
          ? amounts
          : undefined,
    });
    setLastConfirmedId(crypto.randomUUID());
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

  /** Selects a draft target and clears fields that the choice resolves. @param turn Draft turn. @param field Selected field. @param targetId Selected option ID. @returns No value. */
  function patchDraftTarget(
    turn: PumiTurn,
    field: PumiDraftTarget,
    targetId: string,
  ): void {
    if (turn.result?.kind !== 'draft') return;
    const source = field === 'sourceId';
    const resolvedFields = source
      ? ['ví nguồn']
      : ['ví mục đích', 'mục đích', 'mục tiêu'];
    update(turn.id, {
      result: {
        ...turn.result,
        draft: {
          ...turn.result.draft,
          ...(source ? {} : { purposeId: undefined, goalId: undefined }),
          [field]: targetId,
          missingFields: (turn.result.draft.missingFields ?? []).filter(
            /** Keeps only unresolved fields. @param label Missing field label. @returns Keep flag. */
            (label) => !resolvedFields.includes(label),
          ),
        },
      },
    });
  }

  /** Rewrites the composer input with a clicked clarify candidate and focuses it without sending.
   * @param prompt Original user prompt.
   * @param candidates Candidate display names in the same group.
   * @param chosen Chosen display name.
   * @param isWallet Whether the selection refers to a source wallet.
   * @returns No value.
   */
  function pickClarifyCandidate(
    prompt: string,
    candidates: string[],
    chosen: string,
    isWallet: boolean,
  ): void {
    setDraftText(rewritePromptWithChoice(prompt, candidates, chosen, isWallet));
    composerRef.current?.focus();
  }

  return (
    <>
      {apiMode && (
        <PumiInsightStrip token={token} lastConfirmedId={lastConfirmedId} />
      )}
      <PumiStreak
        token={token}
        revision={ledger.transactions.length}
        localStreak={apiMode ? undefined : getLedgerPumiStreak(ledger, today)}
      />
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
        {turns.length > 0 && (
          <button
            type="button"
            className="subtle-button compact-button pumi-new-conversation"
            disabled={busy}
            onClick={startNewConversation}
          >
            Cuộc trò chuyện mới
          </button>
        )}
        {!turns.length && (
          <div className="pumi-empty">
            <span className="pumi-empty-mascot" aria-hidden="true">
              <span className="pumi-art">
                <span className="pumi-shadow" />
                <span className="pumi-flight" />
                <span className="pumi-star" />
              </span>
            </span>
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
                    <span>
                      {sample.split(/(\d{2}–\d{2}\/\d{2})/).map(
                        /** Keep each date range on one line. @param part Text or date range. @param index Part position; odd parts are ranges. @returns Text or unbreakable span. */ (
                          part,
                          index,
                        ) =>
                          index % 2 ? (
                            <span key={index} className="nowrap">
                              {part}
                            </span>
                          ) : (
                            part
                          ),
                      )}
                    </span>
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
              <PumiTurnCard
                key={turn.id}
                turn={turn}
                isExpired={isExpired}
                busy={busy}
                ledger={ledger}
                token={token}
                onRetry={
                  /** Retries a failed turn with the same usage identity. @param item Failed turn. @returns Nothing. */ (
                    item,
                  ) => {
                    if (item.result) void process(item, item.result);
                  }
                }
                onEditDraft={setEditing}
                onCancelDraft={
                  /** Cancels an unconfirmed draft turn. @param item Draft turn. @returns Nothing. */ (
                    item,
                  ) => {
                    void cancel(item);
                  }
                }
                onPickDraftTarget={patchDraftTarget}
                onPickClarifyCandidate={pickClarifyCandidate}
                onComparisonChange={
                  /** Retains comparison edits with the conversation across route changes. @param item Comparison turn. @param patch Updated controls or result. @returns Nothing. */ (
                    item,
                    patch,
                  ) => {
                    if (item.result?.kind === 'compare')
                      update(item.id, {
                        comparisonState: {
                          first: item.result.first,
                          second: item.result.second,
                          comparisonPurpose: item.result.purposeId ?? '',
                          comparisonSource: item.result.sourceId ?? '',
                          scopeLabel: item.result.scopeLabel ?? '',
                          comparison: '',
                          compareFacts: item.result.compareFacts,
                          visual: item.result.visual,
                          error: '',
                          ...item.comparisonState,
                          ...patch,
                        },
                      });
                  }
                }
                onUsageUpdate={
                  /** Updates remote usage count from comparison requests. @param count Updated usage count. @returns Nothing. */ (
                    count,
                  ) =>
                    setRemoteUsage({
                      used: count,
                      limit: PUMI_DAILY_LIMIT,
                    })
                }
                onUnauthorized={
                  /** Clears expired session when comparison API returns 401. @returns Nothing. */ () => {
                    void clearSession();
                  }
                }
                onOpenBudget={onOpenBudget}
                onOpenManual={onOpenManual}
                onOpenTransaction={onOpenTransaction}
                onOpenPendingQueue={onOpenPendingQueue}
                onBudgetEdit={
                  /** Keeps typed amounts with the turn. @param item Answer turn. @param budgetEdits Amounts by purpose. @returns Nothing. */ (
                    item,
                    budgetEdits,
                  ) => update(item.id, { budgetEdits })
                }
                onBudgetSave={apiMode ? saveBudget : undefined}
              />
            );
          },
        )}
      </div>
      <div
        className={`pumi-composer${variant === 'panel' ? ' pumi-composer--panel' : ''}`}
      >
        {mode !== 'capture' && (
          <ReceiptInput
            inputRef={receiptInputRef}
            promptVisible={mode === 'receipt' && uploadPromptVisible}
            onFilePicked={
              /** Switch to receipt preview once a file has been selected. @returns Nothing. */ () => {
                setMode('receipt');
                setUploadPromptVisible(false);
              }
            }
            onCancel={
              /** Release attachment component and its object URL. @returns Nothing. */ () => {
                setUploadPromptVisible(false);
                setMode('text');
              }
            }
            onRecognize={receipt}
          />
        )}
        {mode === 'capture' && (
          <CapturePreview
            autoStart={!showTestTools}
            externalStreamPromise={pendingCameraStream}
            testTools={testTools}
            disabled={quotaExhausted}
            disabledReason="Đã hết 15 lượt Pumi hôm nay"
            onCancel={
              /** Leave capture preview. @returns Nothing. */ () => {
                setPendingCameraStream(undefined);
                setMode('text');
              }
            }
            onUpload={
              /** Switch from camera fallback to upload picker. @returns Nothing. */ () => {
                setPendingCameraStream(undefined);
                flushSync(
                  /** Flush receipt mode synchronously before opening native file picker. @returns Nothing. */ () => {
                    setUploadPromptVisible(true);
                    setMode('receipt');
                  },
                );
                receiptInputRef.current?.click();
              }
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
                /** Open native file picker directly to attach a receipt image. @returns Nothing. */ () => {
                  setPendingCameraStream(undefined);
                  if (mode === 'capture') {
                    flushSync(
                      /** Flush receipt mode synchronously before opening native file picker. @returns Nothing. */ () => {
                        setUploadPromptVisible(false);
                        setMode('receipt');
                      },
                    );
                  } else {
                    setUploadPromptVisible(false);
                    setMode('receipt');
                  }
                  receiptInputRef.current?.click();
                }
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
                /** Open camera capture directly (or toggle off if already open). @returns Nothing. */ () => {
                  if (quotaExhausted) return;
                  if (mode === 'capture') {
                    setPendingCameraStream(undefined);
                    setMode('text');
                    return;
                  }
                  setUploadPromptVisible(false);
                  if (
                    !showTestTools &&
                    typeof navigator.mediaDevices?.getUserMedia === 'function'
                  ) {
                    const streamPromise = navigator.mediaDevices.getUserMedia({
                      video: {
                        facingMode: { ideal: 'environment' },
                        width: { ideal: 1920 },
                        height: { ideal: 1080 },
                      },
                      audio: false,
                    });
                    streamPromise.catch(
                      /** Prevent transient unhandled rejection before CapturePreview awaits it. @returns Undefined. */ () =>
                        undefined,
                    );
                    setPendingCameraStream(streamPromise);
                  } else {
                    setPendingCameraStream(undefined);
                  }
                  setMode('capture');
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
