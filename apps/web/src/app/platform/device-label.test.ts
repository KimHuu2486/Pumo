/** Purpose: Verify Vietnamese browser, OS, Brave async and Capacitor native device label detection. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const originalNavigator = globalThis.navigator;

/** Replaces `globalThis.navigator` with a custom mock descriptor.
 * @param nav Mock navigator object or undefined.
 * @returns No value.
 */
function setNavigator(nav: unknown): void {
  Object.defineProperty(globalThis, 'navigator', {
    writable: true,
    configurable: true,
    value: nav,
  });
}

describe('device-label detection', /** Verifies sync and async device label formatting. @returns No value. */ () => {
  afterEach(
    /** Restores original navigator and module mocks. @returns No value. */ () => {
      vi.resetModules();
      vi.doUnmock('./runtime');
      setNavigator(originalNavigator);
    },
  );

  it('detects Chrome, Edge, Firefox, Safari and Brave across desktop and mobile platforms', /** Verifies web browser/OS labeling. @returns Promise settling after assertions. */ async () => {
    vi.doMock(
      './runtime',
      /** Mocks web runtime. @returns Mock module. */ () => ({
        isNativeMobile: false,
      }),
    );
    const { detectDeviceLabel, detectDeviceLabelSync } =
      await import('./device-label');

    setNavigator({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
    });
    expect(detectDeviceLabelSync()).toBe('Chrome trên Windows');

    setNavigator({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/130.0 Edg/130.0',
    });
    expect(detectDeviceLabelSync()).toBe('Edge trên Windows');

    setNavigator({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Gecko/20100101 Firefox/131.0',
    });
    expect(detectDeviceLabelSync()).toBe('Firefox trên macOS');

    setNavigator({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1',
    });
    expect(detectDeviceLabelSync()).toBe('Safari trên iPhone');

    setNavigator({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
      brave: {
        isBrave: /** Resolves true for Brave. @returns True. */ async () =>
          true,
      },
    });
    expect(await detectDeviceLabel()).toBe('Brave trên Android');

    setNavigator(undefined);
    expect(detectDeviceLabelSync()).toBe('Trình duyệt Web');
    expect(await detectDeviceLabel()).toBe('Trình duyệt Web');
  });

  it('formats Capacitor native Android and iOS app shell labels', /** Verifies native shell labeling. @returns Promise settling after assertions. */ async () => {
    vi.doMock(
      './runtime',
      /** Mocks native runtime. @returns Mock module. */ () => ({
        isNativeMobile: true,
      }),
    );
    const { detectDeviceLabelSync } = await import('./device-label');

    setNavigator({
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8)',
    });
    expect(detectDeviceLabelSync()).toBe('Ứng dụng Pumo (Android)');

    setNavigator({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1)',
    });
    expect(detectDeviceLabelSync()).toBe('Ứng dụng Pumo (iOS)');
  });
});
