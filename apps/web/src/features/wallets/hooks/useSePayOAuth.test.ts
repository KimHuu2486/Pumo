/** Purpose: Verify SePay OAuth deduplication keying, immediate rejection cleanup, popup-close grace detection and 5-minute timeout. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSePayStatusDto } from '../../../app/adapters/http/ledger-api';
import { SEPAY_OAUTH_STORAGE_KEY } from '../../../app/platform/sepay-oauth';

const completeSePayOAuthMock = vi.fn();

vi.mock(
  '../../../app/adapters/http/ledger-api',
  /** Mocks SePay API calls for unit tests. @returns Mock module. */ () => ({
    completeSePayOAuth:
      /** Forwards to mock spy. @param args Call arguments. @returns Mock result. */ (
        ...args: unknown[]
      ) => completeSePayOAuthMock(...args),
    startSePayOAuth: vi.fn(),
  }),
);

import {
  completeSePayOAuthOnce,
  SEPAY_OAUTH_TIMEOUT_MS,
  SEPAY_POPUP_CLOSED_GRACE_MS,
  waitForSePayOAuthCallback,
} from './useSePayOAuth';

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalBroadcastChannel = globalThis.BroadcastChannel;

/** Installs lightweight DOM event, storage and timer environment for SePay popup lifecycle tests.
 * @returns Storage map and event dispatchers.
 */
function installPopupTestEnv() {
  const storage = new Map<string, string>();
  const windowListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const docListeners = new Map<string, Set<(...args: unknown[]) => void>>();

  const mockWindow = {
    location: { origin: 'https://pumo.example.vn' },
    localStorage: {
      getItem: /** Reads item. @param key Key. @returns Value or null. */ (
        key: string,
      ) => storage.get(key) ?? null,
      setItem:
        /** Writes item. @param key Key. @param value Value. @returns No value. */ (
          key: string,
          value: string,
        ) => {
          storage.set(key, value);
        },
      removeItem: /** Removes item. @param key Key. @returns No value. */ (
        key: string,
      ) => {
        storage.delete(key);
      },
    },
    addEventListener:
      /** Registers window listener. @param type Event type. @param fn Handler. @returns No value. */ (
        type: string,
        fn: (...args: unknown[]) => void,
      ) => {
        if (!windowListeners.has(type)) windowListeners.set(type, new Set());
        windowListeners.get(type)?.add(fn);
      },
    removeEventListener:
      /** Removes window listener. @param type Event type. @param fn Handler. @returns No value. */ (
        type: string,
        fn: (...args: unknown[]) => void,
      ) => {
        windowListeners.get(type)?.delete(fn);
      },
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };

  const mockDocument = {
    addEventListener:
      /** Registers document listener. @param type Event type. @param fn Handler. @returns No value. */ (
        type: string,
        fn: (...args: unknown[]) => void,
      ) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)?.add(fn);
      },
    removeEventListener:
      /** Removes document listener. @param type Event type. @param fn Handler. @returns No value. */ (
        type: string,
        fn: (...args: unknown[]) => void,
      ) => {
        docListeners.get(type)?.delete(fn);
      },
  };

  Object.defineProperty(globalThis, 'window', {
    writable: true,
    configurable: true,
    value: mockWindow,
  });
  Object.defineProperty(globalThis, 'document', {
    writable: true,
    configurable: true,
    value: mockDocument,
  });
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    writable: true,
    configurable: true,
    value: undefined,
  });

  return { storage, windowListeners, docListeners };
}

const CONNECTED_STATUS: ApiSePayStatusDto = {
  oAuthEnabled: true,
  xePayEnabled: false,
  connected: true,
  connectedAt: '2026-11-27T12:00:00Z',
  webhookRegistered: true,
};

