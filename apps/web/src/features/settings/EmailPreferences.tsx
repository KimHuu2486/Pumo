/** Purpose: Manage per-account email delivery categories from Settings in API and sandbox modes. */
import { useContext, useEffect, useState, type JSX } from 'react';
import {
  fetchNotificationPreferences,
  updateNotificationPreference,
  type ApiNotificationPreferenceDto,
} from '../../app/adapters/http/notifications-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import { WorkspaceContext } from '../../app/workspace-context';
import { Icon } from '../../components/Button';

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
  unclassified: 'Tổng hợp hằng ngày các giao dịch chờ phân loại',
  'password-changed': 'Đổi hoặc đặt lại mật khẩu',
  'new-device': 'Đăng nhập từ trình duyệt mới',
};

const groups = [
  {
    title: 'Ngân sách',
    icon: 'target',
    kinds: [
      'budget-near',
      'budget-exceeded',
      'forecast-overspend',
      'runway-low',
    ],
  },
  {
    title: 'Ví và giao dịch',
    icon: 'wallet',
    kinds: [
      'allocation-shortfall',
      'funds-shortfall',
      'sync-error',
      'unclassified',
    ],
  },
  {
    title: 'Lịch định kỳ',
    icon: 'calendar',
    kinds: ['upcoming', 'due', 'overdue'],
  },
  { title: 'Bảo mật', icon: 'lock', kinds: ['password-changed', 'new-device'] },
];

/** Read only known sandbox choices, defaulting to opt-out on a new device.
 * @param key Account-specific sandbox key.
 * @returns Available categories with simulated delivery states.
 */
function readSandbox(key: string): ApiNotificationPreferenceDto[] {
  let saved: unknown;
  try {
    saved = JSON.parse(localStorage.getItem(key) ?? '[]');
  } catch {
    saved = [];
  }
  return Object.keys(notificationLabels).map(
    /** Restore one preference. @param kind Notification kind. @returns Local choice. */
    (kind) => ({
      kind,
      emailEnabled: Array.isArray(saved) && saved.includes(kind),
    }),
  );
}

/** Present the available categories and save changes without updating the ledger.
 * @param props Identifier of the current signed-in account.
 * @returns Email preferences panel.
 */
export function EmailPreferences({
  accountId,
}: {
  accountId: string;
}): JSX.Element {
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const clearSession = workspace?.clearSession;
  const storageKey = 'pumo.sandbox.email.v1.' + accountId;
  const [items, setItems] = useState<ApiNotificationPreferenceDto[] | null>(
    /** Use local choices only in the sandbox. @returns Initial choices or pending state. */
    () => (apiMode ? null : readSandbox(storageKey)),
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(
    /** Load authenticated preferences and ignore responses after a route change. @returns Cleanup when fetching. */
    () => {
      if (!apiMode || !token) return;
      let active = true;
      void fetchNotificationPreferences(token).then(
        /** Apply server choices. @param result Supported categories. @returns Nothing. */
        (result) => {
          if (active) setItems(result);
        },
        /** Handle authorization and network failures. @param failure Request error. @returns Nothing. */
        (failure: unknown) => {
          if (failure instanceof ApiError && failure.status === 401)
            void clearSession?.(token);
          else if (active) setError('Chưa tải được cài đặt email.');
        },
      );
      return /** Discard late results. @returns Nothing. */ () => {
        active = false;
      };
    },
    [token, clearSession, attempt],
  );

  /** Save one category and keep its previous value if the update fails.
   * @param kind Requested notification type.
   * @param enabled Desired email delivery state.
   * @returns Completion of the save.
   */
  async function change(kind: string, enabled: boolean): Promise<void> {
    if (!items || saving) return;
    const next = items.map(
      /** Replace only the changed category. @param item Current preference. @returns Next preference. */
      (item) =>
        item.kind === kind ? { ...item, emailEnabled: enabled } : item,
    );
    setSaving(kind);
    setError('');
    try {
      if (apiMode) await updateNotificationPreference(token, kind, enabled);
      else {
        const selected = [];
        for (const item of next)
          if (item.emailEnabled) selected.push(item.kind);
        localStorage.setItem(storageKey, JSON.stringify(selected));
      }
      setItems(next);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401)
        await clearSession?.(token);
      else setError('Chưa lưu được cài đặt email. Vui lòng thử lại.');
    } finally {
      setSaving('');
    }
  }

  const choices = new Map<string, boolean>();
  for (const item of items ?? []) choices.set(item.kind, item.emailEnabled);
  const extra = [];
  for (const kind of choices.keys())
    if (!Object.hasOwn(notificationLabels, kind)) extra.push(kind);
  const sections = extra.length
    ? [...groups, { title: 'Khác', icon: 'bell', kinds: extra }]
    : groups;
  return (
    <section
      className="settings-card email-settings"
      aria-labelledby="email-title"
    >
      <div className="email-heading">
        <h2 id="email-title">Thông báo qua email</h2>
        <a
          className="subtle-link"
          href="#/notifications"
          aria-label="Hộp thư thông báo"
        >
          Hộp thư <Icon name="arrow" />
        </a>
      </div>
      <p className="settings-caption">
        {apiMode
          ? 'Chọn thông báo bạn muốn nhận thêm qua email.'
          : 'Bản thử lưu lựa chọn trên trình duyệt này và không gửi email.'}
      </p>
      {error && (
        <p role="alert" className="field-error">
          {error}{' '}
          {!items && (
            <button
              type="button"
              className="text-button"
              onClick={
                /** Retry the server read. @returns Nothing. */ () => {
                  setError('');
                  setAttempt(attempt + 1);
                }
              }
            >
              Thử lại
            </button>
          )}
        </p>
      )}
      {!items && !error && <p role="status">Đang tải cài đặt…</p>}
      {items?.length === 0 && <p>Chưa có loại thông báo nào để chọn.</p>}
      <div className="email-groups">
        {sections.map(
          /** Display each supported group. @param group Delivery category. @returns Group with controls. */
          (group) => {
            const rows = [];
            for (const kind of group.kinds) {
              if (!choices.has(kind)) continue;
              rows.push(
                <label
                  key={kind}
                  className="email-choice"
                  aria-busy={saving === kind}
                >
                  <input
                    type="checkbox"
                    checked={choices.get(kind)}
                    disabled={!!saving}
                    onChange={
                      /** Save a single checkbox. @param event Native change event. @returns Nothing. */ (
                        event,
                      ) => void change(kind, event.currentTarget.checked)
                    }
                  />
                  <span>{notificationLabels[kind] ?? kind}</span>
                </label>,
              );
            }
            return rows.length ? (
              <fieldset key={group.title}>
                <legend>
                  <Icon name={group.icon} />
                  {group.title}
                </legend>
                {rows}
              </fieldset>
            ) : null;
          },
        )}
      </div>
    </section>
  );
}
