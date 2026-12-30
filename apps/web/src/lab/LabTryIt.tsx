/** Purpose: Edit and send typed requests to the in-browser Lab and display actual sandbox results. */
import { useEffect, useId, useRef, useState } from 'react';
import type { RunTrace } from './SandboxMap';
import {
  linkRequest,
  togglePin,
  removeRequests,
  useArchiveStatus,
  recordRequest,
  useRequestHistory,
  type SavedRequest,
} from './activity';
import type { Change } from './ledger-diff';
import { useWorkspace } from '../app/use-workspace';
import type { LedgerState } from '../app/models';
import type { Endpoint } from './api-catalog';
import { CopyButton } from './CopyButton';
import {
  exampleRequest,
  runSandbox,
  type SandboxDrafts,
  type SandboxStage,
  type SandboxResponse,
  type SandboxRequest,
} from './sandbox-api';

import { HistoryRow } from './HistoryRow';
import type { HistoryFilters } from './HistoryFilters';
const historyKey = 'pumo.lab.tryHistoryCollapsed.v1';
/** Restore the user's preferred height for the request editor. @returns Whether history is expanded. */
function readHistoryOpen() {
  try {
    return window.localStorage.getItem(historyKey) !== 'true';
  } catch {
    return true;
  }
}
interface Props {
  filters: HistoryFilters;
  saved?: SavedRequest;
  restore: (entry: SavedRequest) => void;
  endpoint: Endpoint;
  ledger: LedgerState;
  drafts: SandboxDrafts;
  close: () => void;
  onTrace: (trace: RunTrace) => void;
}

