/** Purpose: Present persisted notifications and mark-read actions. */
import { useContext, useState, type JSX } from 'react';

import { ApiError, apiMode } from '../../app/data/api-client';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import type { LedgerState } from '../../app/models/index';
import { WorkspaceContext } from '../../app/workspace-context';
import { Icon } from '../../components/Button';
import { formatDate, getScenarioDate } from '../../app/domain/dates';
import { PageHeader } from '../../components/FeatureUI';

const noticeIcons = {
  budget: 'bars',
  due: 'calendar',
  'sync-error': 'bank',
  security: 'shield',
  unclassified: 'layers',
} as const;
interface Props {
  ledger: LedgerState;
  dispatch: (command: RecurringCommand) => Promise<void>;
  onNavigate?: (route: string) => void;
}

/** Render notification feed without side-effecting financial balances.
 * @returns Rendered interface.
 */
export function NotificationsPage({
  ledger,
  dispatch,
  onNavigate,
}: Props): JSX.Element {
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const clearSession = workspace?.clearSession;
  /** Handles run for the current view.
   * @param command Requested operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function run(command: RecurringCommand): Promise<boolean> {
    setSaving(true);
    setError('');
    try {
      await dispatch(command);
      return true;
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        await clearSession?.(token);
        return false;
      }
      setError(
        caught instanceof Error
          ? caught.message
          : 'Chưa lưu được trạng thái đọc',
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  const unreadCount = ledger.notifications.filter(
    /** Filters entries for this view. @param item Current item in the collection. @returns Whether to keep the entry. */ (
      item,
    ) => !item.read,
  ).length;

  const notices = apiMode
    ? ledger.notifications
    : [...ledger.notifications].reverse();
  const visible = onlyUnread
    ? notices.filter(
        /** Keep unread notifications only. @param item Feed entry. @returns Visibility. */ (
          item,
        ) => !item.read,
      )
    : notices;
  const today = getScenarioDate();
  return (
    <section className="phase2-page notice-page">
      <PageHeader title="Thông báo" />
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="notice-tools">
        <div
          className="overview-switch"
          role="group"
          aria-label="Lọc thông báo"
        >
          <button
            type="button"
            aria-pressed={!onlyUnread}
            onClick={
              /** Show the entire inbox. @returns Nothing. */ () =>
                setOnlyUnread(false)
            }
          >
            Tất cả
          </button>
          <button
            type="button"
            aria-pressed={onlyUnread}
            onClick={
              /** Show unread entries. @returns Nothing. */ () =>
                setOnlyUnread(true)
            }
          >
            Chưa đọc{unreadCount > 0 && <span>{unreadCount}</span>}
          </button>
        </div>
        <div className="notice-commands">
          {unreadCount > 0 && (
            <button
              type="button"
              className="notice-command"
              disabled={saving}
              aria-label="Đánh dấu tất cả đã đọc"
              title="Đánh dấu tất cả đã đọc"
              onClick={
                /** Mark the complete feed as read. @returns Nothing. */ () =>
                  void run({ type: 'markAllNotificationsRead' })
              }
            >
              <Icon name="check" />
              <span>Đánh dấu đã đọc</span>
            </button>
          )}
          <a
            className="notice-command"
            aria-label="Cài đặt thông báo qua email"
            title="Cài đặt thông báo qua email"
            href="#/settings"
          >
            <Icon name="sliders" />
            <span>Cài đặt email</span>
          </a>
        </div>
      </div>
      {!visible.length && (
        <div className="phase2-empty" role="status">
          {onlyUnread
            ? 'Không còn thông báo chưa đọc.'
            : 'Hộp thư thông báo của bạn đang trống.'}
        </div>
      )}
      <div className="notice-feed">
        {visible.map(
          /** Render one entry in the existing feed order. @param item Persisted notice. @param index Position in the filter. @returns Accessible notification row. */ (
            item,
            index,
          ) => (
            <article
              className={`notification-row ${item.read ? '' : 'is-unread'}`}
              key={item.id}
            >
              {visible[index - 1]?.createdOn !== item.createdOn && (
                <time className="notice-date" dateTime={item.createdOn}>
                  {today === item.createdOn
                    ? 'Hôm nay'
                    : formatDate(item.createdOn)}
                </time>
              )}
              <div className="notice-line">
                <span className={`ledger-icon notice-${item.type}`}>
                  <Icon name={noticeIcons[item.type]} />
                </span>
                <div className="notice-copy">
                  <h2>
                    <span>{item.title}</span>
                    {item.read ? (
                      <span className="sr-only">Đã đọc</span>
                    ) : (
                      <span className="notice-new">Mới</span>
                    )}
                    {!item.conditionActive && (
                      <span className="phase2-badge">Đã xử lý</span>
                    )}
                  </h2>
                  <p>{item.message}</p>
                </div>
                <div className="notification-actions">
                  {onNavigate && (
                    <button
                      type="button"
                      className="notice-open"
                      disabled={saving}
                      aria-label="Mở chi tiết"
                      onClick={
                        /** Persist the read state before opening a target that can modify the ledger. @returns Completion. */ async () => {
                          const origin = window.location.hash;
                          if (
                            !item.read &&
                            !(await run({
                              type: 'markNotificationRead',
                              notificationId: item.id,
                            }))
                          )
                            return;
                          if (window.location.hash !== origin) return;
                          onNavigate(
                            item.type === 'due'
                              ? `/recurring?occurrenceId=${encodeURIComponent(item.referenceId ?? '')}`
                              : item.type === 'security'
                                ? '/account'
                                : item.type === 'unclassified'
                                  ? '/wallets/pending'
                                  : item.type === 'budget'
                                    ? item.targetType === 'budget-period' ||
                                      (!item.targetType &&
                                        item.referenceId === ledger.period.id)
                                      ? '/budgets'
                                      : `/budgets?purposeId=${encodeURIComponent(item.referenceId ?? '')}`
                                    : `/wallets/manage?sourceId=${encodeURIComponent(item.referenceId ?? '')}`,
                          );
                        }
                      }
                    >
                      <Icon name="down" />
                    </button>
                  )}
                  {!item.read && (
                    <button
                      type="button"
                      className="notice-mark"
                      disabled={saving}
                      aria-label="Đã đọc"
                      title="Đánh dấu đã đọc"
                      onClick={
                        /** Handles activation of this control. @returns No value. */ () =>
                          void run({
                            type: 'markNotificationRead',
                            notificationId: item.id,
                          })
                      }
                    >
                      <Icon name="check" />
                    </button>
                  )}
                </div>
              </div>
            </article>
          ),
        )}
      </div>
    </section>
  );
}
