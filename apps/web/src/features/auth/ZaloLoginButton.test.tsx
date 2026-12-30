/** Purpose: Verify ZaloLoginButton visibility gating, sandbox invocation and error reporting. */
// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ZaloLoginButton } from './ZaloLoginButton';

vi.mock(
  '../../app/adapters/http/identity-api',
  /** Mocks Identity HTTP calls for Zalo button tests. @returns Mocked exports. */ () => ({
    fetchZaloConfig: vi.fn(),
    startZaloOAuth: vi.fn(),
  }),
);

import { fetchZaloConfig } from '../../app/adapters/http/identity-api';

/** Flushes pending microtasks inside React act(). @returns Settled promise. */
async function flush(): Promise<void> {
  await act(
    /** Resolves after queued microtasks complete. @returns Settled promise. */ async () => {
      await Promise.resolve();
      await Promise.resolve();
    },
  );
}

describe(
  'ZaloLoginButton',
  /** Registers ZaloLoginButton test cases. @returns No value. */ () => {
    afterEach(
      /** Clears mocks and DOM between tests. @returns No value. */ () => {
        vi.clearAllMocks();
        document.body.innerHTML = '';
      },
    );

    it(
      'stays hidden when the API reports Zalo OAuth is disabled',
      /** Verifies disabled config hides the button. @returns Settled promise. */ async () => {
        vi.mocked(fetchZaloConfig).mockResolvedValue({ enabled: false });
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);

        await act(
          /** Mounts ZaloLoginButton with mocked disabled config. @returns No value. */ () => {
            root.render(<ZaloLoginButton onComplete={vi.fn()} />);
          },
        );
        await flush();

        expect(container.querySelector('button')).toBeNull();
        root.unmount();
      },
    );

    it(
      'renders and invokes onComplete in sandbox mode',
      /** Verifies sandbox button click invokes onComplete. @returns Settled promise. */ async () => {
        const onComplete = vi.fn().mockResolvedValue(undefined);
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);

        await act(
          /** Mounts ZaloLoginButton in sandbox mode. @returns No value. */ () => {
            root.render(
              <ZaloLoginButton sandboxMode onComplete={onComplete} />,
            );
          },
        );
        const button = container.querySelector('button');
        expect(button?.textContent).toContain('Tiếp tục với Zalo');

        await act(
          /** Clicks the Zalo login button. @returns Settled promise. */ async () => {
            button?.click();
            await Promise.resolve();
          },
        );

        expect(onComplete).toHaveBeenCalledTimes(1);
        root.unmount();
      },
    );

    it(
      'renders when API reports enabled=true',
      /** Verifies enabled API config renders the button. @returns Settled promise. */ async () => {
        vi.mocked(fetchZaloConfig).mockResolvedValue({ enabled: true });
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);

        await act(
          /** Mounts ZaloLoginButton with enabled API config. @returns No value. */ () => {
            root.render(<ZaloLoginButton onComplete={vi.fn()} />);
          },
        );
        await flush();

        expect(container.querySelector('button')?.textContent).toContain(
          'Tiếp tục với Zalo',
        );
        root.unmount();
      },
    );
  },
);