/** Show the local result and balance change. @returns Response panel. */
function Result({
  result,
  reveal,
}: {
  result: SandboxResponse;
  reveal: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(
    /** Reveal the reply in the scrollable panel, including on phones. @returns Nothing. */ () => {
      const root = panel.current?.closest('.lab-api');
      if (reveal && root && root.clientWidth >= 748)
        panel.current?.scrollIntoView({ block: 'nearest' });
    },
    [result, reveal],
  );
  const output = JSON.stringify(result.body, null, 2);
  return (
    <div ref={panel} className="lab-result" data-error={result.status >= 400}>
      <header>
        <b>
          Response{' '}
          <span role="status">
            {result.status} ·{' '}
            {result.status === 201
              ? 'Created'
              : result.status === 204
                ? 'No Content'
                : result.status >= 400
                  ? 'Lỗi'
                  : 'OK'}
          </span>
        </b>
        {output && <CopyButton key={output} value={output} />}
      </header>
      {result.replay && <p>Đã xử lý trước đó · Không ghi trùng</p>}
      {result.assets && (
        <p>
          Tổng tài sản · {result.assets[0].toLocaleString('vi-VN')} ₫ →{' '}
          {result.assets[1].toLocaleString('vi-VN')} ₫
        </p>
      )}
      {output && <pre tabIndex={0}>{output}</pre>}
    </div>
  );
}

/** Keep the editor stable across workspace updates. @returns Local request editor. */
export function LabTryIt({
  endpoint: e,
  filters,
  saved,
  restore,
  ledger,
  drafts,
  close,
  onTrace,
}: Props) {
  const workspace = useWorkspace();
  const entries = useRequestHistory().filter(
    /** Isolate account history. @param entry Saved request. @returns Account match. */ (
      entry,
    ) => entry.owner === ledger.profile.id,
  );
  const [active, setActive] = useState(saved?.trace.activity.id ?? '');
  const [pendingDiscard, setPendingDiscard] = useState<'one' | 'all' | null>(
    null,
  );
  const status = useArchiveStatus();
  const current = entries.find(
    /** Resolve the selected snapshot. @param entry Recorded call. @returns Whether active. */ (
      entry,
    ) => entry.trace.activity.id === active,
  );
  const pinLimit =
    entries.filter(
      /** Count pinned records. @param entry Recorded call. @returns Whether pinned. */ (
        entry,
      ) => entry.pinned,
    ).length >= 99;
  /** Confirm and remove stored responses without mutating the workspace. @returns Nothing. */
  function confirmDiscard() {
    if (!pendingDiscard) return;
    const all = pendingDiscard === 'all';
    setPendingDiscard(null);
    removeRequests(ledger.profile.id, all ? undefined : active);
    if (current) edit(exampleRequest(e, ledger, drafts));
  }
  const visible = entries.filter(
    /** Restrict the picker without resetting the editor. @param entry Saved request. @returns Whether matched. */ (
      entry,
    ) => filters.ids.has(entry.trace.activity.id),
  );
  const historyId = useId();
  const editor = useRef<HTMLDivElement>(null);
  useEffect(
    /** Reveal the editable request in stacked layouts, leaving restored history in place. @returns Frame cleanup. */ () => {
      if (saved) return;
      const frame = requestAnimationFrame(
        /** Focus the section instead of triggering a phone keyboard. @returns Nothing. */ () => {
          const node = editor.current;
          if (
            !node ||
            node.getBoundingClientRect().top < window.innerHeight * 0.65
          )
            return;
          node.focus({ preventScroll: true });
          node.scrollIntoView({ block: 'start' });
        },
      );
      return /** Cancel a pending focus on navigation. @returns Nothing. */ () =>
        cancelAnimationFrame(frame);
    },
    [saved],
  );

  const [historyOpen, setHistoryOpen] = useState(readHistoryOpen);
  /** Toggle only the list, keeping the current editor and filters intact. @returns Nothing. */
  function toggleHistory() {
    const nextOpen = !historyOpen;
    setHistoryOpen(nextOpen);
    try {
      window.localStorage.setItem(historyKey, String(!nextOpen));
    } catch {
      // Keep the control usable when the browser blocks storage.
    }
  }
  const historyList = useRef<HTMLDivElement>(null);
  const activeIndex = visible.findIndex(
    /** Locate the selected request after filtering or pinning. @param entry Snapshot. @returns Whether selected. */ (
      entry,
    ) => entry.trace.activity.id === active,
  );
  useEffect(
    /** Scroll only the list so the chosen row stays visible. @returns Nothing. */ () => {
      const list = historyList.current;
      const row = list?.children[activeIndex];
      if (!historyOpen || !list || !row) return;
      const bounds = list.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      if (rect.top < bounds.top) list.scrollTop += rect.top - bounds.top;
      else if (rect.bottom > bounds.bottom)
        list.scrollTop += rect.bottom - bounds.bottom;
    },
    [activeIndex, active, historyOpen],
  );
  const excluded = Boolean(active && !filters.ids.has(active));
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(
    /** Cancel uncommitted work on navigation. @returns Cleanup. */ () => {
      return /** Stop at the next boundary. @returns Nothing. */ () =>
        pending.current?.abort();
    },
    [],
  );
  const [request, setRequest] = useState(
    /** Use live IDs for the initial payload. @returns Request. */ () =>
      saved?.request ?? exampleRequest(e, ledger, drafts),
  );
  const [result, setResult] = useState<SandboxResponse | undefined>(
    saved?.trace.result,
  );
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const confirmation =
    e.method === 'DELETE'
      ? 'Xác nhận xóa'
      : e.path.endsWith('/cancel') ||
          e.path.endsWith('/close') ||
          e.path.endsWith('/archive')
        ? 'Xác nhận'
        : e.group === 'Pumi' && e.method === 'PUT'
          ? 'Xác nhận ghi sổ'
          : '';
  /** Invalidate prior results and confirmation after editing. @param next New inputs. @returns Nothing. */
  function edit(next: SandboxRequest) {
    onTrace({ stages: [] });
    setActive('');
    setPendingDiscard(null);
    setRequest(next);
    setResult(undefined);
    setConfirming(false);
  }
  /** Submit only on explicit user action. @returns Completion. */
  async function send() {
    if (pending.current || busy) return;
    if (confirmation && !confirming) {
      setConfirming(true);
      return;
    }
    setActive('');
    setPendingDiscard(null);
    setBusy(true);
    setConfirming(false);
    setResult(undefined);
    const controller = new AbortController();
    pending.current = controller;
    const stages: SandboxStage[] = [];
    const changes: Change[] = [];
    const draftBefore =
      e.group === 'Pumi' ? drafts.get(request.id.trim()) : undefined;
    const wasCancelled = draftBefore?.cancelled ?? false;
    const previousTransaction = draftBefore?.transactionId;
    const linkedWorkspace: typeof workspace = {
      ...workspace,
      /** Bind this particular financial write. @param command Submitted change. @returns Result. */
      dispatchFinance(command) {
        linkRequest(command, changes);
        return workspace.dispatchFinance(command);
      },
      /** Bind this particular reminder write. @param command Submitted change. @returns Result. */
      dispatchRecurring(command) {
        linkRequest(command, changes);
        return workspace.dispatchRecurring(command);
      },
    };
    /** Let the browser paint each real checkpoint before executing it. @param stage Current boundary. @returns Completion. */
    async function progress(stage: SandboxStage) {
      stages.push(stage);
      onTrace({ stages: [...stages] });
      if (stage === 'receipt') return;
      await new Promise<void>(
        /** Pace the local demonstration. @param resolve Resume the request. @returns Nothing. */ (
          resolve,
        ) => {
          window.setTimeout(resolve, 220);
        },
      );
      controller.signal.throwIfAborted();
    }
    try {
      const reply = await runSandbox(
        e,
        request,
        linkedWorkspace,
        drafts,
        progress,
      );
      if (controller.signal.aborted) return;
      if (e.group === 'Pumi' && reply.status < 400 && !reply.replay) {
        const body = reply.body;
        const id =
          request.id.trim() ||
          (body && typeof body === 'object' && 'id' in body
            ? String(body.id)
            : '');
        const draft = drafts.get(id);
        if (
          draft &&
          stages.includes('draft') &&
          (!draftBefore || wasCancelled !== !!draft.cancelled)
        ) {
          changes.push({
            table: 'Nháp Pumi',
            row: id,
            field: 'cancelled',
            before: draftBefore ? wasCancelled : undefined,
            after: !!draft.cancelled,
            money: false,
          });
        }
        if (
          draft?.transactionId &&
          draft.transactionId !== previousTransaction &&
          stages.includes('dispatch')
        ) {
          changes.push({
            table: 'Nháp Pumi',
            row: id,
            field: 'transactionId',
            before: previousTransaction ?? undefined,
            after: draft.transactionId,
            money: false,
          });
        }
      }
      const activity = recordRequest(e, { stages, result: reply }, changes, {
        request,
        owner: ledger.profile.id,
      });
      setActive(activity?.id ?? '');
      onTrace({ stages, activity, result: reply });
      setResult(reply);
    } catch {
      if (!controller.signal.aborted) {
        const failure = {
          status: 500,
          body: { message: 'Sandbox không thể hoàn tất yêu cầu.' },
        };
        const activity = recordRequest(
          e,
          { stages, result: failure },
          changes,
          { request, owner: ledger.profile.id },
        );
        setActive(activity?.id ?? '');
        onTrace({ stages, activity, result: failure });
        setResult(failure);
      }
    } finally {
      pending.current = undefined;
      setBusy(false);
    }
  }
  /** Refresh just the idempotency key while preserving edited values. @returns Nothing. */
  function newId() {
    try {
      const value = JSON.parse(request.json);
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error();
      edit({
        ...request,
        json: JSON.stringify(
          { ...value, requestId: crypto.randomUUID() },
          null,
          2,
        ),
      });
    } catch {
      onTrace({ stages: [] });
      setResult({
        status: 400,
        body: { message: 'Cần một đối tượng JSON hợp lệ để đổi requestId.' },
      });
    }
  }
  return (
    <aside className="lab-samples lab-try" aria-label="Try it">
      <section className="try-history">
        <div className="try-history-heading">
          <button
            className="try-history-toggle"
            type="button"
            aria-expanded={historyOpen}
            aria-controls={historyId}
            title={historyOpen ? 'Thu gọn lịch sử' : 'Mở rộng lịch sử'}
            onClick={toggleHistory}
          >
            Lịch sử request · {entries.length}/100
          </button>
          {current && (
            <button
              className="lab-link"
              disabled={busy}
              onClick={
                /** Start from a fresh example without sending it. @returns Nothing. */ () =>
                  edit(exampleRequest(e, ledger, drafts))
              }
            >
              Tạo mới
            </button>
          )}
        </div>
        <div id={historyId} hidden={!historyOpen}>
          {filters.controls}
          {visible.length > 0 && (
            <div
              ref={historyList}
              className="live-history"
              role="group"
              aria-label="Lịch sử request"
            >
              {visible.map(
                /** Show one selectable saved response. @param entry Snapshot. @returns History row. */ (
                  entry,
                ) => (
                  <HistoryRow
                    key={entry.trace.activity.id}
                    entry={entry.trace.activity}
                    selected={active === entry.trace.activity.id}
                    disabled={busy}
                    onSelect={
                      /** Restore inputs and trace without submitting. @returns Nothing. */ () => {
                        setPendingDiscard(null);
                        restore(entry);
                      }
                    }
                  />
                ),
              )}
            </div>
          )}
          {excluded && <small>Đang xem request ngoài bộ lọc</small>}
          {entries.length > 0 &&
            !excluded &&
            (!filters.filtered || current) && (
              <div className="try-actions">
                {pendingDiscard ? (
                  <>
                    <span role="alert">
                      {pendingDiscard === 'all'
                        ? 'Xóa toàn bộ lịch sử (gồm mục đã ghim)? Sổ Lab giữ nguyên.'
                        : 'Xóa request này khỏi lịch sử?'}
                    </span>
                    <button disabled={busy} onClick={confirmDiscard}>
                      Xác nhận xóa
                    </button>
                    <button
                      disabled={busy}
                      onClick={
                        /** Cancel inline delete confirmation. @returns Nothing. */ () =>
                          setPendingDiscard(null)
                      }
                    >
                      Hủy
                    </button>
                  </>
                ) : (
                  <>
                    {current && (
                      <>
                        <button
                          disabled={
                            busy ||
                            current.temporary ||
                            (!current.pinned && pinLimit)
                          }
                          aria-pressed={current.pinned}
                          onClick={
                            /** Change retention priority. @returns Nothing. */ () =>
                              togglePin(current)
                          }
                        >
                          {current.pinned ? 'Bỏ ghim' : 'Ghim'}
                        </button>
                        <button
                          disabled={busy}
                          onClick={
                            /** Ask inline confirmation before deleting selected call. @returns Nothing. */ () =>
                              setPendingDiscard('one')
                          }
                        >
                          Xóa mục này
                        </button>
                      </>
                    )}
                    {!filters.filtered && (
                      <button
                        disabled={busy}
                        onClick={
                          /** Ask inline confirmation before clearing profile history. @returns Nothing. */ () =>
                            setPendingDiscard('all')
                        }
                      >
                        Xóa tất cả
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
        </div>
        {status === 'failed' ? (
          <p role="alert">
            Không thể đồng bộ với IndexedDB. Thay đổi có thể mất khi tải lại.
          </p>
        ) : current?.temporary ? (
          <p role="status">
            Chỉ giữ trong phiên này vì có thể chứa thông tin đăng nhập.
          </p>
        ) : !historyOpen ? null : status === 'saving' ? (
          <small>Đang lưu…</small>
        ) : pinLimit && !current?.pinned ? (
          <small>Bỏ ghim một mục để ghim thêm.</small>
        ) : null}
      </section>
      <div ref={editor} tabIndex={-1} aria-label="Soạn yêu cầu" role="region">
        <header>
          <b>
            Try it <span>Sandbox</span>
          </b>
          <button className="lab-link" onClick={close} disabled={busy}>
            Về ví dụ
          </button>
        </header>

        <p>
          Chỉ dùng dữ liệu trong Lab trên trình duyệt này. ID lấy từ sổ thử
          nghiệm.
        </p>
        {e.group === 'Pumi' && (
          <p>
            {e.path.endsWith('/text')
              ? 'Pumi cục bộ chỉ nhận các câu mẫu của Lab.'
              : e.method === 'PUT'
                ? 'Tạo nháp từ văn bản trước khi xác nhận.'
                : 'Nhập mã nháp đã tạo trong phiên Lab này.'}
          </p>
        )}
        {e.path.includes('{id}') && (
          <label>
            Path · id
            <input
              value={request.id}
              disabled={busy}
              spellCheck={false}
              onChange={
                /** Edit the resource. @returns Nothing. */ ({ target }) =>
                  edit({ ...request, id: target.value })
              }
            />
          </label>
        )}
        {Boolean(e.body || e.query) && (
          <label>
            {e.query ? 'Query' : 'Request'} · JSON
            <textarea
              aria-label="JSON"
              value={request.json}
              spellCheck={false}
              disabled={busy}
              rows={Math.min(
                12,
                Math.max(4, request.json.split('\n').length + 1),
              )}
              onChange={
                /** Update editable JSON. @returns Nothing. */ ({ target }) =>
                  edit({ ...request, json: target.value })
              }
            />
          </label>
        )}
        {confirming && (
          <p role="alert">
            {e.title} · {request.id} trong sandbox?
          </p>
        )}
        <footer>
          <button
            className="pumo-lab-btn pumo-lab-btn--primary"
            onClick={send}
            disabled={busy}
          >
            {busy ? 'Đang gửi…' : confirming ? confirmation : 'Gửi vào sandbox'}
          </button>
          {confirming ? (
            <button
              className="lab-link"
              onClick={
                /** Cancel without writing. @returns Nothing. */ () =>
                  setConfirming(false)
              }
            >
              Hủy
            </button>
          ) : (
            <>
              {e.request?.requestId && (
                <button className="lab-link" disabled={busy} onClick={newId}>
                  Đổi requestId
                </button>
              )}
              {(e.body !== undefined || e.query || e.path.includes('{id}')) && (
                <button
                  className="lab-link"
                  disabled={busy}
                  onClick={
                    /** Refresh with current data. @returns Nothing. */ () =>
                      edit(exampleRequest(e, ledger, drafts))
                  }
                >
                  Nạp mẫu
                </button>
              )}
            </>
          )}
        </footer>
      </div>
      {result && (
        <Result result={result} reveal={result !== saved?.trace.result} />
      )}
    </aside>
  );
}
