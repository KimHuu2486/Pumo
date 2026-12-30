/** Purpose: Verify Telegram OAuth popup URL construction, postMessage handling, and localStorage callback fallback. */
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumePendingTelegramOAuthResult,
  launchTelegramOAuthPopup,
  shouldUseSameTabTelegramOAuth,
  TELEGRAM_OAUTH_PENDING_KEY,
  TELEGRAM_OAUTH_ORIGIN,
  TELEGRAM_OAUTH_STORAGE_KEY,
} from './telegram-oauth';

describe(
  'telegram-oauth',
  /** Registers telegram-oauth test cases. @returns No value. */ () => {
    const mockPopup = {
      closed: false,
      close: vi.fn(),
    };

    beforeEach(
      /** Resets storage, popup state and window.open mock before each test. @returns No value. */ () => {
        window.localStorage.clear();
        window.sessionStorage.clear();
        mockPopup.closed = false;
        mockPopup.close.mockReset();
        vi.spyOn(window, 'open').mockReturnValue(
          mockPopup as unknown as Window,
        );
      },
    );

    afterEach(
      /** Restores all spies and clears timers after each test. @returns No value. */ () => {
        vi.restoreAllMocks();
        vi.useRealTimers();
      },
    );

    it(
      'prefers the initiating tab in standalone mode and on iOS',
      /** Checks both installed and mobile browser paths. @returns Nothing. */ () => {
        vi.spyOn(window, 'matchMedia').mockReturnValue({
          matches: true,
        } as MediaQueryList);
        expect(shouldUseSameTabTelegramOAuth()).toBe(true);
        vi.mocked(window.matchMedia).mockReturnValue({
          matches: false,
        } as MediaQueryList);
        vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
          'iPhone Mobile Safari',
        );
        expect(shouldUseSameTabTelegramOAuth()).toBe(true);
      },
    );
    it(
      'resumes mobile linking only from the initiating session',
      /** A different tab cannot provide a localStorage fallback for mobile. @returns Nothing. */ () => {
        vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
          'iPhone Mobile Safari',
        );
        const intent = { mode: 'link' as const, accountId: 'owner' };
        const flow = crypto.randomUUID();
        const ts = Date.now();
        const key = TELEGRAM_OAUTH_STORAGE_KEY + ':' + flow;
        const payload = JSON.stringify({
          type: 'pumo-telegram-oauth',
          flow,
          ts,
          result: { id: 42, auth_date: 1798637400, hash: 'hash' },
        });
        window.sessionStorage.setItem(
          TELEGRAM_OAUTH_PENDING_KEY,
          JSON.stringify({ ...intent, flow, ts }),
        );
        window.localStorage.setItem(key, payload);
        expect(consumePendingTelegramOAuthResult(intent)).toBeNull();
        window.sessionStorage.setItem(key, payload);
        expect(consumePendingTelegramOAuthResult()).toBeNull();
        expect(consumePendingTelegramOAuthResult(intent)).toMatchObject({
          id: 42,
        });
        expect(window.sessionStorage.getItem(key)).toBeNull();
      },
    );
    it(
      'builds oauth.telegram.org/auth URL with return_to and without embed=1',
      /** Asserts popup URL follows Telegram popup protocol. @returns Completion. */ async () => {
        const promise = launchTelegramOAuthPopup('9057935908');
        const openedUrl = vi.mocked(window.open).mock.calls[0]?.[0];
        expect(typeof openedUrl).toBe('string');
        const parsed = new URL(openedUrl as string);
        expect(parsed.origin).toBe(TELEGRAM_OAUTH_ORIGIN);
        expect(parsed.pathname).toBe('/auth');
        expect(parsed.searchParams.get('bot_id')).toBe('9057935908');
        expect(parsed.searchParams.get('origin')).toBe(window.location.origin);
        expect(parsed.searchParams.get('request_access')).toBe('write');
        expect(parsed.searchParams.get('return_to')).toBe(
          `${window.location.origin}/telegram-callback.html?flow=${JSON.parse(window.sessionStorage.getItem(TELEGRAM_OAUTH_PENDING_KEY)!).flow}`,
        );
        expect(parsed.searchParams.has('embed')).toBe(false);

        window.dispatchEvent(
          new MessageEvent('message', {
            origin: TELEGRAM_OAUTH_ORIGIN,
            source: mockPopup as unknown as Window,
            data: JSON.stringify({
              event: 'auth_result',
              result: {
                id: '8827197955',
                first_name: 'Thức',
                auth_date: '1798637400',
                hash: 'abc123',
              },
            }),
          }),
        );

        await expect(promise).resolves.toEqual({
          id: 8827197955,
          firstName: 'Thức',
          lastName: undefined,
          username: undefined,
          photoUrl: undefined,
          authDate: 1798637400,
          hash: 'abc123',
        });
        expect(mockPopup.close).toHaveBeenCalledTimes(1);
      },
    );

    it(
      'resolves localStorage fallback written by telegram-callback.js even after popup closes',
      /** Asserts polling checks localStorage before treating popup.closed as cancellation. @returns Completion. */ async () => {
        vi.useFakeTimers();
        const promise = launchTelegramOAuthPopup('9057935908');

        const flow = JSON.parse(
          window.sessionStorage.getItem(TELEGRAM_OAUTH_PENDING_KEY)!,
        ).flow;
        window.localStorage.setItem(
          TELEGRAM_OAUTH_STORAGE_KEY + ':' + flow,
          JSON.stringify({
            type: 'pumo-telegram-oauth',
            flow,
            ts: Date.now(),
            result: {
              id: 8827197955,
              first_name: 'Thuc',
              auth_date: 1798637400,
              hash: 'fallback-hash',
            },
          }),
        );
        mockPopup.closed = true;

        vi.advanceTimersByTime(350);

        await expect(promise).resolves.toMatchObject({
          id: 8827197955,
          firstName: 'Thuc',
          authDate: 1798637400,
          hash: 'fallback-hash',
        });
        expect(
          window.localStorage.getItem(TELEGRAM_OAUTH_STORAGE_KEY + ':' + flow),
        ).toBeNull();
      },
    );

    it(
      'resumes a link only for the initiating account and only once',
      /** Verifies link isolation from login and other accounts. @returns No value. */ () => {
        const flow = crypto.randomUUID();
        const key = TELEGRAM_OAUTH_STORAGE_KEY + ':' + flow;
        const payload = {
          type: 'pumo-telegram-oauth',
          flow,
          ts: Date.now(),
          result: { id: 42, auth_date: 1798637400, hash: 'fresh-hash' },
        };
        window.localStorage.setItem(key, JSON.stringify(payload));
        expect(consumePendingTelegramOAuthResult()).toBeNull();
        const intent = { mode: 'link' as const, accountId: 'owner' };
        window.sessionStorage.setItem(
          TELEGRAM_OAUTH_PENDING_KEY,
          JSON.stringify({ ...intent, flow, ts: payload.ts }),
        );
        expect(consumePendingTelegramOAuthResult()).toBeNull();
        expect(
          consumePendingTelegramOAuthResult({
            ...intent,
            accountId: 'different',
          }),
        ).toBeNull();
        expect(consumePendingTelegramOAuthResult(intent)).toMatchObject({
          id: 42,
        });
        expect(consumePendingTelegramOAuthResult(intent)).toBeNull();
      },
    );
    it(
      'ignores expired, unrelated and wrong-window results',
      /** Checks popup binding and stale callback rejection. @returns Completion. */ async () => {
        vi.useFakeTimers();
        const promise = launchTelegramOAuthPopup('123');
        const flow = JSON.parse(
          window.sessionStorage.getItem(TELEGRAM_OAUTH_PENDING_KEY)!,
        ).flow;
        const result = { id: 42, auth_date: 1798637400, hash: 'stale-hash' };
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: TELEGRAM_OAUTH_ORIGIN,
            data: { event: 'auth_result', result },
          }),
        );
        const key = TELEGRAM_OAUTH_STORAGE_KEY + ':' + flow;
        for (const payload of [
          { flow: 'other', ts: Date.now() },
          { flow, ts: Date.now() - 360000 },
        ]) {
          window.localStorage.setItem(
            key,
            JSON.stringify({ ...payload, type: 'pumo-telegram-oauth', result }),
          );
          expect(consumePendingTelegramOAuthResult()).toBeNull();
        }
        mockPopup.closed = true;
        vi.advanceTimersByTime(350);
        await expect(promise).resolves.toBeNull();
        expect(
          window.sessionStorage.getItem(TELEGRAM_OAUTH_PENDING_KEY),
        ).toBeNull();
      },
    );
  },
);
