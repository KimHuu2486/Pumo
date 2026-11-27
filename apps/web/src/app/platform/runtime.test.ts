/** Purpose: Verify Capacitor runtime platform detection, standalone PWA detection and API URL resolution. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const originalWindow = globalThis.window;

describe('platform runtime detection', /** Verifies Web, PWA and Native runtime helpers. @returns No value. */ () => {
  afterEach(
    /** Restores mocks and globals after each test. @returns No value. */ () => {
      vi.unstubAllEnvs();
      vi.resetModules();
      vi.doUnmock('@capacitor/core');
      Object.defineProperty(globalThis, 'window', {
        writable: true,
        configurable: true,
        value: originalWindow,
      });
    },
  );

  it('resolves relative URLs on web using VITE_PUMO_API_BASE_URL while leaving absolute URLs untouched', /** Verifies configured API base URL handling. @returns Promise settling after assertions. */ async () => {
    vi.stubEnv('VITE_PUMO_API_BASE_URL', 'https://api.pumo.vn///');
    vi.doMock(
      '@capacitor/core',
      /** Mocks web Capacitor runtime. @returns Mock module. */ () => ({
        Capacitor: {
          isNativePlatform: /** Returns web flag. @returns False. */ () =>
            false,
          getPlatform:
            /** Returns web platform. @returns Platform string. */ () => 'web',
        },
      }),
    );

    const runtime = await import('./runtime');
    expect(runtime.isNativeMobile).toBe(false);
    expect(runtime.runtimePlatform).toBe('web');
    expect(runtime.apiBaseUrl).toBe('https://api.pumo.vn');
    expect(runtime.resolveApiUrl('/api/v1/health')).toBe(
      'https://api.pumo.vn/api/v1/health',
    );
    expect(runtime.resolveApiUrl('api/v1/health')).toBe(
      'https://api.pumo.vn/api/v1/health',
    );
    expect(runtime.resolveApiUrl('https://other.example/x')).toBe(
      'https://other.example/x',
    );
  });

  it('defaults to Android emulator and iOS loopback hosts on native builds when env URL is empty', /** Verifies native fallback base URLs. @returns Promise settling after assertions. */ async () => {
    vi.stubEnv('VITE_PUMO_API_BASE_URL', '');
    vi.doMock(
      '@capacitor/core',
      /** Mocks Android Capacitor runtime. @returns Mock module. */ () => ({
        Capacitor: {
          isNativePlatform: /** Returns native flag. @returns True. */ () =>
            true,
          getPlatform:
            /** Returns android platform. @returns Platform string. */ () =>
              'android',
        },
      }),
    );
    const androidRuntime = await import('./runtime');
    expect(androidRuntime.isNativeMobile).toBe(true);
    expect(androidRuntime.apiBaseUrl).toBe('http://10.0.2.2:3001');
    expect(androidRuntime.resolveApiUrl('/api/v1/ping')).toBe(
      'http://10.0.2.2:3001/api/v1/ping',
    );
    expect(androidRuntime.isStandalonePwa()).toBe(false);

    vi.resetModules();
    vi.doMock(
      '@capacitor/core',
      /** Mocks iOS Capacitor runtime. @returns Mock module. */ () => ({
        Capacitor: {
          isNativePlatform: /** Returns native flag. @returns True. */ () =>
            true,
          getPlatform:
            /** Returns ios platform. @returns Platform string. */ () => 'ios',
        },
      }),
    );
    const iosRuntime = await import('./runtime');
    expect(iosRuntime.apiBaseUrl).toBe('http://127.0.0.1:3001');
  });

  it('detects installed standalone PWA via display-mode media query or iOS navigator.standalone', /** Verifies PWA standalone detection. @returns Promise settling after assertions. */ async () => {
    vi.stubEnv('VITE_PUMO_API_BASE_URL', '');
    vi.doMock(
      '@capacitor/core',
      /** Mocks web Capacitor runtime. @returns Mock module. */ () => ({
        Capacitor: {
          isNativePlatform: /** Returns web flag. @returns False. */ () =>
            false,
          getPlatform:
            /** Returns web platform. @returns Platform string. */ () => 'web',
        },
      }),
    );
    const runtime = await import('./runtime');

    Object.defineProperty(globalThis, 'window', {
      writable: true,
      configurable: true,
      value: {
        matchMedia:
          /** Returns standalone media match. @returns MediaQueryList mock. */ () => ({
            matches: true,
          }),
        navigator: {},
      },
    });
    expect(runtime.isStandalonePwa()).toBe(true);

    Object.defineProperty(globalThis, 'window', {
      writable: true,
      configurable: true,
      value: {
        matchMedia:
          /** Returns non-standalone media match. @returns MediaQueryList mock. */ () => ({
            matches: false,
          }),
        navigator: { standalone: true },
      },
    });
    expect(runtime.isStandalonePwa()).toBe(true);

    Object.defineProperty(globalThis, 'window', {
      writable: true,
      configurable: true,
      value: {
        matchMedia:
          /** Returns non-standalone media match. @returns MediaQueryList mock. */ () => ({
            matches: false,
          }),
        navigator: { standalone: false },
      },
    });
    expect(runtime.isStandalonePwa()).toBe(false);
  });
});
