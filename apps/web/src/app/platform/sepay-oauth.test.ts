/** Purpose: Verify SePay OAuth payload parsing, storage handoff, same-tab mobile detection and callback capture. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureSePayOAuthCallbackFromLocation,
  captureSePayOAuthCallbackFromUrl,
  clearPendingSePayOAuthResult,
  consumePendingSePayOAuthResult,
  getSePayRedirectUri,
  hasPendingSePayOAuthResult,
  parseSePayOAuthPayload,
  SEPAY_OAUTH_STORAGE_KEY,
  shouldUseSameTabSePayOAuth,
} from './sepay-oauth';

const originalWindow = globalThis.window;
const originalNavigator = globalThis.navigator;
const originalBroadcastChannel = globalThis.BroadcastChannel;

/** Installs controllable window/navigator/BroadcastChannel mocks for SePay OAuth tests.
 * @param options Optional userAgent, media flags, location and opener overrides.
 * @returns Storage map, posted messages and history spy.
 */
function installOAuthEnv(
  options: {
    userAgent?: string;
    coarse?: boolean;
    standalone?: boolean;
    pathname?: string;
    search?: string;
    origin?: string;
    hasOpener?: boolean;
  } = {},
) {
  const storage = new Map<string, string>();
  const broadcasted: unknown[] = [];
  const openerMessages: unknown[] = [];
  let closed = false;
  const replaceState = vi.fn();

  const mockWindow = {
    localStorage: {
      getItem:
        /** Reads storage item. @param key Storage key. @returns Stored value or null. */ (
          key: string,
        ) => storage.get(key) ?? null,
      setItem:
        /** Writes storage item. @param key Storage key. @param value Serialized payload. @returns No value. */ (
          key: string,
          value: string,
        ) => {
          storage.set(key, value);
        },
      removeItem:
        /** Deletes storage item. @param key Storage key. @returns No value. */ (
          key: string,
        ) => {
          storage.delete(key);
        },
    },
    matchMedia:
      /** Evaluates mock media queries. @param query CSS media query string. @returns Mock MediaQueryList. */ (
        query: string,
      ) => ({
        matches:
          (query === '(pointer: coarse)' && Boolean(options.coarse)) ||
          (query === '(display-mode: standalone)' &&
            Boolean(options.standalone)),
      }),
    location: {
      origin: options.origin ?? 'https://pumo.example.vn',
      pathname: options.pathname ?? '/Pumo/',
      search: options.search ?? '',
    },
    history: {
      replaceState,
    },
    opener: options.hasOpener
      ? {
          closed: false,
          postMessage:
            /** Records opener postMessage calls. @param data Message payload. @returns No value. */ (
              data: unknown,
            ) => {
              openerMessages.push(data);
            },
        }
      : null,
    close: /** Marks window closed. @returns No value. */ () => {
      closed = true;
    },
  };

  class MockBroadcastChannel {
    /** Records a posted BroadcastChannel message. @param message Payload. @returns No value. */
    postMessage(message: unknown): void {
      broadcasted.push(message);
    }
    /** Closes the mock channel. @returns No value. */
    close(): void {
      // no-op
    }
  }

  Object.defineProperty(globalThis, 'window', {
    writable: true,
    configurable: true,
    value: mockWindow,
  });
  Object.defineProperty(globalThis, 'navigator', {
    writable: true,
    configurable: true,
    value: { userAgent: options.userAgent ?? 'Mozilla/5.0 (Windows NT 10.0)' },
  });
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    writable: true,
    configurable: true,
    value: MockBroadcastChannel,
  });

  return {
    storage,
    broadcasted,
    openerMessages,
    replaceState,
    wasClosed:
      /** Returns whether window.close was invoked. @returns Closed flag. */ () =>
        closed,
  };
}

