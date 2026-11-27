/** Purpose: Coordinate role-guarded routing, SPA page titles, public auth gates and moderator or user shells. */
import { lazy, Suspense, useEffect, type JSX } from 'react';
import { Phase2LoginPage } from '../../features/auth/Phase2LoginPage';
import { ModLoginPage } from '../../features/mod/ModLoginPage';
import { PumiChatProvider } from '../../features/pumi/PumiChatProvider';
import { apiMode } from '../data/api-client';
import {
  projectModWorkspace,
  selectModWorkspace,
} from '../domain/mod-workspace-projection';
import { isRoute, navigate } from '../hash-router';
import { resolveRootRoute } from '../portal-host';
import { useHashRoute } from '../use-hash-route';
import { useWorkspace } from '../use-workspace';
import {
  isPublicRoute,
  pageTitleForPath,
  resolveModView,
  resolvePostAuthDestination,
} from './routes';
import { UserWorkspaceRoutes } from './UserWorkspaceRoutes';
import { WorkspaceBootstrapGate } from './WorkspaceBootstrapGate';

const RegistrationPage = lazy(
  /** Loads the account registration view lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/auth/RegistrationPage'))
      .RegistrationPage,
  }),
);
const RecoveryPage = lazy(
  /** Loads the password recovery view lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/auth/RecoveryPage')).RecoveryPage,
  }),
);
const ModShell = lazy(
  /** Loads the moderator navigation shell lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/mod/ModShell')).ModShell,
  }),
);
const ModWorkspace = lazy(
  /** Loads the moderator workspace lazily. @returns Lazy default component wrapper. */ async () => ({
    default: (await import('../../features/mod/ModWorkspace')).ModWorkspace,
  }),
);

/** Guards initial loading, error recovery and legacy migration before rendering routes.
 * @returns Rendered interface.
 */
export function PumoApplication(): JSX.Element {
  return (
    <WorkspaceBootstrapGate>
      <Suspense fallback={<main className="status-page">Đang mở trang…</main>}>
        <PumoRoutes />
      </Suspense>
    </WorkspaceBootstrapGate>
  );
}

/** Coordinates document title updates, session-keyed Pumi state and role-guarded route rendering.
 * @returns Rendered interface.
 */
function PumoRoutes(): JSX.Element {
  const workspace = useWorkspace();
  const route = useHashRoute();

  useEffect(
    /** Updates browser tab title whenever the active route path changes. @returns No value. */ () => {
      document.title = pageTitleForPath(route.path);
    },
    [route.path],
  );

  return (
    <PumiChatProvider
      key={
        workspace.account?.role === 'user'
          ? `${workspace.account.id}:${workspace.token}`
          : 'guest'
      }
    >
      <GuardedRouteView
        path={route.path}
        query={route.query}
        routeKey={route.key}
      />
    </PumiChatProvider>
  );
}

/** Evaluates authentication/role guards and renders public, moderator or user workspace views without remounting shells on query changes.
 * @param props Parsed hash route path, query parameters and unique route key.
 * @returns Rendered route view.
 */
function GuardedRouteView({
  path,
  query,
  routeKey,
}: {
  path: string;
  query: URLSearchParams;
  routeKey: string;
}): JSX.Element {
  const {
    account,
    ledger,
    state,
    token,
    stale,
    staleMessage,
    reload,
    dispatchAccount,
  } = useWorkspace();

  const publicRoute = isPublicRoute(path);

  useEffect(
    /** Enforces portal redirects and authentication guards on route or account changes. @returns No value. */ () => {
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
      } else if (account && (path === '/login' || path === '/mod-portal')) {
        const target = resolvePostAuthDestination(
          account.role,
          query.get('next') ?? '',
        );
        navigate(target.path, target.query, true);
      }
    },
    [account, path, publicRoute, query],
  );

  if (path === '/mod/login') {
    return <main className="status-page">Đang mở Mod Portal…</main>;
  }

  if (
    publicRoute &&
    (!account || path === '/recover' || path === '/recover-password')
  ) {
    if (path === '/register') {
      return (
        <RegistrationPage
          dispatch={dispatchAccount}
          onBack={
            /** Returns to the login page. @returns No value. */ () =>
              navigate('/login')
          }
        />
      );
    }
    if (path === '/recover' || path === '/recover-password') {
      return (
        <RecoveryPage
          dispatch={dispatchAccount}
          onBack={
            /** Returns to the login page. @returns No value. */ () =>
              navigate('/login')
          }
        />
      );
    }
    if (path === '/mod-portal') {
      return <ModLoginPage dispatch={dispatchAccount} />;
    }
    return <Phase2LoginPage dispatch={dispatchAccount} />;
  }

  if (!account) {
    return <main className="status-page">Đang mở trang…</main>;
  }

  if (!isRoute(path)) {
    return (
      <main className="status-page">
        <h1>Không tìm thấy trang</h1>
        <a className="primary" href="#/overview">
          Về Tổng quan
        </a>
      </main>
    );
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

    return (
      <Suspense
        fallback={<main className="status-page">Đang mở Mod Portal…</main>}
      >
        <ModShell account={account} path={path} dispatch={dispatchAccount}>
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
          <Suspense
            fallback={<p className="feature-loading">Đang mở trang…</p>}
          >
            <ModWorkspace
              data={modData}
              dispatch={dispatchAccount}
              view={resolveModView(path)}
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

  return (
    <UserWorkspaceRoutes
      account={account}
      ledger={ledger}
      path={path}
      query={query}
      routeKey={routeKey}
    />
  );
}
