/** Purpose: Gate first-visit page intro animations so they play at most once per browser session. */

/** Return true once per key in the given session storage, or false if already seen or storage fails.
 * @param key Session storage flag key.
 * @param storage Storage-like object (typically window.sessionStorage) or null.
 * @returns True on the first successful call for this key in the session.
 */
export function shouldPlayIntro(
  key: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
): boolean {
  if (!storage) return false;
  try {
    if (storage.getItem(key) !== null) return false;
    storage.setItem(key, '1');
    return true;
  } catch {
    return false;
  }
}
