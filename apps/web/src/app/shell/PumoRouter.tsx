/** Purpose: Coordinate role-guarded routing, SPA page titles, lazy feature loading and global workspace dialogs. */
import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { JSX, ReactNode } from 'react';
import { AppShell } from '../../components/AppShell';
import { Phase2LoginPage } from '../../features/auth/Phase2LoginPage';
import { ModLoginPage } from '../../features/mod/ModLoginPage';
import { MinimalView } from '../../features/minimal/MinimalView';
import { OverviewPage } from '../../features/overview/OverviewPage';
import { clearStoredPumiChat } from '../../features/pumi/pumi-chat-context';
import { PumiChatProvider } from '../../features/pumi/PumiChatProvider';
import { ReportsPage } from '../../features/reports/ReportsPage';
import { apiMode } from '../data/api-client';
import { resolveDemoTools } from '../platform/demo-tools';
import { useUiPreferences } from '../platform/ui-preferences';
import type { TestScenario } from '../data/phase2-test-fixtures';
import {
  projectModWorkspace,
  selectModWorkspace,
} from '../domain/phase2-accounts';
import type { FinanceCommand } from '../domain/phase2-finance';
import {
  getLastProgrammaticNavigateAt,
  getRouteGroup,
  isRoute,
  navigate,
  type RoutePath,
} from '../hash-router';
import { resolveRootRoute } from '../portal-host';
import { useHashRoute } from '../use-hash-route';
import { useWorkspace } from '../use-workspace';
import { scrollActionOnNavigate } from './scroll-policy';
import { WorkspaceBootstrap } from './WorkspaceBootstrap';
import { WorkspaceDialogs, type RouteDialogState } from './WorkspaceDialogs';

const RegistrationPage = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/auth/RegistrationPage'))
      .RegistrationPage,
  }),
);
const RecoveryPage = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/auth/RecoveryPage')).RecoveryPage,
  }),
);
const AccountPage = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/auth/AccountPage')).AccountPage,
  }),
);
const SettingsPage = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/settings/SettingsPage'))
      .SettingsPage,
  }),
);
const ModShell = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/mod/ModShell')).ModShell,
  }),
);
const ModWorkspace = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/mod/ModWorkspace')).ModWorkspace,
  }),
);
const WalletManager = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/wallets/WalletManager'))
      .WalletManager,
  }),
);
const PlanningWorkspace = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/budgets/PlanningWorkspace'))
      .PlanningWorkspace,
  }),
);
const RecurringPage = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/recurring/RecurringPage'))
      .RecurringPage,
  }),
);
const NotificationsPage = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/notifications/NotificationsPage'))
      .NotificationsPage,
  }),
);
const PumiPage = lazy(
  /** Runs the callback for the current operation. @returns Result of the operation. */ async () => ({
    default: (await import('../../features/pumi/PumiPage')).PumiPage,
  }),
);

/** Renders the placeholder shown while a lazily loaded page is being fetched. @returns Loading text. */
function RouteLoading(): JSX.Element {
  return (
    <p className="feature-loading" role="status">
      Đang mở trang…
    </p>
  );
}

/** Handles page title for path for the current view.
 * @param path Route or API path.
 * @returns Computed text.
 */
function pageTitleForPath(path: string): string {
  if (path === '/overview') return 'Tổng quan | Pumo';
  if (path === '/wallets/transactions') return 'Lịch sử giao dịch | Pumo';
  if (path === '/wallets/purposes') return 'Ví mục đích | Pumo';
  if (path === '/wallets/pending') return 'Chờ phân loại | Pumo';
  if (path === '/wallets/archived') return 'Ví lưu trữ | Pumo';
  if (path.startsWith('/wallets')) return 'Ví & Giao dịch | Pumo';
  if (path === '/goals') return 'Mục tiêu tiết kiệm | Pumo';
  if (path === '/budgets/history') return 'Lịch sử phân bổ | Pumo';
  if (path === '/budgets') return 'Kế hoạch ngân sách | Pumo';
  if (path.startsWith('/recurring')) return 'Lịch định kỳ | Pumo';
  if (path === '/reports') return 'Báo cáo thu chi | Pumo';
  if (path === '/pumi') return 'Trợ lý Pumi | Pumo';
  if (path === '/notifications') return 'Thông báo | Pumo';
  if (path === '/account') return 'Tài khoản | Pumo';
  if (path === '/settings') return 'Cài đặt | Pumo';
  if (path.startsWith('/mod')) return 'Mod Portal | Pumo';
  if (path === '/register') return 'Đăng ký tài khoản | Pumo';
  if (path === '/recover' || path === '/recover-password')
    return 'Khôi phục mật khẩu | Pumo';
  return 'Đăng nhập | Pumo';
}

