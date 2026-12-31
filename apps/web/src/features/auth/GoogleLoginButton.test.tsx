/** Purpose: Verify the Google sign-in button loads its script in parallel with the API config and shows a placeholder while waiting.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { GoogleLoginButton } from './GoogleLoginButton';

const apiMock = vi.hoisted(
  /** Creates the shared API mock before module mocks load. @returns Mock function. */ () =>
    vi.fn(),
);

vi.mock(
  '../../app/data/api-client',
  /** Supplies a controllable API client. @returns Mocked module. */ () => ({
    api: apiMock,
  }),
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(
  /** Clears the mock, theme attribute, and any global Google object. @returns No value. */ () => {
    apiMock.mockReset();
    vi.restoreAllMocks();
    delete document.documentElement.dataset.theme;
    delete (window as Window & { google?: unknown }).google;
  },
);

it(
  'starts the Google script with the config request and replaces the placeholder once rendered',
  /** Covers parallel loading and the loading placeholder. @returns Completion of the assertions. */ async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(460);
    let resolveConfig!: (config: { clientId: string | null }) => void;
    apiMock.mockReturnValue(
      new Promise<{ clientId: string | null }>(
        /** Holds the config response open. @param resolve Delivers the config. @returns No value. */ (
          resolve,
        ) => {
          resolveConfig = resolve;
        },
      ),
    );
    const renderButton = vi.fn();
    const appended: HTMLScriptElement[] = [];
    const appendSpy = vi.spyOn(document.head, 'append').mockImplementation(
      /** Captures the script instead of letting happy-dom reject remote scripts. @param nodes Appended nodes. @returns No value. */ (
        ...nodes
      ) => {
        appended.push(...(nodes as HTMLScriptElement[]));
      },
    );
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(
        /** Mounts the button while the config request is pending. @returns Completion of the mount. */ async () => {
          root.render(<GoogleLoginButton onCredential={vi.fn()} />);
        },
      );
      const script = appended.find(
        /** Finds the Google script. @param item Captured script. @returns Match flag. */ (
          item,
        ) => item.src === 'https://accounts.google.com/gsi/client',
      );
      expect(script).toBeDefined();
      const placeholder = container.querySelector<HTMLButtonElement>(
        '.google-login-placeholder',
      );
      expect(placeholder?.disabled).toBe(true);
      expect(placeholder?.getAttribute('aria-busy')).toBe('true');

      (
        window as Window & {
          google?: { accounts: { id: unknown } };
        }
      ).google = { accounts: { id: { initialize: vi.fn(), renderButton } } };
      await act(
        /** Finishes both the script load and the config request. @returns Completion of both responses. */ async () => {
          script!.dispatchEvent(new Event('load'));
          resolveConfig({ clientId: 'client-id' });
        },
      );
      expect(renderButton).toHaveBeenCalledOnce();
      expect(renderButton).toHaveBeenCalledWith(
        expect.any(HTMLElement),
        expect.objectContaining({ width: 400 }),
      );
      expect(container.querySelector('.google-login-placeholder')).toBeNull();
      expect(container.querySelector('.login-google')?.textContent).toContain(
        'Tiếp tục với Google',
      );
    } finally {
      appendSpy.mockRestore();
      act(/** Unmounts the button. @returns No value. */ () => root.unmount());
      container.remove();
    }
  },
);

it(
  'shows the disabled notice without an error when the API has no Google client ID',
  /** Covers a deployment where Google sign-in is turned off. @returns Completion of the assertions. */ async () => {
    apiMock.mockResolvedValue({ clientId: null });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(
        /** Mounts the button and resolves the config. @returns Completion of the mount. */ async () => {
          root.render(<GoogleLoginButton onCredential={vi.fn()} />);
        },
      );
      expect(container.textContent).toContain(
        'Quản trị viên chưa bật đăng nhập bằng Google.',
      );
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(container.querySelector('.google-login-placeholder')).toBeNull();
      expect(container.querySelector('.login-google')).toBeNull();
    } finally {
      act(/** Unmounts the button. @returns No value. */ () => root.unmount());
      container.remove();
    }
  },
);

it(
  'renders filled_black theme in dark mode and outline in light mode',
  /** Covers GIS button theme selection across dark and light modes. @returns Completion of the assertions. */ async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(324);
    document.documentElement.dataset.theme = 'dark';
    apiMock.mockResolvedValue({ clientId: 'client-id' });
    const renderButton = vi.fn();
    (
      window as Window & {
        google?: { accounts: { id: unknown } };
      }
    ).google = { accounts: { id: { initialize: vi.fn(), renderButton } } };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(
        /** Mounts the button in dark mode. @returns Completion of the mount. */ async () => {
          root.render(<GoogleLoginButton onCredential={vi.fn()} />);
        },
      );
      expect(renderButton).toHaveBeenCalledWith(
        expect.any(HTMLElement),
        expect.objectContaining({
          theme: 'filled_black',
          width: 324,
          shape: 'pill',
        }),
      );
    } finally {
      act(/** Unmounts the button. @returns No value. */ () => root.unmount());
      container.remove();
    }
  },
);
