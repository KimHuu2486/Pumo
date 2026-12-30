/** Purpose: Browse captured sandbox activity and scrub its map without executing a command. */
import { HistoryRow } from './HistoryRow';
import { usePlayback } from './use-playback';
import { useRef, useState } from 'react';
import { SystemBoard } from './ArchitectureMap';
import { useHistoryFilters } from './HistoryFilters';
import type { Activity, SavedRequest } from './activity';
import type { Change } from './ledger-diff';
import './live-console.css';

const fields: Record<string, string> = {
  assets: 'Tổng tài sản',
  unallocated: 'Chưa phân bổ',
  budgetRemaining: 'Ngân sách còn lại',
  goalHeld: 'Quỹ mục tiêu',
  transactions: 'Số giao dịch',
  revision: 'Phiên bản sổ',
  shortfall: 'Thiếu hụt',
  balanceVnd: 'Số dư',
  spent: 'Đã chi',
  remaining: 'Còn lại',
  limit: 'Hạn mức',
  amount: 'Số tiền',
  sourceId: 'Ví nguồn',
  purposeId: 'Mục đích',
  goalId: 'Mục tiêu',
  note: 'Ghi chú',
  occurredAt: 'Thời điểm',
  type: 'Loại',
  classification: 'Phân loại',
  held: 'Đã giữ',
  used: 'Đã dùng',
  target: 'Mục tiêu',
  read: 'Đã đọc',
  cancelled: 'Đã hủy',
  transactionId: 'Giao dịch',
  active: 'Hoạt động',
  status: 'Trạng thái',
  name: 'Tên',
  periodId: 'Kỳ',
  kind: 'Loại',
};
/** Format sandbox scalar values. @param value Observed value. @param money VND display. @returns Display value. */
function display(value: Change['before'], money: boolean) {
  if (value === undefined) return '—';
  if (typeof value === 'number')
    return value.toLocaleString('vi-VN') + (money ? ' ₫' : '');
  return typeof value === 'boolean' ? (value ? 'Có' : 'Không') : value;
}
/** Group changed fields without retaining unrelated account data. @returns Before and after table. */
export function Inspector({
  item,
  complete,
  running = false,
}: {
  item?: Activity;
  complete: boolean;
  running?: boolean;
}) {
  const [filter, setFilter] = useState('');
  if (!item)
    return (
      <div className="live-data">
        <div className="live-heading">
          <strong>Database Inspector</strong>
        </div>
        <p>
          {running
            ? 'Đang chờ kết quả từ sổ Lab…'
            : 'Gửi yêu cầu để so sánh dữ liệu trước và sau.'}
        </p>
      </div>
    );
  const tables = [
    ...new Set(
      item.changes.map(
        /** Read table label. @returns Name. */ ({ table }) => table,
      ),
    ),
  ];
  const rows = item.changes.filter(
    /** Match collection. @returns Visibility. */ ({ table }) =>
      !filter || table === filter,
  );
  return (
    <div className="live-data">
      <div className="live-heading">
        <strong>Database Inspector</strong>
        <span>{complete ? item.changes.length : 0} thay đổi</span>
      </div>
      {!item.changes.length ? (
        <p>
          {item.error
            ? 'Yêu cầu dừng trước khi thay đổi dữ liệu.'
            : item.replay
              ? 'Đã xử lý trước đó. Sổ giữ nguyên.'
              : 'Không có thay đổi nào trong các trường được theo dõi.'}
        </p>
      ) : (
        <>
          <select
            aria-label="Bảng dữ liệu"
            value={filter}
            onChange={
              /** Show one table. @returns Nothing. */ ({ target }) =>
                setFilter(target.value)
            }
          >
            <option value="">Tất cả bảng ({tables.length})</option>
            {tables.map(
              /** Show a collection. @param name Label. @returns Option. */ (
                name,
              ) => (
                <option key={name}>{name}</option>
              ),
            )}
          </select>
          {!complete && (
            <p>Đang xem trước khi ghi. Đi tới bước cuối để xem kết quả.</p>
          )}
          <table aria-label="Dữ liệu sandbox trước và sau">
            <thead>
              <tr>
                <th>Trường</th>
                <th>Trước</th>
                <th>{complete ? 'Sau' : 'Tại bước này'}</th>
              </tr>
            </thead>
            {rows.map(
              /** Compare observed fields. @param row Difference. @param i Index. @returns Table group. */ (
                row,
                i,
              ) => {
                const heading =
                  !i ||
                  rows[i - 1]?.table !== row.table ||
                  rows[i - 1]?.row !== row.row;
                const after = complete ? row.after : row.before;
                const trend =
                  after === row.before
                    ? 'same'
                    : after === undefined ||
                        (typeof after === 'number' &&
                          typeof row.before === 'number' &&
                          after < row.before)
                      ? 'down'
                      : 'up';
                return (
                  <tbody key={i}>
                    {heading && (
                      <tr>
                        <th colSpan={3}>
                          {row.table}
                          {row.row ? ' · ' + row.row : ''}
                        </th>
                      </tr>
                    )}
                    <tr>
                      <td title={row.field}>
                        {fields[row.field] ?? row.field}
                      </td>
                      <td>{display(row.before, row.money)}</td>
                      <td data-trend={trend}>{display(after, row.money)}</td>
                    </tr>
                  </tbody>
                );
              },
            )}
          </table>
        </>
      )}
    </div>
  );
}
/** Isolate the playback cursor from the real workspace revision. @returns Scrubber and inspector. */
function Playback({ item, follow }: { item: Activity; follow: boolean }) {
  const last = item.steps.length - 1;
  const animate =
    follow &&
    item.source === 'Ứng dụng' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const playback = usePlayback(last, animate);
  const { cursor, done, seek } = playback;
  return (
    <div className="live-columns">
      <div className="live-visual">
        <div className="live-heading">
          <strong>{item.title}</strong>
          <span data-error={!!item.error}>
            {item.status}{' '}
            {item.error ? 'Lỗi' : item.replay ? 'Gửi lại' : 'Thành công'}
          </span>
        </div>
        <code>{item.route}</code>
        <div className="lab-map sandbox-map">
          <SystemBoard
            live
            steps={item.steps.slice(0, cursor + 1)}
            cursor={cursor}
            failed={done && !!item.error}
            finished={done}
          />
          <div className="sandbox-map-info" aria-live="polite">
            <strong>
              {cursor + 1} / {last + 1} · {item.steps[cursor]![1]}
            </strong>
            {done && item.error && <div role="alert">{item.error}</div>}
          </div>
        </div>
        <TimeTravel playback={playback} />
        <ol>
          {item.steps.map(
            /** Jump to a named stage. @param step Stage. @param index Index. @returns Step button. */ (
              step,
              index,
            ) => (
              <li key={index}>
                <button
                  aria-current={cursor === index ? 'step' : undefined}
                  onClick={
                    /** Inspect stage. @returns Nothing. */ () => seek(index)
                  }
                >
                  <b>{index + 1}</b>
                  {step[1]}
                </button>
              </li>
            ),
          )}
        </ol>
      </div>
      <Inspector item={item} complete={done} />
    </div>
  );
}
/** Follow new observations unless the user pins an earlier activity. @returns API Reference history view. */
export function LiveConsole({
  restore,
  requests,
  items,
  close,
}: {
  restore: (entry: SavedRequest) => void;
  requests: readonly SavedRequest[];
  items: readonly Activity[];
  close: () => void;
}) {
  const historyList = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState('');
  const filters = useHistoryFilters(items, requests);
  const visible = items.filter(
    /** Include matching events. @param item Event. @returns Match. */ (item) =>
      filters.ids.has(item.id),
  );
  const pinned = visible.find(
    /** Select an observation. @returns Match. */ ({ id }) => id === selection,
  );
  const current = pinned ?? visible[0];
  const snapshot = requests.find(
    /** Resolve the selected sandbox run. @param request Profile snapshot. @returns Whether the event matches. */ (
      request,
    ) => request.trace.activity.id === current?.id,
  );
  return (
    <div className="live-console">
      <div className="live-top">
        <h1>Lịch sử toàn Lab</h1>
        <button onClick={close}>Về API ↗</button>
      </div>
      {filters.controls}
      {current && (
        <>
          <div
            ref={historyList}
            className="live-history"
            role="group"
            aria-label="Lịch sử hoạt động"
          >
            {visible.map(
              /** Select the captured run without sending it again. @param entry Event summary. @param index Position in filtered history. @returns Inspectable event. */ (
                entry,
                index,
              ) => {
                return (
                  <HistoryRow
                    key={entry.id}
                    entry={entry}
                    selected={current.id === entry.id}
                    onSelect={
                      /** Follow the newest matching event or inspect a prior run. @returns Nothing. */ () =>
                        setSelection(index === 0 ? '' : entry.id)
                    }
                  />
                );
              },
            )}
          </div>
          <div className="live-actions">
            {pinned ? (
              <button
                onClick={
                  /** Resume following new requests. @returns Nothing. */ () => {
                    historyList.current?.scrollTo({ top: 0 });
                    setSelection('');
                  }
                }
              >
                Về mới nhất
              </button>
            ) : (
              <small>{visible.length} thao tác</small>
            )}
            {snapshot && (
              <button
                onClick={
                  /** Load the saved inputs and response in the editor. @returns Nothing. */ () =>
                    restore(snapshot)
                }
              >
                Mở trong Try it →
              </button>
            )}
          </div>
        </>
      )}
      {current ? (
        <Playback key={current.id} item={current} follow={!pinned} />
      ) : (
        <div className="live-empty">
          <div className="lab-map">
            <SystemBoard live steps={[]} cursor={-1} />
          </div>
          {filters.filtered ? (
            <strong>Thử đổi từ khóa hoặc bộ lọc</strong>
          ) : (
            <>
              <strong>Đang chờ thao tác</strong>
              <p>
                Ghi một khoản chi trong ứng dụng hoặc gửi request bằng Try it để
                xem luồng xử lý và so sánh dữ liệu.
              </p>
            </>
          )}
        </div>
      )}
      <small>
        Hiển thị tối đa 100 thao tác. Phát lại chỉ thay đổi sơ đồ và bảng so
        sánh, không ghi vào sổ.
      </small>
    </div>
  );
}

