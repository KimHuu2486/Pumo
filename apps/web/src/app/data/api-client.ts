/** Purpose: Read and write Pumo data over HTTP across Web and Mobile Web PWA. */
import { sessionRequest } from '../platform/browser-session';
import { resolveApiUrl } from '../platform/runtime';

export const apiMode = import.meta.env.VITE_PUMO_API_MODE === 'true';

const DEVICE_ID_STORAGE_KEY = 'pumo.device.id';
const UUID_HEX_PATTERN =
  /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
let memoryDeviceId = '';

/** Resolves a stable per-browser/app UUID sent on sign-in and registration requests so cross-origin and native builds recognize returning devices without third-party cookies.
 * @returns Stable 32-hex or UUID string for `X-Pumo-Device`.
 */
function getClientDeviceId(): string {
  try {
    const existing = globalThis.localStorage?.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && UUID_HEX_PATTERN.test(existing)) {
      return existing;
    }
  } catch {
    // Fall back to in-memory device ID when storage is restricted.
  }

  if (!memoryDeviceId) {
    memoryDeviceId =
      globalThis.crypto?.randomUUID?.()?.replace(/-/g, '') ??
      `${Date.now().toString(16).padStart(12, '0')}40008000000000000000`.slice(
        0,
        32,
      );
  }

  try {
    globalThis.localStorage?.setItem(DEVICE_ID_STORAGE_KEY, memoryDeviceId);
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
  return memoryDeviceId;
}

/** Persists a server-confirmed device identifier when returned by sign-in endpoints.
 * @param serverDeviceId Header value from `X-Pumo-Device`.
 * @returns Nothing.
 */
