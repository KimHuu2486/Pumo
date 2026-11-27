/** Purpose: Present session-only conversational Pumi requests (U501-U506) with explicit, idempotent draft confirmation. */
import { useEffect, useRef, useState, type FormEvent, type JSX } from 'react';
import { resolveOccurredAt } from '../../app/adapters/http/ledger-api';
import {
  cancelPumiDraft,
  confirmPumiDraft,
  fetchPumiDailyUsage,
  queryPumiAssistant,
  recognizeReceipt,
} from '../../app/adapters/http/pumi-api';
import { apiMode } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  prepareReceiptDraft,
  prepareTextDraft,
  type PumiDraftInput,
  type PumiResult,
} from '../../app/domain/phase2-pumi';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import type { LedgerState } from '../../app/models/index';
import { useWorkspace } from '../../app/use-workspace';
import { PageHeader } from '../../components/FeatureUI';
import type { PumiComparisonState, PumiTurn } from './pumi-chat-context';
import {
  API_SUGGESTIONS,
  mapAssistantResponse,
  mapServerDraftToResult,
  SANDBOX_SUGGESTIONS,
} from './pumi-mapper';
import { PumiComposer, type ComposerMode } from './PumiComposer';
import { PumiDraft } from './PumiDraft';
import { PumiTurnCard } from './PumiTurnCard';
import { usePumiChat } from './usePumiChat';

interface Props {
  ledger: LedgerState;
  dispatchFinance: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring: (command: RecurringCommand) => Promise<void>;
  query?: URLSearchParams;
  onOpenBudget?: (suggestion: {
    purposeId: string;
    amount: number;
    actionKind?: 'allocate' | 'transfer';
    fromPurposeId?: string;
  }) => void;
  onOpenManual?: () => void;
}

/** Render retained turns and an inline attachment composer.
 * @param props Ledger and existing command/navigation boundaries.
 * @returns Conversation.
 */
