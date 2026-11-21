/** Purpose: Subscribe React to browser hash history. Input: browser hashchange events. Output: parsed route snapshots. */
import { useSyncExternalStore } from 'react';
import { parseHash } from './hash-router';
import type { HashRoute } from './hash-router';
/** Subscribe to browser navigation. @param listener Callback to refresh the route. @returns Listener cleanup. */
function subscribe(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);
  return /** Remove the subscribed listener. @returns No value. */ () =>
    window.removeEventListener('hashchange', listener);
}
/** Read the primitive route snapshot. @returns Current hash string. */
function snapshot(): string {
  return window.location.hash;
}
/** Observe hash history without a second route state. @returns Parsed current route. */
export function useHashRoute(): HashRoute {
  return parseHash(useSyncExternalStore(subscribe, snapshot));
}
