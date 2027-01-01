/** Purpose: Detect Web and Standalone PWA runtime capabilities and resolve API base URLs. */

/** Checks whether the web app is running as an installed standalone PWA.
 * @returns Whether the condition holds.
 */
export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    ('standalone' in window.navigator &&
      (window.navigator as Navigator & { standalone?: boolean }).standalone ===
        true)
  );
}

/** Computes default api base url.
 * @returns Computed text.
 */
function computeDefaultApiBaseUrl(): string {
  const configured = (
    (import.meta.env.VITE_PUMO_API_BASE_URL as string | undefined) ?? ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (configured) {
    return configured;
  }
  return '';
}

export const apiBaseUrl = computeDefaultApiBaseUrl();

/** Resolves a relative API path against the platform API base URL.
 * @param path Route or API path.
 * @returns Computed text.
 */
export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path) || !apiBaseUrl) {
    return path;
  }
  return `${apiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Returns true on mobile browsers or standalone PWAs where same-tab redirect is more reliable than popups.
 * @returns True when same-tab redirect should be used.
 */
export function shouldUseSameTabOAuth(): boolean {
  if (typeof window === 'undefined') return false;
  const isMobileUa = /iPhone|iPad|iPod|Android|Mobile/i.test(
    navigator.userAgent,
  );
  const isCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const isStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return isMobileUa || isCoarsePointer || isStandalone;
}
