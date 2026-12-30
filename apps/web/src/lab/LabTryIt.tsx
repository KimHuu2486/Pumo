/** Purpose: Edit and send typed requests to the in-browser Lab and display actual sandbox results. */
import { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../app/use-workspace';
import type { LedgerState } from '../app/models';
import type { Endpoint } from './api-catalog';
import { CopyButton } from './CopyButton';
import {
  exampleRequest,
  runSandbox,
  type SandboxDrafts,
  type SandboxResponse,
  type SandboxRequest,
} from './sandbox-api';

interface Props {
  endpoint: Endpoint;
  ledger: LedgerState;
  drafts: SandboxDrafts;
  close: () => void;
}

/** Show the local result and balance change. @returns Response panel. */
function Result({ result }: { result: SandboxResponse }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(
    /** Reveal the reply in the scrollable panel, including on phones. @returns Nothing. */ () => {
      panel.current?.scrollIntoView({ block: 'nearest' });
    },
    [result],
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
export function LabTryIt({ endpoint: e, ledger, drafts, close }: Props) {
  const workspace = useWorkspace();
  const [request, setRequest] = useState(
    /** Use live IDs for the initial payload. @returns Request. */ () =>
      exampleRequest(e, ledger, drafts),
  );
  const [result, setResult] = useState<SandboxResponse>();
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
    setRequest(next);
    setResult(undefined);
    setConfirming(false);
  }
  /** Submit only on explicit user action. @returns Completion. */
  async function send() {
    if (busy) return;
    if (confirmation && !confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    setConfirming(false);
    setResult(undefined);
    try {
      setResult(await runSandbox(e, request, workspace, drafts));
    } finally {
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
      setResult({
        status: 400,
        body: { message: 'Cần một đối tượng JSON hợp lệ để đổi requestId.' },
      });
    }
  }
  return (
    <aside className="lab-samples lab-try" aria-label="Try it">
      <div>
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
      {result && <Result result={result} />}
    </aside>
  );
}
