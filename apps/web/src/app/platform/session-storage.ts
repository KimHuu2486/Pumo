/** Purpose: Persist API session tokens across Native Capacitor Preferences, Standalone PWA and Web storage. */
import { Preferences } from '@capacitor/preferences';
import { isNativeMobile } from './runtime';

const API_SESSION_KEY = 'pumo.api.token';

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
