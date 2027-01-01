/** Purpose: Encapsulate SePay OAuth 2.0 popup/redirect authorization, StrictMode deduplication and provider account loading. */
import { shouldUseSameTabOAuth } from '../../../app/platform/runtime';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  completeSePayOAuth,
  disconnectSePayConnection,
  fetchProviderBankAccounts,
  fetchSePayStatus,
  rotateSePayWebhookSecret,
  startSePayOAuth,
  type ApiSePayStatusDto,
} from '../../../app/adapters/http/ledger-api';
import { ApiError, apiMode } from '../../../app/data/api-client';
import { WorkspaceContext } from '../../../app/workspace-context';
import type { LedgerSource } from '../../../app/models/index';
import {
  clearPendingSePayOAuthResult,
  consumePendingSePayOAuthResult,
  getSePayRedirectUri,
  parseSePayOAuthPayload,
  SEPAY_OAUTH_CHANNEL,
  SEPAY_OAUTH_STORAGE_KEY,
  type SePayOAuthCallbackPayload,
} from '../../../app/platform/sepay-oauth';
import { failureMessage, mapProviderAccount } from '../wallet-helpers';
import { catalog, type LinkAccountOption } from '../wallet-types';

let inFlightSePayComplete: {
  key: string;
  promise: Promise<ApiSePayStatusDto>;
} | null = null;

/** Completes one SePay OAuth authorization code exchange while deduplicating concurrent StrictMode or duplicate-event invocations.
 * @param token Active bearer JWT token.
 * @param code Authorization code returned by SePay.
 * @param state Signed OAuth state token.
 * @param redirectUri Registered OAuth redirect URI.
 * @returns Promise resolving to the updated SePay connection status.
 */
export function completeSePayOAuthOnce(
  token: string,
  code: string,
  state: string,
  redirectUri: string,
): Promise<ApiSePayStatusDto> {
  const key = `${code}:${state}`;
  if (inFlightSePayComplete && inFlightSePayComplete.key === key) {
    return inFlightSePayComplete.promise;
  }
  const request = completeSePayOAuth(token, { code, state, redirectUri });
  const slot = { key, promise: request };
  inFlightSePayComplete = slot;
  /** Schedules cleanup of the deduplication slot after settlement.
   * @returns No value.
   */
  function cleanup(): void {
    window.setTimeout(
      /** Clears the completed OAuth promise reference. @returns No value. */ () => {
        if (inFlightSePayComplete === slot) {
          inFlightSePayComplete = null;
        }
      },
      3000,
    );
  }
  void request.then(cleanup, cleanup);
  return request;
}

export interface UseSePayOAuthParams {
  token: string;
  sources: LedgerSource[];
  refreshAfterWrite: () => Promise<void>;
}

/** Manages SePay OAuth status, multi-channel callback completion, provider switching and bank account loading.
 * @param params Active JWT token and current ledger sources for unlinked selection.
 * @returns OAuth state values and action handlers for BankLinkForm.
 */
