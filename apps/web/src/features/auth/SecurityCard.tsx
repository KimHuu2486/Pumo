/** Purpose: Display account sign-in methods, password state and security action triggers. */
import type { JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import type { LocalAccount } from '../../app/models/index';
import { Actions, InfoRows } from '../../components/FeatureUI';

interface SecurityCardProps {
  account: LocalAccount;
  onOpenPassword: () => void;
  onLogout: () => void;
  onRecover?: () => void;
}

/** Renders the account security summary card and credential management actions.
 * @param props Current account and modal/navigation callbacks.
 * @returns Security card element.
 */
export function SecurityCard({
  account,
  onOpenPassword,
  onLogout,
  onRecover,
}: SecurityCardProps): JSX.Element {
  const hasPassword = Boolean(apiMode ? account.hasPassword : account.password);

  return (
    <div className="phase2-card">
      <h2>Bảo mật tài khoản</h2>
      <InfoRows
        items={[
          {
            label: 'Phương thức đăng nhập',
            value: hasPassword
              ? account.google
                ? 'Email/mật khẩu và Google'
                : 'Email/mật khẩu'
              : account.google
                ? 'Google'
                : 'Chưa thiết lập',
          },
          {
            label: 'Trạng thái mật khẩu',
            value: hasPassword ? 'Đã thiết lập' : 'Chưa thiết lập',
          },
        ]}
      />
      <Actions className="security-actions">
        {hasPassword ? (
          <button className="secondary" onClick={onOpenPassword}>
            Đổi mật khẩu
          </button>
        ) : (
          <>
            <p>
              Tài khoản Google chưa có mật khẩu. Đặt mật khẩu bằng xác minh OTP.
            </p>
            <button className="secondary" onClick={onRecover}>
              Đặt mật khẩu qua OTP
            </button>
          </>
        )}
        <button className="secondary" onClick={onLogout}>
          Đăng xuất
        </button>
      </Actions>
    </div>
  );
}
