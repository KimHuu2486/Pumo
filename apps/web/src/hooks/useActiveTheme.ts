/** Purpose: Subscribe to the resolved document theme attribute for reactive dark/light rendering. */
import { useSyncExternalStore } from 'react';

export type ActiveTheme = 'light' | 'dark';

/** Subscribe to document root theme attribute changes.
 * @param onChange Store notification callback.
 * @returns Observer cleanup function.
 */
function subscribeTheme(onChange: () => void): () => void {
  if (
    typeof document === 'undefined' ||
    typeof MutationObserver === 'undefined'
  ) {
    return /** No-op cleanup in non-DOM environments. @returns Nothing. */ () => {};
  }
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  return /** Disconnect the theme mutation observer. @returns Nothing. */ () =>
    observer.disconnect();
}

/** Use the light chart and wallet palette for both Porcelain and Warm Paper.
 * @returns Active theme name.
 */
export function readActiveTheme(): ActiveTheme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** Return the active document theme and re-render when `data-theme` changes.
 * @returns Active theme (`'light'` or `'dark'`).
 */
export function useActiveTheme(): ActiveTheme {
  return useSyncExternalStore(subscribeTheme, readActiveTheme, readActiveTheme);
}