/** Guards initial loading, error recovery and legacy migration before rendering routes.
 * @returns Rendered interface.
 */
export function PumoApplication(): JSX.Element {
  return (
    <WorkspaceBootstrap>
      <PumoRoutes />
    </WorkspaceBootstrap>
  );
}

/** Renders the pumo routes component.
 * @returns Rendered interface.
 */
function PumoRoutes(): JSX.Element {
  const workspace = useWorkspace();
  const route = useHashRoute();
  const prevPathRef = useRef<string | null>(null);
  const lastLinkClickAtRef = useRef(0);
  const isHistoryNavRef = useRef(false);
  const pumiUserId =
    workspace.account?.role === 'user' ? workspace.account.id : undefined;
  const prevPumiUserIdRef = useRef<string | undefined>(undefined);

  useEffect(
    /** Clear the previous user's persisted Pumi thread on logout or account switch. @returns Nothing. */ () => {
      const prev = prevPumiUserIdRef.current;
      if (prev && prev !== pumiUserId) clearStoredPumiChat(prev);
      prevPumiUserIdRef.current = pumiUserId;
    },
    [pumiUserId],
  );

  useEffect(
    /** Tracks anchor link clicks and popstate events to distinguish browser Back/Forward history navigation from in-app links. @returns Cleanup removing listeners. */ () => {
      /** Records timestamp when a hash link is clicked. @param event Document click event. @returns Nothing. */
      function handleClick(event: MouseEvent): void {
        const target = event.target;
        if (target instanceof Element && target.closest('a[href^="#"]')) {
          lastLinkClickAtRef.current = Date.now();
        }
      }
      /** Flags history navigation when popstate fires without a recent intentional link click or navigate() call. @returns Nothing. */
      function handlePopState(): void {
        const now = Date.now();
        const intentional =
          now - lastLinkClickAtRef.current < 250 ||
          now - getLastProgrammaticNavigateAt() < 250;
        isHistoryNavRef.current = !intentional;
      }
      document.addEventListener('click', handleClick, true);
      window.addEventListener('popstate', handlePopState);
      return /** Removes click and popstate listeners. @returns Nothing. */ () => {
        document.removeEventListener('click', handleClick, true);
        window.removeEventListener('popstate', handlePopState);
      };
    },
    [],
  );

  useLayoutEffect(
    /** Updates document title and applies route scroll policy before paint whenever the active path changes. @returns Nothing. */ () => {
      document.title = pageTitleForPath(route.path);
      const action = scrollActionOnNavigate(
        prevPathRef.current,
        route.path,
        isHistoryNavRef.current,
      );
      prevPathRef.current = route.path;
      isHistoryNavRef.current = false;

      if (action === 'top') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      } else if (action === 'tabs') {
        requestAnimationFrame(
          /** Scrolls just enough to reveal the page tab bar when it is scrolled above the viewport top edge. @returns Nothing. */ () => {
            const tabRow =
              document.querySelector<HTMLElement>('[data-page-tabs]');
            if (!tabRow) {
              return;
            }
            const topBar = document.querySelector<HTMLElement>(
              '.mobile-top-bar, .app-header',
            );
            const topOffset =
              topBar && getComputedStyle(topBar).display !== 'none'
                ? topBar.getBoundingClientRect().bottom
                : 0;
            const rect = tabRow.getBoundingClientRect();
            if (rect.top < topOffset) {
              window.scrollTo({
                top: Math.max(0, window.scrollY + rect.top - topOffset),
                behavior: 'auto',
              });
            }
          },
        );
      }
    },
    [route.path],
  );

  return (
    <PumiChatProvider
      key={pumiUserId ? `${pumiUserId}:${workspace.token}` : 'guest'}
      storageKey={pumiUserId}
    >
      <GuardedRouteView
        routeKey={route.key}
        path={route.path}
        query={route.query}
      />
    </PumiChatProvider>
  );
}

