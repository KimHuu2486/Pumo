/** Purpose: Encapsulate Notifications bounded-context HTTP API calls and view-model mapping. */
import { api, businessTimestamp } from '../../data/api-client';
import type { LedgerState } from '../../models/index';

const NOTIFICATIONS_BASE = '/api/v1/notifications';

export interface ApiNotificationDto {
  id: string;
  kind: string;
  title: string;
  message: string;
  targetType: string;
  targetId: string | null;
  conditionActive: boolean;
  createdAt: string;
  readAt: string | null;
}

export interface ApiNotificationPreferenceDto {
  kind: string;
  emailEnabled: boolean;
}

/** Maps raw API notification DTOs to the unified LedgerState notification items.
 * @param notices Notices used by this operation.
 * @returns Result of the operation.
 */
export function mapNotifications(
  notices: ApiNotificationDto[],
): LedgerState['notifications'] {
  return notices.map(
    /** Transforms one element for the caller. @param notice Notice used by this operation. @returns Transformed element. */ (
      notice,
    ) => ({
      id: notice.id,
      key: notice.id,
      type:
        notice.targetType === 'occurrence'
          ? 'due'
          : notice.targetType === 'account'
            ? 'security'
            : notice.targetType === 'unclassified'
              ? 'unclassified'
              : notice.targetType === 'source'
                ? 'sync-error'
                : 'budget',
      title: notice.title,
      message: notice.message,
      createdOn: businessTimestamp(Date.parse(notice.createdAt)).slice(0, 10),
      read: !!notice.readAt,
      referenceId: notice.targetId ?? undefined,
      targetType: notice.targetType,
      conditionActive: notice.conditionActive,
    }),
  );
}

/** Fetches the latest inbox notifications.
 * @param token Session token for the authenticated request.
 * @param limit Maximum number of records to request.
 * @returns Result of the operation.
 */
export async function fetchNotifications(
  token: string,
  limit = 200,
): Promise<LedgerState['notifications']> {
  const rows = await api<ApiNotificationDto[]>(
    `${NOTIFICATIONS_BASE}?limit=${limit}`,
    token,
  );
  return mapNotifications(rows);
}

/** Marks a single notification or all unread notifications as read.
 * @param token Session token for the authenticated request.
 * @param notificationId Notification id used by this operation.
 * @returns Promise that settles when the operation finishes.
 */
export function markNotificationsRead(
  token: string,
  notificationId: string | null,
): Promise<void> {
  return api(`${NOTIFICATIONS_BASE}/read`, token, 'PUT', { notificationId });
}

/** Fetches email delivery preferences by notification category.
 * @param token Session token for the authenticated request.
 * @returns Result of type `Promise<ApiNotificationPreferenceDto[]>`.
 */
export function fetchNotificationPreferences(
  token: string,
): Promise<ApiNotificationPreferenceDto[]> {
  return api<ApiNotificationPreferenceDto[]>(
    `${NOTIFICATIONS_BASE}/preferences`,
    token,
  );
}

/** Updates email delivery preference for a single notification category.
 * @param token Session token for the authenticated request.
 * @param kind Kind of operation or record.
 * @param emailEnabled Email enabled used by this operation.
 * @returns Promise that settles when the operation finishes.
 */
export function updateNotificationPreference(
  token: string,
  kind: string,
  emailEnabled: boolean,
): Promise<void> {
  return api(`${NOTIFICATIONS_BASE}/preferences/${kind}`, token, 'PUT', {
    emailEnabled,
  });
}
