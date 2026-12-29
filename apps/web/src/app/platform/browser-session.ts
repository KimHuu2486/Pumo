/** Purpose: Keep the signed browser credential out of script-accessible storage on first-party sites. */
import { apiBaseUrl } from './runtime';

/** Checks the exact deployed site pair, keeping legacy clients on their existing transport.
 * @param origin Web origin.
 * @param api Configured API origin.
 * @returns Whether both origins support same-site cookies.
 */
export function usesBrowserSession(origin: string, api: string): boolean {
  return (
    (api === 'https://api.pumo.uk' &&
      (origin === 'https://pumo.uk' || origin === 'https://mod.pumo.uk')) ||
    (api === 'https://api-staging.pumo.uk' &&
      (origin === 'https://staging.pumo.uk' ||
        origin === 'https://mod.staging.pumo.uk'))
  );
}

/** Returns whether this client should request a host-only browser session.
 * @returns True on supported browser deployments.
 */
export function browserSessionEnabled(): boolean {
  return (
    typeof window !== 'undefined' &&
    usesBrowserSession(window.location?.origin ?? '', apiBaseUrl)
  );
}

/** Reads expiry from the non-secret session marker. Never treats the marker as a bearer.
 * @param marker Session marker returned alongside an HttpOnly cookie.
 * @returns Expiration time if valid.
 */
export function markerExpiry(marker: string): string | undefined {
  const match = /^cookie:[a-f0-9]{32}:(\d{1,11})$/.exec(marker);
  return match ? new Date(Number(match[1]) * 1000).toISOString() : undefined;
}

/** Builds authentication headers for JSON and avatar requests.
 * @param token Browser marker or legacy bearer.
 * @param operation Explicit cookie opt-in during login or migration.
 * @returns Fetch settings for the current session.
 */
export function sessionRequest(
  token: string,
  operation?: 'login' | 'migrate',
): Pick<RequestInit, 'credentials'> & { headers: Record<string, string> } {
  if (markerExpiry(token)) {
    return { credentials: 'include', headers: { 'X-Pumo-Session': token } };
  }
  const headers: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};
  if (operation && browserSessionEnabled()) {
    headers['X-Pumo-Session'] = operation;
    return { credentials: 'include', headers };
  }
  return { headers };
}
