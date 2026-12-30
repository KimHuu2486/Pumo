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
      <div ref={container} className="google-login-mount" />
      {initializing && (
        <button
          type="button"
          className="secondary google-login-placeholder"
          disabled
          aria-busy="true"
        >
          Đang tải đăng nhập Google…
        </button>
      )}
      {unavailable && (
        <p role="status">Quản trị viên chưa bật đăng nhập bằng Google.</p>
      )}
      {failure && <p role="alert">{failure}</p>}
    </div>
  );
}
