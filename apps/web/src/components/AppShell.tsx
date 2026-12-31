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
import { isActivePendingTransaction } from '../app/domain/phase2-selectors';
import type { FinanceCommand } from '../app/domain/phase2-finance';
import type { RecurringCommand } from '../app/domain/phase2-recurring';
import type {
  LedgerState,
  LocalAccount,
  FinancialSnapshot as PrototypeState,
} from '../app/models/index';
import {
  setPumiLauncher,
  useUiPreferences,
} from '../app/platform/ui-preferences';
import { syntheticEmailProvider } from '../features/auth/account-email';
import { AvatarDialog } from '../features/auth/AvatarDialog';
import { PumiChatPanel } from '../features/pumi/PumiChatPanel';
import { PumiLauncher } from '../features/pumi/PumiLauncher';
import { PumiPanelContext } from '../features/pumi/pumi-panel-context';
import { useSlidingIndicator } from '../hooks/useSlidingIndicator';
import { ActionPopover } from './ActionPopover';
import { Avatar } from './Avatar';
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
  account: LocalAccount;
  dispatchFinance?: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring?: (command: RecurringCommand) => Promise<void>;
  onOpenBudgetSuggestion?: (suggestion: {
    purposeId: string;
    amount: number;
    actionKind?: 'allocate' | 'transfer';
    fromPurposeId?: string;
  }) => void;
  onOpenTransaction?: (transactionId: string) => void;
  onOpenPendingQueue?: () => void;
  minimal?: boolean;
  onEnterMinimal?: () => void;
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
  account,
  dispatchFinance,
  dispatchRecurring,
  onOpenBudgetSuggestion,
  onOpenTransaction,
  onOpenPendingQueue,
  minimal = false,
  onEnterMinimal,
}: ShellProps): JSX.Element {
  const isMobile = useSyncExternalStore(
    subscribeMobileViewport,
    readMobileViewport,
    /** Server/test fallback assuming desktop layout. @returns False. */ () =>
      false,
  );
  const { pumiLauncher, setUiMode, resolvedTheme, setTheme } =
    useUiPreferences();
  const sidebarNavRef = useRef<HTMLElement>(null);
  const launcherButtonRef = useRef<HTMLButtonElement>(null);
  const [launcherHiddenToast, setLauncherHiddenToast] = useState(false);
  const [avatarDialogOpen, setAvatarDialogOpen] = useState(false);
  const [panelState, setPanelState] = useState<{
    open: boolean;
    prefill?: string;
    initialMode: 'text' | 'receipt' | 'capture';
    modeRequestSeq: number;
    focusTarget: 'input' | 'send';
    origin: { x: number; y: number };
  }>({
    open: false,
    initialMode: 'text',
    modeRequestSeq: 0,
    focusTarget: 'input',
    origin: { x: 1380, y: 840 },
  });

  const dismissLauncherToast = useCallback(
    /** Hide the floating launcher undo toast. @returns Nothing. */ () =>
      setLauncherHiddenToast(false),
    [],
  );

  const openPumiPanel = useCallback(
    /** Open the floating Pumi chat panel with optional prefilled text, mode, and origin coordinates. @param prefill Optional prompt prefill. @param initialMode Optional composer mode. @param origin Optional trigger point. @returns Nothing. */ (
      prefill?: string,
      initialMode: 'text' | 'receipt' | 'capture' = 'text',
      origin?: { x: number; y: number },
    ) => {
      const fallbackOrigin =
        typeof window !== 'undefined'
          ? { x: window.innerWidth - 52, y: window.innerHeight - 52 }
          : { x: 1380, y: 840 };
      setPanelState(
        /** Update panel state and bump modeRequestSeq so repeated receipt triggers apply reliably. @param prev Previous panel state. @returns Next panel state. */ (
          prev,
        ) => ({
          open: true,
          prefill,
          initialMode,
          modeRequestSeq: prev.modeRequestSeq + 1,
          focusTarget: prefill ? 'send' : 'input',
          origin: origin ?? fallbackOrigin,
        }),
      );
    },
    [],
  );

  const closePumiPanel = useCallback(
    /** Close the floating Pumi panel and restore focus to the floating launcher button. @returns Nothing. */ () => {
      setPanelState(
        /** Mark panel closed. @param prev Previous panel state. @returns Closed panel state. */ (
          prev,
        ) => ({ ...prev, open: false }),
      );
      requestAnimationFrame(
        /** Restore keyboard focus to the launcher button once visible again. @returns Nothing. */ () => {
          launcherButtonRef.current?.focus();
        },
      );
    },
    [],
  );

  const isPanelVisible = panelState.open && path !== '/pumi';

  const panelContextValue = useMemo(
    /** Provide Pumi panel open/close controller to nested pages. @returns Panel context object. */ () => ({
      open: /** Open panel optionally prefilled with text and initial mode. @param prefill Prompt text. @param initialMode Composer mode. @returns Nothing. */ (
        prefill?: string,
        initialMode?: 'text' | 'receipt' | 'capture',
      ) => openPumiPanel(prefill, initialMode),
      close: closePumiPanel,
      isOpen: isPanelVisible,
    }),
    [openPumiPanel, closePumiPanel, isPanelVisible],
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
          /** Keeps pending unclassified bank movements on active source wallets. @param tx Ledger transaction. @returns True when pending classification. */ (
            tx,
          ) => isActivePendingTransaction(state, tx),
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

  const handleEnterMinimal = useCallback(
    /** Enter Minimalist Mode via router controller when provided, or directly via preferences. @returns Nothing. */ () => {
      if (onEnterMinimal) {
        onEnterMinimal();
        return;
      }
      setUiMode('minimal');
    },
    [onEnterMinimal, setUiMode],
  );

  const pageChromeValue = useMemo(
    /** Memoizes shared desktop header controls provided to PageHeader. @returns PageChromeContextValue. */ () => ({
      isMobile,
      bell: bellControl,
      quickAdd: quickAddControl,
      enterMinimal: handleEnterMinimal,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isMobile,
      path,
      phase2,
      unreadNotifications,
      onExpense,
      handleEnterMinimal,
    ],
  );

  const nextTheme = ({ light: 'warm', warm: 'dark', dark: 'light' } as const)[
    resolvedTheme
  ];
  /** Render the single account trigger and popover menu tailored to desktop sidebar or mobile top bar.
   * @param compact Whether to render the compact mobile avatar trigger.
   * @returns Account ActionPopover element.
   */
  function renderAccountMenu(compact: boolean): JSX.Element {
    const provider = syntheticEmailProvider(state.profile.email);
    const subtitle = provider ? `Tài khoản ${provider}` : state.profile.email;
    return (
      <ActionPopover
        label="Tài khoản"
        triggerClassName="account-button"
        panelClassName="account-popover"
        align={compact ? 'end' : 'start'}
        closeOnKey={path}
        triggerContent={
          compact ? (
            <>
              <Avatar account={account} size={34} />
              <span className="sr-only">Tài khoản</span>
            </>
          ) : (
            <>
              <Avatar account={account} size={34} />
              <span className="sidebar-account-meta">
                <span className="account-name" title={state.profile.name}>
                  {state.profile.name}
                </span>
                <span className="account-email" title={subtitle}>
                  {subtitle}
                </span>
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
                {phase2 ? (
                  <button
                    type="button"
                    className="avatar-trigger"
                    aria-label="Đổi ảnh đại diện"
                    title="Đổi ảnh đại diện"
                    aria-haspopup="dialog"
                    onClick={
                      /** Open the photo editor from the account avatar. @returns Nothing. */ () => {
                        closeMenu();
                        setAvatarDialogOpen(true);
                      }
                    }
                  >
                    <Avatar account={account} size={44} />
                    <Icon name="camera" />
                  </button>
                ) : (
                  <Avatar account={account} size={44} />
                )}
                <div className="account-popover-meta">
                  <strong title={state.profile.name}>
                    {state.profile.name}
                  </strong>
                  <p className="caption" title={subtitle}>
                    {subtitle}
                  </p>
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
                        <Icon name="calendar" /> Lịch định kỳ
                      </a>
                    )}
                    <a
                      className={`popover-action-item${path === '/reports' ? ' is-current' : ''}`}
                      href="#/reports"
                      aria-current={path === '/reports' ? 'page' : undefined}
                      onClick={closeMenu}
                    >
                      <Icon name="bars" /> Báo cáo
                    </a>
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
                    <Icon name="shield" /> Hồ sơ & bảo mật
                  </a>
                )}
                <button
                  type="button"
                  className="popover-action-item"
                  onClick={
                    /** Switches the workspace to Minimalist Mode and closes the account menu. @returns No value. */ () => {
                      closeMenu();
                      handleEnterMinimal();
                    }
                  }
                >
                  <Icon name="minimize" /> Chế độ tối giản
                </button>
                <button
                  type="button"
                  className="popover-action-item"
                  onClick={
                    /** Advance the shared color palette. @returns Nothing. */ () =>
                      setTheme(nextTheme)
                  }
                >
                  <Icon
                    name={
                      nextTheme === 'dark'
                        ? 'moon'
                        : nextTheme === 'warm'
                          ? 'book'
                          : 'sun'
                    }
                  />
                  Chuyển sang giao diện{' '}
                  {{ light: 'sáng', dark: 'tối', warm: 'giấy ấm' }[nextTheme]}
                </button>
                <a
                  className={`popover-action-item${path === '/settings' ? ' is-current' : ''}`}
                  href="#/settings"
                  aria-current={path === '/settings' ? 'page' : undefined}
                  onClick={closeMenu}
                >
                  <Icon name="sliders" /> Cài đặt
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
                    <Icon name="undo" /> Đặt lại dữ liệu mẫu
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
                  <Icon name="signOut" /> Đăng xuất
                </button>
              </div>
            </div>
          )
        }
      </ActionPopover>
    );
  }

  const ledgerState: LedgerState | null =
    'goals' in state ? (state as LedgerState) : null;

  return (
    <PumiPanelContext.Provider value={panelContextValue}>
      <PageChromeContext.Provider value={pageChromeValue}>
        <div
          className="application app-shell"
          data-ui-mode={minimal ? 'minimal' : 'full'}
        >
          <a href="#main-content" className="skip-link visually-hidden">
            Chuyển đến nội dung chính
          </a>

          {!minimal && isMobile && (
            <header className="mobile-top-bar">
              <a
                href="#/overview"
                className="brand"
                aria-label="Pumo Tổng quan"
              >
                <BrandLogo className="brand-logo" width={100} height={34} />
              </a>
              <button
                type="button"
                className="header-round mobile-minimal-toggle"
                aria-label="Chuyển sang giao diện tối giản"
                title="Tối giản"
                onClick={handleEnterMinimal}
              >
                <Icon name="minimize" />
              </button>
              {bellControl}
              {renderAccountMenu(true)}
            </header>
          )}

          <div className="app-layout">
            {!minimal && (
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
                      <span
                        className="nav-badge"
                        title="Giao dịch chờ phân loại"
                      >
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
            )}

            <main id="main-content" className="page-content" tabIndex={-1}>
              <div className="page-frame">{children}</div>
            </main>
          </div>

          {!minimal && (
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
                      {pendingClassifications > 9
                        ? '9+'
                        : pendingClassifications}
                    </span>
                  )}
                </span>
                <span>Ví</span>
              </a>
              <button
                type="button"
                className="mobile-bottom-fab"
                aria-label="Ghi sổ, Ghi giao dịch mới"
                onClick={onExpense}
              >
                <span className="mobile-bottom-fab-circle" aria-hidden="true">
                  <Icon name="plus" />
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
          )}

          {!minimal && phase2 && (
            <PumiLauncher
              path={path}
              hidden={isPanelVisible}
              buttonRef={launcherButtonRef}
              onOpen={
                /** Open the floating Pumi chat panel anchored to the launcher. @param origin Launcher center coordinates. @returns Nothing. */ (
                  origin,
                ) => openPumiPanel(undefined, 'text', origin)
              }
              onDismissed={
                /** Show undo toast after dragging launcher into dismiss zone. @returns Nothing. */ () =>
                  setLauncherHiddenToast(true)
              }
            />
          )}

          {phase2 &&
            isPanelVisible &&
            ledgerState &&
            dispatchFinance &&
            dispatchRecurring && (
              <PumiChatPanel
                side={pumiLauncher.side}
                origin={panelState.origin}
                isMobile={isMobile}
                ledger={ledgerState}
                dispatchFinance={dispatchFinance}
                dispatchRecurring={dispatchRecurring}
                prefill={panelState.prefill}
                initialMode={panelState.initialMode}
                modeRequestSeq={panelState.modeRequestSeq}
                focusTarget={panelState.focusTarget}
                onOpenBudget={
                  /** Open budget suggestion modal in place (closing only the full-screen mobile Pumi dialog to avoid stacked native modals). @param suggestion Allocation suggestion. @returns Nothing. */ (
                    suggestion,
                  ) => {
                    if (isMobile) {
                      setPanelState(
                        /** Hide full-screen mobile panel before opening native dialog. @param prev Previous panel state. @returns Closed panel state. */ (
                          prev,
                        ) => ({ ...prev, open: false }),
                      );
                    }
                    onOpenBudgetSuggestion?.(suggestion);
                  }
                }
                onOpenManual={onExpense}
                onOpenTransaction={
                  onOpenTransaction
                    ? /** Open transaction modal in place without leaving the active route. @param id Transaction identifier. @returns Nothing. */ (
                        id,
                      ) => {
                        if (isMobile) {
                          setPanelState(
                            /** Hide full-screen mobile panel before opening modal. @param prev Previous panel state. @returns Closed panel state. */ (
                              prev,
                            ) => ({ ...prev, open: false }),
                          );
                        }
                        onOpenTransaction(id);
                      }
                    : undefined
                }
                onOpenPendingQueue={
                  onOpenPendingQueue
                    ? /** Open pending classification queue modal in place. @returns Nothing. */ () => {
                        if (isMobile) {
                          setPanelState(
                            /** Hide full-screen mobile panel before opening modal. @param prev Previous panel state. @returns Closed panel state. */ (
                              prev,
                            ) => ({ ...prev, open: false }),
                          );
                        }
                        onOpenPendingQueue();
                      }
                    : undefined
                }
                testTools={testTools}
                onClose={closePumiPanel}
                onOpenFullPage={
                  /** Close floating panel and open full /pumi route. @returns Nothing. */ () => {
                    setPanelState(
                      /** Hide panel before routing to /pumi. @param prev Previous panel state. @returns Closed panel state. */ (
                        prev,
                      ) => ({ ...prev, open: false }),
                    );
                    navigate('/pumi');
                  }
                }
              />
            )}

          {avatarDialogOpen && (
            <AvatarDialog
              account={account}
              onClose={
                /** Dismiss the avatar dialog. @returns Nothing. */ () =>
                  setAvatarDialogOpen(false)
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
    </PumiPanelContext.Provider>
  );
}
