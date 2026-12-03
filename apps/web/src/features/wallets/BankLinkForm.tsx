/** Purpose: Render the bank linking form supporting SePay OAuth 2.0 and XePay demo accounts. */
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import {
  completeSePayOAuth,
  createXePayAccount,
  disconnectSePayConnection,
  fetchProviderBankAccounts,
  fetchSePayStatus,
  startSePayOAuth,
  type ApiSePayStatusDto,
} from '../../app/adapters/http/ledger-api';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import { getLedgerSourceBalance } from '../../app/domain/phase2-selectors';
import { isNativeMobile } from '../../app/platform/runtime';
import {
  clearPendingSePayOAuthResult,
  consumePendingSePayOAuthResult,
  getSePayRedirectUri,
  parseSePayOAuthPayload,
  SEPAY_OAUTH_CHANNEL,
  SEPAY_OAUTH_STORAGE_KEY,
  shouldUseSameTabSePayOAuth,
  type SePayOAuthCallbackPayload,
} from '../../app/platform/sepay-oauth';
import { useWorkspace } from '../../app/use-workspace';
import { Field } from '../../components/FormField';
import {
  failureMessage,
  mapProviderAccount,
  parseInitialLinkBalance,
} from './wallet-helpers';
import {
  catalog,
  type LinkAccountOption,
  type Wallet,
  type WorkflowProps,
} from './wallet-types';

export type { LinkAccountOption };

let inFlightSePayComplete: Promise<ApiSePayStatusDto> | null = null;

/** Completes one SePay OAuth authorization code exchange while deduplicating concurrent StrictMode invocations.
 * @param token Active bearer JWT token.
 * @param code Authorization code returned by SePay.
 * @param state Signed OAuth state token.
 * @param redirectUri Registered OAuth redirect URI.
 * @returns Promise resolving to the updated SePay connection status.
 */
function completeSePayOAuthOnce(
  token: string,
  code: string,
  state: string,
  redirectUri: string,
): Promise<ApiSePayStatusDto> {
  if (inFlightSePayComplete) {
    return inFlightSePayComplete;
  }
  const request = completeSePayOAuth(token, { code, state, redirectUri });
  inFlightSePayComplete = request;
  void request.finally(
    /** Schedules cleanup of the deduplication slot after settlement. @returns No value. */ () => {
      window.setTimeout(
        /** Clears the completed OAuth promise reference. @returns No value. */ () => {
          if (inFlightSePayComplete === request) {
            inFlightSePayComplete = null;
          }
        },
        3000,
      );
    },
  );
  return request;
}

/** Renders the link form component supporting multi-user SePay OAuth 2.0 and XePay demo accounts.
 * @returns Rendered interface.
 */
