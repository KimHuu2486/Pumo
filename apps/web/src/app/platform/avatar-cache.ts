/** Purpose: Cache authenticated avatar object URLs keyed by avatarUpdatedAt stamp and revoke stale URLs on update or logout. */
import { fetchAvatarBlob } from '../adapters/http/identity-api';

interface CachedAvatar {
  stamp: string;
  url: string;
}

let currentEntry: CachedAvatar | null = null;
let inflightStamp: string | null = null;
let inflightPromise: Promise<string | null> | null = null;

/** Revoke and clear any cached avatar object URL (called on logout or when avatar is deleted).
 * @returns Nothing.
 */
export function clearAvatarCache(): void {
  if (currentEntry) {
    URL.revokeObjectURL(currentEntry.url);
    currentEntry = null;
  }
  inflightStamp = null;
  inflightPromise = null;
}

/** Fetch or return the cached object URL for the caller's avatar matching the given timestamp stamp.
 * @param token Active JWT bearer token.
 * @param stamp Account avatarUpdatedAt ISO stamp.
 * @returns Object URL string or null if no avatar exists on the server.
 */
export async function getAvatarUrl(
  token: string,
  stamp: string,
): Promise<string | null> {
  if (!token || !stamp) return null;
  if (currentEntry && currentEntry.stamp === stamp) {
    return currentEntry.url;
  }
  if (inflightPromise && inflightStamp === stamp) {
    return inflightPromise;
  }

  const requestStamp = stamp;
  const pending = (
    /** Fetch blob from backend and swap cached object URL atomically. @returns Object URL or null. */ async () => {
      const blob = await fetchAvatarBlob(token);
      if (inflightStamp !== requestStamp) {
        return currentEntry?.stamp === requestStamp ? currentEntry.url : null;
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
      currentEntry = { stamp: requestStamp, url: nextUrl };
      return nextUrl;
    }
  )().finally(
    /** Release in-flight tracker once settled. @returns Nothing. */ () => {
      if (inflightStamp === requestStamp) {
        inflightStamp = null;
        inflightPromise = null;
      }
    },
  );

  inflightStamp = requestStamp;
  inflightPromise = pending;
  return pending;
}
