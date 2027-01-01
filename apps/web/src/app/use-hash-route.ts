/** Purpose: Subscribe React to browser hash history with optional View Transitions API wrapping when motion is enabled. */
import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import {
  consumeSuppressViewTransition,
  getRouteGroup,
  isSameRouteGroup,
  parseHash,
} from './hash-router';
import type { HashRoute } from './hash-router';
import { isReducedMotionActive } from './platform/ui-preferences';

/** Check whether a hash path targets a public authentication or Mod Portal screen outside AppShell.
 * @param path Parsed hash pathname.
 * @returns True when View Transitions should be bypassed for immediate route commit.
 */
function isOutsideAppShellPath(path: string): boolean {
  return (
    !path ||
    path === '/login' ||
    path === '/register' ||
    path === '/recover' ||
    path === '/recover-password' ||
    path === '/mod-portal' ||
    path.startsWith('/mod/')
  );
}

/** Determine whether navigating between two hash paths should skip document.startViewTransition.
 * @param previousPath Previously active hash pathname.
 * @param nextPath Newly navigated hash pathname.
 * @param query Destination parameters that may immediately open a native dialog.
 * @returns True for direct modal links, public screens and switches within one workspace.
 */
export function shouldSkipViewTransition(
  previousPath: string,
  nextPath: string,
  query?: URLSearchParams,
): boolean {
  // WebKit can crash while snapshotting recurring lists and reports. Its proprietary
  // CSS property distinguishes it from Chromium, which also reports AppleWebKit.
  if (
    (nextPath === '/reports' ||
      previousPath === '/reports' ||
      getRouteGroup(nextPath) === 'recurring' ||
      getRouteGroup(previousPath) === 'recurring') &&
    globalThis.CSS?.supports?.('-webkit-nbsp-mode', 'space')
  )
    return true;
  // A page snapshot paints above the native dialog while the two animations overlap.
  if (
    previousPath === '/notifications' ||
    ((nextPath === '/recurring' || nextPath === '/recurring/history') &&
      query?.get('occurrenceId')) ||
    (nextPath === '/budgets' &&
      (query?.get('action') === 'allocate' ||
        query?.get('action') === 'transfer')) ||
    ((nextPath === '/wallets/manage' || nextPath === '/wallets/pending') &&
      query?.get('transactionId')) ||
    (nextPath === '/wallets/manage' &&
      query?.get('action') === 'expense' &&
      query.get('goalId'))
  )
    return true;
  return (
    isOutsideAppShellPath(nextPath) || isSameRouteGroup(previousPath, nextPath)
  );
}

/** Extract the parsed hash pathname from a HashChangeEvent URL, falling back when unavailable.
 * @param rawUrl Event URL string such as HashChangeEvent.oldURL.
 * @param fallbackPath Pathname to return when rawUrl is empty or invalid.
 * @returns Parsed hash pathname.
 */
function pathFromEventUrl(rawUrl: string, fallbackPath: string): string {
  if (!rawUrl) {
    return fallbackPath;
  }
  try {
    return parseHash(new URL(rawUrl, window.location.href).hash).path;
  } catch {
    return fallbackPath;
  }
}

/** Subscribe to browser navigation events, wrapping in-shell route commits in startViewTransition when supported and allowed.
 * @param listener Callback to refresh the route snapshot.
 * @returns Listener cleanup callback.
 */
function subscribe(listener: () => void): () => void {
  let activeTransition: ViewTransition | undefined;
  let currentPath = parseHash(window.location.hash).path;

  /** Handles hashchange notifications with graceful View Transition fallback.
   * @param event Hash change navigation event.
   * @returns Nothing.
   */
  function handleHashChange(event: HashChangeEvent): void {
    const previousPath = pathFromEventUrl(event.oldURL, currentPath);
    const { path: nextPath, query } = parseHash(window.location.hash);
    currentPath = nextPath;
    activeTransition?.skipTransition?.();
    activeTransition = undefined;
    const inAppShell = Boolean(document.querySelector('.app-shell'));
    if (
      consumeSuppressViewTransition() ||
      !inAppShell ||
      document.querySelector('dialog[open]') ||
      shouldSkipViewTransition(previousPath, nextPath, query)
    ) {
      listener();
      return;
    }
    const doc = document as Document & {
      startViewTransition?: (callback: () => void) => {
        ready?: Promise<unknown>;
        finished?: Promise<unknown>;
      };
    };
    if (
      typeof doc.startViewTransition === 'function' &&
      !isReducedMotionActive()
    ) {
      try {
        const transition = doc.startViewTransition(
          /** Synchronously commits the React route update inside the view transition snapshot. @returns Nothing. */ () => {
            flushSync(listener);
          },
        );
        activeTransition = transition;
        void transition?.ready?.catch(
          /** Swallows AbortError when a newer navigation supersedes an active view transition. @returns Nothing. */ () =>
            undefined,
        );
        void transition?.finished?.catch(
          /** Swallows AbortError when a newer navigation supersedes an active view transition. @returns Nothing. */ () =>
            undefined,
        );
        return;
      } catch {
        // Fall through to immediate update if a view transition cannot start.
      }
    }
    listener();
  }

  window.addEventListener('hashchange', handleHashChange);
  return /** Remove the subscribed hashchange listener. @returns No value. */ () =>
    window.removeEventListener('hashchange', handleHashChange);
}

/** Read the primitive route snapshot.
 * @returns Current window.location.hash string.
 */
function snapshot(): string {
  return window.location.hash;
}

/** Observe hash history without a second route state.
 * @returns Parsed current route.
 */
export function useHashRoute(): HashRoute {
  return parseHash(useSyncExternalStore(subscribe, snapshot));
}
