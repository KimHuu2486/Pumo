/** Purpose: Manage SePay OAuth 2.0 deduplicated code exchange, popup closure detection, timeout cleanup and callback handoff. */
import { useCallback, useEffect, useRef } from 'react';
import {
  completeSePayOAuth,
  startSePayOAuth,
  type ApiSePayStatusDto,
} from '../../../app/adapters/http/ledger-api';
import { isNativeMobile } from '../../../app/platform/runtime';
import {
  clearPendingSePayOAuthResult,
  consumePendingSePayOAuthResult,
  getSePayRedirectUri,
  parseSePayOAuthPayload,
  SEPAY_OAUTH_CHANNEL,
  SEPAY_OAUTH_STORAGE_KEY,
  shouldUseSameTabSePayOAuth,
  type SePayOAuthCallbackPayload,
} from '../../../app/platform/sepay-oauth';
import { failureMessage } from '../wallet-helpers';

export const SEPAY_POPUP_CLOSED_GRACE_MS = 1200;
export const SEPAY_OAUTH_TIMEOUT_MS = 5 * 60 * 1000;
const SEPAY_SUCCESS_DEDUP_MS = 3000;

const inFlightSePayCompletes = new Map<string, Promise<ApiSePayStatusDto>>();

/** Returns the active in-flight SePay completion promise if one is running.
 * @returns Active completion promise or null.
 */
export function getActiveSePayOAuthCompletion(): Promise<ApiSePayStatusDto> | null {
  for (const promise of inFlightSePayCompletes.values()) {
    return promise;
  }
  return null;
}

/** Completes one SePay OAuth code exchange keyed by `${code}:${state}`, clearing immediately on rejection so retries run fresh.
 * @param token Active bearer JWT token.
 * @param code Authorization code returned by SePay.
 * @param state Signed OAuth state token.
 * @param redirectUri Registered OAuth redirect URI.
 * @returns Promise resolving to the updated SePay connection status.
 */
export function completeSePayOAuthOnce(
  token: string,
  code: string,
  state: string,
  redirectUri: string,
): Promise<ApiSePayStatusDto> {
  const key = `${code}:${state}`;
  const existing = inFlightSePayCompletes.get(key);
  if (existing) {
    return existing;
  }

  const request = completeSePayOAuth(token, { code, state, redirectUri });
  inFlightSePayCompletes.set(key, request);

  void request.then(
    /** Retains the resolved slot briefly for React StrictMode double-effect deduplication. @returns No value. */ () => {
      globalThis.setTimeout(
        /** Removes the settled success entry after the StrictMode window. @returns No value. */ () => {
          if (inFlightSePayCompletes.get(key) === request) {
            inFlightSePayCompletes.delete(key);
          }
        },
        SEPAY_SUCCESS_DEDUP_MS,
      );
    },
    /** Clears rejected entries immediately so the user can retry without hitting a cached rejection. @returns No value. */ () => {
      if (inFlightSePayCompletes.get(key) === request) {
        inFlightSePayCompletes.delete(key);
      }
    },
  );

  return request;
}

export interface WaitForSePayCallbackOptions {
  token: string;
  redirectUri: string;
  popup: Window | null;
  onStatusResolved: (status: ApiSePayStatusDto) => Promise<void> | void;
  onRegisterCleanup: (cleanup: (() => void) | null) => void;
  closedGraceMs?: number;
  timeoutMs?: number;
}

/** Waits for a SePay OAuth callback across postMessage, BroadcastChannel, localStorage and focus with popup-close and timeout protection.
 * @param options Popup handle, callback hooks and optional timing overrides.
 * @returns Promise resolving after OAuth exchange finishes or rejecting on user abort/timeout/error.
 */
