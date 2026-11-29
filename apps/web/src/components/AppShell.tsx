/** Purpose: Render the shared header, responsive sidebar/drawer navigation and anchored profile popover. */
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import type { FinancialSnapshot as PrototypeState } from '../app/models/index';
import avatar from '../assets/avatar.png';
import { ActionPopover } from './ActionPopover';
import { BrandLogo } from './BrandLogo';
import { Icon, Unavailable } from './Button';
import { InstallAppButton } from './InstallAppButton';
import { Modal } from './Modal';

interface ShellProps {
  state: PrototypeState;
  path: string;
  onExpense: () => void;
  onReset: () => void;
  onLogout: () => void;
  testTools: boolean;
  children: ReactNode;
  phase2?: boolean;
  avatarUrl?: string;
}

/** Render consistent navigation, primary quick-entry action and non-blocking account menu.
 * @returns Rendered interface.
 */
export function AppShell({
  state,
  path,
  onExpense,
  onReset,
  onLogout,
  testTools,
  children,
  phase2 = false,
  avatarUrl,
}: ShellProps): JSX.Element {
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawer = drawerPath === path;

  const planningActive =
    path === '/budgets' || path === '/goals' || path === '/budgets/history';
  const walletsActive = path.startsWith('/wallets');
  const recurringActive = path.startsWith('/recurring');

  const unreadNotifications =
    'notifications' in state
      ? state.notifications.filter(
          /** Filters entries for this view. @param item Current item in the collection. @returns Whether to keep the entry. */ (
            item,
          ) => !item.read,
        ).length
      : 0;
  const pendingOccurrences =
    'occurrences' in state
      ? state.occurrences.filter(
          /** Filters entries for this view. @param item Current item in the collection. @returns Whether to keep the entry. */ (
            item,
          ) => item.status === 'pending',
        ).length
      : 0;
  const pendingClassifications =
    'goals' in state
      ? state.transactions.filter(
          /** Filters entries for this view. @param tx Ledger transaction. @returns Whether to keep the entry. */ (
            tx,
          ) => tx.classification === 'pending',
        ).length
      : 0;

  /** Closes drawer.
   * @returns No value.
   */
  function closeDrawer(): void {
    setDrawerPath(null);
  }

  /** Renders navigation.
   * @returns Rendered interface.
   */
  function renderNavigation(): JSX.Element {
    return (
      <>
        <a
          className={path === '/overview' ? 'active' : ''}
          aria-current={path === '/overview' ? 'page' : undefined}
          href="#/overview"
          onClick={closeDrawer}
        >
          <Icon name="home" />
          <span>Tổng quan</span>
        </a>
        <a
          className={walletsActive ? 'active' : ''}
          aria-current={walletsActive ? 'page' : undefined}
          href="#/wallets/sources"
          onClick={closeDrawer}
        >
          <Icon name="wallet" />
          <span>Ví & Giao dịch</span>
          {pendingClassifications > 0 && (
            <span className="nav-badge" title="Giao dịch chờ phân loại">
              {pendingClassifications}
            </span>
          )}
        </a>
        <a
          className={planningActive ? 'active' : ''}
          aria-current={planningActive ? 'page' : undefined}
          href="#/budgets"
          onClick={closeDrawer}
        >
          <Icon name="target" />
          <span>Kế hoạch</span>
        </a>
        {phase2 ? (
          <a
            className={recurringActive ? 'active' : ''}
            aria-current={recurringActive ? 'page' : undefined}
            href="#/recurring"
            onClick={closeDrawer}
          >
            <Icon name="calendar" />
            <span>Lịch định kỳ</span>
            {pendingOccurrences > 0 && (
              <span className="nav-badge" title="Kỳ chờ xử lý">
                {pendingOccurrences}
              </span>
            )}
          </a>
        ) : (
          <Unavailable>
            <Icon name="calendar" />
            <span>Lịch định kỳ</span>
          </Unavailable>
        )}
        <a
          className={path === '/reports' ? 'active' : ''}
          aria-current={path === '/reports' ? 'page' : undefined}
          href="#/reports"
          onClick={closeDrawer}
        >
          <Icon name="bars" />
          <span>Báo cáo</span>
        </a>
        {phase2 ? (
          <a
            className={path === '/pumi' ? 'active' : ''}
            aria-current={path === '/pumi' ? 'page' : undefined}
            href="#/pumi"
            onClick={closeDrawer}
          >
            <Icon name="sparkles" />
            <span>Trợ lý Pumi</span>
          </a>
        ) : (
          <Unavailable>
            <Icon name="sparkles" />
            <span>Trợ lý Pumi</span>
          </Unavailable>
        )}
      </>
    );
  }

  return (
    <div className="application">
      <a href="#main-content" className="skip-link visually-hidden">
        Chuyển đến nội dung chính
      </a>
      <header className="app-header">
        <div className="app-header-start">
          <button
            type="button"
            className="icon-button mobile-menu"
            aria-label="Mở menu điều hướng"
            aria-expanded={drawer}
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                setDrawerPath(path)
            }
          >
            ☰
          </button>
          <a href="#/overview" className="brand" aria-label="Pumo · Tổng quan">
            <BrandLogo className="brand-logo" width={140} height={44} />
          </a>
        </div>

        <div className="header-controls">
          <button
            type="button"
            className="primary header-quick-add"
            onClick={onExpense}
          >
            <span className="plus-glyph" aria-hidden="true">
              +
            </span>
            <span className="header-quick-label">Ghi giao dịch</span>
          </button>

          {phase2 ? (
            <a
              className={`header-round ${path === '/notifications' ? 'is-active' : ''}`}
              href="#/notifications"
              aria-label={
                unreadNotifications > 0
                  ? `Thông báo (${unreadNotifications} chưa đọc)`
                  : 'Thông báo'
              }
              aria-current={path === '/notifications' ? 'page' : undefined}
            >
              <Icon name="bell" />
              {unreadNotifications > 0 && (
                <span className="notification-dot" aria-hidden="true">
                  {unreadNotifications > 9 ? '9+' : unreadNotifications}
                </span>
              )}
            </a>
          ) : (
            <Unavailable className="header-round" label="Thông báo">
              <Icon name="bell" />
            </Unavailable>
          )}

          <ActionPopover
            label="Tài khoản"
            triggerClassName="account-button"
            panelClassName="account-popover"
            align="end"
            closeOnKey={path}
            triggerContent={
              <>
                <img src={avatarUrl || avatar} alt="" width={36} height={36} />
                <span className="account-name">{state.profile.name}</span>
                <Icon name="down" />
              </>
            }
          >
            {
              /** Runs the callback for the current operation. @param closeMenu Callback that closes the active menu. @returns Rendered interface. */ (
                closeMenu,
              ) => (
                <div className="account-popover-content">
                  <div className="account-popover-header">
                    <img
                      src={avatarUrl || avatar}
                      alt=""
                      width={44}
                      height={44}
                    />
                    <div>
                      <strong>{state.profile.name}</strong>
                      <p className="caption">{state.profile.email}</p>
                    </div>
                  </div>
                  <hr className="popover-divider" />
                  <div className="popover-action-list">
                    {phase2 && (
                      <a
                        className={`popover-action-item${path === '/account' ? ' is-current' : ''}`}
                        href="#/account"
                        aria-current={path === '/account' ? 'page' : undefined}
                        onClick={closeMenu}
                      >
                        Hồ sơ & bảo mật
                      </a>
                    )}
                    <a
                      className={`popover-action-item${path === '/settings' ? ' is-current' : ''}`}
                      href="#/settings"
                      aria-current={path === '/settings' ? 'page' : undefined}
                      onClick={closeMenu}
                    >
                      Cài đặt
                    </a>
                    <InstallAppButton onAfterTrigger={closeMenu} />
                    {testTools && (
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Handles activation of this control. @returns No value. */ () => {
                            closeMenu();
                            onReset();
                          }
                        }
                      >
                        Đặt lại dữ liệu mẫu
                      </button>
                    )}
                    <button
                      type="button"
                      className="popover-action-item popover-action-danger"
                      onClick={
                        /** Handles activation of this control. @returns No value. */ () => {
                          closeMenu();
                          onLogout();
                        }
                      }
                    >
                      Đăng xuất
                    </button>
                  </div>
                </div>
              )
            }
          </ActionPopover>
        </div>
      </header>

      <div className="app-layout">
        <aside className="sidebar">
          <nav aria-label="Điều hướng chính">{renderNavigation()}</nav>
        </aside>
        <main id="main-content" className="page-content" tabIndex={-1}>
          {children}
        </main>
      </div>

      <nav className="mobile-bottom-nav" aria-label="Điều hướng nhanh di động">
        <a
          className={`mobile-bottom-item ${path === '/overview' ? 'is-active' : ''}`}
          aria-current={path === '/overview' ? 'page' : undefined}
          href="#/overview"
        >
          <Icon name="home" />
          <span>Tổng quan</span>
        </a>
        <a
          className={`mobile-bottom-item ${walletsActive ? 'is-active' : ''}`}
          aria-current={walletsActive ? 'page' : undefined}
          href="#/wallets/sources"
        >
          <span className="mobile-bottom-icon-wrap">
            <Icon name="wallet" />
            {pendingClassifications > 0 && (
              <span className="mobile-bottom-dot" aria-hidden="true">
                {pendingClassifications > 9 ? '9+' : pendingClassifications}
              </span>
            )}
          </span>
          <span>Ví</span>
        </a>
        <button
          type="button"
          className="mobile-bottom-fab"
          aria-label="Ghi giao dịch mới"
          onClick={onExpense}
        >
          <span className="mobile-bottom-fab-circle" aria-hidden="true">
            +
          </span>
          <span>Ghi sổ</span>
        </button>
        <a
          className={`mobile-bottom-item ${planningActive ? 'is-active' : ''}`}
          aria-current={planningActive ? 'page' : undefined}
          href="#/budgets"
        >
          <Icon name="target" />
          <span>Kế hoạch</span>
        </a>
        {phase2 ? (
          <a
            className={`mobile-bottom-item ${path === '/pumi' ? 'is-active' : ''}`}
            aria-current={path === '/pumi' ? 'page' : undefined}
            href="#/pumi"
          >
            <Icon name="sparkles" />
            <span>Pumi</span>
          </a>
        ) : (
          <a
            className={`mobile-bottom-item ${path === '/reports' ? 'is-active' : ''}`}
            aria-current={path === '/reports' ? 'page' : undefined}
            href="#/reports"
          >
            <Icon name="bars" />
            <span>Báo cáo</span>
          </a>
        )}
      </nav>

      {drawer && (
        <Modal title="Điều hướng" variant="drawer" onClose={closeDrawer}>
          <nav className="drawer-nav" aria-label="Điều hướng di động">
            {renderNavigation()}
          </nav>
          <div className="drawer-install-slot">
            <InstallAppButton
              className="secondary drawer-install-button"
              onAfterTrigger={closeDrawer}
            />
          </div>
        </Modal>
      )}
    </div>
  );
}
