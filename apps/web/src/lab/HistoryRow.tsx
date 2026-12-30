/** Purpose: Present the same recorded activity in both Lab history lists. */
import type { Activity } from './activity';

/** Inspect a single completed operation. @returns Selectable history row. */
export function HistoryRow({
  entry,
  selected,
  disabled,
  onSelect,
}: {
  entry: Activity;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  const method =
    entry.source === 'Try it' ? entry.route.split(' ')[0] : undefined;
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      title={[
        entry.created && new Date(entry.created).toLocaleDateString('vi-VN'),
        entry.route,
        entry.title,
      ]
        .filter(Boolean)
        .join(' · ')}
      disabled={disabled}
      onClick={onSelect}
    >
      <time>
        {entry.created && (
          <span>
            {new Date(entry.created).toLocaleDateString('vi-VN', {
              day: '2-digit',
              month: '2-digit',
            })}{' '}
          </span>
        )}
        {entry.time}
      </time>
      <b className="lab-method" data-method={method}>
        {method ?? 'App'}
      </b>
      <span className="live-title">{entry.title}</span>
      <strong data-error={!!entry.error}>
        {entry.status ?? (entry.error ? 'Lỗi' : 'OK')}
      </strong>
    </button>
  );
}
