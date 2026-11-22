/** Purpose: Present session-only conversational Pumi requests with explicit, idempotent draft confirmation. */
import { resolveOccurredAt } from '../../app/adapters/http/ledger-api';
import {
  cancelPumiDraft,
  confirmPumiDraft,
  fetchPumiDailyUsage,
  recognizePumiTextDraft,
  recognizeReceipt,
} from '../../app/adapters/http/pumi-api';
import { apiMode, screenDate } from '../../app/data/api-client';
import { getLedgerSourceBalance } from '../../app/domain/phase2-selectors';
import { useWorkspace } from '../../app/use-workspace';
import { useEffect, useRef, useState, type JSX, type FormEvent } from 'react';
import type { LedgerState } from '../../app/models/index';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import {
  prepareReceiptDraft,
  prepareTextDraft,
  type PumiResult,
} from '../../app/domain/phase2-pumi';
import { Icon } from '../../components/Button';
import { PageHeader } from '../../components/FeatureUI';
import { PumiDraft } from './PumiDraft';
import { ReceiptInput } from './ReceiptInput';
import { CapturePreview } from './CapturePreview';
import { PumiComparison } from './PumiComparison';
import { usePumiChat } from './usePumiChat';
import type { PumiTurn } from './pumi-chat-context';
interface Props {
  ledger: LedgerState;
  dispatchFinance: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring: (command: RecurringCommand) => Promise<void>;
  onOpenBudget?: (suggestion: { purposeId: string; amount: number }) => void;
  onOpenManual?: () => void;
}
const suggestions = [
  'Hôm nay chi 50.000 tiền mặt ăn trưa',
  'Ví Tiền mặt còn bao nhiêu?',
  'Gợi ý ngân sách Ăn uống',
];

/** Handles normalize prompt for the current view.
 * @param value Value supplied by the caller.
 * @returns Computed text.
 */
function normalizePrompt(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

/** Resolves live api query.
 * @param ledger Current ledger snapshot.
 * @param rawText Original text entered by the user.
 * @param prepared Prepared used by this operation.
 * @returns Result of type `PumiResult | null`.
 */
function resolveLiveApiQuery(
  ledger: LedgerState,
  rawText: string,
  prepared: PumiResult,
): PumiResult | null {
  if (prepared.kind === 'answer' || prepared.kind === 'compare') {
    return prepared;
  }
  const clean = normalizePrompt(rawText).replace(/\?+$/, '');
  const match = /^ví (.+?) còn bao nhiêu$/.exec(clean);
  if (!match) {
    return null;
  }
  const target = match[1]!.trim();
  const activeSources = ledger.sources.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => item.status === 'active',
  );
  const exact = activeSources.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => normalizePrompt(item.name) === target,
  );
  const resolved =
    exact.length > 0
      ? exact
      : activeSources.filter(
          /** Filters entries for this view. @param item Current item in the collection. @returns Whether to keep the entry. */ (
            item,
          ) => normalizePrompt(item.name).includes(target),
        );
  if (resolved.length === 1) {
    const wallet = resolved[0]!;
    const balance = getLedgerSourceBalance(ledger, wallet.id);
    return {
      kind: 'answer',
      message: `Ví ${wallet.name} hiện có ${balance.toLocaleString('vi-VN')} ₫.`,
    };
  }
  return null;
}

