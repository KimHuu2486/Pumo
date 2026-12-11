/** Purpose: Render the Google Identity Services sign-in button using the API's configured OAuth client ID. */
import { useEffect, useRef, useState, type JSX } from 'react';
import { api } from '../../app/data/api-client';
import { isNativeMobile } from '../../app/platform/runtime';
import { useActiveTheme } from '../../hooks/useActiveTheme';

interface GoogleIdentity {
  initialize(options: {
    client_id: string;
    callback: (response: { credential: string }) => void;
  }): void;
  renderButton(
    container: HTMLElement,
    options: { theme: string; size: string; text: string; width?: number },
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
  const activeThemeRef = useRef(activeTheme);
  const readyIdentityRef = useRef<GoogleIdentity | null>(null);
  const [failure, setFailure] = useState('');
  const [unavailable, setUnavailable] = useState(isNativeMobile);
  const [initializing, setInitializing] = useState(!isNativeMobile);
  useEffect(
    /** Keeps the latest credential callback ref in sync. @returns No value. */ () => {
      callback.current = onCredential;
    },
    [onCredential],
  );
  useEffect(
    /** Keeps the latest active theme ref in sync and re-renders an initialized GIS button when theme changes. @returns No value. */ () => {
      activeThemeRef.current = activeTheme;
      const identity = readyIdentityRef.current;
      const node = container.current;
      if (!identity || !node) return;
      node.innerHTML = '';
      const buttonWidth = Math.min(400, node.clientWidth);
      identity.renderButton(node, {
        theme: activeTheme === 'dark' ? 'filled_black' : 'outline',
        size: 'large',
        text: 'continue_with',
        ...(buttonWidth > 0 ? { width: buttonWidth } : {}),
      });
    },
    [activeTheme],
  );
  useEffect(
    /** Fetches the configured client ID and renders the Google Sign-In button. @returns Cleanup function cancelling pending updates. */ () => {
      if (isNativeMobile) {
        return;
      }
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
            const buttonWidth = Math.min(400, container.current.clientWidth);
            readyIdentityRef.current = identity;
            identity.renderButton(container.current, {
              theme:
                activeThemeRef.current === 'dark' ? 'filled_black' : 'outline',
              size: 'large',
              text: 'continue_with',
              ...(buttonWidth > 0 ? { width: buttonWidth } : {}),
            });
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
        readyIdentityRef.current = null;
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
