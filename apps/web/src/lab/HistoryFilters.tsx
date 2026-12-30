/** Purpose: Search Lab history locally without changing the current request or replay. */
import { useState } from 'react';
import type { Activity, SavedRequest } from './activity';

const empty = { query: '', method: '', status: '' };
/** Normalize Vietnamese search text and endpoint paths. @param text Searchable value. @returns Folded text. */
function fold(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('đ', 'd');
}
/** Extract HTTP methods only for sandbox calls. @param item Activity summary. @returns Method or blank for app events. */
function methodOf(item: Activity) {
  return item.source === 'Try it' ? (item.route.split(' ')[0] ?? '') : '';
}
/** Intersect text, method and exact HTTP code. @param items View entries. @param requests Profile snapshots. @param filter Selected criteria. @returns Matching event IDs. */
export function matchingIds(
  items: readonly Activity[],
  requests: readonly SavedRequest[],
  filter: typeof empty,
) {
  const ids = new Set<string>();
  const query = fold(filter.query.trim());
  const inputs = new Map(
    requests.map(
      /** Index request bodies by run. @param row Snapshot. @returns Lookup pair. */ (
        row,
      ) => [row.trace.activity.id, row.request] as const,
    ),
  );
  for (const item of items) {
    if (filter.method && methodOf(item) !== filter.method) continue;
    if (filter.status && String(item.status) !== filter.status) continue;
    if (query) {
      const input = inputs.get(item.id);
      if (
        !fold(
          [
            item.title,
            item.route,
            item.status,
            item.error,
            item.source,
            item.time,
            item.id,
            input?.id,
            input?.json,
          ].join(' '),
        ).includes(query)
      )
        continue;
    }
    ids.add(item.id);
  }
  return ids;
}
export type HistoryFilters = ReturnType<typeof useHistoryFilters>;
/** Keep filters outside the editor so restoring a different endpoint preserves them. @param items Visible source. @param requests Profile snapshots. @returns Controls and matches. */
export function useHistoryFilters(
  items: readonly Activity[],
  requests: readonly SavedRequest[],
) {
  const [filter, setFilter] = useState(empty);
  const ids = matchingIds(items, requests, filter);
  const filtered = Boolean(
    filter.query.trim() || filter.method || filter.status,
  );
  const methods = new Set<string>();
  const codes = new Set<string>();
  for (const item of items) {
    const method = methodOf(item);
    if (method) methods.add(method);
    if (item.status) codes.add(String(item.status));
  }
  if (filter.method) methods.add(filter.method);
  if (filter.status) codes.add(filter.status);
  const controls = (items.length > 0 || filtered) && (
    <div className="history-filters" role="group" aria-label="Lọc lịch sử">
      <input
        aria-label="Tìm trong lịch sử"
        placeholder="Tìm tên API, đường dẫn, ID, JSON…"
        type="search"
        value={filter.query}
        onChange={
          /** Search local entries. @returns Nothing. */ ({ target }) =>
            setFilter({ ...filter, query: target.value })
        }
      />
      <select
        aria-label="Lọc theo method"
        value={filter.method}
        onChange={
          /** Limit HTTP method. @returns Nothing. */ ({ target }) =>
            setFilter({ ...filter, method: target.value })
        }
      >
        <option value="">Method</option>
        {[...methods].sort().map(
          /** Offer observed methods. @param method HTTP verb. @returns Choice. */ (
            method,
          ) => (
            <option key={method}>{method}</option>
          ),
        )}
      </select>
      <select
        aria-label="Lọc theo status code"
        value={filter.status}
        onChange={
          /** Match exact response code. @returns Nothing. */ ({ target }) =>
            setFilter({ ...filter, status: target.value })
        }
      >
        <option value="">Status code</option>
        {[...codes].sort().map(
          /** Offer observed codes. @param code HTTP status. @returns Choice. */ (
            code,
          ) => (
            <option key={code}>{code}</option>
          ),
        )}
      </select>
      {filtered && (
        <div aria-live="polite">
          <span>
            {ids.size
              ? ids.size + ' / ' + items.length + ' kết quả'
              : 'Không có kết quả'}
          </span>
          <button
            type="button"
            onClick={
              /** Restore all entries. @returns Nothing. */ () =>
                setFilter(empty)
            }
          >
            Xóa bộ lọc
          </button>
        </div>
      )}
    </div>
  );
  return { ids, controls, filtered };
}