/** Infers draft targets.
 * @param ledger Current ledger snapshot.
 * @param rawText Original text entered by the user.
 * @returns Result of the operation.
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
    matchedSources.length === 1 ? matchedSources[0]!.id : ledger.lastSourceId;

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
      (/\b(ăn|phở|cơm|bún|cà phê|trà sữa|bữa sáng|ăn sáng|ăn trưa|ăn tối)\b/.test(
        lower,
      ) &&
        normalizePrompt(item.name) === 'ăn uống'),
  );
  const purposeId =
    matchedPurposes.length === 1 ? matchedPurposes[0]!.id : undefined;

  return { sourceId, purposeId };
}
/** Render retained turns and an inline attachment composer. @param props Ledger and existing command/navigation boundaries. @returns Conversation. */
export function PumiPage({
  ledger,
  dispatchFinance,
  dispatchRecurring,
  onOpenBudget,
  onOpenManual,
}: Props): JSX.Element {
  const { token, reload } = useWorkspace();
  const [remoteUsage, setRemoteUsage] = useState(0);
  const { turns, setTurns } = usePumiChat();
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'text' | 'receipt' | 'capture'>('text');
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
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
        ) => item.date === screenDate('2026-11-11'),
      ).length;
  useEffect(
    /** Synchronizes this view with external state. @returns Cleanup callback when needed. */ () => {
      if (!apiMode) return;
      let active = true;
      void fetchPumiDailyUsage(token)
        .then(
          /** Handles the resolved result. @param count Count used by this operation. @returns Value for the next step. */ (
            count,
          ) => {
            if (active) setRemoteUsage(count);
          },
        )
        .catch(
          /** Handles a rejected asynchronous operation. @returns Recovery result, if any. */ () =>
            undefined,
        );
      return /** Runs the callback for the current operation. @returns No value. */ () => {
        active = false;
      };
    },
    [token],
  );
  useEffect(
    /** Follow new turns only while reader stays near the bottom. @returns Nothing. */ () => {
      if (nearBottom.current && thread.current)
        thread.current.scrollTop = thread.current.scrollHeight;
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
  /** Patch a single retained turn. @param id Turn identity. @param patch Changed fields. @returns Nothing. */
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
  /** Persist the same usage receipt on retry and expose only accepted results. @param turn New or failed turn. @param prepared Prepared local response. @returns Completion. */
  async function process(turn: PumiTurn, prepared: PumiResult): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    update(turn.id, { status: 'pending', error: undefined });
    try {
      if (apiMode) {
        const directAnswer = resolveLiveApiQuery(ledger, turn.text, prepared);
        if (directAnswer) {
          update(turn.id, { result: directAnswer, status: 'ready' });
          setMode('text');
          return;
        }
        const draft = await recognizePumiTextDraft(token, turn.id, turn.text);
        const inferred = inferDraftTargets(ledger, turn.text);
        const result: PumiResult =
          draft.amountVnd && draft.isExpense !== null
            ? {
                kind: 'draft',
                message: 'Kiểm tra giao dịch trước khi ghi sổ.',
                draft: {
                  type: draft.isExpense ? 'recordExpense' : 'recordIncome',
                  amount: draft.amountVnd,
                  date: screenDate('2026-11-11'),
                  sourceId: inferred.sourceId,
                  purposeId: draft.isExpense ? inferred.purposeId : undefined,
                  note: turn.text.slice(0, 200),
                  origin: 'pumi',
                },
              }
            : {
                kind: 'clarify',
                message:
                  'Thử nhập loại giao dịch và số tiền, ví dụ “chi 45 nghìn ăn phở”.',
              };
        update(turn.id, { result, status: 'ready', remoteDraftId: draft.id });
        void fetchPumiDailyUsage(token)
          .then(setRemoteUsage)
          .catch(
            /** Handles a rejected asynchronous operation. @returns Recovery result, if any. */ () =>
              undefined,
          );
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
  /** Append one request without storing uploaded bytes. @param label Visible user input. @param prepared Domain response. @param fingerprint Request content identity. @param kind Usage class. @returns Completion. */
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
  /** Send supported input through the unchanged domain catalog. @param event Form submission. @returns Completion. */
  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!text.trim() || pending.current) return;
    const value = text.trim();
    setText('');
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
        const { sourceId, purposeId } = inferDraftTargets(
          ledger,
          draft.merchant ?? '',
        );
        const missing = [
          !draft.amountVnd && 'số tiền',
          !draft.receiptDate && 'ngày',
          draft.isExpense == null && 'loại thu/chi',
          !draft.merchant && 'nơi bán',
        ].filter(Boolean);
        const result: PumiResult = {
          kind: 'draft',
          message: missing.length
            ? `Chưa đọc được ${missing.join(', ')}. Hãy kiểm tra và bổ sung trước khi ghi sổ.`
            : 'Kiểm tra số tiền, ngày, loại giao dịch và nơi bán trước khi ghi sổ.',
          draft: {
            type: draft.isExpense === false ? 'recordIncome' : 'recordExpense',
            amount: draft.amountVnd ?? 0,
            sourceId,
            purposeId,
            date: draft.receiptDate ?? screenDate(''),
            note: draft.merchant ?? '',
            origin: 'pumi',
          },
        };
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
            /** Handles a rejected asynchronous operation. @returns Recovery result, if any. */ () =>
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
  /** Persist one reviewed command with a stable operation identity. @param turn Draft turn. @param command Shared editor command. @returns Completion; rejects persistence errors. */
  async function save(turn: PumiTurn, command: FinanceCommand): Promise<void> {
    if (apiMode) {
      const id = turn.remoteDraftId;
      if (
        !id ||
        (command.type !== 'recordExpense' && command.type !== 'recordIncome')
      )
        throw new Error('Không tìm thấy bản nháp trên máy chủ.');
      await confirmPumiDraft(token, id, {
        sourceWalletId: command.sourceId,
        purposeWalletId: command.purposeId || null,
        goalId: command.goalId || null,
        isExpense: command.type === 'recordExpense',
        amountVnd: command.amount,
        note: command.note,
        occurredAt: resolveOccurredAt(command.date, command.time),
      });
      await reload();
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
          /** Render both sides of one request with retained state. @param turn Conversation turn. @returns Message pair. */ (
            turn,
          ) => (
            <div key={turn.id} className="pumi-turn">
              <div className="pumi-message pumi-message--user">
                <span className="sr-only">Bạn: </span>
                {turn.text}
              </div>
              <div className="pumi-message pumi-message--assistant pumi-answer">
                <strong>Pumi</strong>
                {turn.status === 'pending' ? (
                  <p role="status">Đang xử lý…</p>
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
                        <div className="pumi-draft">
                          <h2>Giao dịch nháp</h2>
                          <p>
                            {turn.result.draft.amount.toLocaleString('vi-VN')} ₫
                            · {turn.result.draft.note} ·{' '}
                            {turn.result.draft.date}
                          </p>
                          <p role="status">
                            {turn.status === 'saved'
                              ? 'Đã ghi giao dịch'
                              : turn.status === 'cancelled'
                                ? 'Đã hủy nháp'
                                : 'Chưa ghi vào sổ'}
                          </p>
                          <div className="phase2-actions">
                            <button
                              className="button-primary"
                              disabled={turn.status !== 'ready' || busy}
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
                        </div>
                      )}
                      {turn.result.kind === 'compare' && (
                        <PumiComparison
                          ledger={ledger}
                          result={turn.result}
                          state={
                            turn.comparisonState ?? {
                              first: turn.result.first,
                              second: turn.result.second,
                              comparisonPurpose: '',
                              comparison: '',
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
                                    comparisonPurpose: '',
                                    comparison: '',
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
                      {turn.result.kind === 'clarify' && onOpenManual && (
                        <button
                          className="button-secondary"
                          onClick={onOpenManual}
                        >
                          Nhập giao dịch thủ công
                        </button>
                      )}
                    </>
                  )
                )}
              </div>
            </div>
          ),
        )}
      </div>
      <div className="pumi-composer">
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
            onCancel={
              /** Leave mock capture. @returns Nothing. */ () => setMode('text')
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
          <label className="sr-only" htmlFor="pumi-text">
            Yêu cầu của bạn
          </label>
          <textarea
            id="pumi-text"
            rows={2}
            maxLength={300}
            value={text}
            onChange={
              /** Edit the current message. @param event Input event. @returns Nothing. */ (
                event,
              ) => setText(event.target.value)
            }
            placeholder="Ví Tiền mặt còn bao nhiêu?"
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
              <Icon name="layers" />
            </button>
            <button
              type="button"
              className="pumi-attachment-button"
              aria-label="Chụp hóa đơn"
              title="Chụp hóa đơn"
              aria-pressed={mode === 'capture'}
              disabled={busy}
              onClick={
                /** Open clearly marked simulated capture. @returns Nothing. */ () =>
                  setMode(mode === 'capture' ? 'text' : 'capture')
              }
            >
              <Icon name="camera" />
            </button>
            <button className="button-primary" disabled={busy || !text.trim()}>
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
    </section>
  );
}
