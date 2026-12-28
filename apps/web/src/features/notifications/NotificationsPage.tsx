/** Purpose: Present persisted notification facts, email preferences and mark-read actions. */
import { useContext, useEffect, useState, type JSX } from 'react';
import {
  fetchNotificationPreferences,
  updateNotificationPreference,
} from '../../app/adapters/http/notifications-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import type { LedgerState } from '../../app/models/index';
import { WorkspaceContext } from '../../app/workspace-context';
import { PageHeader } from '../../components/FeatureUI';
import { SvgIcon } from '../../components/icons';

interface Props {
  ledger: LedgerState;
  dispatch: (command: RecurringCommand) => Promise<void>;
  onNavigate?: (route: string) => void;
}

/** Render notification feed and email settings without side-effecting financial balances.
 * @returns Rendered interface.
 */
export function NotificationsPage({
  ledger,
  dispatch,
  onNavigate,
}: Props): JSX.Element {
  const [error, setError] = useState('');
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const clearSession = workspace?.clearSession;
  const [preferences, setPreferences] = useState<
    { kind: string; emailEnabled: boolean }[]
  >([]);
  const [saving, setSaving] = useState('');

  useEffect(
    /** Synchronizes this view with external state. @returns Cleanup callback when needed. */ () => {
      if (!apiMode || !token) return;
      let active = true;
      void fetchNotificationPreferences(token)
        .then(
          /** Handles the resolved result. @param items Items to process in order. @returns Value for the next step. */ (
            items,
          ) => {
            if (active) setPreferences(items);
          },
        )
        .catch(
          /** Handles a rejected asynchronous operation. @param failure Error raised by the operation. @returns Recovery result, if any. */ (
            failure: unknown,
          ) => {
            if (failure instanceof ApiError && failure.status === 401) {
              void clearSession?.(token);
            } else if (active) {
              setError(
                failure instanceof Error
                  ? failure.message
                  : 'Chưa tải được cài đặt email.',
              );
            }
          },
        );
      return /** Runs the callback for the current operation. @returns No value. */ () => {
        active = false;
      };
    },
    [token, clearSession],
  );

  /** Sets email.
   * @param kind Kind of operation or record.
   * @param enabled Enabled used by this operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function setEmail(kind: string, enabled: boolean): Promise<void> {
    setSaving(kind);
    setError('');
    try {
      await updateNotificationPreference(token, kind, enabled);
      setPreferences(
        /** Runs the callback for the current operation. @param items Items to process in order. @returns Result of the operation. */ (
          items,
        ) =>
          items.map(
            /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
              item,
            ) =>
              item.kind === kind ? { ...item, emailEnabled: enabled } : item,
          ),
      );
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        await clearSession?.(token);
        return;
      }
      setError(
        failure instanceof Error
          ? failure.message
          : 'Chưa lưu được cài đặt email.',
      );
    } finally {
      setSaving('');
    }
  }

  /** Handles run for the current view.
   * @param command Requested operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function run(command: RecurringCommand): Promise<void> {
    setError('');
    try {
      await dispatch(command);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        await clearSession?.(token);
        return;
      }
      setError(
        caught instanceof Error
          ? caught.message
          : 'Chưa lưu được trạng thái đọc',
      );
    }
  }

  const unreadCount = ledger.notifications.filter(
    /** Filters entries for this view. @param item Current item in the collection. @returns Whether to keep the entry. */ (
      item,
    ) => !item.read,
  ).length;

  return (
    <section className="phase2-page">
      <PageHeader
        title="Thông báo"
        actions={
          unreadCount > 0 ? (
            <>
              <span className="phase2-badge">{unreadCount} chưa đọc</span>
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    void run({ type: 'markAllNotificationsRead' })
                }
              >
                Đánh dấu tất cả đã đọc
              </button>
            </>
          ) : undefined
        }
      />

      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}

      {apiMode && (
        <details className="phase2-card history-disclosure">
          <summary>
            <strong>Cài đặt nhận thêm thông báo qua Email</strong>
            <SvgIcon name="down" className="disclosure-chevron" />
          </summary>
          <div className="history-disclosure-body">
            <p className="caption">Nhận thêm qua email</p>
            <div className="email-pref-grid">
              {preferences.map(
                /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
                  item,
                ) => (
                  <label className="phase2-email-preference" key={item.kind}>
                    <input
                      type="checkbox"
                      checked={item.emailEnabled}
                      disabled={!!saving}
                      onChange={
                        /** Updates the form using the new field value. @param event Event dispatched by the current control. @returns No value. */ (
                          event,
                        ) => {
                          void setEmail(item.kind, event.target.checked);
                        }
                      }
                    />
                    <span>{notificationLabels[item.kind] ?? item.kind}</span>
                  </label>
                ),
              )}
            </div>
          </div>
        </details>
      )}

      <div className="phase2-list">
        {ledger.notifications.length === 0 && (
          <div className="phase2-empty">
            Hộp thư thông báo của bạn đang trống.
          </div>
        )}
        {(apiMode
          ? ledger.notifications
          : [...ledger.notifications].reverse()
        ).map(
          /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
            item,
          ) => (
            <article
              className={`phase2-card notification-row ${item.read ? '' : 'is-unread'}`}
              key={item.id}
            >
              <div className="notification-body">
                <div className="notification-meta">
                  <span
                    className={`phase2-badge ${item.read ? 'phase2-badge--closed' : ''}`}
                  >
                    {item.read ? 'Đã đọc' : 'Mới'}
                  </span>
                  {!item.conditionActive && (
                    <span className="phase2-badge phase2-badge--closed">
                      Đã xử lý
                    </span>
                  )}
                  <small className="caption">
                    {item.createdOn.split('-').reverse().join('/')}
                  </small>
                </div>
                <h2>{item.title}</h2>
                <p className="muted">{item.message}</p>
              </div>
              <div className="notification-actions">
                {onNavigate && (
                  <button
                    type="button"
                    className="secondary compact-button"
                    onClick={
                      /** Handles activation of this control. @returns No value. */ () =>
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
                        )
                    }
                  >
                    Mở chi tiết
                  </button>
                )}
                {!item.read && (
                  <button
                    type="button"
                    className="subtle-button"
                    onClick={
                      /** Handles activation of this control. @returns No value. */ () =>
                        void run({
                          type: 'markNotificationRead',
                          notificationId: item.id,
                        })
                    }
                  >
                    Đã đọc
                  </button>
                )}
              </div>
            </article>
          ),
        )}
      </div>
    </section>
  );
}

const notificationLabels: Record<string, string> = {
  upcoming: 'Lịch sắp đến hạn',
  due: 'Lịch đến hạn hôm nay',
  overdue: 'Lịch quá hạn',
  'budget-near': 'Ngân sách từ 80% đến dưới 100%',
  'budget-exceeded': 'Ngân sách đạt 100% hoặc vượt',
  'forecast-overspend': 'Dự báo có khả năng vượt ngân sách',
  'runway-low': 'Dự báo tiền trong ví mục đích hết sớm',
  'allocation-shortfall': 'Phân bổ đầu kỳ thiếu tiền',
  'funds-shortfall': 'Số dư không bảo đảm tiền đã dành',
  'sync-error': 'Đồng bộ ngân hàng cần xử lý',
  unclassified: 'Tổng hợp giao dịch chờ phân loại mỗi ngày',
  'password-changed': 'Đổi hoặc đặt lại mật khẩu',
  'new-device': 'Đăng nhập từ trình duyệt mới',
};