function persistServerDeviceId(serverDeviceId: string | null): void {
  if (!serverDeviceId || !UUID_HEX_PATTERN.test(serverDeviceId)) {
    return;
  }
  memoryDeviceId = serverDeviceId;
  try {
    globalThis.localStorage?.setItem(DEVICE_ID_STORAGE_KEY, serverDeviceId);
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}

/** Checks whether an API path targets a sign-in endpoint that uses `X-Pumo-Device`.
 * @param path Route or API path, optionally including a query string.
 * @returns True when the request targets email or Google sign-in.
 */
export function isLoginEndpoint(path: string): boolean {
  const pathname = path.split('?')[0] ?? path;
  return (
    pathname.endsWith('/identity/login') ||
    pathname.endsWith('/identity/google') ||
    pathname.endsWith('/identity/zalo/complete') ||
    pathname.endsWith('/identity/telegram/complete')
  );
}

/** Sends JSON to Pumo and returns the typed response.
 * @param path Route or API path.
 * @param token Session token for the authenticated request.
 * @param method HTTP method for the request.
 * @param body Request payload to serialize as JSON.
 * @returns Result of type `Promise<T>`.
 */
export async function api<T = void>(
  path: string,
  token = '',
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const loginEndpoint = isLoginEndpoint(path);
  const zaloOAuthEndpoint = /\/identity\/zalo\/(start|complete|link)$/.test(
    path.split('?')[0] ?? path,
  );
  const registrationEndpoint =
    /\/identity\/registration\/(request|confirm)$/.test(
      path.split('?')[0] ?? path,
    );
  const auth = sessionRequest(
    token,
    loginEndpoint
      ? 'login'
      : path === '/api/v1/identity/session-cookie'
        ? 'migrate'
        : undefined,
  );
  const response = await fetch(resolveApiUrl(path), {
    ...auth,
    ...(zaloOAuthEndpoint ? { credentials: 'include' as const } : {}),
    method,
    headers: {
      ...auth.headers,
      ...(loginEndpoint || registrationEndpoint
        ? { 'X-Pumo-Device': getClientDeviceId() }
        : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (loginEndpoint && response.ok) {
    persistServerDeviceId(response.headers.get('X-Pumo-Device'));
  }
  if (!response.ok) {
    const problem = (await response
      .json()
      .catch(
        /** Handles a rejected asynchronous operation. @returns Recovery result, if any. */ () =>
          null,
      )) as {
      detail?: string;
      title?: string;
      errors?: Record<string, string[]>;
    } | null;
    const validationMessage = problem?.errors
      ? Object.values(problem.errors)
          .flat()
          .find(
            /** Picks the first non-empty validation detail. @param item Validation message candidate. @returns Whether the message is usable. */ (
              item,
            ) => Boolean(item),
          )
      : undefined;
    const fallback =
      response.status === 401
        ? loginEndpoint
          ? 'Thông tin đăng nhập không hợp lệ hoặc tài khoản không được phép đăng nhập.'
          : 'Phiên đăng nhập không hợp lệ.'
        : response.status === 403
          ? 'Bạn không có quyền thực hiện thao tác này.'
          : response.status === 501
            ? 'Chức năng này đang chờ máy chủ triển khai (HTTP 501).'
            : `Yêu cầu thất bại (${response.status}).`;
    const message =
      response.status === 501
        ? problem?.detail && !/not implemented/i.test(problem.detail)
          ? problem.detail
          : fallback
        : (problem?.detail ?? validationMessage ?? problem?.title ?? fallback);
    throw new ApiError(response.status, message);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export class ApiError extends Error {
  /** Records the HTTP status and the API error message.
   * @param status HTTP status code returned by the server.
   * @param message User-facing error message.
   */
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Raised when POST /identity/login succeeded and stored a token, but loading profile/workspace data failed. */
export class PostLoginHydrateError extends Error {
  /** Records the saved session token and detail message for post-login recovery.
   * @param token Browser session marker or legacy bearer issued by login.
   * @param message Vietnamese recovery message.
   * @param cause Underlying error from the read request.
   */
  constructor(
    public readonly token: string,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
  }
}

export type PostWriteRecoveryAction = 'generate-occurrences';

/** Raised when a write endpoint succeeded, but the subsequent read refresh or follow-up step failed. */
export class PostWriteRefreshError extends Error {
  /** Records the partial-success guidance message, underlying error and optional recovery action.
   * @param message Vietnamese partial-success message.
   * @param cause Underlying error from the refresh or follow-up request.
   * @param recoveryAction Optional follow-up operation to retry before reloading workspace state.
   */
  constructor(
    message: string,
    public readonly cause?: unknown,
    public readonly recoveryAction?: PostWriteRecoveryAction,
  ) {
    super(message);
  }
}

const LAB_DATE = '2026-11-11';

/** Returns the current time with a Vietnamese business date and offset.
 * @param timestamp Optional Unix timestamp in milliseconds; defaults to `Date.now()`.
 * @returns Computed text.
 */
export function businessNow(timestamp: number = Date.now()): string {
  const now = businessTimestamp(timestamp);
  // Period rollover and transaction validation must share the Lab screen day.
  // Authentication and event timestamps continue to use the actual clock.
  return import.meta.env.VITE_LAB_MODE === 'true'
    ? LAB_DATE + now.slice(10)
    : now;
}

/** Formats a Unix timestamp in milliseconds using the Vietnamese business timezone.
 * @param timestamp Timestamp to convert.
 * @returns Computed text.
 */
export function businessTimestamp(timestamp: number): string {
  return new Date(timestamp + 7 * 3600000).toISOString().replace('Z', '+07:00');
}

/** Returns the current calendar date in Vietnam business time (UTC+7).
 * @returns Calendar date in YYYY-MM-DD format.
 */
export function businessDate(): string {
  return businessNow().slice(0, 10);
}

/** Returns the current wall-clock time in Vietnam business time (UTC+7).
 * @returns Time in HH:MM format.
 */
export function businessTime(): string {
  return businessNow().slice(11, 16);
}

/** Pin only the isolated Lab to the fixture day. Other builds use Vietnam business time.
 * @param _demoDate Deprecated fixture fallback retained for signature compatibility.
 * @returns Current calendar date in YYYY-MM-DD format.
 */
export function screenDate(_demoDate?: string): string {
  void _demoDate;
  return import.meta.env.VITE_LAB_MODE === 'true' ? LAB_DATE : businessDate();
}