export function PumiPage({
  ledger,
  dispatchFinance,
  dispatchRecurring,
  query,
  onOpenBudget,
  onOpenManual,
}: Props): JSX.Element {
  const { token, refreshAfterWrite } = useWorkspace();
  const [remoteUsage, setRemoteUsage] = useState(0);
  const { turns, setTurns } = usePumiChat();
  const [text, setText] = useState('');
  const requestedAction = query?.get('action');
  const [mode, setMode] = useState<ComposerMode>(
    /** Resolves initial composer mode from route query. @returns Composer mode. */ () => {
      if (requestedAction === 'receipt') return 'receipt';
      if (requestedAction === 'capture') return 'capture';
      return 'text';
    },
  );
  const suggestions = apiMode ? API_SUGGESTIONS : SANDBOX_SUGGESTIONS;
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(
    /** Initialize current wall-clock timestamp outside render. @returns Epoch milliseconds. */ () =>
      Date.now(),
  );
  const pending = useRef(false);
  const receiptRequest = useRef<{ key: string; id: string } | null>(null);
  const chat = useRef<HTMLElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const active = turns.find(
    /** Find edited turn. @param turn Conversation turn. @returns Match. */ (
      turn,
    ) => turn.id === editing,
  );
  const used = apiMode
    ? remoteUsage
    : ledger.pumiUsage.filter(
        /** Count accepted requests today. @param item Usage receipt. @returns Date match. */ (
          item,
        ) => item.date === getScenarioDate(),
      ).length;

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
    /** Synchronizes daily Pumi quota count from backend in API mode. @returns Cleanup callback when needed. */ () => {
      if (!apiMode) return;
      let alive = true;
      void fetchPumiDailyUsage(token)
        .then(
          /** Stores remote usage count when still mounted. @param count Today's usage count. @returns No value. */ (
            count,
          ) => {
            if (alive) setRemoteUsage(count);
          },
        )
        .catch(
          /** Ignores transient usage count fetch errors. @returns Recovery result, if any. */ () =>
            undefined,
        );
      return /** Cancels state assignment after unmount. @returns No value. */ () => {
        alive = false;
      };
    },
    [token],
  );

  useEffect(
    /** Follow new turns only while reader stays near the bottom. @returns Nothing. */ () => {
      if (nearBottom.current && thread.current) {
        thread.current.scrollTop = thread.current.scrollHeight;
      }
    },
    [turns],
  );

  useEffect(
    /** Keep the chat inside the visible viewport when a mobile keyboard opens. @returns Listener cleanup. */ () => {
      const viewport = window.visualViewport;
      /** Update only this chat layout, without changing application state. @returns Nothing. */
      function resize(): void {
        chat.current?.style.setProperty(
          '--pumi-viewport-height',
          `${Math.min(window.innerHeight, viewport?.height ?? window.innerHeight)}px`,
        );
      }
      resize();
      viewport?.addEventListener('resize', resize);
      window.addEventListener('resize', resize);
      return /** Release viewport listeners when leaving Pumi. @returns Nothing. */ () => {
        viewport?.removeEventListener('resize', resize);
        window.removeEventListener('resize', resize);
      };
    },
    [],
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
   * @param prepared Optional local sandbox response (unused in API mode).
   * @returns Completion.
   */
  async function process(turn: PumiTurn, prepared?: PumiResult): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    update(turn.id, { status: 'pending', error: undefined });
    try {
      if (apiMode) {
        if (turn.kind === 'receipt') {
          throw new Error('Chọn lại ảnh hóa đơn để thử nhận diện.');
        }
        const response = await queryPumiAssistant(token, turn.id, turn.text);
        const mapped = mapAssistantResponse(ledger, response, turn.text);
        setRemoteUsage(response.usageToday);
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
      const sandboxResult = prepared ?? prepareTextDraft(ledger, turn.text);
      if (sandboxResult.kind !== 'clarify' || turn.kind === 'receipt') {
        await dispatchRecurring({
          type: 'recordPumiUsage',
          kind: turn.kind,
          fingerprint: turn.fingerprint,
          requestId: turn.id,
        });
      }
      update(turn.id, { result: sandboxResult, status: 'ready' });
      setMode('text');
    } catch (error) {
      update(turn.id, {
        ...(apiMode ? { result: undefined } : { result: prepared }),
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
   * @param prepared Optional sandbox domain response.
   * @param fingerprint Request content identity.
   * @param kind Usage class.
   * @returns Completion.
   */
  async function append(
    label: string,
    prepared: PumiResult | undefined,
    fingerprint: string,
    kind: 'text' | 'receipt',
  ): Promise<void> {
    if (pending.current) return;
    const turn: PumiTurn = {
      id: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      text: label,
      ...(prepared ? { result: prepared } : {}),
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
    if (!text.trim() || pending.current) return;
    const value = text.trim();
    setText('');
    await append(
      value,
      apiMode ? undefined : prepareTextDraft(ledger, value),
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
          .then(setRemoteUsage)
          .catch(
            /** Ignores secondary usage refresh failures. @returns Recovery result, if any. */ () =>
              undefined,
          );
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
      ) {
        throw new Error('Không tìm thấy bản nháp trên máy chủ.');
      }
      const confirmed = await confirmPumiDraft(token, id, {
        sourceWalletId: command.sourceId,
        purposeWalletId: command.purposeId || null,
        goalId: command.goalId || null,
        isExpense: command.type === 'recordExpense',
        amountVnd: command.amount,
        note: command.note,
        occurredAt: resolveOccurredAt(command.date, command.time),
      });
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
          ? { result: { ...turn.result, draft: recordedDraft } }
          : {}),
      });
      setEditing(undefined);
      setMode('text');
      await refreshAfterWrite();
      return;
    }
    await dispatchFinance({ ...command, operationId: turn.operationId });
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
    try {
      if (turn.remoteDraftId) await cancelPumiDraft(token, turn.remoteDraftId);
      update(turn.id, { status: 'cancelled' });
    } catch (error) {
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

  /** Persists updated comparison filter state on a retained conversation turn.
   * @param turnId Target turn identifier.
   * @param nextState Updated comparison state.
   * @returns No value.
   */
  function handleUpdateComparison(
    turnId: string,
    nextState: PumiComparisonState,
  ): void {
    update(turnId, { comparisonState: nextState });
  }

  return (
    <section className="phase2-page pumi-page pumi-chat" ref={chat}>
      <PageHeader
        title="Trợ lý Pumi"
        actions={<span className="phase2-badge">{used}/15 lượt hôm nay</span>}
      />
      <div
        className="pumi-thread"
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
            <h2>Bạn muốn kiểm tra điều gì?</h2>
            <div className="pumi-samples" aria-label="Câu mẫu">
              {suggestions.map(
                /** Offer concise supported prompts. @param sample Supported text. @returns Control. */ (
                  sample,
                ) => (
                  <button
                    key={sample}
                    className="button-secondary"
                    onClick={
                      /** Fill an editable prompt. @returns Nothing. */ () =>
                        setText(sample)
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
          /** Renders each conversation turn card. @param turn Conversation turn. @returns Turn card JSX. */ (
            turn,
          ) => (
            <PumiTurnCard
              key={turn.id}
              turn={turn}
              ledger={ledger}
              token={token}
              busy={busy}
              nowMs={nowMs}
              onRetry={
                /** Retries a failed turn preserving its request ID. @param target Turn to retry. @returns No value. */ (
                  target,
                ) => void process(target, target.result)
              }
              onEditDraft={setEditing}
              onCancelDraft={
                /** Cancels a draft turn. @param target Turn to cancel. @returns No value. */ (
                  target,
                ) => void cancel(target)
              }
              onPickDraftSource={pickDraftSource}
              onUpdateComparison={handleUpdateComparison}
              onUsageUpdate={setRemoteUsage}
              onOpenBudget={onOpenBudget}
              onOpenManual={onOpenManual}
            />
          ),
        )}
      </div>
      <PumiComposer
        mode={mode}
        text={text}
        busy={busy}
        onModeChange={setMode}
        onTextChange={setText}
        onSubmit={submit}
        onRecognizeReceipt={receipt}
      />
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
    </section>
  );
}