export function waitForSePayOAuthCallback({
  token,
  redirectUri,
  popup,
  onStatusResolved,
  onRegisterCleanup,
  closedGraceMs = SEPAY_POPUP_CLOSED_GRACE_MS,
  timeoutMs = SEPAY_OAUTH_TIMEOUT_MS,
}: WaitForSePayCallbackOptions): Promise<void> {
  return new Promise<void>(
    /** Coordinates multi-channel callback handoff and lifecycle timers. @param resolve Success resolver. @param reject Failure rejector. @returns No value. */ (
      resolve,
      reject,
    ) => {
      let settled = false;
      let processing = false;
      let popupClosedAt: number | null = null;
      const channel =
        typeof BroadcastChannel !== 'undefined'
          ? new BroadcastChannel(SEPAY_OAUTH_CHANNEL)
          : null;

      /** Releases all DOM, BroadcastChannel and timer resources. @returns No value. */
      const cleanup = (): void => {
        window.clearInterval(pollTimer);
        window.clearTimeout(timeoutTimer);
        window.removeEventListener('message', onWindowMessage);
        window.removeEventListener('storage', onStorage);
        window.removeEventListener('focus', checkStoredResult);
        document.removeEventListener('visibilitychange', checkStoredResult);
        if (channel) {
          channel.onmessage = null;
          channel.close();
        }
        onRegisterCleanup(null);
      };

      /** Settles the wait promise exactly once. @param err Optional error. @returns No value. */
      const finish = (err?: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve();
      };

      /** Safely closes the popup window if still open. @returns No value. */
      const closePopupSafely = (): void => {
        try {
          if (popup && !popup.closed) popup.close();
        } catch {
          // ignore cross-window close restriction
        }
      };

      /** Consumes one valid SePay callback payload and completes token exchange. @param payload Callback payload. @returns No value. */
      const handlePayload = (
        payload: SePayOAuthCallbackPayload | null,
      ): void => {
        if (
          settled ||
          processing ||
          !payload ||
          payload.type !== 'pumo-sepay-oauth'
        ) {
          return;
        }
        processing = true;
        clearPendingSePayOAuthResult();
        try {
          channel?.postMessage({
            type: 'pumo-sepay-oauth-ack',
            ts: Date.now(),
          });
        } catch {
          // ignore BroadcastChannel ack error
        }
        closePopupSafely();
        if (payload.error) {
          finish(
            new Error(
              payload.errorDescription ||
                `SePay từ chối cấp quyền (${payload.error}).`,
            ),
          );
          return;
        }
        if (!payload.code || !payload.state) {
          finish(new Error('Không nhận được mã xác thực OAuth từ SePay.'));
          return;
        }
        void completeSePayOAuthOnce(
          token,
          payload.code,
          payload.state,
          redirectUri,
        )
          .then(
            /** Forwards resolved SePay status to caller and finishes flow. @param status Updated SePay status. @returns Promise settling after caller callback. */ async (
              status,
            ) => {
              await onStatusResolved(status);
              finish();
            },
          )
          .catch(
            /** Rejects the OAuth flow when code exchange fails. @param failure API failure. @returns No value. */ (
              failure: unknown,
            ) => {
              finish(
                failure instanceof Error
                  ? failure
                  : new Error(failureMessage(failure)),
              );
            },
          );
      };

      /** Handles `postMessage` callbacks from `sepay-callback.html`. @param event Window message event. @returns No value. */
      const onWindowMessage = (event: MessageEvent): void => {
        if (event.origin !== window.location.origin) return;
        handlePayload(event.data as SePayOAuthCallbackPayload | null);
      };

      /** Handles cross-tab `localStorage` callback writes under COOP isolation. @param event Storage event. @returns No value. */
      const onStorage = (event: StorageEvent): void => {
        if (event.key !== SEPAY_OAUTH_STORAGE_KEY) return;
        handlePayload(parseSePayOAuthPayload(event.newValue));
      };

      /** Checks `localStorage` for any callback payload written by `sepay-callback.js`. @returns No value. */
      const checkStoredResult = (): void => {
        const stored = consumePendingSePayOAuthResult();
        if (stored) handlePayload(stored);
      };

      /** Polls storage handoff and detects manual popup dismissal after a grace period. @returns No value. */
      const pollPopupAndStorage = (): void => {
        checkStoredResult();
        if (settled || processing || !popup) return;
        let isClosed: boolean;
        try {
          isClosed = Boolean(popup.closed);
        } catch {
          isClosed = false;
        }
        if (!isClosed) {
          popupClosedAt = null;
          return;
        }
        if (popupClosedAt === null) {
          popupClosedAt = Date.now();
          return;
        }
        if (Date.now() - popupClosedAt >= closedGraceMs) {
          checkStoredResult();
          if (!settled && !processing) {
            finish(
              new Error(
                'Cửa sổ xác thực SePay đã được đóng trước khi hoàn tất kết nối.',
              ),
            );
          }
        }
      };

      if (channel) {
        channel.onmessage =
          /** Receives callback payloads via BroadcastChannel. @param event Broadcast message event. @returns No value. */ (
            event: MessageEvent,
          ): void => {
            handlePayload(event.data as SePayOAuthCallbackPayload | null);
          };
      }

      onRegisterCleanup(
        /** Aborts the active SePay OAuth wait when cancelled by user or unmount. @returns No value. */ () => {
          closePopupSafely();
          finish();
        },
      );

      window.addEventListener('message', onWindowMessage);
      window.addEventListener('storage', onStorage);
      window.addEventListener('focus', checkStoredResult);
      document.addEventListener('visibilitychange', checkStoredResult);
      const pollTimer = window.setInterval(pollPopupAndStorage, 200);
      const timeoutTimer = window.setTimeout(
        /** Aborts the OAuth wait when no callback arrives within the timeout window. @returns No value. */ () => {
          if (settled || processing) return;
          closePopupSafely();
          finish(
            new Error(
              'Hết thời gian chờ xác nhận từ SePay. Vui lòng thử kết nối lại.',
            ),
          );
        },
        timeoutMs,
      );
      checkStoredResult();
    },
  );
}

