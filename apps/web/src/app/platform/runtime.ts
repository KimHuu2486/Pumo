/** Purpose: Detect Web, Standalone PWA and Capacitor Native runtime capabilities and resolve API base URLs. */
import { Capacitor } from '@capacitor/core';

export const isNativeMobile = Capacitor.isNativePlatform();
export const runtimePlatform = Capacitor.getPlatform() as
  'web' | 'android' | 'ios';

/** Checks whether the web app is running as an installed standalone PWA.
 * @returns Whether the condition holds.
 */
export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined' || isNativeMobile) {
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
  if (isNativeMobile) {
    return runtimePlatform === 'android'
      ? 'http://10.0.2.2:3001'
      : 'http://127.0.0.1:3001';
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
