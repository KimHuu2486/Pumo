/** Purpose: Share SePay OAuth 2.0 callback capture, storage handoff and mobile redirect detection across boot and Wallet UI. */
import { isNativeMobile, resolveApiUrl } from './runtime';

export const SEPAY_OAUTH_STORAGE_KEY = 'pumo:sepay-oauth-result';
export const SEPAY_OAUTH_CHANNEL = 'pumo-sepay-oauth';
const SEPAY_OAUTH_MAX_AGE_MS = 10 * 60 * 1000;

export interface SePayOAuthCallbackPayload {
  type?: string;
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
  ts?: number;
}

/** Parses a stored SePay OAuth callback payload if valid and unexpired.
 * @param raw Raw JSON string read from storage.
 * @returns Parsed callback payload or null when invalid/expired.
 */
export function parseSePayOAuthPayload(
  raw: string | null,
): SePayOAuthCallbackPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SePayOAuthCallbackPayload | null;
    if (!parsed || parsed.type !== 'pumo-sepay-oauth') return null;
    if (
      typeof parsed.ts === 'number' &&
      Date.now() - parsed.ts > SEPAY_OAUTH_MAX_AGE_MS
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Checks whether an unconsumed SePay OAuth callback result is waiting in localStorage.
 * @returns True when a fresh OAuth result is pending.
 */
export function hasPendingSePayOAuthResult(): boolean {
  try {
    return (
      parseSePayOAuthPayload(
        window.localStorage.getItem(SEPAY_OAUTH_STORAGE_KEY),
      ) !== null
    );
  } catch {
    return false;
  }
}

/** Reads and removes any pending SePay OAuth callback result from localStorage.
 * @returns Parsed callback payload or null when none is pending.
 */
export function consumePendingSePayOAuthResult(): SePayOAuthCallbackPayload | null {
  try {
    const raw = window.localStorage.getItem(SEPAY_OAUTH_STORAGE_KEY);
    const payload = parseSePayOAuthPayload(raw);
    if (raw !== null) {
      window.localStorage.removeItem(SEPAY_OAUTH_STORAGE_KEY);
    }
    return payload;
  } catch {
    return null;
  }
}

/** Clears any stored SePay OAuth callback result.
 * @returns No value.
 */
export function clearPendingSePayOAuthResult(): void {
  try {
    window.localStorage.removeItem(SEPAY_OAUTH_STORAGE_KEY);
  } catch {
    // ignore storage cleanup error
  }
}

/** Returns true on mobile browsers or standalone PWAs where same-tab redirect is more reliable than popups.
 * @returns True when same-tab redirect should be used.
 */
export function shouldUseSameTabSePayOAuth(): boolean {
  if (typeof window === 'undefined') return false;
  const isMobileUa = /iPhone|iPad|iPod|Android|Mobile/i.test(
    navigator.userAgent,
  );
  const isCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const isStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return isMobileUa || isCoarsePointer || isStandalone;
}

/** Computes the absolute callback URL registered with SePay OAuth 2.0.
 * @returns Absolute callback URL pointing to `sepay-callback.html` or the native mobile HTTPS bridge.
 */
export function getSePayRedirectUri(): string {
  if (isNativeMobile) {
    return resolveApiUrl('/api/v1/sepay/oauth/mobile-callback');
  }
  const baseUrl = import.meta.env.BASE_URL || '/';
  return new URL(
    'sepay-callback.html',
    new URL(baseUrl, window.location.origin),
  ).toString();
}

/** Captures SePay OAuth query parameters from a native `vn.pumo.finance://oauth/sepay` deep link.
 * @param rawUrl Deep-link URL delivered by the OS.
 * @returns True when the URL matched the SePay OAuth callback scheme.
 */
export function captureSePayOAuthCallbackFromUrl(rawUrl: string): boolean {
  if (!/^vn\.pumo\.finance:\/\/oauth\/sepay(?:\?|$)/i.test(rawUrl)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  const params = parsed.searchParams;
  const payload: SePayOAuthCallbackPayload = {
    type: 'pumo-sepay-oauth',
    code: params.get('code') ?? '',
    state: params.get('state') ?? '',
    error: params.get('error') ?? '',
    errorDescription: params.get('error_description') ?? '',
    ts: Date.now(),
  };

  if (payload.code || payload.state || payload.error) {
    try {
      window.localStorage.setItem(
        SEPAY_OAUTH_STORAGE_KEY,
        JSON.stringify(payload),
      );
    } catch {
      // ignore storage quota / private mode error
    }

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(SEPAY_OAUTH_CHANNEL);
        channel.postMessage(payload);
        channel.close();
      }
    } catch {
      // ignore BroadcastChannel error
    }
  }

  return true;
}

/** Captures SePay OAuth query parameters when the SPA shell is served directly on `/sepay-callback`.
 * @returns No value.
 */
export function captureSePayOAuthCallbackFromLocation(): void {
  if (typeof window === 'undefined') return;
  if (!/\/sepay-callback(?:\.html)?$/i.test(window.location.pathname)) {
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const payload: SePayOAuthCallbackPayload = {
    type: 'pumo-sepay-oauth',
    code: params.get('code') ?? '',
    state: params.get('state') ?? '',
    error: params.get('error') ?? '',
    errorDescription: params.get('error_description') ?? '',
    ts: Date.now(),
  };

  if (payload.code || payload.state || payload.error) {
    try {
      window.localStorage.setItem(
        SEPAY_OAUTH_STORAGE_KEY,
        JSON.stringify(payload),
      );
    } catch {
      // ignore storage quota / private mode error
    }

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(SEPAY_OAUTH_CHANNEL);
        channel.postMessage(payload);
        channel.close();
      }
    } catch {
      // ignore BroadcastChannel error
    }

    if (window.opener && !window.opener.closed) {
      try {
        window.opener.postMessage(payload, window.location.origin);
        window.close();
      } catch {
        // ignore cross-origin postMessage restriction
      }
    }
  }

  const baseUrl = import.meta.env.BASE_URL || '/';
  const targetUrl = new URL(
    '#/wallets/sources',
    new URL(baseUrl, window.location.origin),
  ).toString();
  window.history.replaceState(null, '', targetUrl);
}
