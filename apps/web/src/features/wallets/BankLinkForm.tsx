/** Purpose: Render bank account linking for per-user SePay OAuth 2.0 and XePay demo providers. */
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import {
  createXePayAccount,
  disconnectSePayConnection,
  fetchProviderBankAccounts,
  fetchSePayStatus,
  type ApiSePayStatusDto,
} from '../../app/adapters/http/ledger-api';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import { getLedgerSourceBalance } from '../../app/domain/phase2-selectors';
import {
  consumePendingSePayOAuthResult,
  getSePayRedirectUri,
} from '../../app/platform/sepay-oauth';
import { useWorkspace } from '../../app/use-workspace';
import { Field } from '../../components/FormField';
import {
  completeSePayOAuthOnce,
  getActiveSePayOAuthCompletion,
  useSePayOAuth,
} from './hooks/useSePayOAuth';
import {
  failureMessage,
  mapProviderAccount,
  parseInitialLinkBalance,
  SANDBOX_LINK_CATALOG,
  type LinkAccountOption,
  type Wallet,
  type WorkflowProps,
} from './wallet-helpers';

interface BankLinkFormProps extends WorkflowProps {
  wallet?: Wallet;
}

/** Renders the bank linking form supporting SePay OAuth 2.0 and XePay sandbox accounts.
 * @param props Ledger snapshot, optional source wallet being upgraded and save/close callbacks.
 * @returns Bank link form JSX element.
 */
export function BankLinkForm({
  ledger,
  wallet,
  onSave,
  onClose,
}: BankLinkFormProps): JSX.Element {
  const { token } = useWorkspace();
  const { launchSePayOAuth, cancelOAuth } = useSePayOAuth(token);
  const [provider, setProvider] = useState<'sepay' | 'xepay'>(
    apiMode ? 'sepay' : 'xepay',
  );
  const [sePayStatus, setSePayStatus] = useState<ApiSePayStatusDto | null>(
    null,
  );
  const [accounts, setAccounts] = useState<LinkAccountOption[]>(
    apiMode ? [] : SANDBOX_LINK_CATALOG,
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
  const sourcesRef = useRef(ledger.sources);

  useEffect(
    /** Keeps the latest source wallet list accessible inside async OAuth callbacks. @returns No value. */ () => {
      sourcesRef.current = ledger.sources;
    },
    [ledger.sources],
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
          const activeCompletion = getActiveSePayOAuthCompletion();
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
          } else if (activeCompletion) {
            setProvider('sepay');
            setAuthorizing(true);
            try {
              status = await activeCompletion;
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

  /** Launches the per-user SePay OAuth 2.0 flow with popup-close and timeout guards.
   * @returns Promise settling when authorization succeeds or fails.
   */
  async function connectSePay(): Promise<void> {
    if (authorizing) return;
    setError('');
    setAuthorizing(true);
    try {
      await launchSePayOAuth(
        /** Applies newly authorized SePay connection status and loads linkable accounts. @param status Updated SePay status. @returns Promise resolving after loading accounts. */ async (
          status,
        ) => {
          setSePayStatus(status);
          const options = await fetchProviderAccounts('sepay');
          setAccounts(options);
          setAccountId(pickFirstUnlinked(options));
        },
      );
    } catch (failure) {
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
    /** Matches the currently selected provider account. @param item Candidate option. @returns Match flag. */ (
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

  /** Updates display name, initial balance or selected account option.
   * @param event Input or select change event.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    if (event.target.name === 'name') setName(event.target.value);
    else if (event.target.name === 'initialBalance') {
      setInitialBalance(event.target.value);
    } else {
      setAccountId(event.target.value);
    }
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

  /** Validates and submits the bank account link command for impact review.
   * @param event Form submission event.
   * @returns Promise settling after preview request finishes.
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
            SePay · Ngân hàng thật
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
            XePay · Tài khoản mẫu
          </button>
        </div>
      )}

      <p className="caption">
        {!apiMode
          ? 'MÔ PHỎNG CỤC BỘ · Dùng tài khoản mẫu xác định.'
          : provider === 'sepay'
            ? 'Kết nối trực tiếp tài khoản SePay cá nhân của bạn qua OAuth 2.0 để đồng bộ biến động ngân hàng thật.'
            : 'Tài khoản mẫu đồng bộ qua cổng giả lập XePay.'}
      </p>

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
                    onClick={cancelOAuth}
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
                Đã kết nối tài khoản SePay của bạn
                {sePayStatus.webhookRegistered
                  ? ' · Đã bật đồng bộ realtime'
                  : ' · Đồng bộ thủ công'}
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
              {accounts.map(
                /** Renders one linkable account option. @param item Account option. @returns Option element. */ (
                  item,
                ) => {
                  const linked = ledger.sources.some(
                    /** Checks whether this account is already linked. @param source Source wallet. @returns Match flag. */ (
                      source,
                    ) =>
                      source.linkedAccountId === item.id &&
                      source.status !== 'deleted',
                  );
                  return (
                    <option key={item.id} value={item.id} disabled={linked}>
                      {item.name} ·{' '}
                      {item.hasAuthoritativeBalance
                        ? formatMoney(item.balance)
                        : 'Nhập số dư ban đầu'}
                      {linked ? ' · Đã liên kết' : ''}
                    </option>
                  );
                },
              )}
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
                /** Selects demo bank institution. @param event Change event. @returns No value. */ (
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
              /** Opens a new demo account at the selected institution. @returns No value. */ () =>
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