describe('useSePayOAuth lifecycle & deduplication', /** Verifies SePay popup cleanup and retry semantics. @returns No value. */ () => {
  beforeEach(
    /** Resets mocks and installs fake timers. @returns No value. */ () => {
      vi.useFakeTimers();
      completeSePayOAuthMock.mockReset();
    },
  );

  afterEach(
    /** Restores real timers and DOM globals. @returns No value. */ () => {
      vi.useRealTimers();
      Object.defineProperty(globalThis, 'window', {
        writable: true,
        configurable: true,
        value: originalWindow,
      });
      Object.defineProperty(globalThis, 'document', {
        writable: true,
        configurable: true,
        value: originalDocument,
      });
      Object.defineProperty(globalThis, 'BroadcastChannel', {
        writable: true,
        configurable: true,
        value: originalBroadcastChannel,
      });
    },
  );

  it('keys deduplication by code:state and clears immediately on rejection so retries execute fresh', /** Verifies keyed dedup and non-sticky rejection. @returns Promise settling after assertions. */ async () => {
    completeSePayOAuthMock
      .mockRejectedValueOnce(new Error('Transient 502'))
      .mockResolvedValueOnce(CONNECTED_STATUS);

    await expect(
      completeSePayOAuthOnce('tok', 'code-retry', 'state-1', 'https://cb'),
    ).rejects.toThrow('Transient 502');

    // Immediate retry (within 3s) executes a fresh call instead of reusing the rejected promise.
    const retried = await completeSePayOAuthOnce(
      'tok',
      'code-retry',
      'state-1',
      'https://cb',
    );
    expect(retried).toEqual(CONNECTED_STATUS);
    expect(completeSePayOAuthMock).toHaveBeenCalledTimes(2);

    // Different code:state runs independently without colliding.
    completeSePayOAuthMock.mockResolvedValueOnce(CONNECTED_STATUS);
    await completeSePayOAuthOnce('tok', 'code-other', 'state-2', 'https://cb');
    expect(completeSePayOAuthMock).toHaveBeenCalledTimes(3);
  });

  it('rejects cleanly after the grace period when user manually closes the SePay popup', /** Verifies popup.closed detection stops stuck polling. @returns Promise settling after assertions. */ async () => {
    const env = installPopupTestEnv();
    const popup = { closed: false, close: vi.fn() } as unknown as Window;
    let registeredCleanup: (() => void) | null = null;

    const waitPromise = waitForSePayOAuthCallback({
      token: 'tok',
      redirectUri: 'https://pumo.example.vn/sepay-callback.html',
      popup,
      onStatusResolved: vi.fn(),
      onRegisterCleanup:
        /** Captures cleanup registration. @param fn Cleanup or null. @returns No value. */ (
          fn,
        ) => {
          registeredCleanup = fn;
        },
    });
    const settled = expect(waitPromise).rejects.toThrow('đã được đóng');

    expect(registeredCleanup).not.toBeNull();

    // User manually closes popup at t=400ms
    await vi.advanceTimersByTimeAsync(400);
    (popup as { closed: boolean }).closed = true;

    // Still waiting inside grace window (e.g. 600ms after close)
    await vi.advanceTimersByTimeAsync(600);
    expect(registeredCleanup).not.toBeNull();

    // Past the 1200ms grace period -> rejects and cleans up listeners/timers
    await vi.advanceTimersByTimeAsync(SEPAY_POPUP_CLOSED_GRACE_MS);
    await settled;
    expect(registeredCleanup).toBeNull();
    expect(env.windowListeners.get('message')?.size ?? 0).toBe(0);
  });

  it('completes cleanly if callback writes to localStorage right as sepay-callback.js closes the popup', /** Verifies grace period preserves legitimate callback handoff. @returns Promise settling after assertions. */ async () => {
    const env = installPopupTestEnv();
    completeSePayOAuthMock.mockResolvedValueOnce(CONNECTED_STATUS);
    const onStatusResolved = vi.fn();
    const popup = { closed: false, close: vi.fn() } as unknown as Window;

    const waitPromise = waitForSePayOAuthCallback({
      token: 'tok',
      redirectUri: 'https://pumo.example.vn/sepay-callback.html',
      popup,
      onStatusResolved,
      onRegisterCleanup:
        /** Ignores cleanup ref in test. @returns No value. */ () => undefined,
    });

    // Callback writes result and immediately closes popup before next poll tick
    (popup as { closed: boolean }).closed = true;
    env.storage.set(
      SEPAY_OAUTH_STORAGE_KEY,
      JSON.stringify({
        type: 'pumo-sepay-oauth',
        code: 'ok-code',
        state: 'ok-state',
        ts: Date.now(),
      }),
    );

    await vi.advanceTimersByTimeAsync(250);
    await waitPromise;
    expect(onStatusResolved).toHaveBeenCalledWith(CONNECTED_STATUS);
  });

  it('rejects and closes the popup after the 5-minute overall timeout', /** Verifies upper-bound timeout prevents endless polling. @returns Promise settling after assertions. */ async () => {
    installPopupTestEnv();
    const close = vi.fn();
    const popup = { closed: false, close } as unknown as Window;

    const waitPromise = waitForSePayOAuthCallback({
      token: 'tok',
      redirectUri: 'https://pumo.example.vn/sepay-callback.html',
      popup,
      onStatusResolved: vi.fn(),
      onRegisterCleanup:
        /** Ignores cleanup ref in test. @returns No value. */ () => undefined,
    });
    const settled = expect(waitPromise).rejects.toThrow('Hết thời gian chờ');

    await vi.advanceTimersByTimeAsync(SEPAY_OAUTH_TIMEOUT_MS + 100);
    await settled;
    expect(close).toHaveBeenCalledTimes(1);
  });
});