export function LinkForm({
  ledger,
  wallet,
  onSave,
  onClose,
}: WorkflowProps & { wallet?: Wallet }): JSX.Element {
  const { token } = useWorkspace();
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
  const [name, setName] = useState(wallet?.name ?? '');
  const [initialBalance, setInitialBalance] = useState(
    /** Seeds initial balance with the existing manual wallet balance when upgrading a manual source. @returns Initial balance text. */ () =>
      wallet ? String(getLedgerSourceBalance(ledger, wallet.id)) : '0',
  );
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(apiMode);
  const [authorizing, setAuthorizing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [opening, setOpening] = useState(false);
  const [institution, setInstitution] = useState('techcumbank');
  const oauthCleanupRef = useRef<(() => void) | null>(null);
  const sourcesRef = useRef(ledger.sources);

  useEffect(
    /** Keeps the latest source wallet list accessible inside async OAuth callbacks. @returns No value. */ () => {
      sourcesRef.current = ledger.sources;
    },
    [ledger.sources],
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
              } finally {
                if (!cancelled) setAuthorizing(false);
              }
            } else {
              setError('Không nhận được mã xác thực OAuth từ SePay.');
              status = await fetchSePayStatus(token);
            }
          } else if (inFlightSePayComplete) {
            setProvider('sepay');
            setAuthorizing(true);
            try {
              status = await inFlightSePayComplete;
            } finally {
              if (!cancelled) setAuthorizing(false);
            }
          } else {
            status = await fetchSePayStatus(token);
          }

          if (cancelled) return;
          setSePayStatus(status);
          const initialProvider: 'sepay' | 'xepay' =
            status.oAuthEnabled || !status.xePayEnabled ? 'sepay' : 'xepay';
          setProvider(initialProvider);
          if (initialProvider === 'xepay' || status.connected) {
            const rows = await fetchProviderBankAccounts(
              token,
              initialProvider,
            );
            if (cancelled) return;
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
            setError(failureMessage(failure));
            try {
              const fallbackStatus = await fetchSePayStatus(token);
              if (!cancelled) setSePayStatus(fallbackStatus);
            } catch {
              // ignore secondary status fetch error
            }
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      void loadInitial();
      return /** Cancels state updates after unmount. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [token],
  );

  /** Switches between SePay and XePay providers and loads accounts if ready.
   * @param next Target provider.
   * @returns Promise that settles when the switch finishes.
   */
  async function switchProvider(next: 'sepay' | 'xepay'): Promise<void> {
    if (next === provider || authorizing || disconnecting) return;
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
      setAccounts(options);
      setAccountId(pickFirstUnlinked(options));
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  /** Refreshes the connected user's SePay bank account list.
   * @returns Promise that settles when refresh finishes.
   */
  async function refreshSePayAccounts(): Promise<void> {
    if (loading || authorizing) return;
    setLoading(true);
    setError('');
    try {
      const options = await fetchProviderAccounts('sepay');
      setAccounts(options);
      setAccountId(pickFirstUnlinked(options));
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  /** Launches the per-user SePay OAuth 2.0 flow (same-tab redirect on mobile/PWA, multi-channel popup on desktop).
   * @returns Promise that settles when authorization succeeds or fails.
   */
  async function connectSePay(): Promise<void> {
    if (authorizing) return;
    setError('');
    clearPendingSePayOAuthResult();

    const redirectUri = getSePayRedirectUri();
    const useSameTab = shouldUseSameTabSePayOAuth();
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

      if (isNativeMobile) {
        window.open(started.authorizeUrl, '_blank', 'noopener,noreferrer');
      } else if (!popup) {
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
                  setSePayStatus(status);
                  const options = await fetchProviderAccounts('sepay');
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
      setError(failureMessage(failure));
    } finally {
      setAuthorizing(false);
    }
  }

  /** Disconnects the current user's stored SePay OAuth 2.0 connection.
   * @returns Promise that settles when disconnect finishes.
   */
  async function disconnectSePay(): Promise<void> {
    if (disconnecting || authorizing) return;
    setDisconnecting(true);
    setError('');
    try {
      await disconnectSePayConnection(token);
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
      setError(failureMessage(failure));
    } finally {
      setDisconnecting(false);
    }
  }

  const account = accounts.find(
    /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
      item,
    ) => item.id === accountId,
  );

  /** Opens a new simulated XePay demo account.
   * @returns Promise that settles when the operation finishes.
   */
  async function openAccount(): Promise<void> {
    if (opening) return;
    setOpening(true);
    setError('');
    try {
      const label = {
        nono: 'NoNo',
        zolapay: 'ZolaPay',
        shopipay: 'ShopiPay',
        techcumbank: 'Techcumbank',
        mdbank: 'Mdbank',
      }[institution]!;
      const row = await createXePayAccount(token, {
        institution,
        name: `${label} ${crypto.randomUUID().slice(0, 6)}`,
        openingBalanceVnd: 0,
      });
      setAccounts(
        /** Appends the newly opened XePay account option. @param current Existing options. @returns Updated options. */ (
          current,
        ) => [...current, mapProviderAccount('xepay', row)],
      );
      setAccountId(row.id);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setOpening(false);
    }
  }

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    if (event.target.name === 'name') setName(event.target.value);
    else if (event.target.name === 'initialBalance')
      setInitialBalance(event.target.value);
    else setAccountId(event.target.value);
    setError('');
  }

  const parsedInitialBalance = parseInitialLinkBalance(initialBalance);
  const needsInitialBalance = Boolean(
    account && !account.hasAuthoritativeBalance,
  );
  const effectiveBalance = account
    ? account.hasAuthoritativeBalance
      ? account.balance
      : parsedInitialBalance
    : null;

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!account) return;
    if (effectiveBalance === null) {
      setError('Nhập số dư ban đầu hợp lệ (số nguyên không âm theo VND).');
      return;
    }
    try {
      await onSave({
        type: 'linkSource',
        id: wallet?.id ?? crypto.randomUUID(),
        name: name.trim() || account.name,
        linkedAccountId: account.id,
        balance: effectiveBalance,
        initialBalance: account.hasAuthoritativeBalance
          ? undefined
          : effectiveBalance,
        sourceType: account.sourceType,
        provider: apiMode ? provider : undefined,
        operationId: crypto.randomUUID(),
      });
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  /** Renders one option element for a linkable bank account.
   * @param item Candidate account option.
   * @returns Rendered option element.
   */
  function accountOption(item: LinkAccountOption): JSX.Element {
    const linked = ledger.sources.some(
      /** Checks whether this entry meets the condition.
       * @param source Source wallet.
       * @returns Whether the entry matches.
       */
      (source) =>
        source.linkedAccountId === item.id && source.status !== 'deleted',
    );
    return (
      <option key={item.id} value={item.id} disabled={linked}>
        {item.name},{' '}
        {item.hasAuthoritativeBalance
          ? formatMoney(item.balance)
          : 'Nhập số dư ban đầu'}
        {linked ? ' (đã liên kết)' : ''}
      </option>
    );
  }

  const showProviderSwitch = Boolean(apiMode && sePayStatus?.xePayEnabled);
  const showSePayConnect =
    apiMode && provider === 'sepay' && !sePayStatus?.connected;

  return (
    <form className="phase2-form" onSubmit={submit}>
      {showProviderSwitch && (
        <div
          className="dialog-actions"
          style={{ justifyContent: 'flex-start' }}
        >
          <button
            type="button"
            className={
              provider === 'sepay'
                ? 'primary compact-button'
                : 'secondary compact-button'
            }
            disabled={authorizing || disconnecting}
            onClick={
              /** Switches to the SePay provider tab. @returns No value. */ () =>
                void switchProvider('sepay')
            }
          >
            SePay (ngân hàng thật)
          </button>
          <button
            type="button"
            className={
              provider === 'xepay'
                ? 'primary compact-button'
                : 'secondary compact-button'
            }
            disabled={authorizing || disconnecting}
            onClick={
              /** Switches to the XePay provider tab. @returns No value. */ () =>
                void switchProvider('xepay')
            }
          >
            XePay (tài khoản mẫu)
          </button>
        </div>
      )}

      {!apiMode && (
        <p className="caption">Mô phỏng cục bộ, dùng tài khoản mẫu.</p>
      )}

      {apiMode && provider === 'sepay' && (
        <div className="link-simulator-box">
          {loading && !sePayStatus ? (
            <p className="caption">Đang kiểm tra trạng thái kết nối SePay…</p>
          ) : !sePayStatus?.oAuthEnabled ? (
            <p className="caption">
              Máy chủ chưa cấu hình <code>SePay:ClientId</code> và{' '}
              <code>SePay:ClientSecret</code>. Hãy tạo OAuth App trên{' '}
              <code>my.sepay.vn</code> và nạp vào cấu hình API.
            </p>
          ) : !sePayStatus.connected ? (
            <>
              <p className="caption">
                Bấm nút bên dưới để mở popup đăng nhập SePay của riêng bạn và
                cấp quyền đọc tài khoản / giao dịch cho Pumo.
              </p>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '8px',
                  alignItems: 'center',
                }}
              >
                <button
                  type="button"
                  className="primary"
                  disabled={authorizing}
                  onClick={
                    /** Starts the SePay OAuth authorization flow. @returns No value. */ () =>
                      void connectSePay()
                  }
                >
                  {authorizing
                    ? 'Đang chờ xác nhận từ SePay…'
                    : 'Kết nối tài khoản SePay'}
                </button>
                {authorizing && (
                  <button
                    type="button"
                    className="secondary compact-button"
                    onClick={
                      /** Cancels the active SePay OAuth popup wait. @returns No value. */ () =>
                        oauthCleanupRef.current?.()
                    }
                  >
                    Hủy
                  </button>
                )}
              </div>
            </>
          ) : (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '8px',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
              }}
            >
              <span className="caption">
                Đã kết nối SePay
                {sePayStatus.webhookRegistered
                  ? ', đồng bộ realtime'
                  : ', đồng bộ thủ công'}
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="secondary compact-button"
                  disabled={loading || disconnecting}
                  onClick={
                    /** Refreshes the user's SePay account list. @returns No value. */ () =>
                      void refreshSePayAccounts()
                  }
                >
                  {loading ? 'Đang tải…' : 'Làm mới'}
                </button>
                <button
                  type="button"
                  className="secondary compact-button"
                  disabled={loading || disconnecting}
                  onClick={
                    /** Disconnects the user's SePay OAuth connection. @returns No value. */ () =>
                      void disconnectSePay()
                  }
                >
                  {disconnecting ? 'Đang ngắt…' : 'Ngắt SePay'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {!showSePayConnect && (
        <div className="phase2-fields">
          <Field label="Tên hiển thị ví" id="link-name">
            <input
              id="link-name"
              name="name"
              maxLength={80}
              value={name}
              onChange={change}
              placeholder={account?.name}
            />
          </Field>
          <Field
            label={
              apiMode && provider === 'sepay'
                ? 'Tài khoản ngân hàng SePay'
                : 'Tài khoản mẫu'
            }
            id="link-account"
          >
            <select
              id="link-account"
              name="accountId"
              value={accountId}
              onChange={change}
            >
              {!account && (
                <option value="">
                  {loading
                    ? 'Đang tải…'
                    : apiMode && provider === 'sepay'
                      ? 'Chưa có tài khoản khả dụng trên SePay'
                      : 'Chọn tài khoản'}
                </option>
              )}
              {accounts.map(accountOption)}
            </select>
          </Field>
          {needsInitialBalance && (
            <Field label="Số dư ban đầu (VND)" id="link-initial-balance">
              <input
                id="link-initial-balance"
                name="initialBalance"
                inputMode="numeric"
                value={initialBalance}
                onChange={change}
                placeholder="0"
              />
            </Field>
          )}
        </div>
      )}

      {apiMode && provider === 'xepay' && (
        <div className="link-simulator-box">
          <Field label="Mở thêm tài khoản mẫu mới" id="link-institution">
            <select
              id="link-institution"
              value={institution}
              onChange={
                /** Updates the form using the new field value. @param event Event dispatched by the current control. @returns No value. */ (
                  event,
                ) => setInstitution(event.target.value)
              }
            >
              <option value="techcumbank">Techcumbank</option>
              <option value="mdbank">Mdbank</option>
              <option value="nono">NoNo</option>
              <option value="zolapay">ZolaPay</option>
              <option value="shopipay">ShopiPay</option>
            </select>
          </Field>
          <button
            type="button"
            className="secondary"
            disabled={opening || loading}
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                void openAccount()
            }
          >
            {opening ? 'Đang mở…' : '+ Mở tài khoản mẫu'}
          </button>
        </div>
      )}
      {account && (
        <p className="expense-preview">
          {account.hasAuthoritativeBalance ? (
            <>
              Số dư đồng bộ ban đầu:{' '}
              <strong>{formatMoney(account.balance)}</strong>.{' '}
            </>
          ) : (
            <>
              Tài khoản này chưa đồng bộ số dư từ ngân hàng. Số dư khởi tạo:{' '}
              <strong>
                {effectiveBalance !== null
                  ? formatMoney(effectiveBalance)
                  : 'Chưa hợp lệ'}
              </strong>{' '}
              (chỉ nhập một lần lúc liên kết; các giao dịch mới sẽ tự cộng/trừ
              vào số dư này).{' '}
            </>
          )}
          {wallet
            ? `Thay số dư ${formatMoney(getLedgerSourceBalance(ledger, wallet.id))} của ví hiện tại; lịch sử thủ công cũ vẫn giữ nhưng chỉ đọc.`
            : 'Tạo ví nguồn liên kết mới.'}
        </p>
      )}
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={onClose}>
          Hủy
        </button>
        <button
          type="submit"
          className="primary"
          disabled={
            !account ||
            effectiveBalance === null ||
            opening ||
            authorizing ||
            disconnecting
          }
        >
          Xem trước liên kết
        </button>
      </div>
    </form>
  );
}
