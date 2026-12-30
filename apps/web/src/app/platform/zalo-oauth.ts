/** Purpose: Manage Zalo OAuth v4 (+ PKCE) callback capture, popup/same-tab handoff and pending state storage. */

export const ZALO_OAUTH_STORAGE_KEY = 'pumo:zalo-oauth-result';
export const ZALO_OAUTH_PENDING_KEY = 'pumo:zalo-oauth-pending';
export const ZALO_OAUTH_CHANNEL = 'pumo-zalo-oauth';
const ZALO_OAUTH_MAX_AGE_MS = 10 * 60 * 1000;
const ZALO_PKCE_PREFIX = 'pumo.zalo.pkce.';
const memoryVerifiers = new Map<string, string>();

/** Remembers a one-time PKCE verifier in memory (and tab-scoped sessionStorage for same-tab redirects).
 * @param state Signed OAuth state returned by the API.
 * @param verifier One-time PKCE verifier bound to the state.
 * @param persistForRedirect Whether to persist across a same-tab navigation reload.
 * @returns No value.
 */
function rememberZaloVerifier(
  state: string,
  verifier: string,
  persistForRedirect: boolean,
): void {
  memoryVerifiers.set(state, verifier);
  if (!persistForRedirect) return;
  try {
    window.sessionStorage.setItem(`${ZALO_PKCE_PREFIX}${state}`, verifier);
  } catch {
    // Storage may be unavailable; completion then fails closed on the server.
  }
}

/** Reads and removes a remembered one-time PKCE verifier for a given OAuth state.
 * @param state Signed OAuth state echoed back by Zalo.
 * @returns Stored verifier, or empty string when absent.
 */
function takeZaloVerifier(state: string): string {
  const fromMemory = memoryVerifiers.get(state);
  memoryVerifiers.delete(state);
  let fromStorage = '';
  try {
    const key = `${ZALO_PKCE_PREFIX}${state}`;
    fromStorage = window.sessionStorage.getItem(key) ?? '';
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage cleanup error.
  }
  return fromMemory ?? fromStorage;
}

export type ZaloOAuthMode = 'login' | 'link';

export interface ZaloOAuthCallbackPayload {
  type?: string;
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
  ts?: number;
}

export interface PendingZaloOAuthSession {
  mode: ZaloOAuthMode;
  state: string;
  redirectUri: string;
  ts: number;
}

export interface ZaloOAuthCompletion {
  code: string;
  state: string;
  redirectUri: string;
  codeVerifier: string;
}

/** Parses a stored Zalo OAuth callback payload when valid and unexpired.
 * @param raw Raw JSON string from localStorage.
 * @returns Parsed callback payload or null.
 */
