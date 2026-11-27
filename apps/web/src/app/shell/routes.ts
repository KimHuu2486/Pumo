/** Purpose: Provide pure route metadata, section resolvers and post-authentication redirect rules for the SPA shell. */
import { isRoute, type RoutePath } from '../hash-router';

export type WalletRouteSection =
  'sources' | 'purposes' | 'transactions' | 'pending' | 'archived';

export type PlanningRouteSection = 'budgets' | 'goals' | 'history';

export type ModRouteView = 'users' | 'activity' | 'alerts' | 'actions';

const PUBLIC_ROUTES = new Set([
  '/login',
  '/register',
  '/recover',
  '/recover-password',
  '/mod/login',
  '/mod-portal',
]);

const AUTH_GATE_ROUTES = new Set([
  '/login',
  '/register',
  '/recover',
  '/mod-portal',
  '/mod/login',
]);

/** Resolves the Vietnamese document title for a given hash route path.
 * @param path Active hash route path.
 * @returns Localized document title.
 */
export function pageTitleForPath(path: string): string {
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

/** Checks whether a route can be visited without an authenticated session.
 * @param path Active hash route path.
 * @returns True when the route is public.
 */
export function isPublicRoute(path: string): boolean {
  return PUBLIC_ROUTES.has(path);
}

/** Resolves the active wallet workspace tab section from a `/wallets/*` path.
 * @param path Active wallet route path.
 * @returns Wallet workspace section.
 */
export function resolveWalletSection(path: string): WalletRouteSection {
  if (path.endsWith('/transactions')) return 'transactions';
  if (path.endsWith('/purposes')) return 'purposes';
  if (path.endsWith('/archived')) return 'archived';
  if (path.endsWith('/pending')) return 'pending';
  return 'sources';
}

/** Resolves the active planning workspace tab section from budget or goal paths.
 * @param path Active planning route path.
 * @returns Planning workspace section.
 */
export function resolvePlanningSection(path: string): PlanningRouteSection {
  if (path === '/goals') return 'goals';
  if (path === '/budgets/history') return 'history';
  return 'budgets';
}

/** Resolves the active moderator workspace view from a `/mod/*` path.
 * @param path Active moderator route path.
 * @returns Moderator workspace view.
 */
export function resolveModView(path: string): ModRouteView {
  if (path === '/mod/activity') return 'activity';
  if (path === '/mod/alerts') return 'alerts';
  if (path === '/mod/actions') return 'actions';
  return 'users';
}

/** Resolves a safe post-login redirect target respecting the authenticated account's role.
 * @param role Authenticated role (`user` or `mod`).
 * @param desired Raw `next` query string requested before login.
 * @returns Safe destination path and query parameters.
 */
export function resolvePostAuthDestination(
  role: 'user' | 'mod',
  desired: string,
): { path: RoutePath; query: URLSearchParams } {
  const [destination = '', search = ''] = desired.split('?');
  const allowed =
    isRoute(destination) &&
    (role === 'mod'
      ? destination.startsWith('/mod/') && destination !== '/mod/login'
      : !destination.startsWith('/mod/') && !AUTH_GATE_ROUTES.has(destination));

  return {
    path: allowed ? destination : role === 'mod' ? '/mod/users' : '/overview',
    query: new URLSearchParams(search),
  };
}
