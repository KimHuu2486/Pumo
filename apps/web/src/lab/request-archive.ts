/** Purpose: Keep bounded sandbox snapshots in a private IndexedDB store per Lab profile. */
import { core } from './api-catalog';
import type { SavedRequest } from './activity';

type Stored = Omit<SavedRequest, 'endpoint'>;
const storeName = 'requests';
const routes = new Map(
  core
    .filter(
      /** Keep only runnable public contracts. @param e Contract. @returns Eligibility. */ (
        e,
      ) => e.sandbox,
    )
    .map(
      /** Bind stable routes to the current catalog. @param e Contract. @returns Route entry. */ (
        e,
      ) => [e.method + ' ' + e.path, e] as const,
    ),
);

/** Reject credentials even in malformed editor text and nested responses. @param value Candidate snapshot. @returns Whether it must remain ephemeral. */
export function hasCredentials(value: unknown): boolean {
  if (typeof value === 'string') {
    const text = value
      .replace(
        /\\u([a-f\d]{4})/gi,
        /** Decode escaped field names. @param _match Matched escape. @param hex Code unit. @returns Decoded character. */ (
          _match,
          hex: string,
        ) => String.fromCharCode(parseInt(hex, 16)),
      )
      .replace(/\\/g, '');
    return /(?:token|password|passwd|secret|authorization|cookie|api[-_ ]?key|session(?:[-_ ]?id)?|private[-_ ]?key|credentials?|mật khẩu)["'\s]*[:=]|\bbearer\s+\S+|\beyJ[\w-]+\.[\w-]+\.[\w-]+/i.test(
      text,
    );
  }
  if (!value || typeof value !== 'object') return false;
  for (const [key, child] of Object.entries(value)) {
    if (hasCredentials(key + ':') || hasCredentials(child)) return true;
  }
  return false;
}

/** Keep pinned records first and reserve space for incoming calls. @param rows Newest first. @returns Bounded archive. */
export function retain(rows: readonly SavedRequest[]) {
  return [...rows]
    .sort(
      /** Group pins, then show newest first. @param a First record. @param b Second record. @returns Sort order. */ (
        a,
        b,
      ) => Number(b.pinned) - Number(a.pinned) || b.created - a.created,
    )
    .slice(0, 100);
}

/** Open the Lab database independently of the application workspace. @returns Live connection. */
function openArchive() {
  return new Promise<IDBDatabase>(
    /** Configure the initial store. @param resolve Ready callback. @param reject Error callback. @returns Nothing. */ (
      resolve,
      reject,
    ) => {
      const request = indexedDB.open('pumo.lab.history', 1);
      request.onupgradeneeded =
        /** Initialize per-profile buckets. @returns Nothing. */ () => {
          request.result.createObjectStore(storeName);
        };
      request.onerror = request.onblocked =
        /** Let the editor continue in memory. @returns Nothing. */ () =>
          reject(new Error('IndexedDB unavailable'));
      request.onsuccess =
        /** Hand off the connection. @returns Nothing. */ () =>
          resolve(request.result);
    },
  );
}
export type Update = (rows: SavedRequest[]) => SavedRequest[];
/** Apply one atomic profile update to avoid overwriting other tabs from stale memory. @param owner Active Lab identity. @param update Optional modification. @returns Resolved snapshots. */
export async function archive(owner: string, update?: Update) {
  const db = await openArchive();
  try {
    return await new Promise<SavedRequest[]>(
      /** Complete only after commit. @param resolve Success callback. @param reject Failure callback. @returns Nothing. */ (
        resolve,
        reject,
      ) => {
        const tx = db.transaction(storeName, update ? 'readwrite' : 'readonly');
        const store = tx.objectStore(storeName);
        const read = store.get(owner);
        let rows: SavedRequest[] = [];
        tx.onabort = /** Signal failure. @returns Nothing. */ () =>
          reject(tx.error);
        tx.oncomplete = /** Return committed rows. @returns Nothing. */ () =>
          resolve(rows);
        read.onsuccess =
          /** Never deserialize executable endpoint definitions. @returns Nothing. */ () => {
            for (const entry of (read.result ?? []) as Stored[]) {
              const endpoint = routes.get(entry.trace.activity.route);
              if (endpoint && entry.owner === owner)
                rows.push({ ...entry, endpoint });
            }
            if (!update) return;
            rows = retain(update(rows));
            if (!rows.length) store.delete(owner);
            else
              store.put(
                rows.map(
                  /** Store no catalog examples or headers. @returns Durable fields. */ ({
                    owner,
                    request,
                    trace,
                    created,
                    pinned,
                  }) => ({ owner, request, trace, created, pinned }),
                ),
                owner,
              );
          };
      },
    );
  } finally {
    db.close();
  }
}

/** Delete every profile history bucket inside the Lab IndexedDB database. @returns Completion. */
export async function clearArchive(): Promise<void> {
  const db = await openArchive();
  try {
    await new Promise<void>(
      /** Clear the object store inside a single readwrite transaction. @param resolve Success callback. @param reject Failure callback. @returns Nothing. */ (
        resolve,
        reject,
      ) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.onabort = /** Signal abort failure. @returns Nothing. */ () =>
          reject(tx.error);
        tx.oncomplete = /** Signal committed clear. @returns Nothing. */ () =>
          resolve();
        tx.objectStore(storeName).clear();
      },
    );
  } finally {
    db.close();
  }
}
