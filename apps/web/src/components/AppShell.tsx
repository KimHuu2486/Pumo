/** Purpose: Render the flush 236px desktop sidebar, mobile sticky top bar, 5-item bottom nav, account menu and shared PageChromeContext. */
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { JSX, ReactNode } from 'react';
import { navigate } from '../app/hash-router';
import type { FinancialSnapshot as PrototypeState } from '../app/models/index';
import { setPumiLauncher } from '../app/platform/ui-preferences';
import avatar from '../assets/avatar.png';
import { PumiLauncher } from '../features/pumi/PumiLauncher';
import { useSlidingIndicator } from '../hooks/useSlidingIndicator';
import { ActionPopover } from './ActionPopover';
import { BrandLogo } from './BrandLogo';
import { Icon, Unavailable } from './Button';
import { InstallAppButton } from './InstallAppButton';
import { PageChromeContext } from './page-chrome-context';
import { Toast } from './Toast';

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

const MOBILE_QUERY = '(max-width: 900px)';

/** Subscribe to viewport media query changes for responsive shell layout switching.
 * @param listener React external store listener.
 * @returns Unsubscribe cleanup callback.
 */
function subscribeMobileViewport(listener: () => void): () => void {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return /** No-op cleanup in non-browser environments. @returns Nothing. */ () =>
      undefined;
  }
  const mq = window.matchMedia(MOBILE_QUERY);
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', listener);
    return /** Removes modern media query listener. @returns Nothing. */ () =>
      mq.removeEventListener('change', listener);
  }
  mq.addListener(listener);
  return /** Removes legacy media query listener. @returns Nothing. */ () =>
    mq.removeListener(listener);
}

/** Read whether the active viewport is in the mobile shell breakpoint (<= 900px).
 * @returns True when viewport width is 900px or less.
 */
function readMobileViewport(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia(MOBILE_QUERY).matches;
}

