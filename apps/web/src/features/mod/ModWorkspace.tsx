/** Purpose: Expose only allowlisted moderator directory, activity, alerts and action-history views. */
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import type {
  AccountActivity,
  ModAction,
  ModDirectoryEntry,
  ModWorkspaceData,
} from '../../app/models/index';
import type { AccountDispatch } from '../../app/domain/phase2-accounts';
import { PageHeader, Tabs, InfoRows } from '../../components/FeatureUI';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { AccountStatusDialog } from './AccountStatusDialog';
export interface ModWorkspaceProps {
  data: ModWorkspaceData;
  searchAccounts?: (query: string) => Promise<ModDirectoryEntry[]>;
  searchActivity?: (
    userId?: string,
    eventKind?: AccountActivity['event'],
  ) => Promise<AccountActivity[]>;
  dispatch: AccountDispatch;
  view?: 'users' | 'activity' | 'alerts' | 'actions';
}
const EVENT_LABELS: Record<AccountActivity['event'], string> = {
  'login-success': 'Đăng nhập thành công',
  'login-failure': 'Đăng nhập thất bại',
  logout: 'Đăng xuất',
  'password-change': 'Đổi mật khẩu',
  'password-reset': 'Đặt lại mật khẩu',
  'profile-update': 'Cập nhật hồ sơ',
  business: 'Thao tác nghiệp vụ',
  'rate-limited': 'Vượt giới hạn tần suất API',
};
const CATEGORY_LABELS: Record<AccountActivity['category'], string> = {
  authentication: 'Xác thực',
  profile: 'Hồ sơ',
  security: 'Bảo mật',
  wallet: 'Ví',
  transaction: 'Giao dịch',
  planning: 'Kế hoạch',
  schedule: 'Lịch định kỳ',
  notification: 'Thông báo',
  pumi: 'Pumi',
};
/** Format an audit timestamp. @param at ISO timestamp. @returns Vietnamese local time. */
function time(at: string): string {
  return new Date(at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}
/** Render immutable safe audit events. @param props Events and public names. @returns Read-only event list. */
function ActivityList({
  events,
  users,
}: {
  events: AccountActivity[];
  users: ModDirectoryEntry[];
}): JSX.Element {
  const ordered = apiMode ? events : [...events].reverse();
  return ordered.length ? (
    <div className="phase2-list">
      {ordered.map(
        /** Render one sanitized event. @param event Safe event metadata. @returns Event row. */ (
          event,
        ) => (
          <article className="phase2-card" key={event.id}>
            <h3>{EVENT_LABELS[event.event]}</h3>
            <p>
              {users.find(
                /** Resolve display name. @param user Public user. @returns Match flag. */ (
                  user,
                ) => user.id === event.accountId,
              )?.name ??
                event.accountName ??
                event.accountEmail ??
                event.accountId}
              , {time(event.at)}
            </p>
            <InfoRows
              items={[
                {
                  label: 'Loại hoạt động',
                  value: CATEGORY_LABELS[event.category],
                },
                {
                  label: apiMode ? 'Thiết bị' : 'Thiết bị (mô phỏng)',
                  value: event.device,
                },
                {
                  label: apiMode ? 'Địa chỉ IP' : 'Địa chỉ (mô phỏng)',
                  value: event.address,
                },
              ]}
            />
          </article>
        ),
      )}
    </div>
  ) : (
    <div className="phase2-empty">Chưa có hoạt động phù hợp.</div>
  );
}
/** Render the bounded Mod workspace without receiving whole identity or ledger state. @param props Safe projections, current view and account dispatcher. @returns Moderator tools. */
export function ModWorkspace({
  data,
  dispatch,
  searchAccounts,
  searchActivity,
  view = 'users',
}: ModWorkspaceProps): JSX.Element {
  const [query, setQuery] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [eventType, setEventType] = useState('');
  const [dialog, setDialog] = useState<{
    user: ModDirectoryEntry;
    decision: 'lock' | 'unlock' | 'dismiss';
    alertId?: string;
  } | null>(null);
  const [activityUser, setActivityUser] = useState<ModDirectoryEntry | null>(
    null,
  );
  const [activityAlertId, setActivityAlertId] = useState<string | undefined>();
  const [selectedAction, setSelectedAction] = useState<ModAction | null>(null);
  const [searchResult, setSearchResult] = useState<{
    query: string;
    source: typeof data.users;
    users: ModDirectoryEntry[];
    error: string;
  } | null>(null);
  const [activityResult, setActivityResult] = useState<{
    key: string;
    source: typeof data.activity;
    events: AccountActivity[];
    error: string;
  } | null>(null);
  const [modalActivityResult, setModalActivityResult] = useState<{
    userId: string;
    source: typeof data.activity;
    events: AccountActivity[];
    error: string;
  } | null>(null);

  const normalizedQuery = query.trim();
  const remoteSearch = Boolean(
    searchAccounts && view === 'users' && normalizedQuery,
  );
  const currentResult =
    searchResult?.query === normalizedQuery &&
    searchResult.source === data.users
      ? searchResult
      : null;

  const searching = remoteSearch && !currentResult;
  const searchError = remoteSearch ? (currentResult?.error ?? '') : '';

  useEffect(
    /** Debounces server-side moderator account search queries. @returns Cleanup callback cancelling pending timers. */ () => {
      if (!searchAccounts || view !== 'users' || !normalizedQuery) {
        return;
      }

      let cancelled = false;

      const timer = setTimeout(
        /** Dispatches the debounced server-side account search. @returns No value. */ () => {
          void searchAccounts(normalizedQuery)
            .then(
              /** Stores matching user accounts when the effect is still active. @param users Matching user accounts from server search. @returns No value. */ (
                users,
              ) => {
                if (!cancelled) {
                  setSearchResult({
                    query: normalizedQuery,
                    source: data.users,
                    users,
                    error: '',
                  });
                }
              },
            )
            .catch(
              /** Records a fallback search error when server search fails. @returns No value. */ () => {
                if (!cancelled) {
                  setSearchResult({
                    query: normalizedQuery,
                    source: data.users,
                    users: [],
                    error: 'Không thể tìm kiếm tài khoản. Vui lòng thử lại.',
                  });
                }
              },
            );
        },
        300,
      );

      return /** Cancels the pending debounce timer on query change or unmount. @returns No value. */ () => {
        cancelled = true;
        clearTimeout(timer);
      };
    },
    [normalizedQuery, searchAccounts, view, data.users],
  );

  const localUsers = data.users.filter(
    /** Match user name or address. @param user Safe account metadata. @returns Match flag. */ (
      user,
    ) =>
      `${user.name} ${user.email}`
        .toLocaleLowerCase('vi')
        .includes(query.trim().toLocaleLowerCase('vi')),
  );
  const filteredUsers = remoteSearch
    ? (currentResult?.users ?? [])
    : localUsers;

  const localSelectedEvents = data.activity.filter(
    /** Apply optional user/event filters. @param event Safe event. @returns Keep flag. */ (
      event,
    ) =>
      (!selectedUserId || event.accountId === selectedUserId) &&
      (!eventType || event.event === eventType),
  );
  const activityFilterKey = `${selectedUserId}::${eventType}`;
  const remoteActivityActive = Boolean(
    searchActivity && view === 'activity' && (selectedUserId || eventType),
  );
  const currentActivityResult =
    activityResult?.key === activityFilterKey &&
    activityResult.source === data.activity
      ? activityResult
      : null;
  const activityLoading = remoteActivityActive && !currentActivityResult;
  const activityError = remoteActivityActive
    ? (currentActivityResult?.error ?? '')
    : '';
  const selectedEvents = remoteActivityActive
    ? (currentActivityResult?.events ?? [])
    : localSelectedEvents;

  useEffect(
    /** Queries server-side filtered activity logs when Moderator selects a User or event kind. @returns Cleanup callback cancelling stale responses. */ () => {
      if (
        !searchActivity ||
        view !== 'activity' ||
        (!selectedUserId && !eventType)
      ) {
        return;
      }

      let cancelled = false;
      void searchActivity(
        selectedUserId || undefined,
        (eventType as AccountActivity['event']) || undefined,
      )
        .then(
          /** Stores server-filtered activity entries when still active. @param events Filtered activity records. @returns No value. */ (
            events,
          ) => {
            if (!cancelled) {
              setActivityResult({
                key: activityFilterKey,
                source: data.activity,
                events,
                error: '',
              });
            }
          },
        )
        .catch(
          /** Records a fallback error message when server activity filtering fails. @returns No value. */ () => {
            if (!cancelled) {
              setActivityResult({
                key: activityFilterKey,
                source: data.activity,
                events: [],
                error: 'Không thể tải nhật ký hoạt động. Vui lòng thử lại.',
              });
            }
          },
        );

      return /** Marks the pending activity query stale on filter change or unmount. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [
      activityFilterKey,
      data.activity,
      eventType,
      searchActivity,
      selectedUserId,
      view,
    ],
  );

  const remoteModalActivityActive = Boolean(searchActivity && activityUser);
  const currentModalActivity =
    activityUser &&
    modalActivityResult?.userId === activityUser.id &&
    modalActivityResult.source === data.activity
      ? modalActivityResult
      : null;
  const modalActivityLoading =
    remoteModalActivityActive && !currentModalActivity;
  const modalActivityError = remoteModalActivityActive
    ? (currentModalActivity?.error ?? '')
    : '';

  useEffect(
    /** Queries server-side activity logs for a target User opened in the quick inspection modal. @returns Cleanup callback cancelling stale responses. */ () => {
      if (!searchActivity || !activityUser) {
        return;
      }

      let cancelled = false;
      const targetUserId = activityUser.id;
      void searchActivity(targetUserId)
        .then(
          /** Stores target User activity entries when the modal remains open. @param events Target User activity records. @returns No value. */ (
            events,
          ) => {
            if (!cancelled) {
              setModalActivityResult({
                userId: targetUserId,
                source: data.activity,
                events,
                error: '',
              });
            }
          },
        )
        .catch(
          /** Records a fallback error message when target User activity loading fails. @returns No value. */ () => {
            if (!cancelled) {
              setModalActivityResult({
                userId: targetUserId,
                source: data.activity,
                events: [],
                error: 'Không thể tải nhật ký hoạt động. Vui lòng thử lại.',
              });
            }
          },
        );

      return /** Marks the pending modal activity query stale when closed or switched. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [activityUser, data.activity, searchActivity],
  );
  const title =
    view === 'users'
      ? 'Tài khoản User'
      : view === 'activity'
        ? 'Nhật ký hoạt động'
        : view === 'alerts'
          ? 'Cảnh báo hành vi'
          : 'Lịch sử thao tác Mod';
  return (
    <section className="page phase2-page">
      <PageHeader title={title} />
      <Tabs
        label="Chức năng Mod"
        items={[
          { label: 'Tài khoản', href: '#/mod/users', active: view === 'users' },
          ...[
            {
              label: 'Nhật ký',
              href: '#/mod/activity',
              active: view === 'activity',
            },
            {
              label: 'Cảnh báo',
              href: '#/mod/alerts',
              active: view === 'alerts',
            },
          ],
          {
            label: 'Lịch sử thao tác',
            href: '#/mod/actions',
            active: view === 'actions',
          },
        ]}
      />
      {view === 'users' && (
        <>
          <div className="phase2-toolbar">
            <Field id="mod-search" label="Tìm theo tên hoặc email">
              <input
                id="mod-search"
                type="search"
                value={query}
                onChange={
                  /** Search the directory. @param event Input change. @returns No value. */ (
                    event,
                  ) => {
                    if (event.target.value.trim() !== normalizedQuery) {
                      setSearchResult(null);
                    }
                    setQuery(event.target.value);
                  }
                }
              />
            </Field>
          </div>
          <div className="phase2-list">
            {searching ? (
              <p role="status">Đang tìm kiếm tài khoản…</p>
            ) : searchError ? (
              <p role="alert">{searchError}</p>
            ) : filteredUsers.length ? (
              filteredUsers.map(
                /** Render public user card. @param user Safe account metadata. @returns Account controls. */ (
                  user,
                ) => (
                  <article className="phase2-card" key={user.id}>
                    <h2>{user.name}</h2>
                    <p>{user.email}</p>
                    <p>
                      Trạng thái:{' '}
                      <span
                        className={`phase2-badge ${
                          user.status === 'active'
                            ? 'phase2-badge--ok'
                            : 'phase2-badge--overdue'
                        }`}
                      >
                        {user.status === 'active'
                          ? 'Đang hoạt động'
                          : 'Đã khóa'}
                      </span>
                    </p>
                    <div className="dialog-actions">
                      <button
                        className="secondary"
                        onClick={
                          /** Open related activity. @returns No value. */ () => {
                            setActivityUser(user);
                            setActivityAlertId(undefined);
                          }
                        }
                      >
                        Xem nhật ký
                      </button>
                      <button
                        className="secondary"
                        onClick={
                          /** Open the reviewed status action. @returns No value. */ () =>
                            setDialog({
                              user,
                              decision:
                                user.status === 'active' ? 'lock' : 'unlock',
                            })
                        }
                      >
                        {user.status === 'active'
                          ? 'Khóa tài khoản'
                          : 'Mở khóa tài khoản'}
                      </button>
                    </div>
                  </article>
                ),
              )
            ) : (
              <div className="phase2-empty">
                Không tìm thấy tài khoản phù hợp.
              </div>
            )}
          </div>
        </>
      )}
      {view === 'activity' && (
        <>
          <div className="phase2-form-row">
            <Field id="activity-user" label="Tài khoản">
              <select
                id="activity-user"
                value={selectedUserId}
                onChange={
                  /** Filter account events. @param event Input change. @returns No value. */ (
                    event,
                  ) => setSelectedUserId(event.target.value)
                }
              >
                <option value="">Tất cả người dùng</option>
                {data.users.map(
                  /** Render a user filter. @param user Public account. @returns Option. */ (
                    user,
                  ) => (
                    <option key={user.id} value={user.id}>
                      {user.name} — {user.email}
                    </option>
                  ),
                )}
              </select>
            </Field>
            <Field id="activity-type" label="Loại sự kiện">
              <select
                id="activity-type"
                value={eventType}
                onChange={
                  /** Filter event kind. @param event Input change. @returns No value. */ (
                    event,
                  ) => setEventType(event.target.value)
                }
              >
                <option value="">Tất cả loại</option>
                {Object.entries(EVENT_LABELS).map(
                  /** Render a type filter. @param entry Event key and label. @returns Option. */ ([
                    key,
                    label,
                  ]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ),
                )}
              </select>
            </Field>
          </div>
          {activityLoading ? (
            <p role="status">Đang tải nhật ký hoạt động…</p>
          ) : activityError ? (
            <p role="alert">{activityError}</p>
          ) : (
            <ActivityList events={selectedEvents} users={data.users} />
          )}
        </>
      )}
      {view === 'alerts' && (
        <div className="phase2-list">
          {data.alerts.length ? (
            (apiMode ? data.alerts : [...data.alerts].reverse()).map(
              /** Render one alert with safe related activity and two decisions. @param alert Safe alert. @returns Alert controls. */ (
                alert,
              ) => {
                const user = data.users.find(
                  /** Resolve alert user. @param item Public user. @returns Match flag. */ (
                    item,
                  ) => item.id === alert.accountId,
                );
                const targetUser: ModDirectoryEntry = user ?? {
                  id: alert.accountId,
                  email: alert.accountEmail ?? alert.accountId,
                  name: alert.accountName ?? alert.accountId,
                  status:
                    (alert.accountLocked ?? alert.status === 'locked')
                      ? 'locked'
                      : 'active',
                };
                return (
                  <article className="phase2-card" key={alert.id}>
                    <h2>
                      {alert.type === 'rate-limit-exceeded'
                        ? 'Vượt giới hạn tần suất gọi API'
                        : 'Nhiều lần đăng nhập thất bại'}
                    </h2>
                    <p>
                      {targetUser.name}, {time(alert.at)}
                    </p>
                    {alert.count !== undefined && (
                      <p>Số lần ghi nhận: {alert.count}</p>
                    )}
                    <p>
                      Trạng thái:{' '}
                      <span
                        className={`phase2-badge ${
                          alert.status === 'pending'
                            ? 'phase2-badge--today'
                            : alert.status === 'locked'
                              ? 'phase2-badge--overdue'
                              : 'phase2-badge--closed'
                        }`}
                      >
                        {alert.status === 'pending'
                          ? 'Chưa xử lý'
                          : alert.status === 'locked'
                            ? 'Đã khóa tài khoản'
                            : 'Đã bỏ qua'}
                      </span>
                    </p>
                    {alert.reason && <p>Lý do: {alert.reason}</p>}
                    <div className="dialog-actions">
                      <button
                        className="primary"
                        onClick={
                          /** Inspect related user activity. @returns No value. */ () => {
                            setActivityUser(targetUser);
                            setActivityAlertId(
                              alert.status === 'pending' ? alert.id : undefined,
                            );
                          }
                        }
                      >
                        Xem nhật ký liên quan
                      </button>
                      {alert.status === 'pending' && (
                        <>
                          <button
                            className="secondary"
                            onClick={
                              /** Review dismiss decision. @returns No value. */ () =>
                                setDialog({
                                  user: targetUser,
                                  decision: 'dismiss',
                                  alertId: alert.id,
                                })
                            }
                          >
                            Bỏ qua cảnh báo
                          </button>
                          <button
                            className="secondary danger-outline"
                            onClick={
                              /** Review lock decision. @returns No value. */ () =>
                                setDialog({
                                  user: targetUser,
                                  decision: 'lock',
                                  alertId: alert.id,
                                })
                            }
                          >
                            Khóa tài khoản
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              },
            )
          ) : (
            <div className="phase2-empty">Chưa có cảnh báo.</div>
          )}
        </div>
      )}
      {view === 'actions' && (
        <div className="phase2-list">
          {data.actions.length ? (
            [...data.actions]
              .sort(
                /** Orders moderation actions newest-first across both API and sandbox snapshots.
                 * @param left First moderation action.
                 * @param right Second moderation action.
                 * @returns Comparator value.
                 */
                (left, right) => Date.parse(right.at) - Date.parse(left.at),
              )
              .map(
                /** Render immutable moderation action. @param action Safe action. @returns Action summary. */ (
                  action,
                ) => (
                  <article className="phase2-card" key={action.id}>
                    <h2>
                      {action.type === 'lock'
                        ? 'Khóa tài khoản'
                        : action.type === 'unlock'
                          ? 'Mở khóa tài khoản'
                          : 'Bỏ qua cảnh báo'}
                    </h2>
                    <p>
                      {action.targetName ??
                        data.users.find(
                          /** Resolve target name. @param user Public user. @returns Match flag. */ (
                            user,
                          ) => user.id === action.targetId,
                        )?.name ??
                        action.targetEmail ??
                        action.targetId}
                      , {time(action.at)}
                    </p>
                    <button
                      className="secondary"
                      onClick={
                        /** Open audit detail. @returns No value. */ () =>
                          setSelectedAction(action)
                      }
                    >
                      Xem chi tiết
                    </button>
                  </article>
                ),
              )
          ) : (
            <div className="phase2-empty">Chưa có thao tác Mod.</div>
          )}
        </div>
      )}
      {dialog && (
        <AccountStatusDialog
          {...dialog}
          dispatch={dispatch}
          onClose={
            /** Close status confirmation. @returns No value. */ () =>
              setDialog(null)
          }
        />
      )}
      {activityUser && (
        <Modal
          title={`Nhật ký — ${activityUser.name}`}
          wide
          onClose={
            /** Close safe audit view. @returns No value. */ () =>
              setActivityUser(null)
          }
        >
          {modalActivityLoading ? (
            <p role="status">Đang tải nhật ký hoạt động…</p>
          ) : modalActivityError ? (
            <p role="alert">{modalActivityError}</p>
          ) : (
            <ActivityList
              users={data.users}
              events={
                remoteModalActivityActive
                  ? (currentModalActivity?.events ?? [])
                  : data.activity.filter(
                      /** Select target events. @param event Safe event. @returns Match flag. */ (
                        event,
                      ) => event.accountId === activityUser.id,
                    )
              }
            />
          )}
          <div className="dialog-actions">
            <button
              type="button"
              className="secondary"
              onClick={
                /** Switch from log to reviewed status action. @returns No value. */ () => {
                  setDialog({
                    user: activityUser,
                    decision:
                      activityUser.status === 'active' ? 'lock' : 'unlock',
                    ...(activityAlertId && activityUser.status === 'active'
                      ? { alertId: activityAlertId }
                      : {}),
                  });
                  setActivityUser(null);
                  setActivityAlertId(undefined);
                }
              }
            >
              {activityUser.status === 'active'
                ? 'Khóa tài khoản'
                : 'Mở khóa tài khoản'}
            </button>
          </div>
        </Modal>
      )}
      {selectedAction && (
        <Modal
          title="Chi tiết thao tác Mod"
          onClose={
            /** Close action detail. @returns No value. */ () =>
              setSelectedAction(null)
          }
        >
          <InfoRows
            items={[
              {
                label: 'Mod thực hiện',
                value:
                  [selectedAction.actorName, selectedAction.actorEmail]
                    .filter(Boolean)
                    .join(' — ') || selectedAction.actorId,
              },
              {
                label: 'User bị tác động',
                value:
                  [selectedAction.targetName, selectedAction.targetEmail]
                    .filter(Boolean)
                    .join(' — ') ||
                  data.users.find(
                    /** Resolve action target. @param user Public user. @returns Match flag. */ (
                      user,
                    ) => user.id === selectedAction.targetId,
                  )?.email ||
                  selectedAction.targetId,
              },
              {
                label: 'Loại thao tác',
                value:
                  selectedAction.type === 'lock'
                    ? 'Khóa'
                    : selectedAction.type === 'unlock'
                      ? 'Mở khóa'
                      : 'Bỏ qua cảnh báo',
              },
              { label: 'Lý do', value: selectedAction.reason },
              { label: 'Thời điểm', value: time(selectedAction.at) },
            ]}
          />
        </Modal>
      )}
    </section>
  );
}