export function parseZaloOAuthPayload(
  raw: string | null,
): ZaloOAuthCallbackPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ZaloOAuthCallbackPayload | null;
    if (!parsed || parsed.type !== 'pumo-zalo-oauth') return null;
    if (
      typeof parsed.ts === 'number' &&
      Date.now() - parsed.ts > ZALO_OAUTH_MAX_AGE_MS
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Stores pending PKCE parameters in sessionStorage before redirecting to Zalo.
 * @param session Pending handshake metadata for same-tab callback resumption.
 * @returns No value.
 */
export function savePendingZaloOAuth(session: PendingZaloOAuthSession): void {
  try {
    window.sessionStorage.setItem(
      ZALO_OAUTH_PENDING_KEY,
      JSON.stringify(session),
    );
  } catch {
    // Ignore storage quota or private-mode restriction.
  }
}

/** Reads pending PKCE parameters for the requested mode without clearing unrelated flows.
 * @param mode Expected OAuth flow mode (`login` or `link`).
 * @returns Pending session if present and unexpired, else null.
 */
export function readPendingZaloOAuth(
  mode: ZaloOAuthMode,
): PendingZaloOAuthSession | null {
  try {
    const raw = window.sessionStorage.getItem(ZALO_OAUTH_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingZaloOAuthSession | null;
    if (
      !parsed ||
      parsed.mode !== mode ||
      typeof parsed.ts !== 'number' ||
      Date.now() - parsed.ts > ZALO_OAUTH_MAX_AGE_MS
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Clears pending Zalo PKCE state from sessionStorage.
 * @returns No value.
 */
export function clearPendingZaloOAuth(): void {
  try {
    window.sessionStorage.removeItem(ZALO_OAUTH_PENDING_KEY);
  } catch {
    // Ignore cleanup error.
  }
}

/** Reads and removes any pending Zalo OAuth callback result from localStorage.
 * @returns Parsed callback payload or null.
 */
export function consumePendingZaloOAuthResult(): ZaloOAuthCallbackPayload | null {
  try {
    const raw = window.localStorage.getItem(ZALO_OAUTH_STORAGE_KEY);
    const payload = parseZaloOAuthPayload(raw);
    if (raw !== null) {
      window.localStorage.removeItem(ZALO_OAUTH_STORAGE_KEY);
    }
    return payload;
  } catch {
    return null;
  }
}

/** Checks for and consumes a completed same-tab Zalo OAuth callback matching the requested mode.
 * @param mode Expected OAuth flow mode (`login` or `link`).
 * @returns Completion parameters, an error string, or null when no callback is waiting.
 */
export function consumeSameTabZaloCompletion(
  mode: ZaloOAuthMode,
): { completion?: ZaloOAuthCompletion; error?: string } | null {
  const pending = readPendingZaloOAuth(mode);
  if (!pending) return null;
  const payload = consumePendingZaloOAuthResult();
  if (!payload) return null;
  clearPendingZaloOAuth();
  const codeVerifier = takeZaloVerifier(pending.state);
  if (payload.error) {
    return {
      error:
        payload.errorDescription ||
        'Bạn đã hủy hoặc Zalo từ chối yêu cầu đăng nhập.',
    };
  }
  if (!payload.code || payload.state !== pending.state || !codeVerifier) {
    return {
      error: 'Phiên xác thực Zalo không hợp lệ. Vui lòng thử lại.',
    };
  }
  return {
    completion: {
      code: payload.code,
      state: payload.state,
      redirectUri: pending.redirectUri,
      codeVerifier,
    },
  };
}

/** Returns true on mobile browsers or standalone PWAs where same-tab redirect is more reliable than popups.
 * @returns True when same-tab redirect should be used.
 */
export function shouldUseSameTabZaloOAuth(): boolean {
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

/** Computes the absolute callback URL registered with Zalo Login OAuth v4.
 * @returns Absolute callback URL pointing to `zalo-callback.html`.
 */
export function getZaloRedirectUri(): string {
  const baseUrl = import.meta.env.BASE_URL || '/';
  return new URL(
    'zalo-callback.html',
    new URL(baseUrl, window.location.origin),
  ).toString();
}

/** Captures Zalo OAuth query parameters when the SPA shell is served directly on `/zalo-callback`.
 * @returns No value.
 */
export function captureZaloOAuthCallbackFromLocation(): void {
  if (typeof window === 'undefined') return;
  if (!/\/zalo-callback(?:\.html)?$/i.test(window.location.pathname)) {
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const payload: ZaloOAuthCallbackPayload = {
    type: 'pumo-zalo-oauth',
    code: params.get('code') ?? '',
    state: params.get('state') ?? '',
    error: params.get('error') ?? '',
    errorDescription: params.get('error_description') ?? '',
    ts: Date.now(),
  };

  if (payload.code || payload.state || payload.error) {
    try {
      window.localStorage.setItem(
        ZALO_OAUTH_STORAGE_KEY,
        JSON.stringify(payload),
      );
    } catch {
      // Ignore storage error.
    }
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(ZALO_OAUTH_CHANNEL);
        channel.postMessage(payload);
        channel.close();
      }
    } catch {
      // Ignore BroadcastChannel error.
    }
    if (window.opener && !window.opener.closed) {
      try {
        window.opener.postMessage(payload, window.location.origin);
        window.close();
      } catch {
        // Ignore cross-origin postMessage restriction.
      }
    }
  }

  const fallbackRoute = readPendingZaloOAuth('link') ? '#/account' : '#/login';
  const baseUrl = import.meta.env.BASE_URL || '/';
  const targetUrl = new URL(
    fallbackRoute,
    new URL(baseUrl, window.location.origin),
  ).toString();
  window.history.replaceState(null, '', targetUrl);
}

/** Launches a Zalo OAuth v4 popup window and resolves with the callback code/state/verifier, or navigates same-tab on mobile.
 * @param params Authorization metadata returned by `/api/v1/identity/zalo/start`.
 * @returns Completion parameters for popup mode, or null when a same-tab redirect has started.
 */
export function launchZaloOAuthHandshake(params: {
  mode: ZaloOAuthMode;
  authorizeUrl: string;
  state: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<ZaloOAuthCompletion | null> {
  const useSameTab = shouldUseSameTabZaloOAuth();
  savePendingZaloOAuth({
    mode: params.mode,
    state: params.state,
    redirectUri: params.redirectUri,
    ts: Date.now(),
  });

  if (useSameTab) {
    rememberZaloVerifier(params.state, params.codeVerifier, true);
    window.location.assign(params.authorizeUrl);
    return Promise.resolve(null);
  }

  const popup = window.open(
    params.authorizeUrl,
    'pumo-zalo-oauth',
    'popup=yes,width=520,height=680',
  );
  if (!popup) {
    rememberZaloVerifier(params.state, params.codeVerifier, true);
    window.location.assign(params.authorizeUrl);
    return Promise.resolve(null);
  }
  rememberZaloVerifier(params.state, params.codeVerifier, false);

  return new Promise<ZaloOAuthCompletion>(
    /** Waits for the callback popup via postMessage, BroadcastChannel or localStorage polling. @param resolve Resolves with OAuth completion data. @param reject Rejects on error or cancellation. @returns No value. */ (
      resolve,
      reject,
    ) => {
      let settled = false;
      const channel =
        typeof BroadcastChannel !== 'undefined'
          ? new BroadcastChannel(ZALO_OAUTH_CHANNEL)
          : null;

      /** Cleans up listeners, timer and BroadcastChannel when the handshake settles. @returns No value. */
      const cleanup = (): void => {
        window.removeEventListener('message', onMessage);
        window.removeEventListener('storage', onStorage);
        window.clearInterval(pollTimer);
        if (channel) {
          channel.onmessage = null;
          channel.close();
        }
      };

      /** Settles the promise once and clears pending storage. @param result Completion payload or failure error. @returns No value. */
      const finish = (result: ZaloOAuthCompletion | Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        clearPendingZaloOAuth();
        takeZaloVerifier(params.state);
        if (result instanceof Error) reject(result);
        else resolve(result);
      };

      /** Validates an incoming callback payload against the expected state. @param payload Raw callback payload. @returns No value. */
      const handlePayload = (
        payload: ZaloOAuthCallbackPayload | null,
      ): void => {
        if (!payload || payload.type !== 'pumo-zalo-oauth' || settled) return;
        try {
          channel?.postMessage({ type: 'pumo-zalo-oauth-ack' });
        } catch {
          // Ignore ack errors.
        }
        try {
          window.localStorage.removeItem(ZALO_OAUTH_STORAGE_KEY);
        } catch {
          // Ignore cleanup errors.
        }
        if (payload.error) {
          finish(
            new Error(
              payload.errorDescription ||
                'Bạn đã hủy hoặc Zalo từ chối yêu cầu đăng nhập.',
            ),
          );
          return;
        }
        if (!payload.code || payload.state !== params.state) {
          finish(
            new Error('Phiên xác thực Zalo không hợp lệ. Vui lòng thử lại.'),
          );
          return;
        }
        finish({
          code: payload.code,
          state: payload.state,
          redirectUri: params.redirectUri,
          codeVerifier: takeZaloVerifier(params.state) || params.codeVerifier,
        });
      };

      /** Handles same-origin postMessage callbacks from `zalo-callback.html`. @param event Message event. @returns No value. */
      const onMessage = (event: MessageEvent): void => {
        if (event.origin !== window.location.origin) return;
        handlePayload(event.data as ZaloOAuthCallbackPayload | null);
      };

      /** Handles cross-tab localStorage writes when COOP isolates window.opener. @param event Storage event. @returns No value. */
      const onStorage = (event: StorageEvent): void => {
        if (event.key !== ZALO_OAUTH_STORAGE_KEY) return;
        handlePayload(parseZaloOAuthPayload(event.newValue));
      };

      if (channel) {
        channel.onmessage =
          /** Receives callback payloads via BroadcastChannel. @param event Broadcast event. @returns No value. */ (
            event: MessageEvent,
          ) => {
            handlePayload(event.data as ZaloOAuthCallbackPayload | null);
          };
      }

      window.addEventListener('message', onMessage);
      window.addEventListener('storage', onStorage);

      const pollTimer = window.setInterval(
        /** Checks localStorage fallback and detects popup closure by the user. @returns No value. */ () => {
          const stored = consumePendingZaloOAuthResult();
          if (stored) {
            handlePayload(stored);
            return;
          }
          if (popup.closed) {
            finish(new Error('Đã đóng cửa sổ đăng nhập Zalo.'));
          }
        },
        300,
      );
    },
  );
}
