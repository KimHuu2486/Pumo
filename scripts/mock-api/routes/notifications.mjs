/** Purpose: Handle Notifications bounded-context HTTP endpoints and legacy recurring notification compatibility routes. */
import { requireAuth } from '../auth.mjs';
import {
  isUuid,
  MockHttpError,
  readJsonBody,
  sendJson,
  sendNoContent,
  validationError,
} from '../http-helpers.mjs';
import { NOTIFICATION_KINDS, toNotificationSummary } from '../state.mjs';

const VALID_KINDS = new Set(NOTIFICATION_KINDS);

/** Routes Notifications HTTP endpoints.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param url Parsed request URL.
 * @returns Whether this router handled the request.
 */
export async function handleNotificationRoutes(store, req, res, url) {
  const { pathname } = url;
  const method = req.method.toUpperCase();

  if (method === 'GET' && pathname === '/api/v1/notifications') {
    const auth = requireAuth(store, req);
    const user = store.bucket(auth.userId);
    const rawLimit = url.searchParams.get('limit');
    const rawOffset = url.searchParams.get('offset');
    const limit = rawLimit === null ? 100 : Number(rawLimit);
    const offset = rawOffset === null ? 0 : Number(rawOffset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new MockHttpError(
        400,
        'Tham số limit phải nằm trong khoảng 1–200.',
      );
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new MockHttpError(400, 'Tham số offset phải từ 0 trở lên.');
    }
    const rows = user.notifications
      .slice(offset, offset + limit)
      .map(toNotificationSummary);
    sendJson(res, 200, rows);
    return true;
  }

  if (method === 'PUT' && pathname === '/api/v1/notifications/read') {
    const auth = requireAuth(store, req);
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    const targetId = body.notificationId ?? null;
    if (targetId !== null && !isUuid(targetId)) {
      throw validationError('notificationId', 'Mã thông báo không hợp lệ.');
    }
    const nowIso = store.nowIso();
    for (const notice of user.notifications) {
      if (targetId === null || notice.id === targetId) {
        if (!notice.readAt) {
          notice.readAt = nowIso;
        }
      }
    }
    sendNoContent(res);
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/notifications/preferences') {
    const auth = requireAuth(store, req);
    const user = store.bucket(auth.userId);
    const result = NOTIFICATION_KINDS.map(
      /** Maps each notification kind to its persisted email preference.
       * @param kind Notification category kind.
       * @returns Preference DTO.
       */
      (kind) => ({
        kind,
        emailEnabled: Boolean(user.notificationPreferences.get(kind)),
      }),
    );
    sendJson(res, 200, result);
    return true;
  }

  const prefMatch = pathname.match(
    /^\/api\/v1\/notifications\/preferences\/([^/]+)$/,
  );
  if (method === 'PUT' && prefMatch) {
    const auth = requireAuth(store, req);
    const user = store.bucket(auth.userId);
    const kind = decodeURIComponent(prefMatch[1]);
    if (!VALID_KINDS.has(kind)) {
      throw validationError('kind', 'Loại thông báo không hợp lệ.');
    }
    const body = await readJsonBody(req);
    if (typeof body.emailEnabled !== 'boolean') {
      throw validationError(
        'emailEnabled',
        'Giá trị bật/tắt email không hợp lệ.',
      );
    }
    user.notificationPreferences.set(kind, body.emailEnabled);
    sendNoContent(res);
    return true;
  }

  if (
    method === 'GET' &&
    pathname === '/api/v1/notifications/email-deliveries'
  ) {
    const auth = requireAuth(store, req);
    const user = store.bucket(auth.userId);
    sendJson(res, 200, user.emailDeliveries.slice(0, 200));
    return true;
  }

  // Legacy recurring notification compatibility routes
  if (method === 'GET' && pathname === '/api/v1/recurring/notifications') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const rows = user.notifications
      .filter(
        /** Filters notifications targeting recurring occurrences.
         * @param item Notification record.
         * @returns Match flag.
         */
        (item) => item.targetType === 'occurrence',
      )
      .map(
        /** Maps notification to LegacyOccurrenceNotice DTO.
         * @param item Notification record.
         * @returns Legacy notice DTO.
         */
        (item) => ({
          id: item.id,
          occurrenceId: item.targetId,
          kind: item.kind,
          createdAt: item.createdAt,
          readAt: item.readAt,
        }),
      );
    sendJson(res, 200, rows);
    return true;
  }

  if (method === 'PUT' && pathname === '/api/v1/recurring/notifications/read') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    const targetId = body.notificationId ?? null;
    if (targetId !== null && !isUuid(targetId)) {
      throw validationError('notificationId', 'Mã thông báo không hợp lệ.');
    }
    const nowIso = store.nowIso();
    for (const notice of user.notifications) {
      if (
        notice.targetType === 'occurrence' &&
        (targetId === null || notice.id === targetId)
      ) {
        if (!notice.readAt) {
          notice.readAt = nowIso;
        }
      }
    }
    sendNoContent(res);
    return true;
  }

  return false;
}
