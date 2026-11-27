/** Purpose: Render authenticated user feature routes inside a persistent AppShell with global quick dialogs. */
import { lazy, Suspense, useCallback, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { AppShell } from '../../components/AppShell';
import { AllocationDialog } from '../../features/budgets/AllocationDialog';
import { OverviewPage } from '../../features/overview/OverviewPage';
import { ReportsPage } from '../../features/reports/ReportsPage';
import { ExpenseDialog } from '../../features/wallets/ExpenseDialog';
import type { TestScenario } from '../data/phase2-test-fixtures';
import type { FinanceCommand } from '../domain/phase2-finance';
import { isRoute, navigate } from '../hash-router';
import type { LedgerState, LocalAccount } from '../models/index';
import { useWorkspace } from '../use-workspace';
import { LogoutScopeDialog, ResetSandboxDialog } from './GlobalDialogs';
import { resolvePlanningSection, resolveWalletSection } from './routes';

const AccountPage = lazy(
  /** Loads the account management feature lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/auth/AccountPage')).AccountPage,
  }),
);
const SettingsPage = lazy(
  /** Loads the appearance and preferences feature lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/settings/SettingsPage'))
      .SettingsPage,
  }),
);
const WalletManager = lazy(
  /** Loads the wallets and transactions feature lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/wallets/WalletManager'))
      .WalletManager,
  }),
);
const PlanningWorkspace = lazy(
  /** Loads the budgets and goals feature lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/budgets/PlanningWorkspace'))
      .PlanningWorkspace,
  }),
);
const RecurringPage = lazy(
  /** Loads the recurring schedules feature lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/recurring/RecurringPage'))
      .RecurringPage,
  }),
);
const NotificationsPage = lazy(
  /** Loads the notifications inbox feature lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/notifications/NotificationsPage'))
      .NotificationsPage,
  }),
);
const PumiPage = lazy(
  /** Loads the Pumi assistant feature lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/pumi/PumiPage')).PumiPage,
  }),
);

interface UserWorkspaceRoutesProps {
  account: LocalAccount;
  ledger: LedgerState;
  path: string;
  query: URLSearchParams;
  routeKey: string;
}

type ManualDialogState = {
  path: string;
  kind: 'expense' | 'allocation' | 'reset' | 'logout';
  allocationTargetId?: string;
} | null;

type RouteNoticeState = {
  path: string;
  text: string;
} | null;

/** Renders the authenticated user workspace while keeping AppShell mounted across route and filter changes.
 * @param props Authenticated account, ledger snapshot and parsed hash route state.
 * @returns Persistent AppShell hosting the active feature view and dialogs.
 */
export function UserWorkspaceRoutes({
  account,
  ledger,
  path,
  query,
  routeKey,
}: UserWorkspaceRoutesProps): JSX.Element {
  const {
    stale,
    staleMessage,
    pendingRecovery,
    reload,
    reset,
    dispatchAccount,
    dispatchFinance,
    dispatchRecurring,
  } = useWorkspace();

  const [manualDialog, setManualDialog] = useState<ManualDialogState>(null);
  const [dismissedRouteKey, setDismissedRouteKey] = useState('');
  const [noticeState, setNoticeState] = useState<RouteNoticeState>(null);

  const testTools =
    new URLSearchParams(location.search).get('demoTools') === '1';

  const queryWantsAllocate =
    path === '/budgets' &&
    query.get('action') === 'allocate' &&
    dismissedRouteKey !== routeKey;

  const activeManualDialog = manualDialog?.path === path ? manualDialog : null;
  const dialog =
    activeManualDialog?.kind ?? (queryWantsAllocate ? 'allocation' : null);
  const allocationTargetId =
    activeManualDialog?.kind === 'allocation'
      ? activeManualDialog.allocationTargetId
      : (query.get('purposeId') ?? undefined);
  const notice = noticeState?.path === path ? noticeState.text : '';

  const closeDialog = useCallback(
    /** Closes any open global dialog and marks query-triggered allocation dismissed for this route key. @returns No value. */ () => {
      setManualDialog(null);
      if (path === '/budgets' && query.get('action') === 'allocate') {
        setDismissedRouteKey(routeKey);
      }
    },
    [path, query, routeKey],
  );

  const openExpense = useCallback(
    /** Opens the quick expense recording dialog. @returns No value. */ () => {
      setNoticeState(null);
      setManualDialog({ path, kind: 'expense' });
    },
    [path],
  );

  const openAllocation = useCallback(
    /** Opens the quick budget allocation dialog for an optional target purpose.
     * @param purposeId Optional purpose wallet identifier.
     * @returns No value.
     */
    (purposeId?: string): void => {
      setNoticeState(null);
      setManualDialog({
        path,
        kind: 'allocation',
        allocationTargetId: purposeId ?? query.get('purposeId') ?? undefined,
      });
    },
    [path, query],
  );

  const openLogout = useCallback(
    /** Opens the logout scope confirmation dialog. @returns No value. */ () => {
      setManualDialog({ path, kind: 'logout' });
    },
    [path],
  );

  const openReset = useCallback(
    /** Opens the sandbox reset dialog when demo tools are enabled. @returns No value. */ () => {
      if (testTools) {
        setManualDialog({ path, kind: 'reset' });
      }
    },
    [path, testTools],
  );

  const handleDialogSuccess = useCallback(
    /** Closes the active dialog and surfaces a status notice on the current route.
     * @param message Localized confirmation message.
     * @returns No value.
     */
    (message: string): void => {
      setManualDialog(null);
      if (path === '/budgets' && query.get('action') === 'allocate') {
        setDismissedRouteKey(routeKey);
      }
      setNoticeState({ path, text: message });
    },
    [path, query, routeKey],
  );

  const executeFinance = useCallback(
    /** Forwards a finance command to the workspace gateway.
     * @param command Requested finance command.
     * @returns Promise settling after mutation completes.
     */
    async (command: FinanceCommand): Promise<void> => {
      await dispatchFinance(command);
    },
    [dispatchFinance],
  );

  const handleConfirmReset = useCallback(
    /** Resets local sandbox state and navigates back to the appropriate entry route.
     * @param scope Reset scope (`ledger` or `all`).
     * @param scenario Selected sandbox fixture scenario.
     * @returns Promise settling after reset completes.
     */
    async (scope: 'ledger' | 'all', scenario: TestScenario): Promise<void> => {
      await reset(scope, scenario);
      setManualDialog(null);
      navigate(scope === 'all' ? '/login' : '/overview');
    },
    [reset],
  );

  const handleConfirmLogout = useCallback(
    /** Signs out the current or all sessions and navigates back to the login route.
     * @param scope Logout scope (`current` or `all`).
     * @returns Promise settling after sign-out completes.
     */
    async (scope: 'current' | 'all'): Promise<void> => {
      const result = await dispatchAccount({ type: 'account.logout', scope });
      if (result.error) {
        throw new Error(result.error);
      }
      setManualDialog(null);
      navigate('/login');
    },
    [dispatchAccount],
  );

  const handleNotificationNavigate = useCallback(
    /** Navigates to an in-app user route referenced by a notification row.
     * @param route Target hash route with optional query string.
     * @returns No value.
     */
    (route: string): void => {
      const [candidate = '', search = ''] = route.replace(/^#/, '').split('?');
      if (isRoute(candidate) && !candidate.startsWith('/mod/')) {
        navigate(candidate, new URLSearchParams(search));
      }
    },
    [],
  );

  const handleOpenBudgetSuggestion = useCallback(
    /** Navigates to the budgets workspace pre-populated with a Pumi suggestion.
     * @param suggestion Suggested allocation or budget transfer parameters.
     * @returns No value.
     */
    (suggestion: {
      purposeId: string;
      amount: number;
      actionKind?: 'allocate' | 'transfer';
      fromPurposeId?: string;
    }): void => {
      const params = new URLSearchParams({
        action: suggestion.actionKind ?? 'allocate',
        purposeId: suggestion.purposeId,
        amount: String(suggestion.amount),
      });
      if (suggestion.fromPurposeId) {
        params.set('fromPurposeId', suggestion.fromPurposeId);
      }
      navigate('/budgets', params);
    },
    [],
  );

  let page: ReactNode;
  if (path === '/overview') {
    page = (
      <OverviewPage
        state={ledger}
        onExpense={openExpense}
        onAllocate={
          /** Opens the quick budget allocation dialog. @returns No value. */ () =>
            openAllocation()
        }
        phase2
        query={query}
      />
    );
  } else if (path.startsWith('/wallets/')) {
    page = (
      <WalletManager
        ledger={ledger}
        dispatch={executeFinance}
        dispatchRecurring={dispatchRecurring}
        query={query}
        section={resolveWalletSection(path)}
      />
    );
  } else if (
    path === '/budgets' ||
    path === '/goals' ||
    path === '/budgets/history'
  ) {
    const initialPurposeId = query.get('purposeId') ?? undefined;
    const initialAction =
      query.get('action') === 'transfer' ? 'transfer' : undefined;
    const initialFromPurposeId = query.get('fromPurposeId') ?? undefined;
    const initialAmount = query.get('amount') ?? undefined;
    const planningKey = initialAction
      ? `${initialAction}:${initialFromPurposeId ?? ''}:${initialPurposeId ?? ''}:${initialAmount ?? ''}`
      : 'default';
    page = (
      <PlanningWorkspace
        key={planningKey}
        ledger={ledger}
        dispatch={executeFinance}
        section={resolvePlanningSection(path)}
        initialPurposeId={initialPurposeId}
        initialAction={initialAction}
        initialFromPurposeId={initialFromPurposeId}
        initialAmount={initialAmount}
        onQuickAllocate={openAllocation}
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
          /** Navigates to login once credentials are revoked. @returns No value. */ () =>
            navigate('/login')
        }
        onLogout={openLogout}
        onRecover={
          /** Navigates to OTP password recovery. @returns No value. */ () =>
            navigate('/recover')
        }
      />
    );
  } else if (path === '/settings') {
    page = <SettingsPage />;
  } else if (path.startsWith('/recurring')) {
    const isHistory = path.endsWith('/history');
    const initialOccurrenceId = query.get('occurrenceId') ?? undefined;
    page = (
      <RecurringPage
        key={`${isHistory ? 'history' : 'active'}:${initialOccurrenceId ?? ''}`}
        ledger={ledger}
        dispatch={dispatchRecurring}
        history={isHistory}
        initialOccurrenceId={initialOccurrenceId}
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
        onOpenManual={openExpense}
      />
    );
  } else {
    page = <p role="status">Đang mở trang…</p>;
  }

  return (
    <AppShell
      state={ledger}
      path={path}
      onExpense={openExpense}
      onReset={openReset}
      onLogout={openLogout}
      testTools={testTools}
      phase2
      avatarUrl={account.avatar}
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
            <a href="#/wallets/transactions">Xem giao dịch →</a>
          ) : null}
        </div>
      )}
      <Suspense fallback={<p className="feature-loading">Đang mở trang…</p>}>
        {page}
      </Suspense>
      {dialog === 'expense' && (
        <ExpenseDialog
          state={ledger}
          onClose={closeDialog}
          onSuccess={handleDialogSuccess}
        />
      )}
      {dialog === 'allocation' && (
        <AllocationDialog
          state={ledger}
          purposeId={allocationTargetId}
          initialAmount={
            query.get('action') === 'allocate'
              ? (query.get('amount') ?? '')
              : ''
          }
          onClose={closeDialog}
          onSuccess={handleDialogSuccess}
        />
      )}
      {dialog === 'reset' && (
        <ResetSandboxDialog
          onClose={closeDialog}
          onConfirm={handleConfirmReset}
        />
      )}
      {dialog === 'logout' && (
        <LogoutScopeDialog
          onClose={closeDialog}
          onSelectScope={handleConfirmLogout}
        />
      )}
    </AppShell>
  );
}
