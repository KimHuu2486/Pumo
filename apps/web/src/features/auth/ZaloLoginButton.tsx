/** Purpose: Render the Zalo Login OAuth v4 (+ PKCE) button when enabled by API configuration or Sandbox mode. */
import { useEffect, useRef, useState, type JSX } from 'react';
import {
  fetchZaloConfig,
  startZaloOAuth,
} from '../../app/adapters/http/identity-api';
import {
  consumeSameTabZaloCompletion,
  getZaloRedirectUri,
  launchZaloOAuthHandshake,
  type ZaloOAuthCompletion,
} from '../../app/platform/zalo-oauth';

/** Renders a clean Zalo icon badge inside the sign-in button.
 * @returns Inline SVG element.
 */
function ZaloBadgeIcon(): JSX.Element {
  return (
    <svg
      className="zalo-badge-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <rect width="24" height="24" rx="6" fill="#0068FF" />
      <text
        x="12"
        y="15.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="8.5"
        fontWeight="800"
        fontFamily="Arial, sans-serif"
      >
        Zalo
      </text>
    </svg>
  );
}

/** Renders the Zalo Login button when `Identity:Zalo:AppId` and `AppSecret` are configured, or hides cleanly when disabled.
 * @param props Component props containing completion callback, disabled state and optional Sandbox override.
 * @returns Rendered button or null when Zalo Login is disabled.
 */
export function ZaloLoginButton({
  onComplete,
  onError,
  disabled = false,
  sandboxMode = false,
}: {
  onComplete: (completion: ZaloOAuthCompletion) => Promise<void>;
  onError?: (message: string) => void;
  disabled?: boolean;
  sandboxMode?: boolean;
}): JSX.Element | null {
  const [enabled, setEnabled] = useState(sandboxMode);
  const [starting, setStarting] = useState(false);
  const onCompleteRef = useRef(onComplete);
  const onErrorRef = useRef(onError);

  useEffect(
    /** Keeps latest callbacks without re-running config or callback-resumption effects. @returns No value. */ () => {
      onCompleteRef.current = onComplete;
      onErrorRef.current = onError;
    },
    [onComplete, onError],
  );

  useEffect(
    /** Checks whether Zalo Login is enabled on the API and resumes any pending mobile same-tab callback. @returns Cleanup flag cancelling stale updates. */ () => {
      if (sandboxMode) {
        return;
      }
      let cancelled = false;
      const pendingCallback = consumeSameTabZaloCompletion('login');
      if (pendingCallback?.error) {
        onErrorRef.current?.(pendingCallback.error);
      } else if (pendingCallback?.completion) {
        void onCompleteRef.current(pendingCallback.completion);
      }

      fetchZaloConfig()
        .then(
          /** Enables the button only when server configuration reports active Zalo OAuth. @param config Server Zalo config. @returns No value. */ (
            config,
          ) => {
            if (!cancelled) {
              setEnabled(Boolean(config.enabled));
            }
          },
        )
        .catch(
          /** Keeps the button hidden silently when the config endpoint is unreachable. @returns No value. */ () => {
            if (!cancelled) {
              setEnabled(false);
            }
          },
        );
      return /** Cancels pending config updates on unmount. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [sandboxMode],
  );

  /** Starts the Zalo OAuth v4 (+ PKCE) handshake in a popup or same-tab mobile redirect.
   * @returns Promise settling when the popup completes or navigation starts.
   */
  async function handleClick(): Promise<void> {
    if (disabled || starting) return;
    if (sandboxMode) {
      setStarting(true);
      try {
        await onCompleteRef.current({
          code: 'sandbox-zalo-code',
          state: 'sandbox-zalo-state',
          redirectUri: getZaloRedirectUri(),
          codeVerifier: 'sandbox-zalo-verifier',
        });
      } catch (failure) {
        onErrorRef.current?.(
          failure instanceof Error
            ? failure.message
            : 'Chưa thể đăng nhập bằng Zalo.',
        );
      } finally {
        setStarting(false);
      }
      return;
    }

    setStarting(true);
    try {
      const redirectUri = getZaloRedirectUri();
      const started = await startZaloOAuth(redirectUri, 'login');
      const completion = await launchZaloOAuthHandshake({
        mode: 'login',
        authorizeUrl: started.authorizeUrl,
        state: started.state,
        codeVerifier: started.codeVerifier,
        redirectUri,
      });
      if (completion) {
        await onCompleteRef.current(completion);
      }
    } catch (failure) {
      onErrorRef.current?.(
        failure instanceof Error
          ? failure.message
          : 'Chưa thể đăng nhập bằng Zalo.',
      );
    } finally {
      setStarting(false);
    }
  }

  if (!enabled) {
    return null;
  }

  return (
    <button
      type="button"
      className="secondary login-zalo"
      disabled={disabled || starting}
      onClick={
        /** Triggers Zalo OAuth v4 sign-in handshake. @returns No value. */ () => {
          void handleClick();
        }
      }
    >
      <ZaloBadgeIcon />
      <span>{starting ? 'Đang mở Zalo…' : 'Tiếp tục với Zalo'}</span>
    </button>
  );
}
