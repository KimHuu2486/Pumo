/**
 * Purpose: Verify useSePayOAuth popup authorization, error/cancellation handling, and single-exchange StrictMode deduplication.
 * @vitest-environment happy-dom
 */
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(
  /** Creates hoisted spies for SePay ledger API calls. @returns Mocked API functions. */ () => ({
    refreshAfterWrite: vi.fn().mockResolvedValue(undefined),
    completeSePayOAuth: vi.fn(),
    disconnectSePayConnection: vi.fn(),
    fetchProviderBankAccounts: vi.fn(),
    fetchSePayStatus: vi.fn(),
    startSePayOAuth: vi.fn(),
  }),
);

vi.mock(
  '../../../app/data/api-client',
  /** Enables apiMode for SePay OAuth hook tests. @returns Mock api-client module. */ async () => {
    const actual = await vi.importActual<
      typeof import('../../../app/data/api-client')
    >('../../../app/data/api-client');
    return {
      ...actual,
      apiMode: true,
    };
  },
);

vi.mock(
  '../../../app/adapters/http/ledger-api',
  /** Redirects SePay API helpers to Vitest spies. @returns Mock ledger-api module. */ async () => {
    const actual = await vi.importActual<
      typeof import('../../../app/adapters/http/ledger-api')
    >('../../../app/adapters/http/ledger-api');
    return {
      ...actual,
      completeSePayOAuth: apiMocks.completeSePayOAuth,
      disconnectSePayConnection: apiMocks.disconnectSePayConnection,
      fetchProviderBankAccounts: apiMocks.fetchProviderBankAccounts,
      fetchSePayStatus: apiMocks.fetchSePayStatus,
      startSePayOAuth: apiMocks.startSePayOAuth,
    };
  },
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

import { SEPAY_OAUTH_STORAGE_KEY } from '../../../app/platform/sepay-oauth';
import { completeSePayOAuthOnce, useSePayOAuth } from './useSePayOAuth';

describe('useSePayOAuth', /** Groups unit tests for SePay OAuth hook and StrictMode deduplication. @returns No value. */ () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(
    /** Resets mocks, storage and DOM container before each test. @returns No value. */ () => {
      vi.clearAllMocks();
      localStorage.clear();
      sessionStorage.clear();
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    },
  );

  afterEach(
    /** Unmounts test component and restores global stubs after each test. @returns No value. */ () => {
      act(
        /** Unmounts React tree. @returns No value. */ () => {
          root.unmount();
        },
      );
      container.remove();
      vi.restoreAllMocks();
    },
  );

  it('opens the SePay authorize URL and completes once on success', /** Verifies popup navigation to authorizeUrl, single token exchange and status/account refresh. @returns Promise settling after assertions. */ async () => {
    apiMocks.fetchSePayStatus.mockResolvedValue({
      oAuthEnabled: true,
      xePayEnabled: false,
      connected: false,
      connectedAt: null,
      webhookRegistered: false,
    });
    apiMocks.startSePayOAuth.mockResolvedValue({
      authorizeUrl: 'https://sepay.example.test/oauth/authorize?state=s1',
      state: 's1',
    });
    apiMocks.completeSePayOAuth.mockResolvedValue({
      oAuthEnabled: true,
      xePayEnabled: false,
      connected: true,
      connectedAt: '2026-11-23T10:00:00+07:00',
      webhookRegistered: true,
    });
    apiMocks.fetchProviderBankAccounts.mockResolvedValue([
      {
        id: 'sepay-acc-1',
        name: 'OCB 1234',
        balanceVnd: 0,
        hasAuthoritativeBalance: false,
      },
    ]);

    const fakePopup = {
      closed: false,
      location: { href: 'about:blank' },
      close: vi.fn(
        /** Marks popup closed. @returns No value. */ () => {
          fakePopup.closed = true;
        },
      ),
    };
    const openSpy = vi
      .spyOn(window, 'open')
      .mockReturnValue(fakePopup as unknown as Window);

    let latest!: ReturnType<typeof useSePayOAuth>;
    /** Test harness rendering hook state. @returns Empty placeholder node. */
    function Harness() {
      latest = useSePayOAuth({
        token: 'jwt-sepay',
        sources: [],
        refreshAfterWrite: apiMocks.refreshAfterWrite,
      });
      return createElement('div', null, latest.error || 'ok');
    }

    await act(
      /** Mounts harness under StrictMode to verify double-effect resilience. @returns Promise settling after initial fetch. */ async () => {
        root.render(createElement(StrictMode, null, createElement(Harness)));
        await Promise.resolve();
        await Promise.resolve();
      },
    );

    let connectPromise!: Promise<void>;
    await act(
      /** Initiates SePay popup authorization. @returns Promise settling after startSePayOAuth resolves. */ async () => {
        connectPromise = latest.connectSePay();
        await Promise.resolve();
        await Promise.resolve();
      },
    );

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(fakePopup.location.href).toBe(
      'https://sepay.example.test/oauth/authorize?state=s1',
    );

    // Deliver callback via window message twice to confirm single completion
    await act(
      /** Dispatches duplicate postMessage callback payloads. @returns Promise settling after OAuth completion. */ async () => {
        const payload = {
          type: 'pumo-sepay-oauth',
          code: 'auth-code-1',
          state: 's1',
        };
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: window.location.origin,
            data: payload,
          }),
        );
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: window.location.origin,
            data: payload,
          }),
        );
        await connectPromise;
      },
    );

    expect(apiMocks.completeSePayOAuth).toHaveBeenCalledTimes(1);
    expect(latest.sePayStatus?.connected).toBe(true);
    expect(latest.accounts).toHaveLength(1);
    expect(latest.accountId).toBe('sepay-acc-1');
    // R2-WEB-01 (#136): both successful writes refresh the authoritative snapshot.
    expect(apiMocks.refreshAfterWrite).toHaveBeenCalledTimes(1);
    await act(
      /** Disconnects OAuth and waits for the workspace refresh. @returns Promise settling after disconnect. */
      async () => {
        await latest.disconnectSePay();
      },
    );
    expect(apiMocks.disconnectSePayConnection).toHaveBeenCalledTimes(1);
    expect(apiMocks.refreshAfterWrite).toHaveBeenCalledTimes(2);
    expect(
      apiMocks.completeSePayOAuth.mock.invocationCallOrder[0],
    ).toBeLessThan(apiMocks.refreshAfterWrite.mock.invocationCallOrder[0]!);
    expect(
      apiMocks.disconnectSePayConnection.mock.invocationCallOrder[0],
    ).toBeLessThan(apiMocks.refreshAfterWrite.mock.invocationCallOrder[1]!);
  });

  it('surfaces a cancelled or failed OAuth result without completing', /** Verifies denied OAuth callback surfaces the error without invoking completeSePayOAuth. @returns Promise settling after assertions. */ async () => {
    apiMocks.fetchSePayStatus.mockResolvedValue({
      oAuthEnabled: true,
      xePayEnabled: false,
      connected: false,
      connectedAt: null,
      webhookRegistered: false,
    });
    apiMocks.startSePayOAuth.mockResolvedValue({
      authorizeUrl: 'https://sepay.example.test/oauth/authorize?state=s2',
      state: 's2',
    });

    const fakePopup = {
      closed: false,
      location: { href: 'about:blank' },
      close: vi.fn(),
    };
    vi.spyOn(window, 'open').mockReturnValue(fakePopup as unknown as Window);

    let latest!: ReturnType<typeof useSePayOAuth>;
    /** Test harness rendering hook state. @returns Empty placeholder node. */
    function Harness() {
      latest = useSePayOAuth({
        token: 'jwt-sepay',
        sources: [],
        refreshAfterWrite: apiMocks.refreshAfterWrite,
      });
      return createElement('div', null, latest.error);
    }

    await act(
      /** Mounts harness and waits for initial status. @returns Promise settling after mount. */ async () => {
        root.render(createElement(Harness));
        await Promise.resolve();
        await Promise.resolve();
      },
    );

    const refreshCallsBeforeCancellation =
      apiMocks.refreshAfterWrite.mock.calls.length;
    let connectPromise!: Promise<void>;
    await act(
      /** Starts OAuth flow. @returns Promise settling after startSePayOAuth resolves. */ async () => {
        connectPromise = latest.connectSePay();
        await Promise.resolve();
        await Promise.resolve();
      },
    );

    await act(
      /** Dispatches access_denied OAuth error callback. @returns Promise settling after error handling. */ async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: window.location.origin,
            data: {
              type: 'pumo-sepay-oauth',
              error: 'access_denied',
              errorDescription: 'Người dùng đã hủy cấp quyền',
            },
          }),
        );
        await connectPromise;
      },
    );

    expect(apiMocks.completeSePayOAuth).not.toHaveBeenCalled();
    expect(latest.error).toContain('Người dùng đã hủy cấp quyền');
    expect(latest.authorizing).toBe(false);
    expect(apiMocks.refreshAfterWrite).toHaveBeenCalledTimes(
      refreshCallsBeforeCancellation,
    );
  });

  it('ignores a duplicate OAuth code already handled', /** Verifies completeSePayOAuthOnce deduplicates concurrent calls and pending redirect storage does not exchange twice under StrictMode. @returns Promise settling after assertions. */ async () => {
    let resolveExchange!: (value: unknown) => void;
    apiMocks.completeSePayOAuth.mockImplementation(
      /** Returns a controlled promise for concurrency deduplication assertions. @returns Deferred promise. */ () =>
        new Promise(
          /** Captures the promise resolver for controlled completion. @param resolve Promise resolver callback. @returns No value. */ (
            resolve,
          ) => {
            resolveExchange = resolve;
          },
        ),
    );

    const p1 = completeSePayOAuthOnce(
      'jwt-dedup',
      'dup-code-99',
      'state-99',
      'https://app.test/cb',
    );
    const p2 = completeSePayOAuthOnce(
      'jwt-dedup',
      'dup-code-99',
      'state-99',
      'https://app.test/cb',
    );
    expect(p1).toBe(p2);
    expect(apiMocks.completeSePayOAuth).toHaveBeenCalledTimes(1);

    resolveExchange({
      oAuthEnabled: true,
      xePayEnabled: false,
      connected: true,
      connectedAt: '2026-11-23T10:00:00+07:00',
      webhookRegistered: true,
    });
    await p1;

    // Also verify StrictMode double-mount with a stored redirect callback only calls completeSePayOAuth once total
    localStorage.setItem(
      SEPAY_OAUTH_STORAGE_KEY,
      JSON.stringify({
        type: 'pumo-sepay-oauth',
        code: 'dup-code-99',
        state: 'state-99',
        ts: Date.now(),
      }),
    );
    apiMocks.fetchProviderBankAccounts.mockResolvedValue([]);

    /** StrictMode mount harness consuming stored OAuth result. @returns Placeholder element. */
    function RedirectHarness() {
      const state = useSePayOAuth({
        token: 'jwt-dedup',
        sources: [],
        refreshAfterWrite: apiMocks.refreshAfterWrite,
      });
      return createElement('div', null, state.loading ? 'loading' : 'ready');
    }

    await act(
      /** Renders under StrictMode to verify pending redirect is not exchanged twice. @returns Promise settling after mount effects. */ async () => {
        root.render(
          createElement(StrictMode, null, createElement(RedirectHarness)),
        );
        await Promise.resolve();
        await Promise.resolve();
      },
    );

    expect(apiMocks.completeSePayOAuth).toHaveBeenCalledTimes(1);
    expect(apiMocks.refreshAfterWrite).toHaveBeenCalled();
  });
});
