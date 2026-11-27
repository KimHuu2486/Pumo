/** Purpose: Verify cross-platform session token persistence across Web Storage and Capacitor Preferences. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const originalLocalStorage = globalThis.localStorage;
const originalSessionStorage = globalThis.sessionStorage;

/** Creates an in-memory Web Storage implementation.
 * @param throwing Whether all calls should throw a security/quota error.
 * @returns Mock Storage object and backing map.
 */
function createMemoryStorage(throwing = false) {
  const map = new Map<string, string>();
  const storage = {
    getItem: /** Reads one item. @param key Key. @returns Value or null. */ (
      key: string,
    ) => {
      if (throwing) throw new Error('Storage blocked');
      return map.get(key) ?? null;
    },
    setItem:
      /** Writes one item. @param key Key. @param value Value. @returns No value. */ (
        key: string,
        value: string,
      ) => {
        if (throwing) throw new Error('Storage blocked');
        map.set(key, value);
      },
    removeItem: /** Deletes one item. @param key Key. @returns No value. */ (
      key: string,
    ) => {
      if (throwing) throw new Error('Storage blocked');
      map.delete(key);
    },
  };
  return { storage, map };
}

describe('session-storage', /** Verifies token storage and fallbacks. @returns No value. */ () => {
  afterEach(
    /** Restores global storage and module mocks after each test. @returns No value. */ () => {
      vi.resetModules();
      vi.doUnmock('./runtime');
      vi.doUnmock('@capacitor/preferences');
      Object.defineProperty(globalThis, 'localStorage', {
        writable: true,
        configurable: true,
        value: originalLocalStorage,
      });
      Object.defineProperty(globalThis, 'sessionStorage', {
        writable: true,
        configurable: true,
        value: originalSessionStorage,
      });
    },
  );

  it('persists, migrates from sessionStorage and clears tokens on Web', /** Verifies web storage lifecycle. @returns Promise settling after assertions. */ async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      writable: true,
      configurable: true,
      value: local.storage,
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      writable: true,
      configurable: true,
      value: session.storage,
    });

    vi.doMock(
      './runtime',
      /** Mocks web runtime. @returns Mock module. */ () => ({
        isNativeMobile: false,
      }),
    );

    const mod = await import('./session-storage');
    expect(await mod.readSessionToken()).toBe('');

    session.map.set('pumo.api.token', 'legacy-session-jwt');
    expect(await mod.readSessionToken()).toBe('legacy-session-jwt');
    expect(local.map.get('pumo.api.token')).toBe('legacy-session-jwt');

    await mod.writeSessionToken('fresh-jwt');
    expect(local.map.get('pumo.api.token')).toBe('fresh-jwt');
    expect(session.map.get('pumo.api.token')).toBe('fresh-jwt');

    await mod.writeSessionToken('');
    expect(local.map.has('pumo.api.token')).toBe(false);
    expect(session.map.has('pumo.api.token')).toBe(false);
  });

  it('falls back to sessionStorage when localStorage throws', /** Verifies private-mode fallback. @returns Promise settling after assertions. */ async () => {
    const local = createMemoryStorage(true);
    const session = createMemoryStorage(false);
    Object.defineProperty(globalThis, 'localStorage', {
      writable: true,
      configurable: true,
      value: local.storage,
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      writable: true,
      configurable: true,
      value: session.storage,
    });
    vi.doMock(
      './runtime',
      /** Mocks web runtime. @returns Mock module. */ () => ({
        isNativeMobile: false,
      }),
    );

    const mod = await import('./session-storage');
    await mod.writeSessionToken('fallback-jwt');
    expect(await mod.readSessionToken()).toBe('fallback-jwt');
    await mod.writeSessionToken('');
    expect(await mod.readSessionToken()).toBe('');
  });

  it('reads, writes and clears Capacitor Preferences first on native shells with WebView fallback', /** Verifies native Preferences integration. @returns Promise settling after assertions. */ async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      writable: true,
      configurable: true,
      value: local.storage,
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      writable: true,
      configurable: true,
      value: session.storage,
    });

    const prefs = new Map<string, string>();
    const get = vi.fn(
      /** Reads native preference key. @param args Key payload. @returns Preference value. */ async ({
        key,
      }: {
        key: string;
      }) => ({ value: prefs.get(key) ?? null }),
    );
    const set = vi.fn(
      /** Writes native preference key. @param args Key and value payload. @returns No value. */ async ({
        key,
        value,
      }: {
        key: string;
        value: string;
      }) => {
        prefs.set(key, value);
      },
    );
    const remove = vi.fn(
      /** Removes native preference key. @param args Key payload. @returns No value. */ async ({
        key,
      }: {
        key: string;
      }) => {
        prefs.delete(key);
      },
    );

    vi.doMock(
      './runtime',
      /** Mocks native runtime. @returns Mock module. */ () => ({
        isNativeMobile: true,
      }),
    );
    vi.doMock(
      '@capacitor/preferences',
      /** Mocks Capacitor Preferences plugin. @returns Mock module. */ () => ({
        Preferences: { get, set, remove },
      }),
    );

    const mod = await import('./session-storage');
    await mod.writeSessionToken('native-jwt');
    expect(set).toHaveBeenCalledWith({
      key: 'pumo.api.token',
      value: 'native-jwt',
    });
    expect(await mod.readSessionToken()).toBe('native-jwt');

    await mod.writeSessionToken('');
    expect(remove).toHaveBeenCalledWith({ key: 'pumo.api.token' });
    expect(await mod.readSessionToken()).toBe('');
  });
});
