/** Purpose: Detect Mod Portal subdomains and resolve the default route for empty hash paths. Input: browser hostnames and optional account roles. Output: host classification flags and declared route paths. */
import type { RoutePath } from './hash-router';

const MOD_HOST_PREFIX = 'mod.';

/** Check whether a hostname targets the Mod Portal subdomain convention.
 * @param hostname Hostname to inspect; defaults to the browser location hostname when available.
 * @returns True when the normalized hostname starts with "mod." and includes a trailing domain.
 */
export function isModPortalHost(hostname?: string): boolean {
  const rawHostname =
    hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '');
  const normalized = rawHostname.trim().toLowerCase();
  return (
    normalized.startsWith(MOD_HOST_PREFIX) &&
    normalized.length > MOD_HOST_PREFIX.length
  );
}

/** Resolve the initial destination when the browser hash path is empty.
 * @param accountRole Active account role, or null/undefined when signed out.
 * @param hostname Optional hostname override for portal detection.
 * @returns Declared route path matching authentication state and host portal.
 */
export function resolveRootRoute(
  accountRole: string | null | undefined,
  hostname?: string,
): RoutePath {
  if (accountRole === 'mod') {
    return '/mod/users';
  }
  if (accountRole) {
    return '/overview';
  }
  return isModPortalHost(hostname) ? '/mod-portal' : '/login';
}
