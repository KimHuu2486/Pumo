/** Purpose: Render the shared header, responsive navigation and profile menu. Input: current route, profile and callbacks. Output: application frame. */
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import type { PrototypeState } from '@pumo/shared';
import { Icon, Unavailable } from './Button';
import { Modal } from './Modal';
import logo from '../assets/pumo-logo.svg';
import avatar from '../assets/avatar.png';
interface ShellProps {
  state: PrototypeState;
  path: string;
  onExpense: () => void;
  onReset: () => void;
  onLogout: () => void;
  testTools: boolean;
  children: ReactNode;
}
/** Render consistent navigation without duplicating financial state. @param props Profile, active route and page content. @returns Responsive application shell. */
export function AppShell({
  state,
  path,
  onReset,
  onLogout,
  testTools,
  children,
}: ShellProps): JSX.Element {
  const [drawer, setDrawer] = useState(false);
  const [account, setAccount] = useState(false);
  /** Toggle the compact navigation. @returns No value. */
  function toggleDrawer(): void {
    setDrawer(!drawer);
  }
  /** Close compact navigation. @returns No value. */
  function closeDrawer(): void {
    setDrawer(false);
  }
  /** Toggle the profile menu. @returns No value. */
  function toggleAccount(): void {
    setAccount(!account);
  }
  /** Close profile menu. @returns No value. */
  function closeAccount(): void {
    setAccount(false);
  }
  /** Open reset after dismissing account details. @returns No value. */
  function reset(): void {
    setAccount(false);
    onReset();
  }
  /** End the session from the profile menu. @returns No value. */
  function logout(): void {
    setAccount(false);
    onLogout();
  }
  /** Render declared navigation routes and explicit unavailable items. @returns Navigation content. */
  function navigation(): JSX.Element {
    return (
      <>
        <a
          className={path === '/overview' ? 'active' : ''}
          href="#/overview"
          onClick={closeDrawer}
        >
          <Icon name="home" />
          Tổng quan
        </a>
        <a
          className={path.startsWith('/wallets') ? 'active' : ''}
          href="#/wallets/sources"
          onClick={closeDrawer}
        >
          <Icon name="wallet" />
          Ví
        </a>
        <a
          className={path === '/budgets' ? 'active' : ''}
          href="#/budgets"
          onClick={closeDrawer}
        >
          <Icon name="target" />
          Kế hoạch
        </a>
        <Unavailable>
          <Icon name="calendar" />
          Lịch định kỳ
        </Unavailable>
        <a
          className={path === '/reports' ? 'active' : ''}
          href="#/reports"
          onClick={closeDrawer}
        >
          <Icon name="bars" />
          Báo cáo
        </a>
        <Unavailable>
          <Icon name="sparkles" />
          Pumi
        </Unavailable>
      </>
    );
  }
  return (
    <div className="application">
      <header className="app-header">
        <button
          className="icon-button mobile-menu"
          aria-label="Mở menu"
          aria-expanded={drawer}
          onClick={toggleDrawer}
        >
          ☰
        </button>
        <a href="#/overview" className="brand" aria-label="Pumo · Tổng quan">
          <img src={logo} alt="Pumo" />
        </a>
        <div className="header-controls">
          <Unavailable className="global-search">
            <Icon name="search" />
            <span>Tìm kiếm tính năng, giao dịch…</span>
          </Unavailable>
          <Unavailable className="header-round" label="Trò chuyện">
            <Icon name="chat" />
          </Unavailable>
          <Unavailable className="header-round" label="Thông báo">
            <Icon name="bell" />
          </Unavailable>
          <button
            className="account-button"
            onClick={toggleAccount}
            aria-expanded={account}
            aria-haspopup="dialog"
          >
            <img src={avatar} alt="" />
            <span>{state.profile.name}</span>
            <Icon name="down" />
          </button>
        </div>
      </header>
      <div className="app-layout">
        <aside className="sidebar">
          <nav aria-label="Điều hướng chính">{navigation()}</nav>
        </aside>
        <main className="page-content">{children}</main>
      </div>
      {drawer && (
        <Modal title="Điều hướng" onClose={closeDrawer}>
          <nav className="drawer-nav" aria-label="Điều hướng di động">
            {navigation()}
          </nav>
        </Modal>
      )}
      {account && (
        <Modal title="Tài khoản" onClose={closeAccount}>
          <div className="profile-detail">
            <img src={avatar} alt="" />
            <div>
              <h3>{state.profile.name}</h3>
              <p>{state.profile.email}</p>
            </div>
          </div>
          <div className="account-actions">
            {testTools && (
              <button className="secondary" onClick={reset}>
                Đặt lại dữ liệu mẫu
              </button>
            )}
            <button className="secondary" onClick={logout}>
              Đăng xuất
            </button>
            <button className="primary" onClick={closeAccount}>
              Đóng
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
