/** Purpose: Persist session markers or legacy bearer tokens across Standalone PWA and Web browser storage. */

export const API_SESSION_KEY = 'pumo.api.token';

/** Reads the shared cross-tab session marker or legacy bearer without falling back to stale per-tab sessionStorage.
 * @returns Result of type `Promise<string>`.
 */
export async function readSharedSessionToken(): Promise<string> {
  try {
    return localStorage.getItem(API_SESSION_KEY) ?? '';
  } catch {
    return sessionStorage.getItem(API_SESSION_KEY) ?? '';
  }
}

/** Clears any stale per-tab sessionStorage copy so shared localStorage stays authoritative.
 * @param token Ignored; retained for caller compatibility.
 * @returns No value.
 */
export function syncTabSessionToken(token: string): void {
  void token;
  try {
    sessionStorage.removeItem(API_SESSION_KEY);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

/** Clears the persisted session token only when the stored value matches the rejected token (or when no expected token is given).
 * @param expectedToken Optional rejected token that must match before removing shared storage.
 * @returns Promise that settles when cleanup completes.
 */
export async function clearSessionTokenIfMatches(
  expectedToken?: string,
): Promise<void> {
  try {
    const storedLocal = localStorage.getItem(API_SESSION_KEY);
    if (!expectedToken || storedLocal === expectedToken) {
      localStorage.removeItem(API_SESSION_KEY);
    }
  } catch {
    // Ignore localStorage access errors.
  }

  try {
    const storedSession = sessionStorage.getItem(API_SESSION_KEY);
    if (!expectedToken || storedSession === expectedToken) {
      sessionStorage.removeItem(API_SESSION_KEY);
    }
  } catch {
    // Ignore sessionStorage access errors.
  }
}

/** Reads the persisted session marker or legacy bearer from browser storage.
 * @returns Result of type `Promise<string>`.
 */
export async function readSessionToken(): Promise<string> {
  try {
    return (
      localStorage.getItem(API_SESSION_KEY) ??
      sessionStorage.getItem(API_SESSION_KEY) ??
      ''
    );
  } catch {
    return sessionStorage.getItem(API_SESSION_KEY) ?? '';
  }
}

/** Writes or clears the persisted session marker or legacy bearer in browser storage.
 * @param token Session token for the authenticated request.
 * @returns Promise that settles when the operation finishes.
 */
export async function writeSessionToken(token: string): Promise<void> {
  try {
    if (token) {
      localStorage.setItem(API_SESSION_KEY, token);
      sessionStorage.removeItem(API_SESSION_KEY);
    } else {
      localStorage.removeItem(API_SESSION_KEY);
      sessionStorage.removeItem(API_SESSION_KEY);
    }
  } catch {
    if (token) {
      sessionStorage.setItem(API_SESSION_KEY, token);
    } else {
      sessionStorage.removeItem(API_SESSION_KEY);
    }
  }
}
