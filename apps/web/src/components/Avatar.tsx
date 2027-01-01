/** Purpose: Show an account's own photo (sandbox data URL or authenticated API image) with a name-initial fallback. */
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { ApiError, apiMode } from '../app/data/api-client';
import type { LocalAccount } from '../app/models/index';
import { getAvatarUrl } from '../app/platform/avatar-cache';
import { useWorkspace } from '../app/use-workspace';

interface AvatarProps {
  account: LocalAccount;
  size: 34 | 44 | 64 | 96;
  className?: string;
}

/** Resolve the account photo and fall back to the first letter of the display name while none is available.
 * @param props Account to depict, rendered size in pixels and optional layout class.
 * @returns Decorative image or initial badge; the surrounding control supplies the accessible name.
 */
export function Avatar({
  account,
  size,
  className = '',
}: AvatarProps): JSX.Element {
  const { token, clearSession } = useWorkspace();
  const accountId = account.id;
  const stamp = apiMode ? (account.avatarUpdatedAt ?? '') : '';
  const photoKey = `${accountId}:${stamp}`;
  const [remote, setRemote] = useState<{ key: string; url: string | null }>({
    key: '',
    url: null,
  });

  useEffect(
    /** Load the authenticated avatar whenever its timestamp changes. @returns Cleanup ignoring late responses. */ () => {
      if (!stamp || !token) return;
      let cancelled = false;
      void getAvatarUrl(token, accountId, stamp)
        .then(
          /** Keep the resolved object URL for this photo. @param url Object URL or null. @returns Nothing. */ (
            url,
          ) => {
            if (!cancelled) setRemote({ key: photoKey, url });
          },
        )
        .catch(
          /** Keep the initial badge, and end the session when the server rejects its token. @param failure Download error. @returns Nothing. */ (
            failure: unknown,
          ) => {
            // A cancelled request may belong to an earlier session, so it must not sign out the current one.
            if (cancelled) return;
            setRemote({ key: photoKey, url: null });
            if (failure instanceof ApiError && failure.status === 401) {
              void clearSession();
            }
          },
        );
      return /** Ignore responses for a replaced stamp. @returns Nothing. */ () => {
        cancelled = true;
      };
    },
    [accountId, clearSession, photoKey, stamp, token],
  );

  const source = apiMode
    ? stamp && remote.key === photoKey
      ? remote.url
      : null
    : (account.avatar ?? null);

  if (source) {
    return (
      <img
        className={`avatar avatar-${size} ${className}`.trim()}
        src={source}
        alt=""
        width={size}
        height={size}
      />
    );
  }
  const initial = Array.from(account.name.trim())[0] ?? '?';
  return (
    <span
      className={`avatar avatar-initial avatar-${size} ${className}`.trim()}
      aria-hidden="true"
    >
      {initial.toLocaleUpperCase('vi')}
    </span>
  );
}
