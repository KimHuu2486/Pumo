/** Purpose: Verify ZaloPumiCard visibility, pairing code creation and unlink flows in Settings. */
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
const mockUpdateAlerts = vi.hoisted(
  /** Creates the Zalo alert preference spy. @returns Mock function. */ () =>
    vi.fn(),
);
const mockUnlink = vi.hoisted(
  /** Creates unlink endpoint mock. @returns Spy function. */ () => vi.fn(),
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
  /** Mocks Zalo Bot HTTP API calls. @returns Mock module exports. */ () => ({
    fetchPumiZaloBotStatus: mockFetchStatus,
    createPumiZaloBotLinkCode: mockCreateCode,
    unlinkPumiZaloBot: mockUnlink,
    updatePumiZaloBotAlerts: mockUpdateAlerts,
  }),
);

import { ZaloPumiCard } from './ZaloPumiCard';

/** Flushes pending microtasks inside React act(). @returns Settled promise. */
async function flush(): Promise<void> {
  await act(
    /** Resolves after queued microtasks finish. @returns Settled promise. */ async () => {
      await Promise.resolve();
      await Promise.resolve();
    },
  );
}

/** Mounts ZaloPumiCard inside a mocked WorkspaceContext.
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
          <ZaloPumiCard accountId="acc-1" />
        </WorkspaceContext.Provider>,
      );
    },
  );
  await flush();
  return { container, root };
}

describe(
  'ZaloPumiCard',
  /** Groups ZaloPumiCard behavioral unit tests. @returns Nothing. */ () => {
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
      'stays hidden when the API reports Zalo Bot is disabled',
      /** Asserts card renders null when disabled. @returns Completion. */ async () => {
        mockFetchStatus.mockResolvedValue({ enabled: false, linked: false });
        const { container, root } = await mountCard();

        expect(mockFetchStatus).toHaveBeenCalledWith('tok-123');
        expect(container.firstChild).toBeNull();
        root.unmount();
      },
    );

    it(
      'generates and displays a pairing command when enabled and unlinked',
      /** Asserts link code command is shown after clicking generate. @returns Completion. */ async () => {
        mockFetchStatus.mockResolvedValue({
          enabled: true,
          linked: false,
          botUsername: '@PumiBot',
        });
        mockCreateCode.mockResolvedValue({
          code: 'ABCD2345',
          expiresAt: '2026-12-30T15:00:00Z',
          botUsername: '@PumiBot',
          command: '/ketnoi ABCD2345',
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

        expect(container.textContent).toContain('/ketnoi ABCD2345');
        root.unmount();
      },
    );

    it(
      'requires consent and preserves the last saved choice on API failure',
      /** Checks opt-in, failed opt-out and a successful retry. @returns Completion. */ async () => {
        const linked = { enabled: true, linked: true };
        mockFetchStatus.mockResolvedValue(linked);
        mockUpdateAlerts
          .mockResolvedValueOnce({ ...linked, alertsEnabled: true })
          .mockRejectedValueOnce(new Error('offline'))
          .mockResolvedValueOnce({ ...linked, alertsEnabled: false });
        const { container, root } = await mountCard();
        const box = container.querySelector(
          'input[type="checkbox"]',
        ) as HTMLInputElement;
        expect(box.checked).toBe(false);
        /** Changes the controlled checkbox and flushes the API response. @returns Completion. */
        async function toggle() {
          await act(
            /** Clicks the checkbox. @returns Completion. */ async () => {
              box.click();
              await Promise.resolve();
            },
          );
        }
        await toggle();
        expect(mockUpdateAlerts).toHaveBeenCalledWith('tok-123', true);
        expect(box.checked).toBe(true);
        await toggle();
        expect(box.checked).toBe(true);
        expect(container.querySelector('[role="alert"]')).toBeTruthy();
        await toggle();
        expect(mockUpdateAlerts).toHaveBeenLastCalledWith('tok-123', false);
        expect(box.checked).toBe(false);
        expect(container.querySelector('[role="alert"]')).toBeNull();
        root.unmount();
      },
    );

    it(
      'keeps sandbox consent local to the account',
      /** Checks sandbox persistence without contacting the provider. @returns Completion. */ async () => {
        mockApiMode.value = false;
        const key = 'pumo.sandbox.zalo-bot.v1.acc-1';
        localStorage.setItem(key, JSON.stringify({ linked: true }));
        const { container, root } = await mountCard();
        await act(
          /** Enables preview alerts. @returns Nothing. */ () => {
            container.querySelector('input')?.click();
          },
        );
        expect(JSON.parse(localStorage.getItem(key)!).alertsEnabled).toBe(true);
        expect(mockUpdateAlerts).not.toHaveBeenCalled();
        root.unmount();
      },
    );

    it(
      'keeps sandbox checkbox unchanged and shows an alert when localStorage write fails',
      /** Checks that Zalo preserves strict sandbox storage error reporting. @returns Completion. */ async () => {
        mockApiMode.value = false;
        const key = 'pumo.sandbox.zalo-bot.v1.acc-1';
        localStorage.setItem(key, JSON.stringify({ linked: true }));
        const { container, root } = await mountCard();
        const box = container.querySelector(
          'input[type="checkbox"]',
        ) as HTMLInputElement;
        expect(box.checked).toBe(false);
        const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation(
          /** Throws a quota error to simulate failed persistence. @returns Never. */ () => {
            throw new Error('quota');
          },
        );
        try {
          await act(
            /** Attempts to enable preview alerts when storage rejects writes. @returns Nothing. */ () => {
              box.click();
            },
          );
        } finally {
          setItemSpy.mockRestore();
        }
        expect(box.checked).toBe(false);
        expect(
          container.querySelector('[role="alert"]')?.textContent,
        ).toContain('Chưa lưu được tùy chọn cảnh báo Zalo. Vui lòng thử lại.');
        root.unmount();
      },
    );

    it(
      'shows linked status and calls unlink endpoint',
      /** Asserts unlinking updates UI back to unlinked state. @returns Completion. */ async () => {
        mockFetchStatus.mockResolvedValue({
          enabled: true,
          linked: true,
          botUsername: '@PumiBot',
          displayName: 'Thức',
        });
        mockUnlink.mockResolvedValue(undefined);

        const { container, root } = await mountCard();
        expect(container.textContent).toContain('Đã kết nối');
        expect(container.textContent).toContain('/sodu');
        expect(container.textContent).toContain('/ngansach');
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
        expect(container.querySelector('input[type=checkbox]')).toBeNull();
        root.unmount();
      },
    );
  },
);
