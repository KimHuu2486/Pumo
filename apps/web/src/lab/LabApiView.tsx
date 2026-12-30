/** Purpose: Browse contracts, copy examples and run supported operations inside the Lab sandbox. */
import { useWorkspace } from '../app/use-workspace';
import { LabTryIt } from './LabTryIt';
import type { SandboxDrafts } from './sandbox-api';
import { useState } from 'react';
import { agent, core, type Endpoint } from './api-catalog';
import { CopyButton } from './CopyButton';

const formats = ['JSON', 'curl', 'fetch'] as const;
type Format = (typeof formats)[number];
/** Format a sample for display only. @param endpoint Operation. @param format Code language. @returns Request snippet. */
function example(endpoint: Endpoint, format: Format) {
  const { method, body, path, binary, headers: internal } = endpoint;
  const params: Record<string, string> = {};
  const exampleParams: Record<string, string> = {
    startOn: '2026-11-01',
    endOnExclusive: '2026-12-01',
    limit: '50',
    offset: '0',
    keepCurrent: 'true',
    query: 'Minh',
  };
  for (const name of Object.keys(endpoint.query ?? {}))
    if (exampleParams[name]) params[name] = exampleParams[name];
  const query = new URLSearchParams(params).toString();
  const json = JSON.stringify(body, null, 2);
  if (format === 'JSON') {
    if (endpoint.multipart) return 'multipart/form-data · file=<AVATAR_FILE>';
    if (binary) return 'image/png | image/jpeg · binary';
    if (query) return '?' + query;
    return json ?? 'Không có nội dung yêu cầu.';
  }
  const url =
    (internal ? '<LOOPBACK>' : '<PUMO_API>') +
    path +
    (query ? '?' + query : '');
  const headers: Record<string, string> = { ...endpoint.extraHeaders };
  if (internal) headers.Authorization = 'Bearer <SERVICE_TOKEN>';
  else if (endpoint.auth === 'sepay')
    headers.Authorization = 'Apikey <WEBHOOK_KEY>';
  else if (endpoint.auth !== 'public' && endpoint.auth !== 'xepay')
    headers.Authorization = 'Bearer <JWT>';
  if (internal)
    for (const name of Object.keys(internal)) headers[name] = '<' + name + '>';
  if (!endpoint.multipart && (binary || body))
    headers['Content-Type'] = binary ? 'image/png' : 'application/json';
  if (format === 'curl') {
    const parts = [`curl -X ${method} '${url}'`];
    for (const [name, value] of Object.entries(headers))
      parts.push(`-H '${name}: ${value}'`);
    if (endpoint.multipart) parts.push("-F 'file=@avatar.png'");
    else if (binary) parts.push('--data-binary @receipt.png');
    else if (body) parts.push(`--data '${json}'`);
    return parts.join(' \\' + '\n  ');
  }
  const indent = /\n/g;
  const data = endpoint.multipart
    ? ',\n  body: form'
    : binary
      ? ',\n  body: receiptFile'
      : body
        ? ',\n  body: JSON.stringify(' + json.replace(indent, '\n  ') + ')'
        : '';
  const prefix = endpoint.multipart
    ? 'const form = new FormData();\nform.append("file", avatarFile);\n'
    : '';
  return (
    prefix +
    `fetch("${url}", {\n  method: "${method}",\n  headers: ${JSON.stringify(headers, null, 2).replace(indent, '\n  ')}${data}\n})`
  );
}

