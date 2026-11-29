/** Purpose: Determine window scroll adjustment policy when navigating between application routes. */

export type ScrollAction = 'top' | 'keep' | 'tabs';

/** Extract the first non-empty path segment of an internal application route.
 * @param path Route pathname such as "/wallets/sources".
 * @returns Leading segment name or empty string.
 */
function firstSegment(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[0] ?? '';
}

/** Decide how to adjust scroll position after a route transition.
 * @param prevPath Previously rendered route path, or null on initial render.
 * @param nextPath Newly active route path.
 * @param isHistoryNavigation True when triggered by browser back/forward history navigation.
 * @returns Scroll action: 'top' for section switch, 'tabs' for sibling tab switch, 'keep' otherwise.
 */
export function scrollActionOnNavigate(
  prevPath: string | null,
  nextPath: string,
  isHistoryNavigation: boolean,
): ScrollAction {
  if (isHistoryNavigation || prevPath === null || prevPath === nextPath) {
    return 'keep';
  }
  const prevSection = firstSegment(prevPath);
  const nextSection = firstSegment(nextPath);
  if (prevSection && prevSection === nextSection) {
    return 'tabs';
  }
  return 'top';
}
