/** Purpose: Compose protected hash routes, shared prototype state and business dialogs. Input: browser history and local state. Output: interactive Pumo demo. */
import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { PrototypeProvider } from './app/PrototypeProvider';
import { errorMessage } from './app/prototype-context';
import { usePrototype } from './app/use-prototype';
import { isRoute, navigate } from './app/hash-router';
import { useHashRoute } from './app/use-hash-route';
import { AppShell } from './components/AppShell';
import { Modal } from './components/Modal';
import { LoginPage } from './features/auth/LoginPage';
import { OverviewPage } from './features/overview/OverviewPage';
import { WalletsPage } from './features/wallets/WalletsPage';
import { ExpenseDialog } from './features/wallets/ExpenseDialog';
import { BudgetsPage } from './features/budgets/BudgetsPage';
import { AllocationDialog } from './features/budgets/AllocationDialog';
import { ReportsPage } from './features/reports/ReportsPage';

/** Resolve an allowlisted post-login destination including its query. @param next Candidate internal location. @returns Safe destination. */
function safeNext(next: string | null): {
  path:
    | '/overview'
    | '/wallets/sources'
    | '/wallets/transactions'
    | '/budgets'
    | '/reports';
  query: URLSearchParams;
} {
  const [path = '', search = ''] = (next ?? '').split('?');
  return {
    path: isRoute(path) && path !== '/login' ? path : '/overview',
    query: new URLSearchParams(search),
  };
}
/** Render the state provider above all history-driven pages. @returns Application root. */
export function App(): JSX.Element {
  return (
    <PrototypeProvider>
      <Routes />
    </PrototypeProvider>
  );
}
/** Observe routing once and discard all dialog drafts on navigation. @returns Current route tree. */
function Routes(): JSX.Element {
  const route = useHashRoute();
  return <RouteView key={route.key} path={route.path} query={route.query} />;
}
/** Render one page and only its currently opened drafts. @param props Parsed hash route. @returns Guarded screen. */
function RouteView({
  path,
  query,
}: {
  path: string;
  query: URLSearchParams;
}): JSX.Element {
  const {
    state,
    loading,
    loadError,
    authenticated,
    stale,
    reload,
    reset,
    logout,
  } = usePrototype();
  const [dialog, setDialog] = useState<
    'expense' | 'allocation' | 'reset' | null
  >(null);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const [resetPending, setResetPending] = useState(false);
  const testTools =
    new URLSearchParams(window.location.search).get('demoTools') === '1';
  const close = useCallback(
    /** Discard the current unsaved draft. @returns No value. */ () => {
      setDialog(null);
      setFailure('');
    },
    [],
  );
  useEffect(
    /** Guard declared data destinations while preserving intended location. @returns No value. */ () => {
      if (loading || loadError) return;
      if (!path) {
        navigate(authenticated ? '/overview' : '/login', undefined, true);
        return;
      }
      if (!authenticated && path !== '/login' && isRoute(path)) {
        const next = `${path}${query.size ? `?${query.toString()}` : ''}`;
        navigate('/login', new URLSearchParams({ next }), true);
      } else if (authenticated && path === '/login') {
        const target = safeNext(query.get('next'));
        navigate(target.path, target.query, true);
      }
    },
    [authenticated, loading, loadError, path, query],
  );
  /** Open the expense draft. @returns No value. */
  function expense(): void {
    setNotice('');
    setDialog('expense');
  }
  /** Open the additive allocation draft. @returns No value. */
  function allocate(): void {
    setNotice('');
    setDialog('allocation');
  }
  /** Ask before overwriting this browser's demo ledger. @returns No value. */
  function requestReset(): void {
    if (!testTools && !loadError) return;
    setFailure('');
    setDialog('reset');
  }
  /** Show success only after persistence confirmation. @param message Confirmed result. @returns No value. */
  function success(message: string): void {
    setDialog(null);
    setNotice(message);
  }
  /** Continue to a safe stored destination after local login. @returns No value. */
  function loggedIn(): void {
    const target = safeNext(query.get('next'));
    navigate(target.path, target.query, true);
  }
  /** End session and discard drafts without erasing financial data. @returns No value. */
  function signOut(): void {
    try {
      logout();
      setDialog(null);
      setNotice('');
      navigate('/login', undefined, true);
    } catch (error) {
      setFailure(errorMessage(error));
    }
  }
  /** Retry loading after storage failures or stale-tab warnings. @returns No value. */
  function retry(): void {
    setDialog(null);
    setNotice('');
    void reload();
  }
  /** Reset persisted data only after explicit dialog confirmation. @returns Completion after storage confirmation. */
  async function confirmReset(): Promise<void> {
    if (resetPending) return;
    setResetPending(true);
    setFailure('');
    try {
      await reset();
      setDialog(null);
      setNotice('');
      navigate(authenticated ? '/overview' : '/login', undefined, true);
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setResetPending(false);
    }
  }
  /** Keep the reset dialog visible during its pending mutation. @returns No value. */
  function closeReset(): void {
    if (!resetPending) close();
  }
  const resetDialog =
    dialog === 'reset' ? (
      <Modal
        title={testTools ? 'Đặt lại dữ liệu mẫu?' : 'Khôi phục dữ liệu?'}
        onClose={closeReset}
      >
        <p>
          Dữ liệu hiện tại trên trình duyệt sẽ được thay thế bằng dữ liệu ban
          đầu. Các khoản chi và phân bổ bạn đã thêm sẽ mất. Bạn có chắc muốn
          tiếp tục?
        </p>
        {failure && (
          <p role="alert" className="error-banner">
            {failure}
          </p>
        )}
        <div className="dialog-actions">
          <button
            className="secondary"
            disabled={resetPending}
            onClick={closeReset}
          >
            Hủy
          </button>
          <button
            className="primary"
            disabled={resetPending}
            onClick={confirmReset}
          >
            {resetPending
              ? 'Đang khôi phục…'
              : testTools
                ? 'Đặt lại'
                : 'Khôi phục'}
          </button>
        </div>
      </Modal>
    ) : null;
  if (loading)
    return (
      <main className="status-page" role="status">
        <h1>Pumo</h1>
        <p>Đang tải dữ liệu…</p>
      </main>
    );
  if (loadError || !state)
    return (
      <main className="status-page">
        <h1>Chưa thể tải dữ liệu</h1>
        <p role="alert">{loadError || 'Không đọc được dữ liệu đã lưu'}</p>
        <div>
          <button className="primary" onClick={retry}>
            Thử lại
          </button>
          <button className="secondary" onClick={requestReset}>
            Khôi phục dữ liệu
          </button>
        </div>
        {resetDialog}
      </main>
    );
  if (!path || (authenticated && path === '/login'))
    return (
      <main className="status-page" role="status">
        Đang mở trang…
      </main>
    );
  if (path === '/login' || (!authenticated && isRoute(path)))
    return <LoginPage onSuccess={loggedIn} />;
  if (!isRoute(path))
    return (
      <main className="status-page">
        <h1>Không tìm thấy trang</h1>
        <a className="primary" href="#/overview">
          Về Tổng quan
        </a>
      </main>
    );
  return (
    <AppShell
      state={state}
      path={path}
      onExpense={expense}
      onReset={requestReset}
      onLogout={signOut}
      testTools={testTools}
    >
      {stale && (
        <div className="warning" role="alert">
          Dữ liệu đã thay đổi ở tab khác. Tải lại trước khi ghi tiếp.{' '}
          <button className="secondary" onClick={retry}>
            Tải lại dữ liệu
          </button>
        </div>
      )}
      {notice && (
        <div className="success-notice" role="status">
          <span>{notice}</span>
          {notice.startsWith('Đã ghi') && (
            <a href="#/wallets/transactions">Xem giao dịch</a>
          )}
        </div>
      )}
      {failure && dialog !== 'reset' && (
        <p className="error-banner" role="alert">
          {failure}
        </p>
      )}
      {path === '/overview' && (
        <OverviewPage state={state} onExpense={expense} onAllocate={allocate} />
      )}
      {path.startsWith('/wallets') && (
        <WalletsPage
          state={state}
          transactions={path === '/wallets/transactions'}
          query={query}
          onExpense={expense}
        />
      )}
      {path === '/budgets' && (
        <BudgetsPage state={state} onAllocate={allocate} />
      )}
      {path === '/reports' && <ReportsPage state={state} query={query} />}
      {dialog === 'expense' && (
        <ExpenseDialog state={state} onClose={close} onSuccess={success} />
      )}
      {dialog === 'allocation' && (
        <AllocationDialog state={state} onClose={close} onSuccess={success} />
      )}
      {resetDialog}
    </AppShell>
  );
}
