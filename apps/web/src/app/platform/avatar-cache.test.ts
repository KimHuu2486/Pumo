/** Purpose: Verify cached avatar object URLs are scoped to one account and one upload stamp. */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { clearAvatarCache, getAvatarUrl } from './avatar-cache';
import { fetchAvatarBlob } from '../adapters/http/identity-api';

vi.mock(
  '../adapters/http/identity-api',
  /** Replaces the HTTP download. @returns Mocked module. */ () => ({
    fetchAvatarBlob: vi.fn(
      /** Returns a blob naming the token it was fetched with. @param token Session token. @returns Image blob. */ async (
        token: string,
      ) => new Blob([token]),
    ),
  }),
);

const STAMP = '2026-11-11T10:00:00Z';

describe(
  'getAvatarUrl',
  /** Groups avatar cache checks. @returns Nothing. */ () => {
    afterEach(
      /** Empties the module cache and call log. @returns Nothing. */ () => {
        clearAvatarCache();
        vi.mocked(fetchAvatarBlob).mockClear();
      },
    );

    test(
      'reuses the URL for the same account and stamp',
      /** Checks a repeat read skips the network. @returns Nothing. */ async () => {
        const first = await getAvatarUrl('token-a', 'account-a', STAMP);
        const second = await getAvatarUrl('token-a', 'account-a', STAMP);

        expect(second).toBe(first);
        expect(fetchAvatarBlob).toHaveBeenCalledTimes(1);
      },
    );

    test(
      'downloads again when the same account has a newer stamp',
      /** Checks a replaced photo is not served from cache. @returns Nothing. */ async () => {
        const first = await getAvatarUrl('token-a', 'account-a', STAMP);
        const second = await getAvatarUrl(
          'token-a',
          'account-a',
          '2026-11-12T10:00:00Z',
        );

        expect(second).not.toBe(first);
        expect(fetchAvatarBlob).toHaveBeenCalledTimes(2);
      },
    );

    test(
      'downloads again for another account that has the same stamp',
      /** Checks one account never receives another account image. @returns Nothing. */ async () => {
        const first = await getAvatarUrl('token-a', 'account-a', STAMP);
        const second = await getAvatarUrl('token-b', 'account-b', STAMP);

        expect(second).not.toBe(first);
        expect(fetchAvatarBlob).toHaveBeenCalledTimes(2);
      },
    );

    test(
      'revokes the cached blob URL when avatarUpdatedAt becomes null or changes',
      /** Checks AVATAR-BUG-02 blob URL cleanup. @returns Nothing. */ async () => {
        const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');
        const first = await getAvatarUrl('token-a', 'account-a', STAMP);
        expect(first).toBeTruthy();

        const cleared = await getAvatarUrl('token-a', 'account-a', '');
        expect(cleared).toBeNull();
        expect(revokeSpy).toHaveBeenCalledWith(first);
        revokeSpy.mockRestore();
      },
    );
  },
);