/** Render the persistent application shell with sliding sidebar navigation, shared header chrome and responsive mobile chrome.
 * @param props Workspace snapshot, active route path, action handlers and page content.
 * @returns Rendered shell layout.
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
  const isMobile = useSyncExternalStore(
    subscribeMobileViewport,
    readMobileViewport,
    /** Server/test fallback assuming desktop layout. @returns False. */ () =>
      false,
  );
  const sidebarNavRef = useRef<HTMLElement>(null);
  const [launcherHiddenToast, setLauncherHiddenToast] = useState(false);

  const dismissLauncherToast = useCallback(
    /** Hide the floating launcher undo toast. @returns Nothing. */ () =>
      setLauncherHiddenToast(false),
    [],
  );

  const planningActive =
    path === '/budgets' || path === '/goals' || path === '/budgets/history';
  const walletsActive = path.startsWith('/wallets');
  const recurringActive = path.startsWith('/recurring');

  const activeNavKey =
    path === '/overview'
      ? 'overview'
      : walletsActive
        ? 'wallets'
        : planningActive
          ? 'planning'
          : recurringActive
            ? 'recurring'
            : path === '/reports'
              ? 'reports'
              : path === '/pumi'
                ? 'pumi'
                : '';

  useSlidingIndicator(
    sidebarNavRef,
    'a[aria-current="page"]',
    `${activeNavKey}:${isMobile}`,
  );

  const unreadNotifications =
    'notifications' in state
      ? state.notifications.filter(
          /** Keeps unread notification records. @param item Notification item. @returns True when unread. */ (
            item,
          ) => !item.read,
        ).length
      : 0;
  const pendingOccurrences =
    'occurrences' in state
      ? state.occurrences.filter(
          /** Keeps pending recurring occurrences. @param item Occurrence item. @returns True when pending. */ (
            item,
          ) => item.status === 'pending',
        ).length
      : 0;
  const pendingClassifications =
    'goals' in state
      ? state.transactions.filter(
          /** Keeps pending unclassified bank movements. @param tx Ledger transaction. @returns True when pending classification. */ (
            tx,
          ) => tx.classification === 'pending',
        ).length
      : 0;

  const bellControl = phase2 ? (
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
  );

  const quickAddControl = (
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
  );

  const pageChromeValue = useMemo(
    /** Memoizes shared desktop header controls provided to PageHeader. @returns PageChromeContextValue. */ () => ({
      isMobile,
      bell: bellControl,
      quickAdd: quickAddControl,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isMobile, path, phase2, unreadNotifications, onExpense],
  );

  /** Render the single account trigger and popover menu tailored to desktop sidebar or mobile top bar.
   * @param compact Whether to render the compact mobile avatar trigger.
   * @returns Account ActionPopover element.
   */
  function renderAccountMenu(compact: boolean): JSX.Element {
    return (
      <ActionPopover
        label="Tài khoản"
        triggerClassName="account-button"
        panelClassName="account-popover"
        align={compact ? 'end' : 'start'}
        closeOnKey={path}
        triggerContent={
          compact ? (
            <img src={avatarUrl || avatar} alt="" width={34} height={34} />
          ) : (
            <>
              <img src={avatarUrl || avatar} alt="" width={34} height={34} />
              <span className="sidebar-account-meta">
                <span className="account-name">{state.profile.name}</span>
                <span className="account-email">{state.profile.email}</span>
              </span>
            </>
          )
        }
      >
        {
          /** Renders account navigation links and session actions inside the popover. @param closeMenu Callback to hide the popover. @returns Popover body. */ (
            closeMenu,
          ) => (
            <div className="account-popover-content">
              <div className="account-popover-header">
                <img src={avatarUrl || avatar} alt="" width={44} height={44} />
                <div>
                  <strong>{state.profile.name}</strong>
                  <p className="caption">{state.profile.email}</p>
                </div>
              </div>
              <hr className="popover-divider" />
              <div className="popover-action-list">
                {compact && (
                  <>
                    {phase2 && (
                      <a
                        className={`popover-action-item${recurringActive ? ' is-current' : ''}`}
                        href="#/recurring"
                        aria-current={recurringActive ? 'page' : undefined}
                        onClick={closeMenu}
                      >
                        Lịch định kỳ
                      </a>
                    )}
                    <a
                      className={`popover-action-item${path === '/reports' ? ' is-current' : ''}`}
                      href="#/reports"
                      aria-current={path === '/reports' ? 'page' : undefined}
                      onClick={closeMenu}
                    >
                      Báo cáo
                    </a>
                    {phase2 && (
                      <a
                        className={`popover-action-item${path === '/notifications' ? ' is-current' : ''}`}
                        href="#/notifications"
                        aria-current={
                          path === '/notifications' ? 'page' : undefined
                        }
                        onClick={closeMenu}
                      >
                        Thông báo
                      </a>
                    )}
                    <hr className="popover-divider" />
                  </>
                )}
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
                      /** Opens the sandbox reset confirmation dialog. @returns No value. */ () => {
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
                    /** Opens the logout confirmation dialog. @returns No value. */ () => {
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
    );
  }

  return (
    <PageChromeContext.Provider value={pageChromeValue}>
      <div className="application app-shell">
        <a href="#main-content" className="skip-link visually-hidden">
          Chuyển đến nội dung chính
        </a>

        {isMobile && (
          <header className="mobile-top-bar">
            <a href="#/overview" className="brand" aria-label="Pumo Tổng quan">
              <BrandLogo className="brand-logo" width={100} height={34} />
            </a>
            {bellControl}
            {renderAccountMenu(true)}
          </header>
        )}

        <div className="app-layout">
          <aside className="sidebar">
            <a
              href="#/overview"
              className="sidebar-brand"
              aria-label="Pumo Tổng quan"
            >
              <BrandLogo className="brand-logo" width={118} height={40} />
            </a>

            <nav ref={sidebarNavRef} aria-label="Điều hướng chính">
              <span
                className="sidebar-nav-indicator"
                data-sliding-indicator=""
                aria-hidden="true"
              />
              <a
                className={path === '/overview' ? 'active' : ''}
                aria-current={path === '/overview' ? 'page' : undefined}
                href="#/overview"
              >
                <Icon name="home" />
                <span>Tổng quan</span>
              </a>
              <a
                className={walletsActive ? 'active' : ''}
                aria-current={walletsActive ? 'page' : undefined}
                href="#/wallets/sources"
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
              >
                <Icon name="target" />
                <span>Kế hoạch</span>
              </a>
              {phase2 ? (
                <a
                  className={recurringActive ? 'active' : ''}
                  aria-current={recurringActive ? 'page' : undefined}
                  href="#/recurring"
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
              >
                <Icon name="bars" />
                <span>Báo cáo</span>
              </a>
              {phase2 ? (
                <a
                  className={path === '/pumi' ? 'active' : ''}
                  aria-current={path === '/pumi' ? 'page' : undefined}
                  href="#/pumi"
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
            </nav>

            {!isMobile && (
              <div className="sidebar-foot">{renderAccountMenu(false)}</div>
            )}
          </aside>

          <main id="main-content" className="page-content" tabIndex={-1}>
            <div className="page-frame">{children}</div>
          </main>
        </div>

        <nav
          className="mobile-bottom-nav"
          aria-label="Điều hướng nhanh di động"
        >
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

        {phase2 && (
          <PumiLauncher
            path={path}
            onOpen={
              /** Navigate to Pumi page when launcher is tapped (upgraded to floating panel in Task 17). @returns Nothing. */ () =>
                navigate('/pumi')
            }
            onDismissed={
              /** Show undo toast after dragging launcher into dismiss zone. @returns Nothing. */ () =>
                setLauncherHiddenToast(true)
            }
          />
        )}

        {launcherHiddenToast && (
          <Toast
            message="Đã ẩn Pumi"
            actionLabel="Hoàn tác"
            onAction={
              /** Restore floating launcher visibility. @returns Nothing. */ () =>
                setPumiLauncher({ visible: true })
            }
            onDismiss={dismissLauncherToast}
          />
        )}
      </div>
    </PageChromeContext.Provider>
  );
}
