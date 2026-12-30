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
    rotateSePayWebhookSecret: vi.fn(),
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
      rotateSePayWebhookSecret: apiMocks.rotateSePayWebhookSecret,
      startSePayOAuth: apiMocks.startSePayOAuth,
    };
  },
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

import { ApiError } from '../../../app/data/api-client';
import {
  WorkspaceContext,
  type WorkspaceContextValue,
} from '../../../app/workspace-context';
import { SEPAY_OAUTH_STORAGE_KEY } from '../../../app/platform/sepay-oauth';
import { completeSePayOAuthOnce, useSePayOAuth } from './useSePayOAuth';

describe(
  'useSePayOAuth',
  /** Groups unit tests for SePay OAuth hook and StrictMode deduplication. @returns No value. */ () => {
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

    it(
      'rotates a registered webhook and clears success on a failed retry',
      /** Checks busy state, status and error handling. @returns Promise settling after both actions. */ async () => {
        const initial = {
          oAuthEnabled: true,
          xePayEnabled: false,
          connected: true,
          connectedAt: '2026-11-23T10:00:00+07:00',
          webhookRegistered: true,
        };
        apiMocks.fetchSePayStatus.mockResolvedValue(initial);
        apiMocks.fetchProviderBankAccounts.mockResolvedValue([]);
        const updated = { ...initial, xePayEnabled: true };
        let finish!: (status: typeof updated) => void;
        apiMocks.rotateSePayWebhookSecret.mockReturnValueOnce(
          new Promise(
            /** Holds the response until the busy state is visible. @param resolve Response resolver. @returns No value. */ (
              resolve,
            ) => {
              finish = resolve;
            },
          ),
        );
        let latest!: ReturnType<typeof useSePayOAuth>;
        /** Captures the latest hook state. @returns No visible content. */
        function RotationHarness() {
          latest = useSePayOAuth({
            token: 'jwt-rotate',
            sources: [],
            refreshAfterWrite: apiMocks.refreshAfterWrite,
          });
          return null;
        }
        await act(
          /** Loads the connected account. @returns Promise settling after mount. */ async () => {
            root.render(createElement(RotationHarness));
          },
        );
        let rotation!: Promise<void>;
        await act(
          /** Starts rotation. @returns Promise settling after rendering. */ async () => {
            rotation = latest.rotateWebhookSecret();
          },
        );
        expect(latest.rotating).toBe(true);
        expect(latest.sePayBusy).toBe(true);
        expect(apiMocks.rotateSePayWebhookSecret).toHaveBeenCalledWith(
          'jwt-rotate',
        );
        await act(
          /** Completes the pending rotation. @returns Promise settling after success. */ async () => {
            finish(updated);
            await rotation;
          },
        );
        expect(latest.sePayStatus).toEqual(updated);
        expect(latest.webhookRotated).toBe(true);
        expect(latest.sePayBusy).toBe(false);
        expect(latest.error).toBe('');

        const message = 'Chưa đổi được khóa webhook SePay.';
        apiMocks.rotateSePayWebhookSecret.mockRejectedValueOnce(
          new ApiError(502, message),
        );
        await act(latest.rotateWebhookSecret);
        expect(latest.error).toBe(message);
        expect(latest.webhookRotated).toBe(false);
        expect(latest.sePayBusy).toBe(false);
        expect(latest.sePayStatus).toEqual(updated);
        expect(apiMocks.disconnectSePayConnection).not.toHaveBeenCalled();
        expect(apiMocks.fetchProviderBankAccounts).toHaveBeenCalledTimes(1);
      },
    );

    it(
      'opens the SePay authorize URL and completes once on success',
      /** Verifies popup navigation to authorizeUrl, single token exchange and status/account refresh. @returns Promise settling after assertions. */ async () => {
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
            root.render(
              createElement(StrictMode, null, createElement(Harness)),
            );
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
      },
    );

    it(
      'surfaces a cancelled or failed OAuth result without completing',
      /** Verifies denied OAuth callback surfaces the error without invoking completeSePayOAuth. @returns Promise settling after assertions. */ async () => {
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
        vi.spyOn(window, 'open').mockReturnValue(
          fakePopup as unknown as Window,
        );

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
      },
    );

    it(
      'ignores a duplicate OAuth code already handled',
      /** Verifies completeSePayOAuthOnce deduplicates concurrent calls and pending redirect storage does not exchange twice under StrictMode. @returns Promise settling after assertions. */ async () => {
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
          return createElement(
            'div',
            null,
            state.loading ? 'loading' : 'ready',
          );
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
      },
    );

    it(
      'ignores stale XePay account responses when switching XePay to SePay (B6.1)',
      /** Verifies providerRequestSeqRef drops late XePay responses after switching to SePay. @returns Promise settling after assertions. */ async () => {
        apiMocks.fetchSePayStatus.mockResolvedValue({
          oAuthEnabled: true,
          xePayEnabled: true,
          connected: true,
          connectedAt: '2026-11-23T10:00:00+07:00',
          webhookRegistered: true,
        });

        let resolveXePay!: (
          rows: {
            id: string;
            name: string;
            balanceVnd: number;
            hasAuthoritativeBalance: boolean;
          }[],
        ) => void;
        apiMocks.fetchProviderBankAccounts
          // Initial load on SePay
          .mockResolvedValueOnce([
            {
              id: 'sepay-init',
              name: 'SePay Ban Đầu',
              balanceVnd: 0,
              hasAuthoritativeBalance: false,
            },
          ])
          // Slow XePay switch response
          .mockImplementationOnce(
            /** Returns a slow deferred XePay response. @returns Deferred account list promise. */ () =>
              new Promise(
                /** Captures resolver for slow XePay response. @param resolve Promise resolver. @returns No value. */ (
                  resolve,
                ) => {
                  resolveXePay = resolve;
                },
              ),
          )
          // Fast SePay switch-back response
          .mockResolvedValueOnce([
            {
              id: 'sepay-fresh',
              name: 'SePay Mới Nhất',
              balanceVnd: 0,
              hasAuthoritativeBalance: false,
            },
          ]);

        let latest!: ReturnType<typeof useSePayOAuth>;
        /** Renders useSePayOAuth harness for race test. @returns Placeholder element. */
        function RaceHarness() {
          latest = useSePayOAuth({
            token: 'jwt-race',
            sources: [],
            refreshAfterWrite: apiMocks.refreshAfterWrite,
          });
          return createElement('div', null, latest.provider);
        }

        await act(
          /** Mounts harness and waits for initial SePay accounts. @returns Promise settling after mount. */ async () => {
            root.render(createElement(RaceHarness));
            await Promise.resolve();
            await Promise.resolve();
          },
        );
        expect(latest.accounts[0]?.id).toBe('sepay-init');

        // Start switching to XePay (slow), flush render so provider === 'xepay', then switch back to SePay (fast).
        let xePaySwitch!: Promise<void>;
        await act(
          /** Starts slow XePay provider switch and flushes state update. @returns Promise settling after render. */ async () => {
            xePaySwitch = latest.switchProvider('xepay');
            await Promise.resolve();
          },
        );
        expect(latest.provider).toBe('xepay');
        await act(
          /** Switches back to SePay while XePay request is still pending. @returns Promise settling after SePay resolves. */ async () => {
            await latest.switchProvider('sepay');
          },
        );
        expect(latest.provider).toBe('sepay');
        expect(
          latest.accounts.map(
            /** Reads option ID. @param item Account option. @returns Account ID. */ (
              item,
            ) => item.id,
          ),
        ).toEqual(['sepay-fresh']);

        // Late XePay response settles after SePay -> must NOT overwrite SePay accounts.
        await act(
          /** Resolves stale XePay promise and verifies state stays on SePay. @returns Promise settling after stale promise. */ async () => {
            resolveXePay([
              {
                id: 'xepay-stale',
                name: 'XePay Cũ',
                balanceVnd: 500_000,
                hasAuthoritativeBalance: true,
              },
            ]);
            await xePaySwitch;
          },
        );
        expect(latest.provider).toBe('sepay');
        expect(
          latest.accounts.map(
            /** Reads option ID. @param item Account option. @returns Account ID. */ (
              item,
            ) => item.id,
          ),
        ).toEqual(['sepay-fresh']);
      },
    );

    it(
      'calls WorkspaceContext clearSession(token) when a provider API call returns 401 (B6.2)',
      /** Verifies 401 responses invoke clearSession with the active token. @returns Promise settling after assertions. */ async () => {
        const clearSession = vi.fn(
          /** Resolves clearSession spy. @returns Resolved promise. */ async () =>
            undefined,
        );
        const workspaceValue: WorkspaceContextValue = {
          state: null,
          account: null,
          ledger: null,
          token: 'jwt-401-sepay',
          loading: false,
          error: '',
          errorPhase: '',
          stale: false,
          staleMessage: '',
          pendingRecovery: null,
          migrationRaw: null,
          reload:
            /** No-op reload stub. @returns Resolved promise. */ async () =>
              undefined,
          refreshAfterWrite: apiMocks.refreshAfterWrite,
          clearSession,
          upgrade:
            /** No-op upgrade stub. @returns Resolved promise. */ async () =>
              undefined,
          dispatchAccount:
            /** Rejects unexpected account dispatch. @returns Never resolves. */ async () => {
              throw new Error('Unexpected');
            },
          dispatchFinance:
            /** Rejects unexpected finance dispatch. @returns Never resolves. */ async () => {
              throw new Error('Unexpected');
            },
          dispatchRecurring:
            /** No-op recurring stub. @returns Resolved promise. */ async () =>
              undefined,
          recordQuickExpense:
            /** Rejects unexpected quick expense. @returns Never resolves. */ async () => {
              throw new Error('Unexpected');
            },
          recordQuickAllocation:
            /** Rejects unexpected quick allocation. @returns Never resolves. */ async () => {
              throw new Error('Unexpected');
            },
          reset: /** No-op reset stub. @returns Resolved promise. */ async () =>
            undefined,
        };

        apiMocks.fetchSePayStatus.mockResolvedValue({
          oAuthEnabled: true,
          xePayEnabled: true,
          connected: true,
          connectedAt: '2026-11-23T10:00:00+07:00',
          webhookRegistered: true,
        });
        apiMocks.fetchProviderBankAccounts.mockRejectedValueOnce(
          new ApiError(401, 'Phiên đăng nhập hết hạn.'),
        );

        /** Mounts useSePayOAuth inside WorkspaceContext to observe 401 session clearing. @returns Placeholder element. */
        function UnauthorizedHarness() {
          const state = useSePayOAuth({
            token: 'jwt-401-sepay',
            sources: [],
            refreshAfterWrite: apiMocks.refreshAfterWrite,
          });
          return createElement('div', null, state.error || 'ok');
        }

        await act(
          /** Mounts harness and waits for initial 401 rejection handling. @returns Promise settling after rejection. */ async () => {
            root.render(
              createElement(
                WorkspaceContext,
                { value: workspaceValue },
                createElement(UnauthorizedHarness),
              ),
            );
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
          },
        );

        expect(clearSession).toHaveBeenCalledTimes(1);
        expect(clearSession).toHaveBeenCalledWith('jwt-401-sepay');
      },
    );
  },
);
