/** Purpose: Keep declared hash routes and query filters in browser history. Input: browser hashes. Output: subscribed route snapshots. */

export const ROUTES = [
  '/login',
  '/overview',
  '/wallets/sources',
  '/wallets/transactions',
  '/budgets',
  '/reports',
  '/register',
  '/recover',
  '/recover-password',
  '/account',
  '/settings',
  '/wallets/manage',
  '/wallets/purposes',
  '/wallets/archived',
  '/wallets/pending',
  '/budgets/history',
  '/goals',
  '/recurring',
  '/recurring/history',
  '/notifications',
  '/pumi',
  '/mod-portal',
  '/mod/login',
  '/mod/users',
  '/mod/activity',
  '/mod/alerts',
  '/mod/actions',
] as const;
export type RoutePath = (typeof ROUTES)[number];
export interface HashRoute {
  path: string;
  query: URLSearchParams;
  key: string;
}

/** Parse a browser hash without accepting external destinations. @param hash Hash including optional query. @returns Route and query snapshot. */
export function parseHash(hash: string): HashRoute {
  const [path = '', search = ''] = hash.replace(/^#/, '').split('?');
  return { path, query: new URLSearchParams(search), key: hash };
}
/** Recognize declared internal destinations only. @param path Candidate path. @returns Whether the path is safe. */
export function isRoute(path: string): path is RoutePath {
  return ROUTES.some(
    /** Compare a declared route. @param route Declared path. @returns Whether it matches. */ (
      route,
    ) => route === path,
  );
}
let lastProgrammaticNavigateAt = 0;
let suppressNextViewTransition = false;

/** Return timestamp of the most recent programmatic navigate() call for scroll restoration detection.
 * @returns Epoch milliseconds of the last navigate() call.
 */
export function getLastProgrammaticNavigateAt(): number {
  return lastProgrammaticNavigateAt;
}

/** Consume and clear the one-shot flag suppressing View Transitions during synchronous replace redirects.
 * @returns True when the current hashchange came from a replace redirect.
 */
export function consumeSuppressViewTransition(): boolean {
  if (!suppressNextViewTransition) {
    return false;
  }
  suppressNextViewTransition = false;
  return true;
}

/** Navigate within the prototype. @param path Declared destination. @param query Optional filters. @param replace Whether to replace history. @returns No value. */
export function navigate(
  path: RoutePath,
  query?: URLSearchParams,
  replace = false,
): void {
  lastProgrammaticNavigateAt = Date.now();
  const destination = `#${path}${query?.size ? `?${query.toString()}` : ''}`;
  if (replace) {
    suppressNextViewTransition = true;
    window.history.replaceState(null, '', destination);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else window.location.hash = destination;
}