export function useSePayOAuth({
  token,
  sources,
  refreshAfterWrite,
}: UseSePayOAuthParams) {
  const clearSession = useContext(WorkspaceContext)?.clearSession;
  const providerRequestSeqRef = useRef(0);
  const [provider, setProvider] = useState<'sepay' | 'xepay'>(
    apiMode ? 'sepay' : 'xepay',
  );
  const [sePayStatus, setSePayStatus] = useState<ApiSePayStatusDto | null>(
    null,
  );
  const [accounts, setAccounts] = useState<LinkAccountOption[]>(
    apiMode ? [] : catalog,
  );
  const [accountId, setAccountId] = useState(apiMode ? '' : 'bank-a');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(apiMode);
  const [authorizing, setAuthorizing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [webhookRotated, setWebhookRotated] = useState(false);
  const sePayBusy = loading || authorizing || disconnecting || rotating;
  const oauthCleanupRef = useRef<(() => void) | null>(null);
  const sourcesRef = useRef(sources);
  const handleFailure = useCallback(
    /** Invalidates unauthorized sessions and displays non-stale provider errors.
     * @param failure Rejected provider request.
     * @param requestSeq Optional sequence number to ignore stale non-401 errors.
     * @returns Whether the failure invalidated the session.
     */
    (failure: unknown, requestSeq?: number): boolean => {
      if (failure instanceof ApiError && failure.status === 401) {
        void clearSession?.(token);
        return true;
      }
      if (
        requestSeq === undefined ||
        requestSeq === providerRequestSeqRef.current
      ) {
        setError(failureMessage(failure));
      }
      return false;
    },
    [clearSession, token],
  );

  useEffect(
    /** Keeps the latest source wallet list accessible inside async OAuth callbacks. @returns No value. */ () => {
      sourcesRef.current = sources;
    },
    [sources],
  );

  useEffect(
    /** Cleans up any active OAuth popup listener when the dialog unmounts. @returns Cleanup callback. */ () => {
      return /** Releases popup listener and timer. @returns No value. */ () => {
        oauthCleanupRef.current?.();
        oauthCleanupRef.current = null;
      };
    },
    [],
  );

  /** Finds the first unlinked account identifier in the provided list.
   * @param options Candidate provider accounts.
   * @returns Account identifier or empty string.
   */
  function pickFirstUnlinked(options: LinkAccountOption[]): string {
    return (
      options.find(
        /** Checks whether the provider account is not yet linked. @param item Candidate account. @returns Whether unlinked. */ (
          item,
        ) =>
          !sourcesRef.current.some(
            /** Matches active source wallets linked to the account. @param source Existing source wallet. @returns Whether linked. */ (
              source,
            ) =>
              source.linkedAccountId === item.id && source.status !== 'deleted',
          ),
      )?.id ?? ''
    );
  }

  /** Loads unlinked accounts from the selected banking provider.
   * @param targetProvider Provider identifier (`sepay` or `xepay`).
   * @returns Mapped account options.
   */
  async function fetchProviderAccounts(
    targetProvider: 'sepay' | 'xepay',
  ): Promise<LinkAccountOption[]> {
    const rows = await fetchProviderBankAccounts(token, targetProvider);
    return rows.map(
      /** Maps one provider row. @param row Raw account row. @returns Normalized option. */ (
        row,
      ) => mapProviderAccount(targetProvider, row),
    );
  }

  useEffect(
    /** Synchronizes SePay status, completes any pending redirect OAuth callback and loads initial provider accounts. @returns Cleanup callback when needed. */ () => {
      if (!apiMode) return;
      let cancelled = false;
      const requestSeq = ++providerRequestSeqRef.current;

      /** Loads SePay status, consumes pending OAuth callbacks and fetches provider accounts.
       * @returns Promise settling once initial loading finishes.
       */
      async function loadInitial(): Promise<void> {
        try {
          const pendingResult = consumePendingSePayOAuthResult();
          let status: ApiSePayStatusDto;
          if (pendingResult) {
            setProvider('sepay');
            if (pendingResult.error) {
              setError(
                pendingResult.errorDescription ||
                  `SePay từ chối cấp quyền (${pendingResult.error}).`,
              );
              status = await fetchSePayStatus(token);
            } else if (pendingResult.code && pendingResult.state) {
              setAuthorizing(true);
              try {
                status = await completeSePayOAuthOnce(
                  token,
                  pendingResult.code,
                  pendingResult.state,
                  getSePayRedirectUri(),
                );
                // R2-WEB-01 (#136): refresh wallet reconciliation flags after OAuth.
                await refreshAfterWrite();
              } finally {
                if (!cancelled && requestSeq === providerRequestSeqRef.current)
                  setAuthorizing(false);
              }
            } else {
              setError('Không nhận được mã xác thực OAuth từ SePay.');
              status = await fetchSePayStatus(token);
            }
          } else if (inFlightSePayComplete) {
            setProvider('sepay');
            setAuthorizing(true);
            try {
              status = await inFlightSePayComplete.promise;
              await refreshAfterWrite();
            } finally {
              if (!cancelled && requestSeq === providerRequestSeqRef.current)
                setAuthorizing(false);
            }
          } else {
            status = await fetchSePayStatus(token);
          }

          if (cancelled || requestSeq !== providerRequestSeqRef.current) return;
          setSePayStatus(status);
          const initialProvider: 'sepay' | 'xepay' =
            status.oAuthEnabled || !status.xePayEnabled ? 'sepay' : 'xepay';
          setProvider(initialProvider);
          if (initialProvider === 'xepay' || status.connected) {
            const rows = await fetchProviderBankAccounts(
              token,
              initialProvider,
            );
            if (cancelled || requestSeq !== providerRequestSeqRef.current)
              return;
            const options = rows.map(
              /** Maps one provider row. @param row Raw account row. @returns Normalized option. */ (
                row,
              ) => mapProviderAccount(initialProvider, row),
            );
            setAccounts(options);
            setAccountId(
              options.find(
                /** Checks whether the account is not yet linked. @param item Candidate account. @returns Whether unlinked. */ (
                  item,
                ) =>
                  !sourcesRef.current.some(
                    /** Checks active wallets for an existing link. @param source Existing source wallet. @returns Whether linked. */ (
                      source,
                    ) =>
                      source.linkedAccountId === item.id &&
                      source.status !== 'deleted',
                  ),
              )?.id ?? '',
            );
          }
        } catch (failure: unknown) {
          if (!cancelled) {
            if (handleFailure(failure, requestSeq)) return;
            if (requestSeq !== providerRequestSeqRef.current) return;
            try {
              const fallbackStatus = await fetchSePayStatus(token);
              if (!cancelled && requestSeq === providerRequestSeqRef.current)
                setSePayStatus(fallbackStatus);
            } catch (secondaryFailure) {
              handleFailure(secondaryFailure, requestSeq);
            }
          }
        } finally {
          if (!cancelled && requestSeq === providerRequestSeqRef.current)
            setLoading(false);
        }
      }

      void loadInitial();
      return /** Cancels state updates after unmount. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [token, refreshAfterWrite, handleFailure],
  );

  /** Switches between SePay and XePay providers and loads accounts if ready.
   * @param next Target provider.
   * @returns Promise that settles when the switch finishes.
   */
  async function switchProvider(next: 'sepay' | 'xepay'): Promise<void> {
    if (next === provider || authorizing || disconnecting || rotating) return;
    const requestSeq = ++providerRequestSeqRef.current;
    setWebhookRotated(false);
    setProvider(next);
    setError('');
    setAccounts([]);
    setAccountId('');
    if (!apiMode) return;
    if (next === 'sepay' && !sePayStatus?.connected) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const options = await fetchProviderAccounts(next);
      if (requestSeq !== providerRequestSeqRef.current) return;
      setAccounts(options);
      setAccountId(pickFirstUnlinked(options));
    } catch (failure) {
      handleFailure(failure, requestSeq);
    } finally {
      if (requestSeq === providerRequestSeqRef.current) setLoading(false);
    }
  }

  /** Refreshes the connected user's SePay bank account list.
   * @returns Promise that settles when refresh finishes.
   */
  async function refreshSePayAccounts(): Promise<void> {
    if (sePayBusy) return;
    const requestSeq = ++providerRequestSeqRef.current;
    setWebhookRotated(false);
    setLoading(true);
    setError('');
    try {
      const options = await fetchProviderAccounts('sepay');
      if (requestSeq !== providerRequestSeqRef.current) return;
      setAccounts(options);
      setAccountId(pickFirstUnlinked(options));
    } catch (failure) {
      handleFailure(failure, requestSeq);
    } finally {
      if (requestSeq === providerRequestSeqRef.current) setLoading(false);
    }
  }

  /** Rotates the webhook key without reloading accounts or changing wallet links.
   * @returns Promise that settles when rotation finishes.
   */
  async function rotateWebhookSecret(): Promise<void> {
    if (sePayBusy || !sePayStatus?.webhookRegistered) return;
    const requestSeq = ++providerRequestSeqRef.current;
    setRotating(true);
    setWebhookRotated(false);
    setError('');
    try {
      const status = await rotateSePayWebhookSecret(token);
      if (requestSeq !== providerRequestSeqRef.current) return;
      setSePayStatus(status);
      setWebhookRotated(true);
    } catch (failure) {
      handleFailure(failure, requestSeq);
    } finally {
      setRotating(false);
    }
  }

  /** Launches the per-user SePay OAuth 2.0 flow (same-tab redirect on mobile/PWA, multi-channel popup on desktop).
   * @returns Promise that settles when authorization succeeds or fails.
   */
  async function connectSePay(): Promise<void> {
    if (authorizing) return;
    const requestSeq = ++providerRequestSeqRef.current;
    setError('');
    clearPendingSePayOAuthResult();

    const redirectUri = getSePayRedirectUri();
    const useSameTab = shouldUseSameTabOAuth();
    let popup: Window | null = null;

    if (!useSameTab) {
      const width = 560;
      const height = 720;
      const left = Math.max(
        0,
        Math.round(window.screenX + (window.outerWidth - width) / 2),
      );
      const top = Math.max(
        0,
        Math.round(window.screenY + (window.outerHeight - height) / 2),
      );
      popup = window.open(
        'about:blank',
        'pumo-sepay-oauth',
        `popup=yes,width=${width},height=${height},left=${left},top=${top},noopener=no`,
      );
    }

    setAuthorizing(true);
    try {
      const started = await startSePayOAuth(token, redirectUri);

      if (!popup) {
        window.location.assign(started.authorizeUrl);
        return;
      } else {
        popup.location.href = started.authorizeUrl;
      }

      await new Promise<void>(
        /** Waits for the callback payload across postMessage, localStorage, BroadcastChannel and focus events. @param resolve Success resolver. @param reject Failure rejector. @returns No value. */ (
          resolve,
          reject,
        ) => {
          let settled = false;
          let processing = false;
          const channel =
            typeof BroadcastChannel !== 'undefined'
              ? new BroadcastChannel(SEPAY_OAUTH_CHANNEL)
              : null;

          /** Removes all OAuth window/storage/channel listeners. @returns No value. */
          const cleanup = (): void => {
            window.clearInterval(pollTimer);
            window.removeEventListener('message', onWindowMessage);
            window.removeEventListener('storage', onStorage);
            window.removeEventListener('focus', checkStoredResult);
            document.removeEventListener('visibilitychange', checkStoredResult);
            if (channel) {
              channel.onmessage = null;
              channel.close();
            }
            oauthCleanupRef.current = null;
          };

          /** Settles the OAuth promise exactly once. @param err Optional error. @returns No value. */
          const finish = (err?: Error): void => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) reject(err);
            else resolve();
          };

          /** Consumes one valid SePay callback payload and completes token exchange. @param payload Callback payload. @returns No value. */
          const handlePayload = (
            payload: SePayOAuthCallbackPayload | null,
          ): void => {
            if (
              settled ||
              processing ||
              !payload ||
              payload.type !== 'pumo-sepay-oauth'
            ) {
              return;
            }
            processing = true;
            clearPendingSePayOAuthResult();
            try {
              channel?.postMessage({
                type: 'pumo-sepay-oauth-ack',
                ts: Date.now(),
              });
            } catch {
              // ignore BroadcastChannel ack error
            }
            try {
              if (popup && !popup.closed) popup.close();
            } catch {
              // ignore cross-window close restriction
            }
            if (payload.error) {
              finish(
                new Error(
                  payload.errorDescription ||
                    `SePay từ chối cấp quyền (${payload.error}).`,
                ),
              );
              return;
            }
            if (!payload.code || !payload.state) {
              finish(new Error('Không nhận được mã xác thực OAuth từ SePay.'));
              return;
            }
            void completeSePayOAuthOnce(
              token,
              payload.code,
              payload.state,
              redirectUri,
            )
              .then(
                /** Updates status and fetches the newly authorized user's bank accounts. @param status Updated SePay status. @returns Promise resolving after loading accounts. */ async (
                  status,
                ) => {
                  // R2-WEB-01 (#136)
                  await refreshAfterWrite();
                  if (requestSeq !== providerRequestSeqRef.current) {
                    finish();
                    return;
                  }
                  setSePayStatus(status);
                  const options = await fetchProviderAccounts('sepay');
                  if (requestSeq !== providerRequestSeqRef.current) {
                    finish();
                    return;
                  }
                  setAccounts(options);
                  setAccountId(pickFirstUnlinked(options));
                  finish();
                },
              )
              .catch(
                /** Rejects the OAuth promise when completion fails. @param failure Error from API. @returns No value. */ (
                  failure: unknown,
                ) => {
                  finish(
                    failure instanceof Error
                      ? failure
                      : new Error(failureMessage(failure)),
                  );
                },
              );
          };

          /** Handles `postMessage` callbacks from `sepay-callback.html`. @param event Window message event. @returns No value. */
          const onWindowMessage = (event: MessageEvent): void => {
            if (event.origin !== window.location.origin) return;
            handlePayload(event.data as SePayOAuthCallbackPayload | null);
          };

          /** Handles cross-tab `localStorage` callback writes under COOP isolation. @param event Storage event. @returns No value. */
          const onStorage = (event: StorageEvent): void => {
            if (event.key !== SEPAY_OAUTH_STORAGE_KEY) return;
            handlePayload(parseSePayOAuthPayload(event.newValue));
          };

          /** Checks `localStorage` when the user switches back to the Pumo tab. @returns No value. */
          const checkStoredResult = (): void => {
            const stored = consumePendingSePayOAuthResult();
            if (stored) handlePayload(stored);
          };

          if (channel) {
            channel.onmessage =
              /** Receives callback payloads via BroadcastChannel. @param event Broadcast message event. @returns No value. */ (
                event: MessageEvent,
              ): void => {
                handlePayload(event.data as SePayOAuthCallbackPayload | null);
              };
          }

          oauthCleanupRef.current =
            /** Aborts the OAuth flow when the user cancels or the dialog unmounts. @returns No value. */ () => {
              try {
                if (popup && !popup.closed) popup.close();
              } catch {
                // ignore
              }
              finish();
            };

          window.addEventListener('message', onWindowMessage);
          window.addEventListener('storage', onStorage);
          window.addEventListener('focus', checkStoredResult);
          document.addEventListener('visibilitychange', checkStoredResult);
          const pollTimer = window.setInterval(checkStoredResult, 200);
          checkStoredResult();
        },
      );
    } catch (failure) {
      try {
        if (popup && !popup.closed) popup.close();
      } catch {
        // ignore
      }
      handleFailure(failure);
    } finally {
      setAuthorizing(false);
    }
  }

  /** Disconnects the current user's stored SePay OAuth 2.0 connection.
   * @returns Promise that settles when disconnect finishes.
   */
  async function disconnectSePay(): Promise<void> {
    if (sePayBusy) return;
    ++providerRequestSeqRef.current;
    setWebhookRotated(false);
    setDisconnecting(true);
    setError('');
    try {
      await disconnectSePayConnection(token);
      // R2-WEB-01 (#136)
      await refreshAfterWrite();
      setSePayStatus(
        /** Clears connection flags while keeping capability flags. @param current Current SePay status. @returns Updated status. */ (
          current,
        ) =>
          current
            ? {
                ...current,
                connected: false,
                connectedAt: null,
                webhookRegistered: false,
              }
            : current,
      );
      setAccounts([]);
      setAccountId('');
    } catch (failure) {
      handleFailure(failure);
    } finally {
      setDisconnecting(false);
    }
  }

  /** Cancels any active SePay OAuth popup authorization session.
   * @returns No value.
   */
  function cancelSePayOAuth(): void {
    oauthCleanupRef.current?.();
  }

  return {
    providerRequestSeqRef,
    handleFailure,
    provider,
    sePayStatus,
    accounts,
    setAccounts,
    accountId,
    setAccountId,
    error,
    setError,
    loading,
    authorizing,
    disconnecting,
    rotating,
    webhookRotated,
    sePayBusy,
    rotateWebhookSecret,
    switchProvider,
    refreshSePayAccounts,
    connectSePay,
    disconnectSePay,
    cancelSePayOAuth,
  };
}