/** Present names and types in their original contract order. @returns Schema rows. */
function Schema({
  title,
  fields,
}: {
  title: string;
  fields?: Record<string, string>;
}) {
  return (
    <section>
      <h3>{title}</h3>
      {fields ? (
        <table aria-label={title}>
          <tbody>
            {Object.entries(fields).map(
              /** Show one field or error. @returns Schema row. */ ([
                name,
                type,
              ]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{type}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      ) : (
        <p>Không có nội dung.</p>
      )}
    </section>
  );
}

/** Apply contrast-safe syntax colors to JSON without injecting HTML. @returns Tokenized sample. */
function JsonSample({ text }: { text: string }) {
  const tokens = text.split(/("(?:\\.|[^"\\])*"|\b(?:true|false|null|\d+)\b)/g);
  return (
    <>
      {tokens.map(
        /** Style JSON literals and property names. @param token Source fragment. @param index Position. @returns Inline token. */ (
          token,
          index,
        ) =>
          index % 2 === 0 ? (
            token
          ) : (
            <span
              key={index}
              data-token={
                tokens[index + 1]?.startsWith(':')
                  ? 'key'
                  : token.startsWith('"')
                    ? 'string'
                    : 'literal'
              }
            >
              {token}
            </span>
          ),
      )}
    </>
  );
}

/** Separate static request languages from the JSON response body. @returns Copyable examples. */
function Samples({ endpoint: e }: { endpoint: Endpoint }) {
  const [format, setFormat] = useState<Format>('JSON');
  const request = example(e, format);
  const response = JSON.stringify(e.result, null, 2);
  const status = e.status ?? (response ? 200 : 204);
  return (
    <aside className="lab-samples" aria-label="Ví dụ">
      <div>
        <header>
          <b>Request</b>
          <CopyButton key={request} value={request} />
        </header>
        <div className="lab-languages">
          {formats.map(
            /** Select sample syntax. @param lang Format. @returns Choice. */ (
              lang,
            ) => (
              <button
                key={lang}
                aria-pressed={format === lang}
                onClick={
                  /** Update sample. @returns Nothing. */ () => setFormat(lang)
                }
              >
                {lang}
              </button>
            ),
          )}
        </div>
        <pre tabIndex={0}>
          {format === 'JSON' && e.body !== undefined ? (
            <JsonSample text={request} />
          ) : (
            request
          )}
        </pre>
      </div>
      <div>
        <header>
          <b>
            Response{' '}
            <span>
              {status +
                (e.imageResponse
                  ? ' · Image'
                  : response
                    ? ' · JSON'
                    : ' · No Content')}
            </span>
          </b>
          {response && <CopyButton key={response} value={response} />}
        </header>
        <pre tabIndex={0}>
          {response ? (
            <JsonSample text={response} />
          ) : e.imageResponse ? (
            'Ảnh đại diện · binary'
          ) : (
            'No Content'
          )}
        </pre>
      </div>
      <p>Ví dụ tĩnh · Không gửi yêu cầu mạng</p>
    </aside>
  );
}
/** Display operation details. @returns Schema and authentication reference. */
function Details({
  endpoint: e,
  start,
  trying,
}: {
  endpoint: Endpoint;
  start?: () => void;
  trying: boolean;
}) {
  const errors =
    e.headers || e.auth
      ? e.errors
      : { 401: 'Phiên không hợp lệ hoặc đã hết hạn', ...e.errors };
  const auth = {
    public: 'Công khai',
    session: 'Bearer JWT hoặc cookie phiên',
    moderator: 'Phiên có quyền Mod',
    sepay: 'Authorization · Apikey',
    xepay: 'Chữ ký webhook XePay',
  };
  const pathFields: Record<string, string> = {};
  for (const match of e.path.matchAll(/\{(\w+)\}/g)) {
    const name = match[1]!;
    pathFields[name] = name === 'kind' ? 'string' : 'UUID';
  }
  return (
    <main className="lab-detail">
      <header>
        <small>
          {e.group} / {e.method}
        </small>
        {start ? (
          !trying && (
            <button
              className="pumo-lab-btn pumo-lab-btn--primary"
              onClick={start}
            >
              Try it
            </button>
          )
        ) : (
          <small>Chỉ xem tài liệu</small>
        )}
      </header>
      <h1>{e.title}</h1>
      <div className="lab-path">
        <b className="lab-method" data-method={e.method}>
          {e.method}
        </b>
        <code>{e.path}</code>
      </div>
      <p>{e.description}</p>
      <div className="lab-policy">
        <div>
          <strong>Xác thực</strong>
          {e.headers
            ? 'Loopback · Bearer service token'
            : e.path.endsWith('/session-cookie')
              ? 'Bearer JWT'
              : auth[e.auth ?? 'session']}
        </div>
        <div>
          <strong>Khóa PG</strong>
          {e.lock ??
            (e.headers
              ? 'Không truy cập PostgreSQL'
              : 'Không nêu trong hợp đồng HTTP')}
        </div>
        <div>
          <strong>Idempotency</strong>
          {e.rule ??
            (e.method === 'GET'
              ? 'Chỉ đọc'
              : 'Không có requestId trong hợp đồng.')}
        </div>
      </div>
      {e.headers && <Schema title="Headers" fields={e.headers} />}
      {e.extraHeaders && Object.keys(e.extraHeaders).length > 0 && (
        <Schema title="Headers" fields={e.extraHeaders} />
      )}
      {Object.keys(pathFields).length > 0 && (
        <Schema title="Path" fields={pathFields} />
      )}
      {e.query ? (
        <Schema title="Request · Query" fields={e.query} />
      ) : (
        <Schema title="Request" fields={e.request} />
      )}
      <Schema
        title={
          'Response · ' +
          (e.status ?? (e.result !== undefined ? 200 : 204)) +
          (e.imageResponse
            ? ' · Ảnh nhị phân'
            : e.scalar
              ? ' · ' + e.scalar
              : '') +
          (Array.isArray(e.result) ? ' · Mảng đối tượng' : '')
        }
        fields={
          e.response ??
          (e.imageResponse
            ? { file: 'binary' }
            : e.scalar
              ? { value: e.scalar }
              : undefined)
        }
      />
      {errors && Object.keys(errors).length > 0 && (
        <Schema title="Mã lỗi" fields={errors} />
      )}
    </main>
  );
}
/** Reset inputs whenever the selected operation changes. @returns Contract and examples or editor. */
function Operation({
  endpoint,
  drafts,
}: {
  endpoint: Endpoint;
  drafts: SandboxDrafts;
}) {
  const { ledger } = useWorkspace();
  const [trying, setTrying] = useState(false);
  const available = ledger && endpoint.sandbox;
  /** Reveal the sandbox next to the schema. @returns Nothing. */
  function start() {
    setTrying(true);
  }
  /** Restore the examples. @returns Nothing. */
  function close() {
    setTrying(false);
  }
  return (
    <>
      <Details
        endpoint={endpoint}
        start={available ? start : undefined}
        trying={Boolean(trying && available)}
      />
      {trying && available && ledger ? (
        <LabTryIt
          endpoint={endpoint}
          drafts={drafts}
          ledger={ledger}
          close={close}
        />
      ) : (
        <Samples endpoint={endpoint} />
      )}
    </>
  );
}
/** Filter and switch sources, using a compact selector on narrow screens. @returns API browser. */
export function LabApiView({
  drafts,
  hidden,
}: {
  drafts: SandboxDrafts;
  hidden: boolean;
}) {
  const [internal, setInternal] = useState(false);
  const [query, setQuery] = useState('');
  const [moduleName, setModuleName] = useState('');
  const [sandboxOnly, setSandboxOnly] = useState(false);
  const [choice, setChoice] = useState<Endpoint>();
  const groups = new Map<string, Endpoint[]>();
  const matches: Endpoint[] = [];
  const catalog = internal ? agent : core;
  const modules = new Set<string>();
  for (const e of catalog) {
    if (sandboxOnly && !e.sandbox) continue;
    modules.add(e.group);
    if (moduleName && e.group !== moduleName) continue;
    if (
      ![e.path, e.method, e.group, e.title, e.description]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
      continue;
    if (!groups.has(e.group)) groups.set(e.group, []);
    groups.get(e.group)?.push(e);
    matches.push(e);
  }
  const selected = choice && matches.includes(choice) ? choice : matches[0];
  return (
    <div className="lab-api" hidden={hidden}>
      <nav aria-label="Danh mục API">
        <select
          aria-label="Nguồn API"
          value={internal ? 'agent' : 'core'}
          onChange={
            /** Switch source and reset filters. @returns Nothing. */ ({
              target,
            }) => {
              setInternal(target.value === 'agent');
              setModuleName('');
              setSandboxOnly(false);
              setQuery('');
              setChoice(undefined);
            }
          }
        >
          <option value="core">Pumo Core API (.NET 10)</option>
          <option value="agent">Pumi Agent (OpenAPI 3.1)</option>
        </select>
        <input
          type="search"
          aria-label="Tìm endpoint"
          placeholder="Tìm endpoint…"
          value={query}
          onChange={
            /** Filter catalog. @returns Nothing. */ ({ target }) =>
              setQuery(target.value)
          }
        />
        {!internal && (
          <select
            aria-label="Nhóm API"
            value={moduleName}
            onChange={
              /** Jump to a module. @returns Nothing. */ ({ target }) =>
                setModuleName(target.value)
            }
          >
            <option value="">Tất cả nhóm</option>
            {Array.from(
              modules,
              /** Name a module. @param name Module. @returns Filter. */ (
                name,
              ) => (
                <option key={name}>{name}</option>
              ),
            )}
          </select>
        )}
        <div className="lab-api-count">
          <span aria-live="polite">
            {matches.length} / {catalog.length} API
          </span>
          {!internal && (
            <button
              aria-pressed={sandboxOnly}
              onClick={
                /** Toggle runnable operations. @returns Nothing. */ () => {
                  setSandboxOnly(!sandboxOnly);
                  setModuleName('');
                }
              }
            >
              Chỉ Try it
            </button>
          )}
        </div>
        <div className="lab-catalog">
          {Array.from(
            groups,
            /** Group operations by module. @returns Endpoint group. */ ([
              group,
              items,
            ]) => (
              <section key={group}>
                <h3>{group}</h3>
                {items.map(
                  /** Select endpoint. @param item Operation. @returns Menu item. */ (
                    item,
                  ) => (
                    <button
                      key={item.method + item.path}
                      title={item.path}
                      aria-current={item === selected ? 'page' : undefined}
                      onClick={
                        /** Read details. @returns Nothing. */ () =>
                          setChoice(item)
                      }
                    >
                      <b className="lab-method" data-method={item.method}>
                        {item.method}
                      </b>
                      {item.title}
                    </button>
                  ),
                )}
              </section>
            ),
          )}
        </div>
        {selected && (
          <select
            className="lab-api-picker"
            aria-label="Endpoint"
            value={matches.indexOf(selected)}
            onChange={
              /** Select by index. @returns Nothing. */ ({ target }) =>
                setChoice(matches[Number(target.value)])
            }
          >
            {matches.map(
              /** Label mobile operation. @param item Endpoint. @param i Index. @returns Option. */ (
                item,
                i,
              ) => (
                <option key={item.path + item.method} value={i}>
                  {item.method} · {item.group} · {item.title}
                </option>
              ),
            )}
          </select>
        )}
      </nav>
      {selected ? (
        <Operation
          key={selected.method + selected.path}
          endpoint={selected}
          drafts={drafts}
        />
      ) : (
        <p role="status">Không tìm thấy endpoint phù hợp.</p>
      )}
    </div>
  );
}