/** Renders the guarded route view component.
 * @returns Rendered interface.
 */
function GuardedRouteView({
  routeKey,
  path,
  query,
}: {
  routeKey: string;
  path: string;
  query: URLSearchParams;
}): JSX.Element {
  const {
    account,
    ledger,
    state,
    token,
    stale,
    staleMessage,
    pendingRecovery,
    reload,
    reset,
    dispatchAccount,
    searchModerationAccounts,
    searchModerationActivity,
    dispatchFinance,
    dispatchRecurring,
  } = useWorkspace();

  const [routeDialog, setRouteDialog] = useState<RouteDialogState | null>(null);
  const [transferPending, setTransferPending] = useState(false);
  const { uiMode, setUiMode } = useUiPreferences();
  const [deepLinkBypass, setDeepLinkBypass] = useState(
    /** Bypass MinimalView when initial load targets a deep-link route or query. @returns True when starting on a non-overview deep link. */ () =>
      uiMode === 'minimal' &&
      (path !== '/overview' || query.toString().length > 0),
  );
  const isMinimalActive = uiMode === 'minimal' && !deepLinkBypass;
  const prevMinimalPathRef = useRef(path);

  useEffect(
    /** Bypass MinimalView when the user navigates to another route while Minimalist Mode is active. @returns Nothing. */ () => {
      const prevPath = prevMinimalPathRef.current;
      prevMinimalPathRef.current = path;
      if (isMinimalActive && path !== prevPath && path !== '/overview') {
        setDeepLinkBypass(true);
      }
    },
    [isMinimalActive, path],
  );

  const enterMinimal = useCallback(
    /** Switch into Minimalist Mode clearing any prior deep-link bypass. @returns Nothing. */ () => {
      setDeepLinkBypass(false);
      setUiMode('minimal');
    },
    [setUiMode],
  );

  const exitMinimal = useCallback(
    /** Exit Minimalist Mode and optionally navigate to a full-mode route. @param targetPath Optional destination hash path. @returns Nothing. */ (
      targetPath?: RoutePath,
    ) => {
      setDeepLinkBypass(false);
      setUiMode('full');
      if (targetPath) {
        navigate(targetPath);
      }
    },
    [setUiMode],
  );
  const [routeNotice, setRouteNotice] = useState<{
    routeKey: string;
    text: string;
  }>({ routeKey: '', text: '' });

  const dialog =
    routeDialog?.routeKey === routeKey
      ? routeDialog.dialog
      : path === '/budgets' && query.get('action') === 'allocate'
        ? 'allocation'
        : null;
  const allocationTargetId =
    routeDialog?.routeKey === routeKey
      ? routeDialog.allocationTargetId
      : (query.get('purposeId') ?? undefined);
  const allocationInitialAmount =
    routeDialog?.routeKey === routeKey &&
    routeDialog.allocationAmount !== undefined
      ? routeDialog.allocationAmount
      : query.get('action') === 'allocate'
        ? (query.get('amount') ?? '')
        : '';
  const notice = routeNotice.routeKey === routeKey ? routeNotice.text : '';

  const setDialog = useCallback(
    /** Sets the active workspace dialog scoped to the current routeKey. @param next Dialog identifier or null. @param targetId Optional purpose wallet ID for allocation dialog. @returns Nothing. */ (
      next:
        | 'expense'
        | 'allocation'
        | 'transfer'
        | 'transaction'
        | 'reset'
        | 'logout'
        | null,
      targetId?: string,
    ): void => {
      setRouteDialog({
        routeKey,
        dialog: next,
        allocationTargetId: targetId ?? query.get('purposeId') ?? undefined,
        fixedAllocationTarget: Boolean(targetId),
      });
    },
    [query, routeKey],
  );

  const setNotice = useCallback(
    /** Sets a transient status notice scoped to the current routeKey. @param text Notice message. @returns Nothing. */ (
      text: string,
    ): void => {
      setRouteNotice({ routeKey, text });
    },
    [routeKey],
  );

  const testTools = resolveDemoTools(apiMode, [location.search, query]);
  const publicRoute =
    path === '/login' ||
    path === '/register' ||
    path === '/recover' ||
    path === '/recover-password' ||
    path === '/mod/login' ||
    path === '/mod-portal';

  useEffect(
    /** Synchronizes this view with external state. @returns Cleanup callback when needed. */ () => {
      if (path === '/mod/login') {
        navigate('/mod-portal', query, true);
        return;
      }
      if (!path) {
        navigate(
          resolveRootRoute(account?.role, window.location.hostname),
          undefined,
          true,
        );
        return;
      }
      if (!account && !publicRoute && isRoute(path)) {
        navigate(
          path.startsWith('/mod/') ? '/mod-portal' : '/login',
          new URLSearchParams({
            next: `${path}${query.size ? `?${query}` : ''}`,
          }),
          true,
        );
      } else if (
        account &&
        (path === '/register' ||
          (account.role === 'mod' &&
            (path === '/recover' || path === '/recover-password')))
      ) {
        navigate(
          account.role === 'mod' ? '/mod/users' : '/overview',
          undefined,
          true,
        );
      } else if (account && (path === '/login' || path === '/mod-portal')) {
        const desired = query.get('next') ?? '';
        const [destination, search = ''] = desired.split('?');
        const allowed =
          destination &&
          isRoute(destination) &&
          (account.role === 'mod'
            ? destination.startsWith('/mod/') && destination !== '/mod/login'
            : !destination.startsWith('/mod/') &&
              ![
                '/login',
                '/register',
                '/recover',
                '/recover-password',
                '/mod-portal',
                '/mod/login',
              ].includes(destination));

        navigate(
          allowed
            ? destination
            : account.role === 'mod'
              ? '/mod/users'
              : '/overview',
          new URLSearchParams(search),
          true,
        );
      }
    },
    [account, path, publicRoute, query],
  );

  const clearBudgetAction = useCallback(
    /** Consumes the one-time budget dialog action while preserving unrelated filters. @returns No value. */
    () => {
      const action = query.get('action');
      if (
        path !== '/budgets' ||
        (action !== 'allocate' && action !== 'transfer')
      )
        return;
      const remaining = new URLSearchParams(query);
      remaining.delete('action');
      remaining.delete('amount');
      remaining.delete('fromPurposeId');
      navigate('/budgets', remaining, true);
    },
    [path, query],
  );

  const closeDialog = useCallback(
    /** Closes a dialog and consumes allocation handoff parameters. @returns No value. */
    () => {
      if (dialog === 'allocation' && query.get('action') === 'allocate') {
        setRouteDialog(null);
        clearBudgetAction();
      } else {
        setDialog(null);
      }
    },
    [setDialog, dialog, query, clearBudgetAction],
  );

  /** Opens expense dialog optionally pre-selecting a savings goal.
   * @param goalId Optional savings goal ID.
   * @returns No value.
   */
  function openExpense(goalId?: string): void {
    setNotice('');
    setRouteDialog({
      routeKey,
      dialog: 'expense',
      expenseGoalId: typeof goalId === 'string' && goalId ? goalId : undefined,
    });
  }

  /** Opens the quick expense dialog without pre-selecting a savings goal.
   * @returns No value.
   */
  function openQuickExpense(): void {
    openExpense();
  }

  /** Opens an in-place transaction detail, editor, or classification modal.
   * @param transactionId Target ledger transaction ID.
   * @returns No value.
   */
  function openTransaction(transactionId: string): void {
    setNotice('');
    setRouteDialog({
      routeKey,
      dialog: 'transaction',
      transactionId,
    });
  }

  /** Opens the pending bank classification queue modal in place over the current route.
   * @returns No value.
   */
  function openPendingQueue(): void {
    setNotice('');
    setRouteDialog({
      routeKey,
      dialog: 'pending-queue',
    });
  }

  /** Opens allocation.
   * @param purposeId Purpose wallet ID.
   * @returns No value.
   */
  function openAllocation(purposeId?: string): void {
    setNotice('');
    setDialog(
      'allocation',
      typeof purposeId === 'string' && purposeId ? purposeId : undefined,
    );
  }

  /** Opens logout.
   * @returns No value.
   */
  function openLogout(): void {
    setDialog('logout');
  }

  /** Opens reset.
   * @returns No value.
   */
  function openReset(): void {
    if (testTools) {
      setDialog('reset');
    }
  }

  /** Handles dialog success.
   * @param message Message to display.
   * @returns No value.
   */
  function handleDialogSuccess(message: string): void {
    closeDialog();
    setNotice(message);
  }

  /** Handles execute finance for the current view.
   * @param command Requested operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function executeFinance(command: FinanceCommand): Promise<void> {
    await dispatchFinance(command);
  }

  /** Handles confirm reset.
   * @param scope Scope of the operation.
   * @param scenario Sandbox fixture to load.
   * @returns Promise that settles when the operation finishes.
   */
  async function handleConfirmReset(
    scope: 'ledger' | 'all',
    scenario: TestScenario,
  ): Promise<void> {
    await reset(scope, scenario);
    setDialog(null);
    navigate(scope === 'all' ? '/login' : '/overview');
  }

  /** Handles confirm logout.
   * @param scope Scope of the operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function handleConfirmLogout(scope: 'current' | 'all'): Promise<void> {
    const result = await dispatchAccount({ type: 'account.logout', scope });
    if (result.error) {
      throw new Error(result.error);
    }
    setDialog(null);
    navigate(account?.role === 'mod' ? '/mod-portal' : '/login');
  }

  /** Handles notification navigate.
   * @param route Current application route.
   * @returns No value.
   */
  function handleNotificationNavigate(route: string): void {
    const [candidate = '', search = ''] = route.replace(/^#/, '').split('?');
    if (isRoute(candidate) && !candidate.startsWith('/mod/')) {
      navigate(candidate, new URLSearchParams(search));
    }
  }

  /** Opens the suggested allocation or transfer dialog in place without switching routes.
   * @param suggestion Suggested value to review.
   * @returns No value.
   */
  function handleOpenBudgetSuggestion(suggestion: {
    purposeId: string;
    amount: number;
    actionKind?: 'allocate' | 'transfer';
    fromPurposeId?: string;
  }): void {
    setNotice('');
    if ((suggestion.actionKind ?? 'allocate') === 'transfer') {
      setRouteDialog({
        routeKey,
        dialog: 'transfer',
        transferPrefill: {
          amount: String(suggestion.amount),
          target: suggestion.purposeId,
          source: suggestion.fromPurposeId ?? '',
        },
      });
      return;
    }
    setRouteDialog({
      routeKey,
      dialog: 'allocation',
      allocationTargetId: suggestion.purposeId,
      fixedAllocationTarget: false,
      allocationAmount: String(suggestion.amount),
    });
  }

  if (path === '/mod/login') {
    return <main className="status-page">Đang mở Mod Portal…</main>;
  }

  if (
    account &&
    (path === '/register' ||
      (account.role === 'mod' &&
        (path === '/recover' || path === '/recover-password')))
  ) {
    return <main className="status-page">Đang mở trang…</main>;
  }

  if (
    publicRoute &&
    (!account || path === '/recover' || path === '/recover-password')
  ) {
    if (path === '/register') {
      return (
        <Fragment key={routeKey}>
          <RegistrationPage
            dispatch={dispatchAccount}
            onBack={
              /** Handles the back interaction. @returns No value. */ () =>
                navigate('/login')
            }
          />
        </Fragment>
      );
    }
    if (path === '/recover' || path === '/recover-password') {
      return (
        <Fragment key={routeKey}>
          <RecoveryPage
            dispatch={dispatchAccount}
            accountEmail={account?.email}
            onPasswordSet={
              /** Returns to login with a confirmation after the API revoked the session. @returns No value. */ () =>
                navigate(
                  '/login',
                  new URLSearchParams({ notice: 'password-set' }),
                  true,
                )
            }
            onBack={
              /** Handles the back interaction. @returns No value. */ () =>
                navigate(account ? '/account' : '/login')
            }
          />
        </Fragment>
      );
    }
    if (path === '/mod-portal') {
      return <ModLoginPage key={routeKey} dispatch={dispatchAccount} />;
    }
    return (
      <Phase2LoginPage
        // Keyed by path only: logout redirects change just the query and must not wipe what is being typed.
        key={path}
        dispatch={dispatchAccount}
        testTools={testTools}
        notice={
          query.get('notice') === 'password-set'
            ? 'Đã đặt mật khẩu, vui lòng đăng nhập lại.'
            : ''
        }
      />
    );
  }

  if (!isRoute(path)) {
    return (
      <main className="status-page">
        <h1>Không tìm thấy trang</h1>
        <a
          className="primary"
          href={account?.role === 'mod' ? '#/mod/users' : '#/overview'}
        >
          {account?.role === 'mod' ? 'Về Mod Portal' : 'Về Tổng quan'}
        </a>
      </main>
    );
  }

  if (!account) {
    return <main className="status-page">Đang mở trang…</main>;
  }

  if (path.startsWith('/mod/')) {
    let modData = null;
    if (account.role === 'mod' && state) {
      modData = apiMode
        ? projectModWorkspace(state.identities)
        : selectModWorkspace(state.identities, token, new Date().toISOString());
    }
    if (!modData) {
      return (
        <main className="status-page">
          <h1>Không có quyền truy cập</h1>
          <a className="primary" href="#/overview">
            Về Tổng quan
          </a>
        </main>
      );
    }

    const view =
      path === '/mod/activity'
        ? 'activity'
        : path === '/mod/alerts'
          ? 'alerts'
          : path === '/mod/actions'
            ? 'actions'
            : 'users';

    return (
      <Suspense
        fallback={<main className="status-page">Đang mở Mod Portal…</main>}
      >
        <ModShell
          key={routeKey}
          account={account}
          path={path}
          dispatch={dispatchAccount}
        >
          {stale && (
            <p role="alert" className="warning stale-banner">
              <span>
                {staleMessage ||
                  'Dữ liệu đã thay đổi ở tab khác. Tải lại trước khi ghi tiếp.'}
              </span>
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Reloads moderation data from server. @returns No value. */ () =>
                    void reload()
                }
              >
                Tải lại dữ liệu
              </button>
            </p>
          )}
          <Suspense fallback={<RouteLoading />}>
            <ModWorkspace
              data={modData}
              searchAccounts={searchModerationAccounts}
              searchActivity={searchModerationActivity}
              dispatch={dispatchAccount}
              view={view}
            />
          </Suspense>
        </ModShell>
      </Suspense>
    );
  }

  if (account.role === 'mod' || !ledger) {
    return (
      <main className="status-page">
        <h1>Khu vực dành cho tài khoản người dùng</h1>
        <a className="primary" href="#/mod/users">
          Về Mod Portal
        </a>
      </main>
    );
  }

  let page: ReactNode;
  if (path === '/overview') {
    page = (
      <OverviewPage
        accountId={account.id}
        state={ledger}
        onExpense={
          /** Opens quick expense dialog. @returns No value. */ () =>
            openExpense()
        }
        onAllocate={
          /** Handles the allocate interaction. @returns No value. */ () =>
            openAllocation()
        }
        onOpenTransaction={openTransaction}
        phase2
        query={query}
      />
    );
  } else if (path.startsWith('/wallets/')) {
    const walletSection = path.endsWith('/transactions')
      ? 'transactions'
      : path.endsWith('/purposes')
        ? 'purposes'
        : path.endsWith('/archived')
          ? 'archived'
          : path.endsWith('/pending')
            ? 'pending'
            : 'sources';
    page = (
      <WalletManager
        ledger={ledger}
        dispatch={executeFinance}
        dispatchRecurring={dispatchRecurring}
        query={query}
        section={walletSection}
      />
    );
  } else if (
    path === '/budgets' ||
    path === '/goals' ||
    path === '/budgets/history'
  ) {
    page = (
      <PlanningWorkspace
        ledger={ledger}
        dispatch={executeFinance}
        section={
          path === '/goals'
            ? 'goals'
            : path === '/budgets/history'
              ? 'history'
              : 'budgets'
        }
        initialPurposeId={query.get('purposeId') ?? undefined}
        initialAction={
          query.get('action') === 'transfer' ? 'transfer' : undefined
        }
        initialFromPurposeId={query.get('fromPurposeId') ?? undefined}
        initialAmount={query.get('amount') ?? undefined}
        onQuickAllocate={openAllocation}
        onSpendFromGoal={openExpense}
        onTransferHandoffClose={clearBudgetAction}
      />
    );
  } else if (path === '/reports') {
    page = <ReportsPage state={ledger} query={query} phase2 />;
  } else if (path === '/account') {
    page = (
      <AccountPage
        account={account}
        dispatch={dispatchAccount}
        onSignedOut={
          /** Handles the signed out interaction. @returns No value. */ () =>
            navigate('/login')
        }
        onLogout={openLogout}
        onRecover={
          /** Handles the recover interaction. @returns No value. */ () =>
            navigate('/recover')
        }
      />
    );
  } else if (path === '/settings') {
    page = <SettingsPage accountId={account.id} />;
  } else if (path.startsWith('/recurring')) {
    page = (
      <RecurringPage
        ledger={ledger}
        dispatch={dispatchRecurring}
        history={path.endsWith('/history')}
        initialOccurrenceId={query.get('occurrenceId') ?? undefined}
      />
    );
  } else if (path === '/notifications') {
    page = (
      <NotificationsPage
        ledger={ledger}
        dispatch={dispatchRecurring}
        onNavigate={handleNotificationNavigate}
      />
    );
  } else if (path === '/pumi') {
    page = (
      <PumiPage
        ledger={ledger}
        dispatchFinance={executeFinance}
        dispatchRecurring={dispatchRecurring}
        query={query}
        onOpenBudget={handleOpenBudgetSuggestion}
        onOpenManual={openQuickExpense}
        onOpenTransaction={openTransaction}
        onOpenPendingQueue={openPendingQueue}
        testTools={testTools}
      />
    );
  } else {
    page = <RouteLoading />;
  }

  return (
    <AppShell
      state={ledger}
      path={path}
      onExpense={openQuickExpense}
      onReset={openReset}
      onLogout={openLogout}
      testTools={testTools}
      phase2
      account={account}
      dispatchFinance={executeFinance}
      dispatchRecurring={dispatchRecurring}
      onOpenBudgetSuggestion={handleOpenBudgetSuggestion}
      onOpenTransaction={openTransaction}
      onOpenPendingQueue={openPendingQueue}
      minimal={isMinimalActive}
      onEnterMinimal={enterMinimal}
    >
      {isMinimalActive ? (
        <MinimalView
          ledger={ledger}
          stale={stale}
          onExitMinimal={exitMinimal}
          onExpense={openQuickExpense}
          onOpenTransaction={openTransaction}
          onOpenPendingQueue={openPendingQueue}
        />
      ) : (
        <>
          {stale && (
            <p role="alert" className="warning stale-banner">
              <span>
                {staleMessage ||
                  'Dữ liệu đã thay đổi ở tab khác. Tải lại trước khi ghi tiếp.'}
              </span>
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Retries any pending post-write recovery step and reloads workspace data from server. @returns No value. */ () =>
                    void reload()
                }
              >
                {pendingRecovery === 'generate-occurrences'
                  ? 'Sinh lại kỳ và tải lại dữ liệu'
                  : 'Tải lại dữ liệu'}
              </button>
            </p>
          )}
          {notice && (
            <div className="success-notice" role="status">
              <span>{notice}</span>
              {notice.startsWith('Đã ghi') || notice.startsWith('Đã chuyển') ? (
                <a href="#/wallets/transactions">Xem giao dịch</a>
              ) : null}
            </div>
          )}
          <Suspense
            key={getRouteGroup(path) ?? routeKey}
            fallback={<RouteLoading />}
          >
            <div className="route-page-content">{page}</div>
          </Suspense>
        </>
      )}
      <WorkspaceDialogs
        ledger={ledger}
        routeKey={routeKey}
        dialog={dialog}
        routeDialog={routeDialog}
        allocationTargetId={allocationTargetId}
        allocationInitialAmount={allocationInitialAmount}
        transferPending={transferPending}
        setTransferPending={setTransferPending}
        dispatchFinance={executeFinance}
        onOpenTransaction={openTransaction}
        onClose={closeDialog}
        onSuccess={handleDialogSuccess}
        onConfirmReset={handleConfirmReset}
        onConfirmLogout={handleConfirmLogout}
      />
    </AppShell>
  );
}
