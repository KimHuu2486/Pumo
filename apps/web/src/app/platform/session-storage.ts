/** Purpose: Persist API session tokens across Native Capacitor Preferences, Standalone PWA and Web storage. */
import { Preferences } from '@capacitor/preferences';
import { isNativeMobile } from './runtime';

export const API_SESSION_KEY = 'pumo.api.token';

/** Reads the shared cross-tab API JWT token without falling back to stale per-tab sessionStorage.
 * @returns Result of type `Promise<string>`.
 */
export async function readSharedSessionToken(): Promise<string> {
  if (isNativeMobile) {
    try {
      const { value } = await Preferences.get({ key: API_SESSION_KEY });
      if (value) {
        return value;
      }
    } catch {
      // Fall back to WebView storage when native plugin is unavailable.
    }
  }

  try {
    return localStorage.getItem(API_SESSION_KEY) ?? '';
  } catch {
    return sessionStorage.getItem(API_SESSION_KEY) ?? '';
  }
}

/** Updates only the current tab's sessionStorage mirror without mutating shared localStorage.
 * @param token Session token to store or empty string to clear.
 * @returns No value.
 */
export function syncTabSessionToken(token: string): void {
  try {
    if (token) {
      sessionStorage.setItem(API_SESSION_KEY, token);
    } else {
      sessionStorage.removeItem(API_SESSION_KEY);
    }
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
  if (isNativeMobile) {
    try {
      if (!expectedToken) {
        await Preferences.remove({ key: API_SESSION_KEY });
      } else {
        const { value } = await Preferences.get({ key: API_SESSION_KEY });
        if (value === expectedToken) {
          await Preferences.remove({ key: API_SESSION_KEY });
        }
      }
    } catch {
      // Continue syncing WebView storage fallback.
    }
  }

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

/** Reads the persisted API JWT token from native preferences or browser storage.
 * @returns Result of type `Promise<string>`.
 */
export async function readSessionToken(): Promise<string> {
  if (isNativeMobile) {
    try {
      const { value } = await Preferences.get({ key: API_SESSION_KEY });
      if (value) {
        return value;
      }
    } catch {
      // Fall back to WebView storage when native plugin is unavailable.
    }
  }

  try {
    const persisted =
      localStorage.getItem(API_SESSION_KEY) ??
      sessionStorage.getItem(API_SESSION_KEY) ??
      '';
    if (persisted && !localStorage.getItem(API_SESSION_KEY)) {
      localStorage.setItem(API_SESSION_KEY, persisted);
    }
    return persisted;
  } catch {
    return sessionStorage.getItem(API_SESSION_KEY) ?? '';
  }
}

/** Writes or clears the persisted API JWT token across native preferences and browser storage.
 * @param token Session token for the authenticated request.
 * @returns Promise that settles when the operation finishes.
 */
export async function writeSessionToken(token: string): Promise<void> {
  if (isNativeMobile) {
    try {
      if (token) {
        await Preferences.set({ key: API_SESSION_KEY, value: token });
      } else {
        await Preferences.remove({ key: API_SESSION_KEY });
      }
    } catch {
      // Continue syncing WebView storage fallback.
    }
  }

  try {
    if (token) {
      localStorage.setItem(API_SESSION_KEY, token);
      sessionStorage.setItem(API_SESSION_KEY, token);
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