/** Provides managed SePay OAuth popup launching and cancellation with automatic unmount cleanup.
 * @param token Active user bearer JWT.
 * @returns Launch and cancel controls for SePay OAuth.
 */
export function useSePayOAuth(token: string) {
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(
    /** Cleans up any active OAuth popup listener and timers when unmounting. @returns Cleanup callback. */ () => {
      return /** Releases active OAuth resources. @returns No value. */ () => {
        cleanupRef.current?.();
        cleanupRef.current = null;
      };
    },
    [],
  );

  const cancelOAuth = useCallback(
    /** Cancels an active SePay OAuth popup wait. @returns No value. */ () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    },
    [],
  );

  const launchSePayOAuth = useCallback(
    /** Starts the SePay OAuth 2.0 flow via same-tab redirect on mobile/PWA or guarded popup on desktop.
     * @param onStatusResolved Callback invoked once OAuth token exchange completes.
     * @returns Promise settling when authorization completes or aborts.
     */
    async (
      onStatusResolved: (status: ApiSePayStatusDto) => Promise<void> | void,
    ): Promise<void> => {
      clearPendingSePayOAuthResult();
      const redirectUri = getSePayRedirectUri();
      const useSameTab = shouldUseSameTabSePayOAuth();
      let popup: Window | null = null;

      if (!useSameTab) {
        const width = 560;
        const height = 720;
        const left = Math.max(
          0,
          Math.round(window.screenX + (window.outerWidth - width) / 2),
        );
        const top = Math.max(
          0,
          Math.round(window.screenY + (window.outerHeight - height) / 2),
        );
        popup = window.open(
          'about:blank',
          'pumo-sepay-oauth',
          `popup=yes,width=${width},height=${height},left=${left},top=${top},noopener=no`,
        );
      }

      try {
        const started = await startSePayOAuth(token, redirectUri);

        if (isNativeMobile) {
          window.open(started.authorizeUrl, '_blank', 'noopener,noreferrer');
        } else if (!popup) {
          window.location.assign(started.authorizeUrl);
          return;
        } else {
          popup.location.href = started.authorizeUrl;
        }

        await waitForSePayOAuthCallback({
          token,
          redirectUri,
          popup,
          onStatusResolved,
          onRegisterCleanup:
            /** Stores or clears active cleanup handler. @param fn Cleanup callback or null. @returns No value. */ (
              fn,
            ) => {
              cleanupRef.current = fn;
            },
        });
      } catch (failure) {
        try {
          if (popup && !popup.closed) popup.close();
        } catch {
          // ignore cross-window close restriction
        }
        throw failure;
      }
    },
    [token],
  );

  return { launchSePayOAuth, cancelOAuth };
}
