/** Purpose: Render the Google Identity Services sign-in button using the API's configured OAuth client ID. */
import { useEffect, useRef, useState, type JSX } from 'react';
import { api } from '../../app/data/api-client';
import { useActiveTheme } from '../../hooks/useActiveTheme';

interface GoogleIdentity {
  initialize(options: {
    client_id: string;
    callback: (response: { credential: string }) => void;
  }): void;
  renderButton(
    container: HTMLElement,
    options: {
      theme: string;
      size: string;
      text: string;
      width?: number;
      shape?: string;
    },
  ): void;
}

let loading: Promise<GoogleIdentity> | undefined;

/** Loads the Google Identity Services script once and resolves the global identity API.
 * @returns Loaded GoogleIdentity client instance.
 */
function loadIdentity(): Promise<GoogleIdentity> {
  const existing = (
    window as Window & { google?: { accounts?: { id?: GoogleIdentity } } }
  ).google?.accounts?.id;
  if (existing) return Promise.resolve(existing);
  if (!loading) {
    loading = new Promise<GoogleIdentity>(
      /** Injects the GIS script element and waits for load or error. @param resolve Resolves with GoogleIdentity. @param reject Rejects when the script fails to load. @returns No value. */ (
        resolve,
        reject,
      ) => {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.onload =
          /** Resolves the loaded GIS object after script load. @returns No value. */ () => {
            const identity = (
              window as Window & {
                google?: { accounts?: { id?: GoogleIdentity } };
              }
            ).google?.accounts?.id;
            if (identity) resolve(identity);
            else reject(new Error('Không thể khởi tạo đăng nhập Google.'));
          };
        script.onerror =
          /** Rejects when loading the GIS script fails. @returns No value. */ () =>
            reject(new Error('Không tải được dịch vụ Google.'));
        document.head.append(script);
      },
    ).catch(
      /** Resets the cached loading promise on failure and rethrows. @param error Loading error. @returns Rejected promise. */ (
        error: unknown,
      ) => {
        loading = undefined;
        throw error;
      },
    );
  }
  return loading;
}

let initializedIdentity: unknown;
let initializedClientId = '';
let deliverCredential: ((credential: string) => void) | undefined;

/** Renders the official 4-color Google G badge matching the Zalo and Telegram button icons.
 * @returns Inline SVG element.
 */
export function GoogleBadgeIcon(): JSX.Element {
  return (
    <svg
      className="google-badge-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
      />
    </svg>
  );
}

/** Renders the Google Sign-In button when `Identity:GoogleClientId` is configured on the API.
 * @param props Component props containing the credential callback.
 * @param props.onCredential Callback invoked with the Google ID token credential.
 * @returns Rendered Google Sign-In container and optional error alert.
 */
export function GoogleLoginButton({
  onCredential,
}: {
  onCredential: (credential: string) => void;
}): JSX.Element {
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  const activeTheme = useActiveTheme();
  const [readyIdentity, setReadyIdentity] = useState<GoogleIdentity | null>(
    null,
  );
  const [failure, setFailure] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [initializing, setInitializing] = useState(true);
  useEffect(
    /** Keeps the latest credential callback ref in sync. @returns No value. */ () => {
      callback.current = onCredential;
    },
    [onCredential],
  );
  useEffect(
    /** Render at the measured column width and redraw only on a width or theme change. @returns Observer cleanup. */ () => {
      const node = container.current;
      if (!node || !readyIdentity) return;
      let lastWidth = 0;
      /** Render the provider button from a stable parent, even when the mount starts hidden. @returns Nothing. */
      function renderButton(): void {
        if (!node || !readyIdentity) return;
        const width = Math.min(400, node.parentElement?.clientWidth ?? 0);
        if (!width || lastWidth === width) return;
        lastWidth = width;
        node.replaceChildren();
        readyIdentity.renderButton(node, {
          theme: activeTheme === 'dark' ? 'filled_black' : 'outline',
          size: 'large',
          text: 'continue_with',
          width,
          shape: 'pill',
        });
      }
      renderButton();
      if (!node.parentElement || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(renderButton);
      observer.observe(node.parentElement);
      return /** Release the observer on teardown. @returns Nothing. */ () =>
        observer.disconnect();
    },
    [activeTheme, readyIdentity],
  );
  useEffect(
    /** Fetches the configured client ID and renders the Google Sign-In button. @returns Cleanup function cancelling pending updates. */ () => {
      let active = true;
      // Start loading the Google script in parallel with the config request so API cold starts do not delay it.
      const identityPromise = loadIdentity();
      void identityPromise.catch(
        /** Suppresses preload errors when the API disables Google Sign-In. @returns No value. */ () =>
          undefined,
      );
      void api<{ clientId: string | null }>('/api/v1/identity/google/config')
        .then(
          /** Initializes and renders the Google Sign-In button for the fetched client ID. @param config API Google configuration payload. @returns Completion promise. */ async (
            config,
          ) => {
            const { clientId } = config;
            if (!active) return;
            if (!clientId) {
              setUnavailable(true);
              setInitializing(false);
              return;
            }
            const identity = await identityPromise;
            if (!active || !container.current) return;
            deliverCredential =
              /** Forwards the credential while mounted. @param credential Google ID token. @returns No value. */ (
                credential,
              ) => {
                if (active) callback.current(credential);
              };
            if (
              initializedIdentity !== identity ||
              initializedClientId !== clientId
            ) {
              identity.initialize({
                client_id: clientId,
                callback:
                  /** Passes the GIS response to the mounted button. @param response Google credential payload. @returns No value. */ (
                    response,
                  ) => {
                    if (response.credential)
                      deliverCredential?.(response.credential);
                  },
              });
              initializedIdentity = identity;
              initializedClientId = clientId;
            }
            setReadyIdentity(identity);
            setInitializing(false);
          },
        )
        .catch(
          /** Displays a user-facing error when Google Sign-In cannot initialize. @param error Initialization error. @returns No value. */ (
            error: Error,
          ) => {
            if (active) {
              setFailure(error.message);
              setInitializing(false);
            }
          },
        );
      return /** Marks the effect inactive on unmount. @returns No value. */ () => {
        active = false;
      };
    },
    [],
  );
  return (
    <div className="google-login">
      <div
        className={`google-login-surface${readyIdentity ? ' is-ready' : ''}`}
      >
        {readyIdentity && !unavailable && !failure && (
          <div className="secondary login-google" aria-hidden="true">
            <GoogleBadgeIcon />
            <span>Tiếp tục với Google</span>
          </div>
        )}
        <div ref={container} className="google-login-mount" />
      </div>
      {initializing && (
        <button
          type="button"
          className="secondary login-google google-login-placeholder"
          disabled
          aria-busy="true"
        >
          <GoogleBadgeIcon />
          <span>Đang tải đăng nhập Google…</span>
        </button>
      )}
      {unavailable && (
        <p role="status">Quản trị viên chưa bật đăng nhập bằng Google.</p>
      )}
      {failure && <p role="alert">{failure}</p>}
    </div>
  );
}
