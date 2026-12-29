/** Purpose: Render the bank linking form supporting SePay OAuth 2.0 and XePay demo accounts. */
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { createXePayAccount } from '../../app/adapters/http/ledger-api';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import { getLedgerSourceBalance } from '../../app/domain/phase2-selectors';
import { useWorkspace } from '../../app/use-workspace';
import { Icon } from '../../components/Button';
import { Field } from '../../components/FormField';
import { useSePayOAuth } from './hooks/useSePayOAuth';
import { mapProviderAccount, parseInitialLinkBalance } from './wallet-helpers';
import {
  type LinkAccountOption,
  type Wallet,
  type WorkflowProps,
} from './wallet-types';

export type { LinkAccountOption };

/** Renders the link form component supporting multi-user SePay OAuth 2.0 and XePay demo accounts.
 * @param props Ledger, optional wallet and form callbacks.
 * @returns Rendered interface.
 */
export function LinkForm({
  ledger,
  wallet,
  onSave,
  onClose,
}: WorkflowProps & { wallet?: Wallet }): JSX.Element {
  const { token, refreshAfterWrite } = useWorkspace();
  const {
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
  } = useSePayOAuth({ token, sources: ledger.sources, refreshAfterWrite });
  const [name, setName] = useState(wallet?.name ?? '');
  const [initialBalance, setInitialBalance] = useState(
    /** Seeds initial balance with the existing manual wallet balance when upgrading a manual source. @returns Initial balance text. */ () =>
      wallet ? String(getLedgerSourceBalance(ledger, wallet.id)) : '0',
  );
  const [opening, setOpening] = useState(false);
  const [institution, setInstitution] = useState('techcumbank');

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
    const requestSeq = ++providerRequestSeqRef.current;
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
      if (requestSeq !== providerRequestSeqRef.current) return;
      setAccounts(
        /** Appends the newly opened XePay account option. @param current Existing options. @returns Updated options. */ (
          current,
        ) => [...current, mapProviderAccount('xepay', row)],
      );
      setAccountId(row.id);
    } catch (failure) {
      handleFailure(failure, requestSeq);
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
      handleFailure(failure);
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
            disabled={authorizing || disconnecting || rotating}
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
            disabled={authorizing || disconnecting || rotating}
            onClick={
              /** Switches to the XePay provider tab. @returns No value. */ () =>
                void switchProvider('xepay')
            }
          >
            XePay (tài khoản mẫu)
          </button>
        </div>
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
                        cancelSePayOAuth()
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
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                <button
                  type="button"
                  className="secondary compact-button"
                  disabled={sePayBusy}
                  onClick={
                    /** Refreshes the user's SePay account list. @returns No value. */ () =>
                      void refreshSePayAccounts()
                  }
                >
                  {loading ? 'Đang tải…' : 'Làm mới'}
                </button>
                {sePayStatus.webhookRegistered && (
                  <button
                    type="button"
                    className="secondary compact-button"
                    disabled={sePayBusy}
                    onClick={
                      /** Rotates the connected user's webhook key. @returns No value. */ () =>
                        void rotateWebhookSecret()
                    }
                  >
                    {rotating ? 'Đang đổi…' : 'Đổi khóa webhook'}
                  </button>
                )}
                <button
                  type="button"
                  className="secondary compact-button"
                  disabled={sePayBusy}
                  onClick={
                    /** Disconnects the user's SePay OAuth connection. @returns No value. */ () =>
                      void disconnectSePay()
                  }
                >
                  {disconnecting ? 'Đang ngắt…' : 'Ngắt SePay'}
                </button>
              </div>
              {webhookRotated && (
                <p className="caption" role="status">
                  Đã đổi khóa webhook. Kết nối SePay vẫn giữ nguyên.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {!showSePayConnect && (
        <div className="bank-link-fields">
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
            {!apiMode && (
              <span className="caption">
                Mô phỏng cục bộ, không kết nối ngân hàng thật.
              </span>
            )}
          </Field>
          <Field label="Tên hiển thị ví" id="link-name">
            <input
              id="link-name"
              name="name"
              maxLength={apiMode ? 100 : 80}
              value={name}
              onChange={change}
              placeholder={account?.name}
            />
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
        <section className="bank-link-summary" aria-label="Ví sau khi liên kết">
          <div className="bank-link-target">
            <span>
              <Icon name="wallet" />
            </span>
            <div>
              <small>{wallet ? 'Ví hiện tại' : 'Ví nguồn mới'}</small>
              <strong>{name.trim() || account.name}</strong>
            </div>
          </div>
          <div className="bank-link-balance" aria-live="polite">
            <small>
              {account.hasAuthoritativeBalance
                ? 'Số dư đồng bộ ban đầu'
                : 'Số dư khởi tạo'}
            </small>
            <strong>
              {effectiveBalance !== null
                ? formatMoney(effectiveBalance)
                : 'Chưa hợp lệ'}
            </strong>
          </div>
          {needsInitialBalance && (
            <p>
              Ngân hàng chưa đồng bộ số dư. Bạn chỉ nhập một lần khi liên kết.
              Các giao dịch mới sẽ cập nhật số dư này.
            </p>
          )}
          {wallet && (
            <p>
              Số dư mới sẽ thay thế{' '}
              <strong>
                {formatMoney(getLedgerSourceBalance(ledger, wallet.id))}
              </strong>{' '}
              của ví {wallet.name}. Lịch sử ghi thủ công vẫn được giữ ở chế độ
              chỉ đọc.
            </p>
          )}
        </section>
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
            disconnecting ||
            rotating
          }
        >
          Xem trước liên kết
        </button>
      </div>
    </form>
  );
}
