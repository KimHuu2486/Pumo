/** Purpose: Verify TelegramPumiCard visibility, deep link pairing code creation and unlink flows in Settings. */
// @vitest-environment happy-dom
import { act, type ContextType } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceContext } from '../../app/workspace-context';

const mockApiMode = vi.hoisted(
  /** Creates mutable apiMode mock state. @returns Flag wrapper. */ () => ({
    value: true,
  }),
);
const mockFetchStatus = vi.hoisted(
  /** Creates status endpoint mock. @returns Spy function. */ () => vi.fn(),
);
const mockCreateCode = vi.hoisted(
  /** Creates link-code endpoint mock. @returns Spy function. */ () => vi.fn(),
);
const mockUnlink = vi.hoisted(
  /** Creates unlink endpoint mock. @returns Spy function. */ () => vi.fn(),
);
const mockUpdateAlerts = vi.hoisted(
  /** Creates alerts toggle endpoint mock. @returns Spy function. */ () =>
    vi.fn(),
);

vi.mock(
  '../../app/data/api-client',
  /** Mocks apiMode flag for unit tests. @returns Mock module exports. */ () => ({
    get apiMode() {
      return mockApiMode.value;
    },
  }),
);

vi.mock(
  '../../app/adapters/http/pumi-api',
  /** Mocks Telegram Bot HTTP API calls. @returns Mock module exports. */ () => ({
    fetchPumiTelegramBotStatus: mockFetchStatus,
    createPumiTelegramBotLinkCode: mockCreateCode,
    unlinkPumiTelegramBot: mockUnlink,
    updatePumiTelegramBotAlerts: mockUpdateAlerts,
  }),
);

import { TelegramPumiCard } from './TelegramPumiCard';

/** Flushes pending microtasks inside React act(). @returns Settled promise. */
async function flush(): Promise<void> {
  await act(
    /** Resolves after queued microtasks finish. @returns Settled promise. */ async () => {
      await Promise.resolve();
      await Promise.resolve();
    },
  );
}

/** Mounts TelegramPumiCard inside a mocked WorkspaceContext.
 * @param token Authenticated session token.
 * @returns Container element and React root.
 */
async function mountCard(token = 'tok-123') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(
    /** Renders the card inside WorkspaceContext. @returns Nothing. */ () => {
      root.render(
        <WorkspaceContext.Provider
          value={
            { token, clearSession: vi.fn() } as unknown as ContextType<
              typeof WorkspaceContext
            >
          }
        >
          <TelegramPumiCard accountId="acc-1" />
        </WorkspaceContext.Provider>,
      );
    },
  );
  await flush();
  return { container, root };
}

describe(
  'TelegramPumiCard',
  /** Groups TelegramPumiCard behavioral unit tests. @returns Nothing. */ () => {
    beforeEach(
      /** Resets mocks and localStorage before each test. @returns Nothing. */ () => {
        vi.clearAllMocks();
        mockApiMode.value = true;
        localStorage.clear();
      },
    );

    afterEach(
      /** Cleans mounted DOM nodes between tests. @returns Nothing. */ () => {
        document.body.innerHTML = '';
      },
    );

    it(
      'stays hidden when the API reports Telegram Bot is disabled',
      /** Asserts card renders null when disabled. @returns Completion. */ async () => {
        mockFetchStatus.mockResolvedValue({ enabled: false, linked: false });
        const { container, root } = await mountCard();

        expect(mockFetchStatus).toHaveBeenCalledWith('tok-123');
        expect(container.firstChild).toBeNull();
        root.unmount();
      },
    );

    it(
      'generates and displays a deep link and pairing command when enabled and unlinked',
      /** Asserts deep link anchor and /start command appear after clicking generate. @returns Completion. */ async () => {
        mockFetchStatus.mockResolvedValue({
          enabled: true,
          linked: false,
          botUsername: 'PumiPumoStagingBot',
        });
        mockCreateCode.mockResolvedValue({
          code: 'ABCD2345',
          expiresAt: '2026-12-30T15:00:00Z',
          botUsername: 'PumiPumoStagingBot',
          command: '/start ABCD2345',
          deepLink: 'https://t.me/PumiPumoStagingBot?start=ABCD2345',
        });

        const { container, root } = await mountCard();
        const button = Array.from(container.querySelectorAll('button')).find(
          /** Matches generate code button label. @param el Button element. @returns True when matched. */ (
            el,
          ) => el.textContent?.includes('Tạo mã kết nối'),
        );
        expect(button).toBeTruthy();

        await act(
          /** Clicks generate code button. @returns Completion. */ async () => {
            button?.click();
            await Promise.resolve();
          },
        );
        await flush();

        expect(container.textContent).toContain('/start ABCD2345');
        const link = container.querySelector('a');
        expect(link?.getAttribute('href')).toBe(
          'https://t.me/PumiPumoStagingBot?start=ABCD2345',
        );
        root.unmount();
      },
    );

    it(
      'shows linked status, toggles proactive alerts and calls unlink endpoint',
      /** Asserts alerts toggle and unlink update UI and hit API endpoints. @returns Completion. */ async () => {
        mockFetchStatus.mockResolvedValue({
          enabled: true,
          linked: true,
          botUsername: 'PumiPumoStagingBot',
          displayName: 'Thức',
          alertsEnabled: true,
        });
        mockUpdateAlerts.mockResolvedValue({
          enabled: true,
          linked: true,
          botUsername: 'PumiPumoStagingBot',
          displayName: 'Thức',
          alertsEnabled: false,
        });
        mockUnlink.mockResolvedValue(undefined);

        const { container, root } = await mountCard();
        expect(container.textContent).toContain('Đã kết nối');
        const checkbox = container.querySelector(
          'input[type="checkbox"]',
        ) as HTMLInputElement | null;
        expect(checkbox?.checked).toBe(true);

        await act(
          /** Toggles proactive Telegram alerts off. @returns Completion. */ async () => {
            checkbox?.click();
            await Promise.resolve();
          },
        );
        await flush();

        expect(mockUpdateAlerts).toHaveBeenCalledWith('tok-123', false);
        expect(checkbox?.checked).toBe(false);

        const unlinkButton = Array.from(
          container.querySelectorAll('button'),
        ).find(
          /** Matches unlink button label. @param el Button element. @returns True when matched. */ (
            el,
          ) => el.textContent?.includes('Ngắt kết nối'),
        );
        expect(unlinkButton).toBeTruthy();

        await act(
          /** Clicks unlink button. @returns Completion. */ async () => {
            unlinkButton?.click();
            await Promise.resolve();
          },
        );
        await flush();

        expect(mockUnlink).toHaveBeenCalledWith('tok-123');
        expect(container.textContent).toContain('Tạo mã kết nối');
        root.unmount();
      },
    );
  },
);
