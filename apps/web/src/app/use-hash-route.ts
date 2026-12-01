/** Purpose: Subscribe React to browser hash history with optional View Transitions API wrapping when motion is enabled. */
import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { consumeSuppressViewTransition, parseHash } from './hash-router';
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

/** Subscribe to browser navigation events, wrapping in-shell route commits in startViewTransition when supported and allowed.
 * @param listener Callback to refresh the route snapshot.
 * @returns Listener cleanup callback.
 */
function subscribe(listener: () => void): () => void {
  /** Handles hashchange notifications with graceful View Transition fallback. @returns Nothing. */
  function handleHashChange(): void {
    const nextPath = parseHash(window.location.hash).path;
    const inAppShell = Boolean(document.querySelector('.app-shell'));
    if (
      consumeSuppressViewTransition() ||
      !inAppShell ||
      isOutsideAppShellPath(nextPath)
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
