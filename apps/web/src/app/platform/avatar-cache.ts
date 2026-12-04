/** Purpose: Cache authenticated avatar object URLs keyed by account and avatarUpdatedAt stamp and revoke stale URLs on update or logout. */
import { fetchAvatarBlob } from '../adapters/http/identity-api';

interface CachedAvatar {
  key: string;
  url: string;
}

let currentEntry: CachedAvatar | null = null;
let inflightKey: string | null = null;
let inflightPromise: Promise<string | null> | null = null;

/** Revoke and clear any cached avatar object URL (called on logout or when avatar is deleted).
 * @returns Nothing.
 */
export function clearAvatarCache(): void {
  if (currentEntry) {
    URL.revokeObjectURL(currentEntry.url);
    currentEntry = null;
  }
  inflightKey = null;
  inflightPromise = null;
}

/** Fetch or return the cached object URL for the caller's avatar matching the account and timestamp stamp.
 * @param token Active JWT bearer token.
 * @param accountId Signed-in account that owns the photo.
 * @param stamp Account avatarUpdatedAt ISO stamp.
 * @returns Object URL string or null if no avatar exists on the server.
 */
export async function getAvatarUrl(
  token: string,
  accountId: string,
  stamp: string,
): Promise<string | null> {
  if (!token || !accountId || !stamp) {
    if (
      currentEntry &&
      (!accountId || currentEntry.key.startsWith(`${accountId}:`))
    ) {
      clearAvatarCache();
    }
    return null;
  }
  const requestKey = `${accountId}:${stamp}`;
  if (currentEntry && currentEntry.key === requestKey) {
    return currentEntry.url;
  }
  if (inflightPromise && inflightKey === requestKey) {
    return inflightPromise;
  }

  const pending = (
    /** Fetch blob from backend and swap cached object URL atomically. @returns Object URL or null. */ async () => {
      const blob = await fetchAvatarBlob(token);
      if (inflightKey !== requestKey) {
        return currentEntry?.key === requestKey ? currentEntry.url : null;
      }
      if (!blob) {
        if (currentEntry) {
          URL.revokeObjectURL(currentEntry.url);
          currentEntry = null;
        }
        return null;
      }
      const nextUrl = URL.createObjectURL(blob);
      if (currentEntry) {
        URL.revokeObjectURL(currentEntry.url);
      }
      currentEntry = { key: requestKey, url: nextUrl };
      return nextUrl;
    }
  )().finally(
    /** Release in-flight tracker once settled. @returns Nothing. */ () => {
      if (inflightKey === requestKey) {
        inflightKey = null;
        inflightPromise = null;
      }
    },
  );

  inflightKey = requestKey;
  inflightPromise = pending;
  return pending;
}
