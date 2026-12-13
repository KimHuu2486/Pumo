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
