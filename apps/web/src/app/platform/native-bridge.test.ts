/** Purpose: Verify Capacitor native shell initialization, hardware Back button routing, warm/cold-start OAuth deep links and camera capture. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;

describe('native-bridge', /** Verifies Capacitor native hardware bridge behavior. @returns No value. */ () => {
  afterEach(
    /** Restores mocks and global DOM stubs after each test. @returns No value. */ () => {
      vi.resetModules();
      vi.doUnmock('./runtime');
      vi.doUnmock('./sepay-oauth');
      vi.doUnmock('@capacitor/app');
      vi.doUnmock('@capacitor/camera');
      vi.doUnmock('@capacitor/status-bar');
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
    },
  );

  it('does nothing on web and returns null for native camera capture', /** Verifies web no-op safety. @returns Promise settling after assertions. */ async () => {
    const addListener = vi.fn();
    const getLaunchUrl = vi.fn();
    vi.doMock(
      './runtime',
      /** Mocks web runtime. @returns Mock module. */ () => ({
        isNativeMobile: false,
      }),
    );
    vi.doMock(
      '@capacitor/app',
      /** Mocks Capacitor App. @returns Mock module. */ () => ({
        App: { addListener, getLaunchUrl, minimizeApp: vi.fn() },
      }),
    );
    vi.doMock(
      '@capacitor/status-bar',
      /** Mocks StatusBar plugin. @returns Mock module. */ () => ({
        StatusBar: { setStyle: vi.fn(), setBackgroundColor: vi.fn() },
        Style: { Light: 'LIGHT' },
      }),
    );
    vi.doMock(
      '@capacitor/camera',
      /** Mocks Camera plugin. @returns Mock module. */ () => ({
        Camera: { getPhoto: vi.fn() },
        CameraResultType: { DataUrl: 'dataUrl' },
        CameraSource: { Prompt: 'PROMPT' },
      }),
    );

    const bridge = await import('./native-bridge');
    bridge.initializeNativeMobileShell();
    expect(addListener).not.toHaveBeenCalled();
    expect(getLaunchUrl).not.toHaveBeenCalled();
    expect(await bridge.captureNativeCameraPhoto()).toBeNull();
  });

  it('configures StatusBar, handles backButton, appUrlOpen, cold-start getLaunchUrl and camera capture on native shells', /** Verifies full native lifecycle and cold-start OAuth deep link handling. @returns Promise settling after assertions. */ async () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const minimizeApp = vi.fn(
      /** Resolves app minimization. @returns Promise. */ async () => undefined,
    );
    const addListener = vi.fn(
      /** Stores Capacitor listener callback. @param name Event name. @param handler Callback. @returns Promise. */ async (
        name: string,
        handler: (event: unknown) => void,
      ) => {
        listeners.set(name, handler);
        return { remove: vi.fn() };
      },
    );
    const getLaunchUrl = vi.fn(
      /** Returns a cold-start SePay OAuth deep link. @returns Launch URL result. */ async () => ({
        url: 'vn.pumo.finance://oauth/sepay?code=cold-1&state=cold-s',
      }),
    );
    const setStyle = vi.fn(
      /** Resolves style update. @returns Promise. */ async () => undefined,
    );
    const setBackgroundColor = vi.fn(
      /** Resolves background update. @returns Promise. */ async () =>
        undefined,
    );
    const getPhoto = vi.fn(
      /** Returns mock captured receipt image data URL. @returns Photo payload. */ async () => ({
        dataUrl: 'data:image/jpeg;base64,ZmFrZQ==',
      }),
    );
    const captureUrl = vi.fn(
      /** Matches SePay deep links. @param url Deep link URL. @returns Match flag. */ (
        url: string,
      ) => url.startsWith('vn.pumo.finance://oauth/sepay'),
    );

    const historyBack = vi.fn();
    const mockLocation = { hash: '#/wallets/transactions' };
    let openDialog: { close: ReturnType<typeof vi.fn> } | null = null;

    Object.defineProperty(globalThis, 'window', {
      writable: true,
      configurable: true,
      value: {
        location: mockLocation,
        history: { back: historyBack },
      },
    });
    Object.defineProperty(globalThis, 'document', {
      writable: true,
      configurable: true,
      value: {
        querySelector:
          /** Returns open dialog stub when present. @returns Dialog or null. */ () =>
            openDialog,
      },
    });

    vi.doMock(
      './runtime',
      /** Mocks native runtime. @returns Mock module. */ () => ({
        isNativeMobile: true,
      }),
    );
    vi.doMock(
      './sepay-oauth',
      /** Mocks SePay URL capture helper. @returns Mock module. */ () => ({
        captureSePayOAuthCallbackFromUrl: captureUrl,
      }),
    );
    vi.doMock(
      '@capacitor/app',
      /** Mocks Capacitor App. @returns Mock module. */ () => ({
        App: { addListener, getLaunchUrl, minimizeApp },
      }),
    );
    vi.doMock(
      '@capacitor/status-bar',
      /** Mocks StatusBar plugin. @returns Mock module. */ () => ({
        StatusBar: { setStyle, setBackgroundColor },
        Style: { Light: 'LIGHT' },
      }),
    );
    vi.doMock(
      '@capacitor/camera',
      /** Mocks Camera plugin. @returns Mock module. */ () => ({
        Camera: { getPhoto },
        CameraResultType: { DataUrl: 'dataUrl' },
        CameraSource: { Prompt: 'PROMPT' },
      }),
    );

    const bridge = await import('./native-bridge');
    bridge.initializeNativeMobileShell();
    // Second call is idempotent.
    bridge.initializeNativeMobileShell();
    await Promise.resolve();
    await Promise.resolve();

    expect(setStyle).toHaveBeenCalledTimes(1);
    expect(setBackgroundColor).toHaveBeenCalledWith({ color: '#ffffff' });
    expect(getLaunchUrl).toHaveBeenCalledTimes(1);
    expect(captureUrl).toHaveBeenCalledWith(
      'vn.pumo.finance://oauth/sepay?code=cold-1&state=cold-s',
    );
    expect(mockLocation.hash).toBe('#/wallets/sources');

    // Warm appUrlOpen deep link
    mockLocation.hash = '#/overview';
    listeners.get('appUrlOpen')?.({
      url: 'vn.pumo.finance://oauth/sepay?code=warm-2&state=warm-s',
    });
    expect(mockLocation.hash).toBe('#/wallets/sources');

    // Back button closes open modal first
    const closeSpy = vi.fn();
    openDialog = { close: closeSpy };
    listeners.get('backButton')?.({ canGoBack: true });
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(historyBack).not.toHaveBeenCalled();

    // Back button navigates history on nested route
    openDialog = null;
    mockLocation.hash = '#/wallets/transactions?sourceId=1';
    listeners.get('backButton')?.({ canGoBack: true });
    expect(historyBack).toHaveBeenCalledTimes(1);

    // Back button minimizes app on root route
    mockLocation.hash = '#/overview';
    listeners.get('backButton')?.({ canGoBack: true });
    expect(minimizeApp).toHaveBeenCalledTimes(1);

    // Native camera photo capture
    expect(await bridge.captureNativeCameraPhoto()).toBe(
      'data:image/jpeg;base64,ZmFrZQ==',
    );
  });
});
