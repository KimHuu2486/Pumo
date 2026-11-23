/** Purpose: Reuse the shared header, sidebar and slide-in drawer shell for the Moderator Portal. */
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { apiMode } from '../../app/data/api-client';
import type { AccountDispatch } from '../../app/domain/phase2-accounts';
import type { LocalAccount } from '../../app/models/index';
import avatar from '../../assets/avatar.png';
import { BrandLogo } from '../../components/BrandLogo';
import { Icon } from '../../components/Button';
import { Modal } from '../../components/Modal';

/** Render administrative destinations and session controls for moderators.
 * @returns Rendered interface.
 */
export function ModShell({
  account,
  path,
  dispatch,
  children,
}: {
  account: LocalAccount;
  path: string;
  dispatch: AccountDispatch;
  children: ReactNode;
}): JSX.Element {
  const [drawer, setDrawer] = useState(false);
  const [error, setError] = useState('');

  /** Handles close for the current view.
   * @returns No value.
   */
  function close(): void {
    setDrawer(false);
  }

  /** Handles logout for the current view.
   * @returns Promise that settles when the operation finishes.
   */
  async function logout(): Promise<void> {
    try {
      const result = await dispatch({
        type: 'account.logout',
        scope: 'current',
      });
      if (result.error) {
        throw new Error(result.error);
      }
      location.hash = '/mod-portal';
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Chưa thể đăng xuất.',
      );
    }
  }

  /** Handles navigation for the current view.
   * @returns Rendered interface.
   */
  function navigation(): JSX.Element {
    return (
      <>
        <a
          href="#/mod/users"
          onClick={close}
          className={path === '/mod/users' ? 'active' : ''}
          aria-current={path === '/mod/users' ? 'page' : undefined}
        >
          <Icon name="wallet" />
          <span>Tài khoản</span>
        </a>
        {!apiMode && (
          <>
            <a
              href="#/mod/activity"
              onClick={close}
              className={path === '/mod/activity' ? 'active' : ''}
              aria-current={path === '/mod/activity' ? 'page' : undefined}
            >
              <Icon name="calendar" />
              <span>Nhật ký</span>
            </a>
            <a
              href="#/mod/alerts"
              onClick={close}
              className={path === '/mod/alerts' ? 'active' : ''}
              aria-current={path === '/mod/alerts' ? 'page' : undefined}
            >
              <Icon name="bell" />
              <span>Cảnh báo</span>
            </a>
          </>
        )}
        <a
          href="#/mod/actions"
          onClick={close}
          className={path === '/mod/actions' ? 'active' : ''}
          aria-current={path === '/mod/actions' ? 'page' : undefined}
        >
          <Icon name="bars" />
          <span>Lịch sử Mod</span>
        </a>
      </>
    );
  }

  return (
    <div className="application">
      <header className="app-header">
        <div className="app-header-start">
          <button
            type="button"
            className="icon-button mobile-menu"
            aria-label="Mở menu Mod"
            aria-expanded={drawer}
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                setDrawer(true)
            }
          >
            ☰
          </button>
          <a
            href="#/mod/users"
            className="brand"
            aria-label="Pumo · Mod Portal"
          >
            <BrandLogo className="brand-logo" width={140} height={44} />
          </a>
          <span className="mod-portal-pill">Mod Portal</span>
        </div>
        <div className="header-controls">
          <div className="mod-user-chip">
            <img
              src={account.avatar || avatar}
              className="phase2-mod-avatar"
              alt=""
              width={32}
              height={32}
            />
            <span>{account.name}</span>
          </div>
          <button type="button" className="secondary" onClick={logout}>
            Đăng xuất
          </button>
        </div>
      </header>
      <div className="app-layout">
        <aside className="sidebar">
          <nav aria-label="Điều hướng Mod">{navigation()}</nav>
        </aside>
        <main className="page-content">
          {error && (
            <p role="alert" className="error-banner">
              {error}
            </p>
          )}
          {children}
        </main>
      </div>
      {drawer && (
        <Modal title="Điều hướng Mod" variant="drawer" onClose={close}>
          <nav className="drawer-nav" aria-label="Điều hướng Mod di động">
            {navigation()}
          </nav>
        </Modal>
      )}
    </div>
  );
}