/** Render shared read-only controls in the live console and beside Try it. @returns Timeline navigation. */
export function TimeTravel({
  playback,
  disabled = false,
}: {
  playback: ReturnType<typeof usePlayback>;
  disabled?: boolean;
}) {
  const {
    cursor,
    playing,
    speed,
    setSpeed,
    done,
    last,
    seek,
    setPlaying,
    setCursor,
  } = playback;
  return (
    <>
      {' '}
      <div className="live-heading">
        <strong>Time Travel</strong>
        <span>
          {disabled ? 'Chờ kết quả' : cursor + 1 + ' / ' + (last + 1)}
        </span>
      </div>
      <input
        aria-label="Vị trí phát lại"
        type="range"
        disabled={disabled}
        min={0}
        max={last}
        value={cursor}
        onChange={
          /** Seek without touching the workspace. @returns Nothing. */ ({
            target,
          }) => seek(Number(target.value))
        }
      />
      <div className="live-controls">
        <button
          title="Về đầu"
          aria-label="Về đầu"
          disabled={disabled || !cursor}
          onClick={/** Restart. @returns Nothing. */ () => seek(0)}
        >
          ↤
        </button>
        <button
          aria-label="Bước trước"
          disabled={disabled || !cursor}
          onClick={/** Back. @returns Nothing. */ () => seek(cursor - 1)}
        >
          ‹
        </button>
        <button
          className="live-play"
          disabled={disabled}
          onClick={
            /** Toggle local playback. @returns Nothing. */ () => {
              if (done) setCursor(0);
              setPlaying(!playing);
            }
          }
        >
          {disabled
            ? 'Phát lại'
            : playing
              ? 'Tạm dừng'
              : done
                ? 'Phát lại'
                : 'Phát'}
        </button>
        <button
          aria-label="Bước sau"
          disabled={disabled || done}
          onClick={/** Forward. @returns Nothing. */ () => seek(cursor + 1)}
        >
          ›
        </button>
        <select
          aria-label="Tốc độ phát"
          disabled={disabled}
          value={speed}
          onChange={
            /** Adjust speed. @returns Nothing. */ ({ target }) =>
              setSpeed(Number(target.value))
          }
        >
          <option value={0.5}>0.5×</option>
          <option value={1}>1×</option>
          <option value={2}>2×</option>
        </select>
      </div>
    </>
  );
}