describe('sepay-oauth platform helpers', /** Verifies OAuth handoff helpers. @returns No value. */ () => {
  afterEach(
    /** Restores global objects after each test. @returns No value. */ () => {
      Object.defineProperty(globalThis, 'window', {
        writable: true,
        configurable: true,
        value: originalWindow,
      });
      Object.defineProperty(globalThis, 'navigator', {
        writable: true,
        configurable: true,
        value: originalNavigator,
      });
      Object.defineProperty(globalThis, 'BroadcastChannel', {
        writable: true,
        configurable: true,
        value: originalBroadcastChannel,
      });
    },
  );

  it('parses valid fresh payloads and rejects malformed, wrong-type or expired entries', /** Verifies payload parsing and TTL. @returns No value. */ () => {
    expect(parseSePayOAuthPayload(null)).toBeNull();
    expect(parseSePayOAuthPayload('{bad')).toBeNull();
    expect(
      parseSePayOAuthPayload(JSON.stringify({ type: 'other', code: '1' })),
    ).toBeNull();

    const expired = JSON.stringify({
      type: 'pumo-sepay-oauth',
      code: 'old',
      state: 'st',
      ts: Date.now() - 11 * 60 * 1000,
    });
    expect(parseSePayOAuthPayload(expired)).toBeNull();

    const valid = JSON.stringify({
      type: 'pumo-sepay-oauth',
      code: 'abc',
      state: 'xyz',
      ts: Date.now(),
    });
    expect(parseSePayOAuthPayload(valid)).toMatchObject({
      type: 'pumo-sepay-oauth',
      code: 'abc',
      state: 'xyz',
    });
  });

  it('detects, consumes once and clears pending OAuth storage entries', /** Verifies storage handoff lifecycle. @returns No value. */ () => {
    const env = installOAuthEnv();
    expect(hasPendingSePayOAuthResult()).toBe(false);

    env.storage.set(
      SEPAY_OAUTH_STORAGE_KEY,
      JSON.stringify({
        type: 'pumo-sepay-oauth',
        code: 'c1',
        state: 's1',
        ts: Date.now(),
      }),
    );
    expect(hasPendingSePayOAuthResult()).toBe(true);

    const consumed = consumePendingSePayOAuthResult();
    expect(consumed?.code).toBe('c1');
    expect(hasPendingSePayOAuthResult()).toBe(false);
    expect(consumePendingSePayOAuthResult()).toBeNull();

    env.storage.set(SEPAY_OAUTH_STORAGE_KEY, 'raw');
    clearPendingSePayOAuthResult();
    expect(env.storage.has(SEPAY_OAUTH_STORAGE_KEY)).toBe(false);
  });

  it('detects mobile UA, coarse pointer and standalone PWA for same-tab redirect', /** Verifies same-tab OAuth heuristics. @returns No value. */ () => {
    installOAuthEnv({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130' });
    expect(shouldUseSameTabSePayOAuth()).toBe(false);

    installOAuthEnv({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' });
    expect(shouldUseSameTabSePayOAuth()).toBe(true);

    installOAuthEnv({ coarse: true });
    expect(shouldUseSameTabSePayOAuth()).toBe(true);

    installOAuthEnv({ standalone: true });
    expect(shouldUseSameTabSePayOAuth()).toBe(true);
  });

  it('computes the callback redirect URI from origin and base path', /** Verifies web redirect URI derivation. @returns No value. */ () => {
    installOAuthEnv({ origin: 'https://app.pumo.vn' });
    expect(getSePayRedirectUri()).toBe(
      'https://app.pumo.vn/sepay-callback.html',
    );
  });

  it('captures native deep-link URLs into localStorage and BroadcastChannel', /** Verifies deep-link capture and ignoring unrelated URLs. @returns No value. */ () => {
    const env = installOAuthEnv();
    expect(
      captureSePayOAuthCallbackFromUrl('https://evil.example/?code=1'),
    ).toBe(false);
    expect(env.storage.size).toBe(0);

    expect(
      captureSePayOAuthCallbackFromUrl(
        'vn.pumo.finance://oauth/sepay?code=ok123&state=sig456',
      ),
    ).toBe(true);
    expect(env.broadcasted).toHaveLength(1);
    const parsed = consumePendingSePayOAuthResult();
    expect(parsed).toMatchObject({ code: 'ok123', state: 'sig456' });
  });

  it('captures SPA /sepay-callback location query, notifies opener, closes popup and scrubs URL', /** Verifies browser location callback capture. @returns No value. */ () => {
    const env = installOAuthEnv({
      pathname: '/sepay-callback',
      search: '?code=web1&state=st2',
      origin: 'https://pumo.example.vn',
      hasOpener: true,
    });

    captureSePayOAuthCallbackFromLocation();

    expect(env.openerMessages).toHaveLength(1);
    expect(env.broadcasted).toHaveLength(1);
    expect(env.wasClosed()).toBe(true);
    expect(env.replaceState).toHaveBeenCalledWith(
      null,
      '',
      'https://pumo.example.vn/#/wallets/sources',
    );
    expect(consumePendingSePayOAuthResult()).toMatchObject({
      code: 'web1',
      state: 'st2',
    });
  });
});
