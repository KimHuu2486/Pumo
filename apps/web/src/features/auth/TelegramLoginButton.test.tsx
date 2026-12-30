/** Purpose: Verify TelegramLoginButton visibility gating and sandbox invocation. */
// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TelegramLoginButton } from './TelegramLoginButton';

const mockFetchConfig = vi.hoisted(
  /** Creates Telegram config mock. @returns Spy function. */ () => vi.fn(),
);

vi.mock(
  '../../app/adapters/http/identity-api',
  /** Mocks Telegram config fetch for unit tests. @returns Mock exports. */ () => ({
    fetchTelegramConfig: mockFetchConfig,
  }),
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe(
  'TelegramLoginButton',
  /** Registers TelegramLoginButton test cases. @returns No value. */ () => {
    let container: HTMLDivElement;
    let root: ReturnType<typeof createRoot>;

    beforeEach(
      /** Prepares isolated DOM mount before each test. @returns No value. */ () => {
        vi.clearAllMocks();
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
      },
    );

    afterEach(
      /** Cleans DOM nodes after each test. @returns No value. */ () => {
        act(
          /** Unmounts active root. @returns No value. */ () => {
            root.unmount();
          },
        );
        container.remove();
      },
    );

    it(
      'stays hidden when Telegram Login is disabled by the API',
      /** Asserts button renders null when disabled. @returns Completion. */ async () => {
        mockFetchConfig.mockResolvedValue({ enabled: false });
        await act(
          /** Renders button with disabled API config. @returns Completion. */ async () => {
            root.render(<TelegramLoginButton onComplete={vi.fn()} />);
            await Promise.resolve();
          },
        );
        expect(container.firstChild).toBeNull();
      },
    );

    it(
      'renders and invokes onComplete in sandbox mode',
      /** Asserts sandbox click emits a Telegram completion payload. @returns Completion. */ async () => {
        const onComplete = vi.fn().mockResolvedValue(undefined);
        await act(
          /** Renders button in sandbox mode. @returns Completion. */ async () => {
            root.render(
              <TelegramLoginButton sandboxMode onComplete={onComplete} />,
            );
            await Promise.resolve();
          },
        );
        const button = container.querySelector('button');
        expect(button?.textContent).toContain('Tiếp tục với Telegram');
        await act(
          /** Clicks the sandbox Telegram button. @returns Completion. */ async () => {
            button?.click();
            await Promise.resolve();
          },
        );
        expect(onComplete).toHaveBeenCalledTimes(1);
      },
    );

    it(
      'shows button when API config reports enabled with botId',
      /** Asserts button appears when enabled. @returns Completion. */ async () => {
        mockFetchConfig.mockResolvedValue({
          enabled: true,
          botId: '9057935908',
          botUsername: 'PumiPumoStagingBot',
        });
        await act(
          /** Renders button with enabled API config. @returns Completion. */ async () => {
            root.render(<TelegramLoginButton onComplete={vi.fn()} />);
            await Promise.resolve();
          },
        );
        expect(container.querySelector('button')?.textContent).toContain(
          'Tiếp tục với Telegram',
        );
      },
    );
  },
);
