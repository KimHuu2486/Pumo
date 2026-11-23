/** Purpose: Read and write Pumo data over HTTP across Web, Mobile Web PWA and Native Capacitor shells. */
import { resolveApiUrl } from '../platform/runtime';

export const apiMode = import.meta.env.VITE_PUMO_API_MODE === 'true';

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
  const response = await fetch(resolveApiUrl(path), {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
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
        ? 'Phiên đăng nhập không hợp lệ.'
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
   * @param token Valid JWT access token issued by login.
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

/** Returns the current time with a Vietnamese business date and offset.
 * @returns Computed text.
 */
export function businessNow(): string {
  return businessTimestamp(Date.now());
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

/** Returns the current Vietnam (UTC+7) business date shared across Sandbox and API mode.
 * @param _demoDate Deprecated fixture fallback retained for signature compatibility.
 * @returns Current calendar date in YYYY-MM-DD format.
 */
export function screenDate(_demoDate?: string): string {
  void _demoDate;
  return businessDate();
}
