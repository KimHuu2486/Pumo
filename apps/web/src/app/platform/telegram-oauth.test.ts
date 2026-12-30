/** Purpose: Verify Telegram OAuth popup URL construction, postMessage handling, and localStorage callback fallback. */
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumePendingTelegramOAuthResult,
  launchTelegramOAuthPopup,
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
          `${window.location.origin}/telegram-callback.html`,
        );
        expect(parsed.searchParams.has('embed')).toBe(false);

        window.dispatchEvent(
          new MessageEvent('message', {
            origin: TELEGRAM_OAUTH_ORIGIN,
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

        window.localStorage.setItem(
          TELEGRAM_OAUTH_STORAGE_KEY,
          JSON.stringify({
            type: 'pumo-telegram-oauth',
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
          window.localStorage.getItem(TELEGRAM_OAUTH_STORAGE_KEY),
        ).toBeNull();
      },
    );

    it(
      'consumes valid pending callback once and discards expired entries',
      /** Verifies one-time consumption and 5-minute TTL on persisted callback payloads. @returns No value. */ () => {
        window.localStorage.setItem(
          TELEGRAM_OAUTH_STORAGE_KEY,
          JSON.stringify({
            type: 'pumo-telegram-oauth',
            ts: Date.now(),
            result: {
              id: 42,
              auth_date: 1798637400,
              hash: 'fresh-hash',
            },
          }),
        );
        expect(consumePendingTelegramOAuthResult()).toMatchObject({
          id: 42,
          hash: 'fresh-hash',
        });
        expect(consumePendingTelegramOAuthResult()).toBeNull();

        window.localStorage.setItem(
          TELEGRAM_OAUTH_STORAGE_KEY,
          JSON.stringify({
            type: 'pumo-telegram-oauth',
            ts: Date.now() - 6 * 60 * 1000,
            result: {
              id: 42,
              auth_date: 1798637400,
              hash: 'stale-hash',
            },
          }),
        );
        expect(consumePendingTelegramOAuthResult()).toBeNull();
      },
    );
  },
);
